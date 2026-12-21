import { useEffect, useRef, useState } from 'react';
import { preview, stopPreview } from '../../lib/music/player';
import { spotBars, spotsFrom, type BlockView } from '../../lib/theory';
import type { MasteryStatus, SongBlock } from '../../lib/types';
import { toast } from '../Toast';
import { IconChev, IconPlay } from './Parts';

// 為什麼用在這裡: what the 積木 does (one line), why this song uses it here,
// the places worth seeing, two ways to hear side by side, and the principle.
// The why is エルマ's reading of the music, and says so.

/** 「慢慢往下沉，可以一直繞。」 — a full stop unless it already ends in one. */
export function lead(s: string): string {
  return /[。！？.!?]$/.test(s) ? s : `${s}。`;
}

export function WhyBody({ b, fromBar, onBar }: { b: BlockView; fromBar?: number | null; onBar: (bar: number) => void }) {
  const blk = b.block;
  // 原理 is open while the 積木 is new to Luke, folded once he marked it 練過 or 熟了
  // (a tap on it counts until his status changes).
  const [open, setOpen] = useState<{ status: MasteryStatus; open: boolean } | null>(null);
  const princOpen = open?.status === b.status ? open.open : b.status === 'new';
  const spots = spotsFrom(blk.spots, fromBar);
  return (
    <div className="th-why">
      {b.effect && <p className="th-why__lead">{lead(b.effect)}</p>}
      {blk.why && <p>{blk.why}</p>}
      {spots.length > 0 && (
        <ul className="th-spots">
          {spots.map(({ spot, hit }) => (
            <li key={`${spot.from}-${spot.to ?? ''}`}>
              <button className={`th-spot${hit ? ' is-from' : ''}`} onClick={() => onBar(spot.from)} aria-label={`看第 ${spotBars(spot)} 小節：${spot.text}`}>
                <span className="th-spot__bar garamond">{spotBars(spot)}</span>
                <span>{spot.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {blk.alt && <Compare alt={blk.alt} />}
      {b.principle && (
        <div className="th-princ">
          <button aria-expanded={princOpen} onClick={() => setOpen({ status: b.status, open: !princOpen })}>
            <span>原理：耳朵為什麼會這樣聽</span>
            <IconChev />
          </button>
          {princOpen && <p>{b.principle}</p>}
        </div>
      )}
    </div>
  );
}

/** 比一比: two ways, each played with its chords, to hear the difference. */
export function Compare({ alt }: { alt: NonNullable<SongBlock['alt']> }) {
  const [on, setOn] = useState<'a' | 'b' | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopPreview();
    };
  }, []);
  const play = (k: 'a' | 'b') => {
    setOn(k);
    preview(alt[k].play, alt.bpm ?? 120, (i) => {
      if (i === null && alive.current) setOn((cur) => (cur === k ? null : cur));
    }).catch((e: Error) => {
      if (alive.current) setOn(null);
      toast(e.message);
    });
  };
  return (
    <div className="th-cmp">
      <span className="th-cmp__h">比一比，按了聽</span>
      <div className="th-cmp__row">
        {(['a', 'b'] as const).map((k) => (
          <button key={k} className="th-cmp__b" aria-pressed={on === k} onClick={() => play(k)}>
            <span>
              <IconPlay size={12} />
              {alt[k].label}
              {k === 'b' && alt.hypothetical && <em className="th-cmp__tag">假設</em>}
            </span>
            {alt[k].note && <small>{alt[k].note}</small>}
          </button>
        ))}
      </div>
      <p>{alt.text}</p>
    </div>
  );
}

/** The fixed line under a reading: エルマ's, from the music, not the composer's. */
export function Interp({ lyrics, className = '' }: { lyrics?: boolean; className?: string }) {
  return <p className={`th-interp ${className}`.trim()}>「為什麼」是 エルマ 的解讀。小節{lyrics ? '和歌詞' : ''}都對得到譜，原因是聽出來的，不是作曲的人說的。</p>;
}
