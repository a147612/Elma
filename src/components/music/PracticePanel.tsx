import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { db } from '../../lib/db';
import { choosePort, useMidi } from '../../lib/follow/midi';
import { heatLevel, heatOf, isEmpty, weakSpots } from '../../lib/practice/log';
import { updatePractice } from '../../lib/repo';
import { useSettings } from '../../lib/settings';
import type { Hands, PracticePrefs, Score } from '../../lib/types';
import { Switch } from '../Bits';
import { IconLoop, IconPlay } from '../Icons';
import type { FollowControl } from './useFollow';

// 練習模式 (see the 練習模式 mockup): where the mistakes are, an A–B stretch
// to go round, auto slow-down, and what to work on today.

export const SLOW_START = 70;
const STEPS = [70, 75, 80, 85, 90, 95, 100];
const HAND_LABEL: Record<'right' | 'left' | 'both', string> = { right: '右手', left: '左手', both: '雙手' };

type Props = {
  score: Score;
  prefs: PracticePrefs;
  follow: FollowControl;
  /** Measures in the score. */
  measures: number;
  /** The score's tempo (♩ per minute). */
  bpm: number;
  variant: 'sheet' | 'panel';
  onStart: () => void;
  onFinish: () => void;
  onLoop: (a: number | null, b: number | null) => void;
};

