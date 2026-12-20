import { fit } from './pages';

// While a page is being engraved or opened: a sheet of paper with empty staves, not
// a line of text. The notes fade in on top once they are ready.

/** Empty grand staves filling their box (an SVG that stretches with it). */
export function StaffSkeleton({ systems = 6 }: { systems?: number }) {
  const W = 300;
  const top = 34;
  const H = 424;
  const gap = (H - top - 26) / systems;
  const lines: string[] = [];
  for (let s = 0; s < systems; s++) {
    const y0 = top + s * gap;
    for (const off of [0, 26]) for (let i = 0; i < 5; i++) lines.push(`M18 ${(y0 + off + i * 3.6).toFixed(1)}H${W - 14}`);
    lines.push(`M18 ${y0}V${(y0 + 26 + 14.4).toFixed(1)}`);
  }
  return (
    <svg className="skeleton__staves" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={lines.join('')} />
    </svg>
  );
}

/** A blank page of the size the real one will have, inside a box of w × h (two for a spread). */
export function PaperSkeleton({ w, h, aspect = 0.7071, spread, className, label }: { w: number; h: number; aspect?: number; spread?: boolean; className?: string; label?: string }) {
  const boxW = spread ? (w - 16) / 2 : w;
  const size = fit(Math.max(1, boxW), Math.max(1, h), aspect);
  const page = (cls?: string) => (
    <div className={`skeleton${cls ? ` ${cls}` : ''}`} style={{ width: size.w, height: size.h }}>
      <StaffSkeleton systems={size.h > 520 ? 7 : 6} />
      {label && <span className="skeleton__label">{label}</span>}
    </div>
  );
  return spread ? (
    <>
      {page(className)}
      {page()}
    </>
  ) : (
    page(className)
  );
}
