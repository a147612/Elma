import { memo } from 'react';
import { FONT_GARAMOND, FONT_SANS } from '../../lib/annot/draw';
import type { MeasureBox } from '../../lib/music/anchor';
import { circled, transposeChord } from '../../lib/music/theory';
import { BRACKET_ID, bracketBlocks, CHORD_ID } from '../../lib/music/theoryView';
import type { BlockView } from '../../lib/theory';
import type { Analysis } from '../../lib/types';

// The 樂理 layer drawn over an engraved page, where Verovio left room for it
// (theoryView.ts): chord numbers and names above the music, 積木 brackets
// under the left hand, dashed boxes around right-hand 積木. Tapping one opens
// its 積木; with one picked, the others step back.

type Props = {
  boxes: MeasureBox[] | undefined;
  analysis: Analysis;
  blocks: BlockView[];
  numberOf: (id: string) => number;
  /** Transposed by this many semitones, spelled with flats or sharps. */
  semis: number;
  flats: boolean;
  sel: string | null;
  /** Right-hand boxes too (not in the one-line view on a phone on its side). */
  rightHand: boolean;
  w: number;
  h: number;
  aspect: number;
};

// Text widths for fitting the chord names into the room Verovio left.
let measureCtx: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, size: number, family: string): number {
  if (measureCtx === undefined) measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!measureCtx) return text.length * size * 0.55;
  measureCtx.font = `500 100px ${family}`;
  return (measureCtx.measureText(text).width / 100) * size;
}

type Span = { concept: string; first: number; last: number; x1: number; x2: number; y: number; sp: number; top: number; bottom: number };

/** Measures of one 積木 next to each other on one line become one bracket (or box). */
function spans(items: Omit<Span, 'last' | 'first'>[], bars: number[]): Span[] {
  const out: Span[] = [];
  items.forEach((it, k) => {
    const bar = bars[k];
    const last = out[out.length - 1];
    if (last && last.concept === it.concept && bar === last.last + 1 && Math.abs(last.y - it.y) < it.sp) {
      last.last = bar;
      last.x2 = it.x2;
      last.top = Math.min(last.top, it.top);
      last.bottom = Math.max(last.bottom, it.bottom);
    } else out.push({ ...it, first: bar, last: bar });
  });
  return out;
}

