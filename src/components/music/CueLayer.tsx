import { memo } from 'react';
import type { MeasureBox } from '../../lib/music/anchor';

// Where ▶ will start: a small flag on a pole, standing just before the first
// note of the measure (after the clef and key on the first measure of a line).
// Shown while paused, or after picking a measure by holding it.

type Props = {
  boxes: MeasureBox[] | undefined;
  id: string;
  w: number;
  h: number;
  aspect: number;
};

export const CueLayer = memo(function CueLayer({ boxes, id, w, h, aspect }: Props) {
  const b = boxes?.find((m) => m.id === id);
  if (!b) return null;
  const ox = b.ox ?? 0;
  const oy = b.oy ?? 0;
  const sp = b.sp;
  const left = b.x + ox;
  const top = b.y + oy;
  const heads = Object.values(b.notes ?? {}).map((n) => n.x + ox);
  // Just left of the first notehead (and its accidental), never past the middle of the measure.
  const first = heads.length ? Math.min(...heads) : left + sp * 1.6;
  const x = Math.max(left + sp * 0.5, Math.min(first - sp * 1.25, left + b.w * 0.5));
  const y1 = top - sp * 2.4;
  const y2 = top + b.h + sp * 1.1;
  const f = sp * 1.5; // flag size
  return (
    <svg className="cue-layer" viewBox={`0 0 1000 ${1000 / aspect}`} width={w} height={h} preserveAspectRatio="none" aria-hidden="true">
      <g className="cue-layer__mark" key={id}>
        <line className="cue-layer__pole" x1={x} y1={y1} x2={x} y2={y2} />
        <path className="cue-layer__flag" d={`M${x} ${y1} L${x + f * 1.05} ${y1 + f / 2} L${x} ${y1 + f} Z`} />
      </g>
    </svg>
  );
});
