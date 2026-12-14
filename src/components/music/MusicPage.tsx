import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MeasureBox } from '../../lib/music/anchor';

// One engraved page (or one line, on a phone on its side): Verovio's SVG,
// plus whatever is drawn on top of it.

export const PICKABLE = 'g.note, g.rest, g.dynam, g.hairpin, g.dir, g.tempo, g.fermata, g.pedal, g.repeatMark';
export const MARKS = 'g.dynam, g.hairpin, g.dir, g.tempo, g.fermata, g.pedal, g.ending, g.verse, g.barLine, g.repeatMark';

type Props = {
  n: number;
  svg: string | undefined;
  /** Width of the page on screen; height follows the page's shape. */
  w: number;
  /** Fixed height (page layout), or undefined for a line. */
  h?: number;
  selected?: string | null;
  className?: string;
  onBoxes?: (n: number, boxes: MeasureBox[], aspect: number) => void;
  overlay?: (size: { w: number; h: number; aspect: number }) => React.ReactNode;
  label?: string;
};

function parseLine(d: string | null): { x1: number; y: number; x2: number } | null {
  if (!d) return null;
  const m = /M\s*([-\d.]+)[ ,]+([-\d.]+)\s*L\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(d);
  if (!m) return null;
  return { x1: Number(m[1]), y: Number(m[2]), x2: Number(m[3]) };
}

/** Where every measure sits on the page, in page units (page width 1000). */
export function measureBoxes(root: Element): { boxes: MeasureBox[]; aspect: number } {
  const def = root.querySelector('svg.definition-scale');
  const outer = root.querySelector('svg');
  const vb = (def?.getAttribute('viewBox') ?? '0 0 1000 1000').split(/\s+/).map(Number);
  const ovb = (outer?.getAttribute('viewBox') ?? '0 0 1000 1000').split(/\s+/).map(Number);
  const k = 1000 / (vb[2] || 1000);
  const aspect = (ovb[2] || 1) / (ovb[3] || 1);
  const boxes: MeasureBox[] = [];
  root.querySelectorAll('g.measure').forEach((m) => {
    const staves = Array.from(m.children).filter((c) => c.classList.contains('staff'));
    if (!staves.length) return;
    const lines = (st: Element) => Array.from(st.children).filter((c) => c.tagName.toLowerCase() === 'path').map((p) => parseLine(p.getAttribute('d'))).filter(Boolean) as { x1: number; y: number; x2: number }[];
    const first = lines(staves[0]);
    const last = lines(staves[staves.length - 1]);
    if (first.length < 2 || !last.length) return;
    const sp = Math.abs(first[1].y - first[0].y);
    const top = Math.min(...first.map((l) => l.y));
    const bottom = Math.max(...last.map((l) => l.y));
    const x1 = Math.min(...first.map((l) => Math.min(l.x1, l.x2)));
    const x2 = Math.max(...first.map((l) => Math.max(l.x1, l.x2)));
    boxes.push({ id: m.id, x: x1 * k, y: top * k, w: (x2 - x1) * k, h: (bottom - top) * k, sp: sp * k });
  });
  return { boxes, aspect };
}

export const MusicPage = memo(function MusicPage({ n, svg, w, h, selected, className, onBoxes, overlay, label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !svg) return;
    const { boxes, aspect: a } = measureBoxes(el);
    setAspect(a);
    onBoxes?.(n, boxes, a);
  }, [svg, n, onBoxes]);

  // Selection highlight.
  useEffect(() => {
    const el = ref.current;
    if (!el || !selected) return;
    const target = el.querySelector(`[id="${CSS.escape(selected)}"]`);
    target?.classList.add('is-selected');
    return () => target?.classList.remove('is-selected');
  }, [selected, svg]);

  const height = h ?? (aspect ? w / aspect : undefined);
  return (
    <div className={`music-page${className ? ` ${className}` : ''}`} data-page={n} style={{ width: w, height, minHeight: h ? undefined : 60 }}>
      <div ref={ref} className="music-page__svg" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />
      {!svg && <div className="sheet-page__loading">排版中…</div>}
      {svg && aspect && height && overlay?.({ w, h: height, aspect })}
      {label && <span className="sheet-page__num">{label}</span>}
    </div>
  );
});