export function PracticePanel({ score, prefs, follow, measures, bpm, variant, onStart, onFinish, onLoop }: Props) {
  const settings = useSettings();
  const midi = useMidi();
  const sessions = useLiveQuery(() => db.sessions.where('scoreId').equals(score.id).toArray(), [score.id]);
  const info = follow.info;
  const on = info.status === 'on';
  const [pickA, setPickA] = useState<number | null>(null);

  const heat = useMemo(
    () => heatOf(sessions ?? [], Date.now(), follow.pending()?.err),
    // The follower's counts change with every note heard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, info.tick],
  );
  const spots = useMemo(() => weakSpots(heat), [heat]);
  const a = prefs.a ?? null;
  const b = prefs.b ?? null;
  const hasLoop = a !== null && b !== null;
  const slow = !!prefs.slow;
  const pct = prefs.pct ?? SLOW_START;
  const listen: Hands = prefs.listen ?? 'both';

  const pick = (m: number) => {
    if (pickA === null) {
      setPickA(m);
      return;
    }
    onLoop(Math.min(pickA, m), Math.max(pickA, m));
    setPickA(null);
  };

  const viaMidi =
    info.status === 'on'
      ? info.input === 'midi'
      : settings.followInput === 'midi' || (settings.followInput === 'auto' && midi.supported && midi.inputs.length > 0);
  const inputName =
    info.status === 'on'
      ? info.input === 'midi'
        ? `${info.device ?? 'MIDI 電鋼琴'}（MIDI）`
        : '麥克風'
      : settings.followInput === 'mic' || !midi.supported
        ? '麥克風'
        : settings.followInput === 'midi'
          ? 'MIDI 電鋼琴'
          : midi.inputs.length
            ? `${choosePort(midi.inputs, settings.midiIn)?.name ?? 'MIDI 電鋼琴'}（MIDI）`
            : '麥克風（接上 MIDI 電鋼琴時改用 MIDI）';
  // 「用 FP-40（MIDI）聽」 but 「用麥克風聽」.
  const via = `用${/^[A-Za-z0-9]/.test(inputName) ? ' ' : ''}${inputName}聽`;

  const cells = Array.from({ length: measures }, (_, i) => i + 1);
  const total = (n: number) => {
    const h = heat.get(n);
    return h ? h[0] + h[1] : 0;
  };

  return (
    <div className={`practice practice--${variant}`}>
      {on ? (
        <div className="practice__chips" aria-live="polite">
          <span className="practice-chip practice-chip--on">
            <span className="practice-chip__dot" />
            跟彈中{info.measure ? ` · 第 ${info.measure} 小節` : ''}
          </span>
          <span className="practice-chip">第 {info.round} 輪</span>
          {info.accuracy !== null && <span className="practice-chip">本輪正確 {Math.round(info.accuracy * 100)}%</span>}
        </div>
      ) : info.status === 'error' ? (
        <p className="practice__error" role="alert">
          {info.error}
        </p>
      ) : (
        <p className="practice__hint">按「開始練習」，エルマ 會{via}你彈：彈到哪譜就跟到哪、自動翻頁，彈錯或卡住的地方會記下來。</p>
      )}

      <section className="practice-card">
        <div className="practice-card__head">
          <h2>錯誤熱點 · A–B 循環</h2>
          {(hasLoop || pickA !== null) && (
            <button
              className="link-btn"
              onClick={() => {
                setPickA(null);
                onLoop(null, null);
              }}
            >
              清除 A–B
            </button>
          )}
        </div>
        <div className="heat-grid" role="group" aria-label="每個小節的錯誤次數，點兩格設定 A–B 循環">
          {cells.map((m) => {
            const n = total(m);
            const inside = hasLoop && m >= a! && m <= b!;
            const label = pickA === m ? 'A' : hasLoop && pickA === null && m === a ? 'A' : hasLoop && pickA === null && m === b ? 'B' : String(m);
            return (
              <button
                key={m}
                className={`heat-cell heat-cell--${heatLevel(n)}${inside && pickA === null ? ' heat-cell--in' : ''}${pickA === m ? ' heat-cell--pick' : ''}`}
                aria-label={`第 ${m} 小節，錯 ${Math.round(n)} 次`}
                aria-pressed={inside || pickA === m}
                onClick={() => pick(m)}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="heat-legend">
          <span>
            錯得少
            {[0, 1, 2, 3, 4].map((l) => (
              <span key={l} className={`heat-swatch heat-cell--${l}`} />
            ))}
            錯得多
          </span>
          <span>{pickA !== null ? `A 是第 ${pickA} 小節，再點一格設定 B` : '點兩格設定 A、B'}</span>
        </div>
        <div className="practice-card__foot">
          <IconLoop size={18} />
          <span>{hasLoop ? (a === b ? `只練第 ${a} 小節` : `A 第 ${a} 小節 → B 第 ${b} 小節`) : '整首（還沒設定 A–B）'}</span>
        </div>
      </section>

      <section className="practice-card">
        <div className="practice-card__head">
          <h2>循環時自動降速</h2>
          <Switch checked={slow} label="循環時自動降速" onChange={(v) => void updatePractice(score.id, { slow: v, pct: v ? (prefs.pct ?? SLOW_START) : prefs.pct })} />
        </div>
        {slow ? (
          <>
            <div className="practice-tempo">
              <button className="btn btn--small" aria-label="慢 5%" onClick={() => void updatePractice(score.id, { pct: Math.max(40, pct - 5) })}>
                −
              </button>
              <span className="garamond practice-tempo__pct">{pct}%</span>
              <button className="btn btn--small" aria-label="快 5%" onClick={() => void updatePractice(score.id, { pct: Math.min(100, pct + 5) })}>
                +
              </button>
              <span className="sub">
                ♩ = {Math.round((bpm * pct) / 100)}（原速 {bpm}）
              </span>
            </div>
            <div className="practice-steps" aria-hidden="true">
              {STEPS.map((s) => (
                <span key={s} className={s <= pct ? 'is-on' : ''} />
              ))}
            </div>
            <p className="hint">開始練習時節拍器會照這個速度打拍。每彈對一輪（九成的音正確）+5%，直到原速。</p>
          </>
        ) : (
          <p className="hint">打開後從 {SLOW_START}% 的速度開始，用節拍器帶你彈；每彈對一輪 +5%，直到原速。</p>
        )}
      </section>

      {spots.length > 0 && (
        <section className="practice-spots">
          <h2>今天該加強</h2>
          {spots.map((s) => (
            <button key={`${s.from}-${s.to}`} className="practice-spot" onClick={() => onLoop(s.from, s.to)} aria-label={`把第 ${s.from} 到 ${s.to} 小節設成 A–B`}>
              <span>
                {s.from === s.to ? `第 ${s.from} 小節` : `第 ${s.from}–${s.to} 小節`} · {HAND_LABEL[s.hand]}
              </span>
              <span className="practice-spot__n">錯 {s.errors} 次</span>
            </button>
          ))}
        </section>
      )}

      <section className="practice-card practice-card--plain">
        <div className="practice-card__head">
          <h2>聽哪一手</h2>
          <div className="seg seg--small" role="radiogroup" aria-label="跟彈聽哪一手">
            {(['both', 'right', 'left'] as Hands[]).map((h) => (
              <button key={h} role="radio" aria-checked={listen === h} onClick={() => void updatePractice(score.id, { listen: h })}>
                {HAND_LABEL[h]}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">
          {via}。{!viaMidi && '麥克風放在琴的旁邊，彈的時候不要播放樂譜。'}
          <Link to="/settings#follow">跟彈設定</Link>
        </p>
      </section>

      <div className="practice__actions">
        {(on || !isEmpty(follow.pending())) && (
          <button className="btn" onClick={onFinish}>
            結束，寫進日記
          </button>
        )}
        <button className="btn btn--primary practice__go" onClick={onStart}>
          <IconPlay size={16} /> {on ? '從頭再彈一輪' : info.status === 'starting' ? '準備中…' : '開始練習'}
        </button>
      </div>
    </div>
  );
}
