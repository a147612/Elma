import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  addChordTone,
  addControl,
  deleteNote,
  describe,
  fillLyrics,
  hideOthers,
  isHidden,
  keepOnly,
  lyricOf,
  nextEvent,
  removeControl,
  restToNote,
  setAccidental,
  setDuration,
  setLyric,
  showChord,
  splitLyrics,
  stepPitch,
  tieFrom,
  toggleHidden,
  toggleTie,
  toggleJump,
  toggleRepeat,
  type Dur,
  type EditResult,
} from '../../lib/music/edit';
import { idOf, MeiDoc } from '../../lib/music/mei';
import { jumpOf, type Jump } from '../../lib/music/unfold';
import { nameFor } from '../../lib/music/view';
import { useSettings } from '../../lib/settings';
import type { Score } from '../../lib/types';
import { IconCoda, IconCopy, IconRedo, IconSegno, IconUndo } from '../Icons';

export type Apply = (label: string, fn: (doc: MeiDoc) => EditResult) => void;

type Props = {
  variant: 'panel' | 'sheet';
  doc: MeiDoc;
  rev: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  apply: Apply;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDone: () => void;
  score: Score;
  onReset: () => void;
  onSimplify: () => void;
};

type Tab = 'note' | 'mark' | 'lyric';

/** 跳記號: 𝄋 and 𝄌 go where the measure starts, the others where it ends. */
const JUMPS: [Jump, ReactNode, string][] = [
  ['segno', <IconSegno size={22} />, 'Segno（D.S. 跳回來的地方）'],
  ['tocoda', <>To <IconCoda size={18} /></>, 'To Coda（跳到 Coda）'],
  ['coda', <><IconCoda size={18} /> Coda</>, 'Coda（To Coda 跳過來的地方）'],
  ['ds', 'D.S.', 'D.S.（跳回 Segno）'],
  ['dc', 'D.C.', 'D.C.（跳回開頭）'],
  ['fine', 'Fine', 'Fine（跳回去後在這裡結束）'],
];

const DURS: { d: Dur; label: string; glyph: string }[] = [
  { d: '1', label: '全音符', glyph: '𝅝' },
  { d: '2', label: '二分音符', glyph: '𝅗𝅥' },
  { d: '4', label: '四分音符', glyph: '♩' },
  { d: '8', label: '八分音符', glyph: '♪' },
  { d: '16', label: '十六分音符', glyph: '𝅘𝅥𝅯' },
];

const DYN = ['pp', 'p', 'mp', 'mf', 'f', 'ff'];

