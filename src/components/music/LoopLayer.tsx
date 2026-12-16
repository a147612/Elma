import { memo } from 'react';
import type { MeasureBox } from '../../lib/music/anchor';

// The A–B stretch drawn on the score: a soft band behind the measures, per
// line, with A where it starts and B where it ends.

type Props = {
  boxes: MeasureBox[] | undefined;
  from: number;
  to: number;
  numberOf: (id: string) => number;
  w: number;
  h: number;
  aspect: number;
};

export const LoopLayer = memo(function LoopLayer({ boxes, from, to, numberOf, w, h, aspect }: Props) {
  if (!boxes?.length) return null;
  // Measures of the stretch on this page, merged into one band per line.
  const bands: { x1: number; x2: number; y: number; h: number; a: boolean; b: boolean }[] = [];
  for (const m of boxes) {
    const n = numberOf(m.id);
    if (n < from || n > to) continue;
    const x = m.x + (m.ox ?? 0);
    const y = m.y + (m.oy ?? 0);
    const last = bands[bands.length - 1];
    if (last && Math.abs(last.y - y) < 1 && x - last.x2 < m.sp * 2) {
      last.x2 = x + m.w;
      last.b = n === to;
    } else bands.push({ x1: x, x2: x + m.w, y, h: m.h, a: n === from, b: n === to });
  }
  if (!bands.length) return null;
  return (
    <svg className="loop-layer" viewBox={`0 0 1000 ${1000 / aspect}`} width={w} height={h} preserveAspectRatio="none" aria-hidden="true">
      {bands.map((b, i) => {
        const pad = 10;
        return (
          <g key={i}>
            <rect className="loop-layer__band" x={b.x1} y={b.y - pad} width={b.x2 - b.x1} height={b.h + pad * 2} rx={8} />
            {b.a && (
              <text className="loop-layer__label" x={b.x1 + 4} y={b.y - pad - 5}>
                A
              </text>
            )}
            {b.b && (
              <text className="loop-layer__label" x={b.x2 - 4} y={b.y - pad - 5} textAnchor="end">
                B
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});
