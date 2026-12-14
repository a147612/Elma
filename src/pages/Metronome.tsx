import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MetronomeControls } from '../components/metronome/MetronomeControls';
import { ScoreThumb } from '../components/ScoreThumb';
import { Sheet } from '../components/Sheet';
import { useProgressMap, useScores } from '../hooks/useLibrary';
import { useMetronome } from '../lib/metronome/engine';
import { BEAT_NOTE_GLYPH, parseMeter } from '../lib/metronome/meter';
import { SCORE_DEFAULT_BPM } from '../lib/metronome/prefs';
import type { Score } from '../lib/types';

export function Metronome() {
  const [params, setParams] = useSearchParams();
  const scores = useScores();
  const progress = useProgressMap();
  const eng = useMetronome();
  const [picking, setPicking] = useState(false);

  // Most recently opened first, for the 跟著琴譜 picker.
  const recent = useMemo(() => {
    if (!scores || !progress) return [];
    return [...scores].sort((a, b) => (progress.get(b.id)?.lastOpenedAt ?? 0) - (progress.get(a.id)?.lastOpenedAt ?? 0));
  }, [scores, progress]);

  // Without a choice in the URL, show whatever is playing.
  const modeParam = params.get('mode');
  const mode: 'free' | 'score' =
    modeParam === 'score' || modeParam === 'free'
      ? modeParam
      : params.get('score') || (eng.playing && eng.source.kind === 'score')
        ? 'score'
        : 'free';
  const wanted = params.get('score') ?? (eng.source.kind === 'score' ? eng.source.scoreId : null);
  const score: Score | null = (wanted && scores?.find((s) => s.id === wanted)) || recent[0] || null;

  const setMode = (m: 'free' | 'score') => {
    const p = new URLSearchParams(params);
    p.set('mode', m);
    setParams(p, { replace: true });
  };
  const pick = (s: Score) => {
    setParams({ mode: 'score', score: s.id }, { replace: true });
    setPicking(false);
  };

  return (
    <div className="page page--narrow metro-page">
      <div className="page-head">
        <h1 className="page-title">節拍器</h1>
      </div>

      <div className="seg" role="tablist" aria-label="節拍器模式">
        <button role="tab" aria-selected={mode === 'free'} onClick={() => setMode('free')}>
          獨立節拍器
        </button>
        <button role="tab" aria-selected={mode === 'score'} onClick={() => setMode('score')}>
          跟著琴譜
        </button>
      </div>

      {mode === 'score' && !score && (
        <div className="card coming">
          <h2>還沒有琴譜</h2>
          <p>匯入琴譜、在資訊裡填上速度和拍號，這裡就會照著那首曲子打拍子。</p>
        </div>
      )}

      {mode === 'score' && score && (
        <div className="card metro-score">
          <ScoreThumb score={score} className="metro-score__thumb" />
          <div className="metro-score__text">
            <Link to={`/score/${score.id}`} className="metro-score__title ellipsis">
              {score.title}
            </Link>
            <span className="sub">
              譜上設定：{BEAT_NOTE_GLYPH[parseMeter(score.timeSig).note]} = {score.tempo || `${SCORE_DEFAULT_BPM}（未設定）`} · {score.timeSig || '4/4（未設定）'}
            </span>
          </div>
          {recent.length > 1 && (
            <button className="btn btn--small" onClick={() => setPicking(true)}>
              換一首
            </button>
          )}
        </div>
      )}

      {(mode === 'free' || score) && <MetronomeControls key={mode + (score?.id ?? '')} mode={mode} score={mode === 'score' ? score : null} />}

      {picking && (
        <Sheet title="跟著哪一首" onClose={() => setPicking(false)}>
          <div className="form-group">
            {recent.map((s) => (
              <button key={s.id} className="settings-row" onClick={() => pick(s)} aria-current={s.id === score?.id}>
                <span className="ellipsis">{s.title}</span>
                <span className="value">
                  {s.tempo ? `♩ = ${s.tempo}` : '未設定速度'}
                  {s.timeSig ? ` · ${s.timeSig}` : ''}
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
