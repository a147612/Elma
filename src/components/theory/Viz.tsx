import { useEffect, useRef, useState } from 'react';
import { noteName } from '../../lib/annot/model';
import { preview, stopPreview } from '../../lib/music/player';
import { useSettings } from '../../lib/settings';
import type { PlayItem } from '../../lib/types';
import { toast } from '../Toast';

// The picture of a 積木: a stretch of keyboard with its notes numbered (or,
// for a rhythm, one bar in sixteenths), and ▶ to hear it.

const BLACK = new Set([1, 3, 6, 8, 10]);
/** Pitch class → step (C = 0) and alteration, spelled the usual way. */
const SPELL: [number, number][] = [
  [0, 0],
  [0, 1],
  [1, 0],
  [2, -1],
  [2, 0],
  [3, 0],
  [3, 1],
  [4, 0],
  [4, 1],
  [5, 0],
  [6, -1],
  [6, 0],
];

export type Tone = 'plain' | 'known' | 'warm';

export function Keyboard({ lo, hi, marks, tone = 'plain', hit }: { lo: number; hi: number; marks: [number, string][]; tone?: Tone; hit?: number | null }) {
  const settings = useSettings();
  const on = new Map(marks);
  const whites: number[] = [];
  for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const w = 100 / Math.max(1, whites.length);
  const name = (m: number) => {
    const [step, alt] = SPELL[m % 12];
    return noteName(step, alt, settings.noteNames);
  };
  const label = marks.map(([m, t]) => (t ? `${t}（${name(m)}）` : name(m))).join('、');
  return (
    <div className={`th-kb th-kb--${tone}`} role="img" aria-label={`鍵盤：${label}`}>
      {whites.map((m, i) => {
        const b = m + 1;
        const black = b <= hi && BLACK.has(b % 12);
        return (
          <span key={m} style={{ display: 'contents' }}>
            <span className={`th-kb__w${on.has(m) ? ' is-on' : ''}${hit === m ? ' is-hit' : ''}`} style={{ left: `${i * w}%`, width: `${w}%` }}>
              {on.has(m) && (
                <>
                  {on.get(m) && <b>{on.get(m)}</b>}
                  {name(m)}
                </>
              )}
            </span>
            {black && (
              <span className={`th-kb__b${on.has(b) ? ' is-on' : ''}${hit === b ? ' is-hit' : ''}`} style={{ left: `${(i + 1) * w - w * 0.3}%`, width: `${w * 0.6}%` }}>
                {on.get(b) && <b>{on.get(b)}</b>}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** One bar in sixteenths: x struck, - held, . rest. `hit`: which struck cell sounds now. */
export function Rhythm({ cells, hit }: { cells: string; hit?: number | null }) {
  const list = cells.padEnd(16, '.').slice(0, 16).split('');
  let k = -1;
  return (
    <div className="th-rh-wrap" role="img" aria-label="一小節的節奏，分成 16 格">
      <div className="th-rh">
        {list.map((c, i) => {
          if (c === 'x') k++;
          const kind = c === 'x' ? 'a' : c === '-' ? 'h' : 'r';
          return <i key={i} className={`th-rh__${kind}${i % 4 === 0 ? ' is-beat' : ''}${c === 'x' && hit === k ? ' is-hit' : ''}`} />;
        })}
      </div>
      <div className="th-rh th-rh--n" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
    </div>
  );
}

export function ListenButton({ play, bpm, onNote, label = '聽聽看' }: { play: PlayItem[]; bpm: number; onNote: (i: number | null) => void; label?: string }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      stopPreview();
    },
    [],
  );
  return (
    <button
      className="th-listen"
      aria-label={label}
      aria-busy={busy}
      onClick={() => {
        setBusy(true);
        preview(play, bpm, (i) => {
          if (!alive.current) return;
          onNote(i);
          if (i === null) setBusy(false);
        }).catch((e: Error) => {
          setBusy(false);
          toast(e.message);
        });
      }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <path d="M8 5.5v13l11-6.5z" />
      </svg>
    </button>
  );
}

/** A 積木's card: what it sounds like, on the keys or as a rhythm. */
export function Viz({
  title,
  small,
  keys,
  rhythm,
  play,
  bpm,
  tone = 'plain',
  where,
}: {
  title?: React.ReactNode;
  small?: React.ReactNode;
  keys?: { lo: number; hi: number; marks: [number, string][] } | null;
  rhythm?: string | null;
  play?: PlayItem[] | null;
  bpm?: number | null;
  tone?: Tone;
  where?: React.ReactNode;
}) {
  const [hit, setHit] = useState<number | null>(null);
  if (!keys && !rhythm) return null;
  const struck = play ? play.map(([m]) => m) : [];
  // Which struck note sounds, counted over the notes only (rests have no cell).
  const strikeIndex = hit === null || !play ? null : play.slice(0, hit + 1).filter(([m]) => m > 0).length - 1;
  return (
    <div className="th-viz">
      <div className="th-viz__top">
        <div className="th-viz__seq">
          {title}
          {small && <small>{small}</small>}
        </div>
        {play && play.length > 0 && <ListenButton play={play} bpm={bpm ?? (rhythm ? 72 : 140)} onNote={setHit} />}
      </div>
      {keys ? <Keyboard lo={keys.lo} hi={keys.hi} marks={keys.marks} tone={tone} hit={hit === null ? null : struck[hit]} /> : <Rhythm cells={rhythm!} hit={strikeIndex} />}
      {where && <div className="th-note">{where}</div>}
    </div>
  );
}
