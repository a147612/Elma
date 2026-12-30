import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { measureBoxes, type MeasureBox } from '../../lib/music/anchor';
import { reduced } from '../../lib/motion';
import { StaffSkeleton } from '../viewer/Skeleton';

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
  /** A line no taller than this: one that would be is drawn narrower. */
  maxH?: number;
  selected?: string | null;
  className?: string;
  onBoxes?: (n: number, boxes: MeasureBox[], aspect: number) => void;
  overlay?: (size: { w: number; h: number; aspect: number }) => React.ReactNode;
  label?: string;
};

export const MusicPage = memo(function MusicPage({ n, svg, w: full, h, maxH, selected, className, onBoxes, overlay, label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const hadSvg = useRef(!!svg);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !svg) return;
    const { boxes, aspect: a } = measureBoxes(el);
    setAspect(a);
    onBoxes?.(n, boxes, a);
    // The notes arrive on the blank staves: fade them in, the first time only (a
    // page laid out again for a new key or size just changes).
    if (!hadSvg.current) {
      hadSvg.current = true;
      if (!reduced()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    }
  }, [svg, n, onBoxes]);

  // Selection highlight.
  useEffect(() => {
    const el = ref.current;
    if (!el || !selected) return;
    const target = el.querySelector(`[id="${CSS.escape(selected)}"]`);
    target?.classList.add('is-selected');
    return () => target?.classList.remove('is-selected');
  }, [selected, svg]);

  const w = !h && maxH && aspect && full / aspect > maxH ? Math.round(maxH * aspect) : full;
  const height = h ?? (aspect ? w / aspect : undefined);
  return (
    <div className={`music-page${className ? ` ${className}` : ''}`} data-page={n} style={{ width: w, height, minHeight: h ? undefined : 60 }}>
      <div ref={ref} className="music-page__svg" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />
      {!svg && (
        <div className="sheet-page__loading">
          {h ? <StaffSkeleton systems={h > 520 ? 7 : 6} /> : <span className="sub">排版中…</span>}
        </div>
      )}
      {svg && aspect && height && overlay?.({ w, h: height, aspect })}
      {label && <span className="sheet-page__num">{label}</span>}
    </div>
  );
});