export const TheoryLayer = memo(function TheoryLayer({ boxes, analysis, blocks, numberOf, semis, flats, sel, rightHand, w, h, aspect }: Props) {
  if (!boxes?.length) return null;
  const byConcept = new Map<string, BlockView>();
  for (const b of blocks) if (!byConcept.has(b.id)) byConcept.set(b.id, b);
  const under = bracketBlocks(analysis);
  const dim = (id: string | null | undefined) => (sel && id !== sel ? 0.28 : 1);
  const known = (id: string) => (byConcept.get(id)?.status ?? 'new') !== 'new';

  const chords: React.ReactNode[] = [];
  const brItems: Omit<Span, 'last' | 'first'>[] = [];
  const brBars: number[] = [];
  const rhItems: Omit<Span, 'last' | 'first'>[] = [];
  const rhBars: number[] = [];
  const rhOf = new Map<number, string>();
  if (rightHand) for (const b of blocks) if (b.block.hand === 'right') for (const bar of b.block.bars) if (!rhOf.has(bar)) rhOf.set(bar, b.id);

  for (const m of boxes) {
    const ox = m.ox ?? 0;
    const oy = m.oy ?? 0;
    const bar = numberOf(m.id);
    for (const [id, r] of Object.entries(m.th ?? {})) {
      if (id.startsWith(CHORD_ID)) {
        const c = analysis.chords[Number(id.slice(CHORD_ID.length))];
        if (!c) continue;
        // One size for every chord on the page; smaller if the room is tight.
        const name = transposeChord(c.name, semis, flats);
        let f = m.sp * 1.75;
        const width = (k: number) => {
          const d = f * k * 1.02;
          const pw = Math.max(d, textWidth(c.deg, f * k * 0.82, FONT_GARAMOND) + d * 0.5);
          return { d, pw, all: pw + d * 0.18 + textWidth(name, f * k, FONT_GARAMOND) };
        };
        let w0 = width(1);
        const room = r.x2 - r.x1 + m.sp * 0.8;
        if (w0.all > room) {
          f *= Math.max(0.72, room / w0.all);
          w0 = width(1);
        }
        const { d, pw } = w0;
        const x = (r.x1 + r.x2) / 2 - Math.min(w0.all, room) / 2 + ox;
        const yc = (r.y1 + r.y2) / 2 + oy;
        const hgt = d * 1.3;
        chords.push(
          <g key={id} className="th-ch" opacity={dim(c.block)} {...(c.block ? { 'data-th': c.block, role: 'button', 'aria-label': `${c.deg} ${name}` } : {})}>
            <rect x={x - d * 0.2} y={yc - hgt / 2} width={w0.all + d * 0.4} height={hgt} fill="transparent" />
            <rect className="th-ch__pill" x={x} y={yc - d / 2} width={pw} height={d} rx={d / 2} />
            <text className="th-ch__deg" x={x + pw / 2} y={yc} fontSize={f * 0.82} fontFamily={FONT_GARAMOND} textAnchor="middle" dominantBaseline="central">
              {c.deg}
            </text>
            <text className="th-ch__name" x={x + pw + d * 0.18} y={yc} fontSize={f} fontFamily={FONT_GARAMOND} dominantBaseline="central">
              {name}
            </text>
          </g>,
        );
      } else if (id.startsWith(BRACKET_ID)) {
        const concept = under.get(bar);
        if (!concept) continue;
        // The top of the room: the line's middle less half a bracket.
        brItems.push({ concept, x1: m.x + ox, x2: m.x + m.w + ox, y: (r.y1 + r.y2) / 2 + oy - m.sp * 1.2, sp: m.sp, top: 0, bottom: 0 });
        brBars.push(bar);
      }
    }
    const rh = rhOf.get(bar);
    const st = m.staves?.[0];
    if (rh && st) {
      rhItems.push({ concept: rh, x1: m.x + ox, x2: m.x + m.w + ox, y: m.y + oy, sp: m.sp, top: st.top + oy, bottom: st.bottom + oy });
      rhBars.push(bar);
    }
  }

  const brackets = spans(brItems, brBars).map((s) => {
    const b = byConcept.get(s.concept);
    const pad = s.sp * 0.7;
    const x1 = s.x1 + pad;
    const x2 = s.x2 - pad;
    const y = s.y;
    const hb = s.sp * 1.8;
    const f = s.sp * 1.5;
    const label = b ? `${circled(b.n)} ${b.name}` : '';
    // Too narrow for the name: the number alone.
    const text = textWidth(label, f, FONT_SANS) + f * 1.5 < x2 - x1 ? label : b ? circled(b.n) : '';
    const tw = textWidth(text, f, FONT_SANS) + f * 0.7;
    const mid = (x1 + x2) / 2;
    const rr = s.sp * 0.5;
    return (
      <g key={`b${s.first}`} className={`th-br${known(s.concept) ? ' th-br--known' : ''}${sel === s.concept ? ' is-sel' : ''}`} opacity={dim(s.concept)} data-th={s.concept} role="button" aria-label={b ? `積木 ${b.n} ${b.name}` : undefined}>
        <path className="th-hit" d={`M${x1} ${y} V${y + hb} H${x2} V${y}`} />
        <path className="th-br__line" d={`M${x1} ${y} V${y + hb - rr} Q${x1} ${y + hb} ${x1 + rr} ${y + hb} H${x2 - rr} Q${x2} ${y + hb} ${x2} ${y + hb - rr} V${y}`} strokeWidth={sel === s.concept ? s.sp * 0.32 : s.sp * 0.2} />
        {text && (
          <>
            <rect className="th-br__bg" x={mid - tw / 2} y={y + hb - f * 0.62} width={tw} height={f * 1.24} rx={f * 0.3} />
            <text className="th-br__label" x={mid} y={y + hb} fontSize={f} fontFamily={FONT_SANS} textAnchor="middle" dominantBaseline="central">
              {text}
            </text>
          </>
        )}
      </g>
    );
  });

  const boxesRH = spans(rhItems, rhBars).map((s) => {
    const b = byConcept.get(s.concept);
    const x = s.x1 + s.sp * 0.3;
    const y = s.top - s.sp * 0.9;
    const bw = s.x2 - s.x1 - s.sp * 0.6;
    const bh = s.bottom - s.top + s.sp * 3.1;
    const f = s.sp * 1.25;
    const label = b ? `${circled(b.n)} ${b.name}` : '';
    return (
      <g key={`r${s.first}`} className={`th-box${sel === s.concept ? ' is-sel' : ''}`} opacity={dim(s.concept)} data-th={s.concept} role="button" aria-label={b ? `積木 ${b.n} ${b.name}` : undefined}>
        <rect className="th-box__fill" x={x} y={y} width={bw} height={bh} rx={s.sp * 0.7} />
        <rect className="th-hit" x={x} y={y} width={bw} height={bh} rx={s.sp * 0.7} fill="none" />
        <rect className="th-box__line" x={x} y={y} width={bw} height={bh} rx={s.sp * 0.7} fill="none" strokeWidth={s.sp * 0.2} strokeDasharray={`${s.sp * 0.6} ${s.sp * 0.45}`} />
        {label && (
          <>
            <rect className="th-box__bg" x={x + s.sp * 0.4} y={y - f * 0.62} width={textWidth(label, f, FONT_SANS) + s.sp * 0.4} height={f * 1.24} rx={f * 0.3} />
            <text className="th-box__label" x={x + s.sp * 0.6} y={y} fontSize={f} fontFamily={FONT_SANS} dominantBaseline="central">
              {label}
            </text>
          </>
        )}
      </g>
    );
  });

  return (
    <svg className="th-layer" viewBox={`0 0 1000 ${1000 / aspect}`} width={w} height={h} preserveAspectRatio="none" aria-label="樂理">
      {boxesRH}
      {brackets}
      {chords}
    </svg>
  );
});
