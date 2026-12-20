import { useState } from 'react';
import { BEAT_NOTE_GLYPH } from '../../lib/metronome/meter';
import type { Score } from '../../lib/types';
import { IconClose, IconPlay, IconSettings, IconStop } from '../Icons';
import { Sheet } from '../Sheet';
import { BeatDots, HoldButton, MetronomeControls } from './MetronomeControls';
import { useMetro } from './useMetro';
import { Roll } from '../Roll';

/** The in-score metronome: a small floating bar over the score. */
export function MetronomePill({ score, onClose, style }: { score: Score; onClose: () => void; style?: React.CSSProperties }) {
  const m = useMetro('score', score);
  const [full, setFull] = useState(false);
  return (
    <div className="metro-pill" role="group" aria-label="琴譜節拍器" style={style}>
      <button className="metro-pill__play" aria-label={m.active ? '停止節拍器' : '開始節拍器'} aria-pressed={m.active} onClick={m.toggle}>
        {m.active ? <IconStop size={16} /> : <IconPlay size={16} />}
      </button>
      <BeatDots cfg={m.cfg} active={m.active} small />
      <HoldButton className="metro-pill__step" label="減慢 5%" onStep={() => m.setPct(m.pct - 5)}>
        −
      </HoldButton>
      <button className="metro-pill__tempo" onClick={() => setFull(true)} aria-label="節拍器設定">
        <span className="garamond">
          {BEAT_NOTE_GLYPH[m.cfg.note]} <Roll value={m.bpm} />
        </span>
        <span>{m.hasTempo ? `${m.pct}%` : '未設定速度'}</span>
      </button>
      <HoldButton className="metro-pill__step" label="加快 5%" onStep={() => m.setPct(m.pct + 5)}>
        +
      </HoldButton>
      <button className="icon-btn metro-pill__more" aria-label="節拍器設定" onClick={() => setFull(true)}>
        <IconSettings size={18} />
      </button>
      <button className="icon-btn metro-pill__more" aria-label="收起節拍器" onClick={onClose}>
        <IconClose size={18} />
      </button>
      {full && (
        <Sheet title={`節拍器 · ${score.title}`} onClose={() => setFull(false)}>
          <MetronomeControls mode="score" score={score} />
        </Sheet>
      )}
    </div>
  );
}