export function EditPanel(p: Props) {
  const { doc, selected } = p;
  const settings = useSettings();
  const [tab, setTab] = useState<Tab>('note');
  const style = settings.noteNames === 'off' ? 'ja' : settings.noteNames;
  const nameOf = (midi: number, pname: string) => {
    const oct = Math.floor(midi / 12) - 1;
    return nameFor(pname, oct, midi, style);
  };
  const el = selected ? doc.el(selected) : null;
  const info = selected ? describe(doc, selected, (midi, pname) => nameOf(midi, pname)) : null;
  const kind = el?.localName;
  const isNote = kind === 'note';
  const isRest = kind === 'rest';
  const isControl = !!kind && !isNote && !isRest;
  const event = el && (isNote || isRest) ? doc.eventOf(el) : null;
  const inChord = event?.localName === 'chord';
  const chordHasHidden = inChord && doc.chordNotes(event!).some((n) => isHidden(n));
  const curDur = event?.getAttribute('dur') ?? '';
  const curDots = Number(event?.getAttribute('dots') ?? 0);
  const measure = el ? doc.measureOf(el) : null;
  const mId = measure ? idOf(measure) : null;

  const run = (label: string, fn: (d: MeiDoc, id: string) => EditResult) => {
    if (!selected) return;
    p.apply(label, (d) => fn(d, selected));
  };

  return (
    <div className={`edit-panel edit-panel--${p.variant}`}>
      <div className="edit-panel__head">
        <div className="edit-panel__sel" aria-live="polite">
          {info ? (
            <>
              <span className="hint">已選取</span>
              <strong className="ellipsis">{info.title}</strong>
              <span className="ellipsis">{info.detail}</span>
            </>
          ) : (
            <span className="hint">點譜上的音符或記號來修改。</span>
          )}
        </div>
        <div className="annot-undo">
          <button className="icon-btn" aria-label="復原" onClick={p.onUndo} disabled={!p.canUndo}>
            <IconUndo size={20} />
          </button>
          <button className="icon-btn" aria-label="重做" onClick={p.onRedo} disabled={!p.canRedo}>
            <IconRedo size={20} />
          </button>
        </div>
        {p.variant === 'sheet' && (
          <button className="annot-done" onClick={p.onDone}>
            完成
          </button>
        )}
      </div>

      <div className="seg seg--small" role="tablist" aria-label="編輯">
        {(
          [
            ['note', '音符'],
            ['mark', '記號'],
            ['lyric', '歌詞'],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'note' && (
        <div className="edit-grid">
          {isNote && (
            <>
              <button className="edit-btn" onClick={() => run('音高往上', (d, id) => stepPitch(d, id, 1))}>
                音高 ↑
              </button>
              <button className="edit-btn" onClick={() => run('音高往下', (d, id) => stepPitch(d, id, -1))}>
                音高 ↓
              </button>
              <button className="edit-btn edit-btn--glyph" aria-label="升記號" onClick={() => run('升', (d, id) => setAccidental(d, id, 's'))}>
                ♯
              </button>
              <button className="edit-btn edit-btn--glyph" aria-label="降記號" onClick={() => run('降', (d, id) => setAccidental(d, id, 'f'))}>
                ♭
              </button>
              <button className="edit-btn edit-btn--glyph" aria-label="還原記號" onClick={() => run('還原', (d, id) => setAccidental(d, id, 'n'))}>
                ♮
              </button>
              <button className="edit-btn" onClick={() => run('跟調號', (d, id) => setAccidental(d, id, null))}>
                跟調號
              </button>
            </>
          )}
          {(isNote || isRest) && (
            <div className="edit-row" role="group" aria-label="時值">
              {DURS.map((x) => (
                <button
                  key={x.d}
                  className="edit-btn edit-btn--glyph"
                  aria-label={x.label}
                  aria-pressed={curDur === x.d}
                  onClick={() => run('改時值', (d, id) => setDuration(d, id, x.d, curDots))}
                >
                  {x.glyph}
                </button>
              ))}
              <button className="edit-btn" aria-pressed={curDots > 0} onClick={() => run('附點', (d, id) => setDuration(d, id, (curDur || '4') as Dur, curDots ? 0 : 1))}>
                附點
              </button>
            </div>
          )}
          {isNote && inChord && (
            <>
              <button className="edit-btn" aria-pressed={chordHasHidden} onClick={() => (chordHasHidden ? run('顯示和音', showChord) : run('隱藏和音', hideOthers))}>
                {chordHasHidden ? '顯示和音' : '隱藏和音'}
              </button>
              <button className="edit-btn" onClick={() => run('只留最低音', (d, id) => keepOnly(d, id, 'lowest'))}>
                只留最低音
              </button>
              <button className="edit-btn" onClick={() => run('只留最高音', (d, id) => keepOnly(d, id, 'highest'))}>
                只留最高音
              </button>
            </>
          )}
          {isNote && (
            <>
              <button className="edit-btn" onClick={() => run('新增音符', (d, id) => addChordTone(d, id))}>
                新增音符
              </button>
              <button className="edit-btn" aria-pressed={!!el && isHidden(el)} onClick={() => run('隱藏', toggleHidden)}>
                {el && isHidden(el) ? '顯示這個音' : '隱藏這個音'}
              </button>
              <button className="edit-btn" aria-pressed={!!selected && !!tieFrom(doc, selected)} onClick={() => run('連結線', toggleTie)}>
                {selected && tieFrom(doc, selected) ? '拿掉連結線' : '連到下一個音'}
              </button>
            </>
          )}
          {isRest && (
            <button className="edit-btn" onClick={() => run('改成音符', restToNote)}>
              改成音符
            </button>
          )}
          {(isNote || isRest) && (
            <button className="edit-btn edit-btn--danger" onClick={() => run('刪除', deleteNote)}>
              刪除
            </button>
          )}
          {isControl && (
            <button className="edit-btn edit-btn--danger" onClick={() => p.apply('刪除記號', (d) => removeControl(d, selected!))}>
              刪除這個記號
            </button>
          )}
          {!selected && <p className="annot-hint">辨識難免會出錯：點錯的音，用 ↑ ↓ 和 ♯ ♭ 修正；不想彈的和弦音可以隱藏，隨時能再顯示。改過的地方會自動存檔。</p>}
        </div>
      )}

      {tab === 'mark' && (
        <div className="edit-grid">
          {!isNote && !isRest ? (
            <p className="annot-hint">先點一個音符，記號會加在那個音上。</p>
          ) : (
            <>
              <div className="edit-row" role="group" aria-label="力度">
                {DYN.map((t) => (
                  <button key={t} className="edit-btn edit-btn--dyn" onClick={() => run(`力度 ${t}`, (d, id) => addControl(d, id, { kind: 'dynam', text: t }))}>
                    {t}
                  </button>
                ))}
              </div>
              <button className="edit-btn" onClick={() => run('漸強', (d, id) => addControl(d, id, { kind: 'hairpin', form: 'cres' }))}>
                漸強 ＜
              </button>
              <button className="edit-btn" onClick={() => run('漸弱', (d, id) => addControl(d, id, { kind: 'hairpin', form: 'dim' }))}>
                漸弱 ＞
              </button>
              <button className="edit-btn edit-btn--dyn" onClick={() => run('rit.', (d, id) => addControl(d, id, { kind: 'dir', text: 'rit.' }))}>
                rit.
              </button>
              <button className="edit-btn edit-btn--dyn" onClick={() => run('a tempo', (d, id) => addControl(d, id, { kind: 'tempo', text: 'a tempo', bpm: p.score.tempo ?? doc.firstTempo() }))}>
                a tempo
              </button>
              <button className="edit-btn" onClick={() => run('延長記號', (d, id) => addControl(d, id, { kind: 'fermata' }))}>
                延長 𝄐
              </button>
              <button className="edit-btn" onClick={() => run('踩踏板', (d, id) => addControl(d, id, { kind: 'pedal', dir: 'down' }))}>
                Ped.
              </button>
              <button className="edit-btn" onClick={() => run('放踏板', (d, id) => addControl(d, id, { kind: 'pedal', dir: 'up' }))}>
                放開 ✱
              </button>
              {mId && (
                <>
                  <button className="edit-btn" onClick={() => p.apply('反覆開始', (d) => toggleRepeat(d, mId, 'start'))}>
                    反覆開始 𝄆
                  </button>
                  <button className="edit-btn" onClick={() => p.apply('反覆結束', (d) => toggleRepeat(d, mId, 'end'))}>
                    反覆結束 𝄇
                  </button>
                  <div className="edit-row edit-row--jumps" role="group" aria-label="跳記號">
                    {JUMPS.map(([j, label, aria]) => (
                      <button
                        key={j}
                        className="edit-btn edit-btn--jump"
                        aria-label={aria}
                        aria-pressed={!!measure && Array.from(measure.children).some((c) => jumpOf(c) === j)}
                        onClick={() => p.apply(aria, (d) => toggleJump(d, mId, j))}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          <p className="annot-hint">要拿掉記號：點一下譜上的記號，再按「刪除這個記號」。跳記號（𝄋、D.S.、𝄌…）加在選到的音所在的小節，再按一次就拿掉。</p>
        </div>
      )}

      {tab === 'lyric' && <LyricEditor doc={doc} rev={p.rev} selected={selected} onSelect={p.onSelect} apply={p.apply} />}

      {p.variant === 'panel' && (
        <>
          <div className="versions">
            <span className="versions__label">版本</span>
            <div className="versions__row" style={{ cursor: 'default' }}>
              <span>{p.score.music?.from === 'omr' ? '原譜（辨識結果）' : '匯入的樂譜'}</span>
              <span className="sub">{p.score.music?.fixes ? `已修 ${p.score.music.fixes} 處` : '還沒修改'}</span>
            </div>
            {!!p.score.music?.fixes && (
              <button className="btn btn--small" onClick={p.onReset}>
                還原成{p.score.music.from === 'omr' ? '辨識結果' : '匯入時'}
              </button>
            )}
          </div>
          <div className="versions__make">
            <span style={{ fontSize: 14, fontWeight: 500 }}>整首簡化</span>
            <span className="hint" style={{ lineHeight: 1.6 }}>
              一次隱藏全部和音，只留旋律與低音。會另存為「簡單版」，原譜不會被改掉。
            </span>
            <button className="btn btn--primary btn--small" onClick={p.onSimplify}>
              <IconCopy size={16} /> 建立簡單版
            </button>
          </div>
          <button className="btn btn--primary btn--block" onClick={p.onDone} style={{ marginTop: 'auto' }}>
            完成
          </button>
        </>
      )}
    </div>
  );
}

function LyricEditor({ doc, rev, selected, onSelect, apply }: { doc: MeiDoc; rev: number; selected: string | null; onSelect: (id: string | null) => void; apply: Apply }) {
  const [verse, setVerse] = useState(1);
  const el = selected ? doc.el(selected) : null;
  const ok = el?.localName === 'note';
  const current = ok ? lyricOf(doc, selected!, verse) : '';
  const [text, setText] = useState(current);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setText(current), [current, selected, verse, rev]);

  const commit = (move: 1 | -1 | 0) => {
    if (!selected || !ok) return;
    if (text !== current) apply('歌詞', (d) => setLyric(d, selected, verse, text));
    if (move) {
      const next = nextEvent(doc, selected, move);
      if (next) onSelect(next);
      setTimeout(() => input.current?.focus(), 0);
    }
  };

  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const syllables = splitLyrics(pasted);

  if (!ok) return <p className="annot-hint">先點一個音符，再輸入這個音要唱的字。按 Enter 會跳到下一個音。也可以點第一個音，再貼上一整段歌詞。</p>;
  if (pasting)
    return (
      <div className="edit-grid">
        <div className="seg seg--small" role="radiogroup" aria-label="第幾段歌詞">
          {[1, 2, 3].map((n) => (
            <button key={n} role="radio" aria-checked={verse === n} onClick={() => setVerse(n)}>
              第 {n} 段
            </button>
          ))}
        </div>
        <textarea
          className="lyric-paste"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder="貼上歌詞（最好是平假名），例如：きょうも いい てんき あしたも はれる"
          aria-label="整段歌詞"
          rows={4}
          autoFocus
        />
        <p className="annot-hint">
          {syllables.length
            ? `共 ${syllables.length} 個音節：${syllables.slice(0, 12).join(' ')}${syllables.length > 12 ? ' …' : ''}。會從選到的音開始，一個音填一個，跳過休止符和延長線連著的音，原本那段的字會被換掉。`
            : '一個假名填一個音，小字（ゃ、ょ）跟著前一個字；ー 自己佔一個音。想讓「っ」自己佔一個音，就在它前面空一格。'}
        </p>
        <div className="lyric-paste__actions">
          <button className="btn" onClick={() => setPasting(false)}>
            取消
          </button>
          <button
            className="btn btn--primary"
            disabled={!syllables.length}
            onClick={() => {
              apply('貼上歌詞', (d) => fillLyrics(d, selected!, verse, syllables));
              setPasting(false);
              setPasted('');
            }}
          >
            從這個音開始填
          </button>
        </div>
      </div>
    );
  return (
    <div className="edit-grid">
      <div className="seg seg--small" role="radiogroup" aria-label="第幾段歌詞">
        {[1, 2, 3].map((n) => (
          <button key={n} role="radio" aria-checked={verse === n} onClick={() => setVerse(n)}>
            第 {n} 段
          </button>
        ))}
      </div>
      <div className="lyric-input">
        <button className="icon-btn" aria-label="上一個音" onClick={() => commit(-1)}>
          ‹
        </button>
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              commit(e.shiftKey ? -1 : 1);
            }
          }}
          onBlur={() => commit(0)}
          placeholder="這個音的歌詞"
          aria-label="歌詞"
          enterKeyHint="next"
        />
        <button className="icon-btn" aria-label="下一個音" onClick={() => commit(1)}>
          ›
        </button>
      </div>
      <p className="annot-hint">一個音一個字（或一個音節）。按 Enter 跳到下一個音，空白會刪掉這個音的歌詞。</p>
      <button className="btn btn--small" onClick={() => setPasting(true)}>
        貼上一整段歌詞…
      </button>
    </div>
  );
}
