import type { AnnotItem } from '../types';
import { FING_ID } from './fingerView';

// Marks drawn on an engraved score are stored against a measure, not a page:
// the same score is laid out differently on a phone, a tablet, or after a
// transposition. Each item keeps the measure's id (`m`) and its coordinates
// relative to that measure's top-left staff line, in staff spaces. On screen
// they are turned back into page units (page width 1000) for the drawing layer.

/** Where a note's head sits (page units, x at its centre) and on which staff of its measure (0 = top). */
export type NotePos = { x: number; y: number; staff: number };

/**
 * A measure's place on a page, in page units. `staves` and `notes` place
 * marks that hang on a note (エルマ 建議 fingering) or on one staff.
 *
 * x, y, staves and notes leave out Verovio's page margin (the music sits in a
 * translated group). Marks drawn by hand were stored in that frame, and they
 * come back where they were drawn because the same frame is used both ways;
 * marks placed from the music itself add the margin (`ox`, `oy`) back.
 */
export type MeasureBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sp: number;
  ox?: number;
  oy?: number;
  staves?: { top: number; bottom: number }[];
  notes?: Record<string, NotePos>;
  /** Text and signs around the staves (chord names, tempo, lyrics, note names, pedal…) that fingering should not cover. */
  busy?: Rect[];
  /** Room Verovio left for the 樂理 layer (theoryView.ts), by id: chord symbols and 積木 brackets. */
  th?: Record<string, Rect>;
  /** Room Verovio kept for fingering on notes (fingerView.ts), by item id: the digit's centre and size. */
  fg?: Record<string, Kept>;
};

/** Where a digit goes in the room Verovio kept for it (page units, page margin left out like x / y). */
export type Kept = { x: number; y: number; size: number };

export type Rect = { x1: number; y1: number; x2: number; y2: number };

type Anchored = AnnotItem;

const XY_KEYS = ['x', 'y'] as const;

function mapItem(it: AnnotItem, fx: (x: number) => number, fy: (y: number) => number, fs: (s: number) => number): AnnotItem {
  const o = { ...it } as Record<string, unknown>;
  if ('pts' in it) {
    const pts = it.pts.slice();
    for (let i = 0; i < pts.length; i += 3) {
      pts[i] = fx(pts[i]);
      pts[i + 1] = fy(pts[i + 1]);
    }
    o.pts = pts;
  }
  for (const k of XY_KEYS) if (typeof o[k] === 'number') o[k] = k === 'x' ? fx(o[k] as number) : fy(o[k] as number);
  for (const k of ['w', 'h', 'size', 'width']) if (typeof o[k] === 'number') o[k] = fs(o[k] as number);
  return o as AnnotItem;
}

/** Reference point of an item, in page units: where it starts. */
function refPoint(it: AnnotItem): { x: number; y: number } {
  if ('pts' in it) return { x: it.pts[0] ?? 0, y: it.pts[1] ?? 0 };
  return { x: (it as { x: number }).x, y: (it as { y: number }).y };
}

/** Id of the extra pieces a range box shows on other lines: `${id}~${n}`. */
export const PART_SEP = '~';

function noteAnchored(items: Anchored[], byId: Map<string, MeasureBox>): Map<string, { x: number; y: number; size: number }> {
  // Fingering on notes: right hand above the staff, left hand below; the
  // fingers of a chord stack in pitch order.
  type P = { it: Anchored; b: MeasureBox; pos: NotePos; below: boolean };
  const placed: P[] = [];
  const out = new Map<string, { x: number; y: number; size: number }>();
  const r1 = (n: number) => Math.round(n * 10) / 10;
  for (const it of items) {
    if (!it.n || it.t !== 'finger') continue;
    const b = it.m ? byId.get(it.m) : undefined;
    const kept = b?.fg?.[it.id];
    if (b && kept) {
      // Verovio kept room for it (fingerView.ts): the digit goes in the middle.
      out.set(it.id, { x: r1(kept.x + (b.ox ?? 0)), y: r1(kept.y + (b.oy ?? 0)), size: r1(kept.size) });
      continue;
    }
    const raw = b?.notes?.[it.n];
    if (!b || !raw) continue;
    const pos = { ...raw, x: raw.x + (b.ox ?? 0), y: raw.y + (b.oy ?? 0) };
    const staves = b.staves?.length ?? 1;
    placed.push({ it, b, pos, below: staves > 1 && pos.staff === staves - 1 });
  }
  const groups = new Map<string, P[]>();
  for (const p of placed) {
    const key = `${p.b.id}|${p.pos.staff}|${Math.round(p.pos.x / (p.b.sp * 0.8))}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const g of groups.values()) {
    const below = g[0].below;
    // Nearest the staff first: the lowest note above, the highest below.
    g.sort((a, b) => (below ? a.pos.y - b.pos.y : b.pos.y - a.pos.y));
    const { b } = g[0];
    const ox = b.ox ?? 0;
    const oy = b.oy ?? 0;
    const st0 = b.staves?.[g[0].pos.staff] ?? { top: b.y, bottom: b.y + b.h };
    const st = { top: st0.top + oy, bottom: st0.bottom + oy };
    let edge = below ? Math.max(st.bottom, ...g.map((p) => p.pos.y + b.sp * 0.6)) : Math.min(st.top, ...g.map((p) => p.pos.y - b.sp * 0.6));
    let gap = b.sp * 0.9;
    const sizes = g.map((p) => (p.it as { size?: number }).size ?? 1.8);
    const x = g[0].pos.x;
    const r = (Math.max(...sizes) * b.sp * 0.62);
    const centres = () => {
      let d = gap;
      return sizes.map((size) => {
        const step = size * b.sp * 0.95;
        const c = d + step / 2;
        d += step;
        return below ? edge + c : edge - c;
      });
    };
    // Keep clear of chord names, lyrics and note names: first try the usual
    // place, then closer to the staff, then past them (if that is not too
    // far from the notes); otherwise sit close and cover them.
    // (Fingering in kept room counts too: these are only waiting for theirs.)
    const kept = Object.values(b.fg ?? {}).map((k) => ({ x1: k.x - k.size * 0.4, x2: k.x + k.size * 0.4, y1: k.y - k.size * 0.5, y2: k.y + k.size * 0.5 }));
    const busy = [...(b.busy ?? []), ...kept].map((o) => ({ x1: o.x1 + ox, x2: o.x2 + ox, y1: o.y1 + oy, y2: o.y2 + oy }));
    const pad = r + b.sp * 0.3;
    const hits = (ys: number[]) => {
      const lo = Math.min(...ys) - pad;
      const hi = Math.max(...ys) + pad;
      return busy.filter((o) => o.x1 < x + r && o.x2 > x - r && o.y1 < hi && o.y2 > lo);
    };
    const usual = centres();
    gap = b.sp * 0.25;
    const close = centres();
    let ys = !hits(usual).length ? usual : close;
    if (hits(close).length && ys === close) {
      let past = close;
      for (let tries = 0; tries < 6; tries++) {
        const hit = hits(past);
        if (!hit.length) break;
        edge = below ? Math.max(...hit.map((o) => o.y2)) + b.sp * 0.4 : Math.min(...hit.map((o) => o.y1)) - b.sp * 0.4;
        past = centres();
      }
      if (!hits(past).length && Math.abs(past[0] - close[0]) <= b.sp * (below ? 5 : 2)) ys = past;
    }
    g.forEach((p, k) => {
      out.set(p.it.id, { x: Math.round(p.pos.x * 10) / 10, y: Math.round(ys[k] * 10) / 10, size: Math.round(sizes[k] * b.sp * 10) / 10 });
    });
  }
  return out;
}

/** A box over measures, cut into one piece per line on this page. */
function rangeParts(it: Anchored, boxes: MeasureBox[]): { x: number; y: number; w: number; h: number }[] {
  const ids = new Set(it.ms);
  const here = boxes.filter((b) => ids.has(b.id));
  const lines: MeasureBox[][] = [];
  for (const b of here) {
    const line = lines.find((l) => Math.abs(l[0].y - b.y) < b.sp);
    if (line) line.push(b);
    else lines.push([b]);
  }
  const r = (n: number) => Math.round(n * 10) / 10;
  return lines.map((l) => {
    const sp = l[0].sp;
    const ox = l[0].ox ?? 0;
    const oy = l[0].oy ?? 0;
    const x1 = Math.min(...l.map((b) => b.x)) + ox - sp * 0.4;
    const x2 = Math.max(...l.map((b) => b.x + b.w)) + ox + sp * 0.4;
    // Room for fingering above and below the staves.
    let top = Math.min(...l.map((b) => b.y)) + oy - sp * 3;
    let bottom = Math.max(...l.map((b) => b.y + b.h)) + oy + sp * 3;
    const staff = it.st ? l[0].staves?.[it.st - 1] : undefined;
    if (staff) {
      top = staff.top + oy - sp * 1.6;
      bottom = staff.bottom + oy + sp * 1.6;
    }
    return { x: r(x1), y: r(top), w: r(x2 - x1), h: r(bottom - top) };
  });
}

/** Stored (anchored) items → page items for one laid-out page. */
export function toPage(items: AnnotItem[], boxes: MeasureBox[]): AnnotItem[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const onNotes = noteAnchored(items as Anchored[], byId);
  const out: AnnotItem[] = [];
  for (const it of items as Anchored[]) {
    const { m: _m, n: _n, ms: _ms, ...rest } = it;
    if (it.ms?.length) {
      const parts = rangeParts(it, boxes);
      parts.forEach((p, k) => {
        const first = k === 0 && !!it.m && byId.has(it.m);
        out.push({ ...rest, ...p, id: first ? it.id : `${it.id}${PART_SEP}${k}`, ...(first ? {} : { label: undefined }) } as AnnotItem);
      });
      continue;
    }
    if (it.n && it.t === 'finger') {
      const p = onNotes.get(it.id);
      if (p) {
        out.push({ ...rest, x: p.x, y: p.y, size: p.size } as AnnotItem);
        continue;
      }
      // エルマ's own have no place of their own. A digit Luke put on a note
      // whose note is gone (the music was edited) stays where he put it.
      if (it.by) continue;
    }
    const b = it.m ? byId.get(it.m) : undefined;
    if (!b) continue;
    const r = (n: number) => Math.round(n * 10) / 10;
    out.push(mapItem(rest as AnnotItem, (x) => r(b.x + x * b.sp), (y) => r(b.y + y * b.sp), (s) => r(s * b.sp)));
  }
  return out;
}

/** The measure an item belongs to: the one under its start, else the nearest on the page. */
export function boxFor(boxes: MeasureBox[], x: number, y: number): MeasureBox | null {
  let best: MeasureBox | null = null;
  let bestD = Infinity;
  for (const b of boxes) {
    const top = b.y - b.sp * 6;
    const bottom = b.y + b.h + b.sp * 6;
    const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
    const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
    const d = dx * dx + dy * dy * 4;
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

function anchorIn(it: AnnotItem, b: MeasureBox): AnnotItem {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const mapped = mapItem(it, (x) => r((x - b.x) / b.sp), (y) => r((y - b.y) / b.sp), (s) => r(s / b.sp));
  return { ...mapped, m: b.id } as AnnotItem;
}

/** Page items (after drawing) → anchored items. */
export function fromPage(items: AnnotItem[], boxes: MeasureBox[]): AnnotItem[] {
  const out: AnnotItem[] = [];
  for (const it of items) {
    const p = refPoint(it);
    const b = boxFor(boxes, p.x, p.y);
    if (b) out.push(anchorIn(it, b));
  }
  return out;
}

/**
 * The note a digit put down at (x, y) belongs to: right above the top staff
 * (the right hand) or right below the bottom one (the left hand), over a note
 * or chord. In a chord, the farther from the staff, the higher the note above
 * it and the lower below it, as the fingers stack; a note that already has a
 * finger gives way to the next. `size` is the digit's (page units).
 */
export function noteAt(boxes: MeasureBox[], x: number, y: number, size: number, taken: ReadonlySet<string> = new Set()): { box: MeasureBox; note: string } | null {
  let best: { b: MeasureBox; id: string; p: NotePos; dx: number } | null = null;
  for (const b of boxes) {
    const staves = b.staves ?? [];
    if (!staves.length || !b.notes) continue;
    const ox = b.ox ?? 0;
    const oy = b.oy ?? 0;
    const last = staves.length - 1;
    for (const [id, p] of Object.entries(b.notes)) {
      const below = staves.length > 1 && p.staff === last;
      if (!below && p.staff !== 0) continue;
      const dx = Math.abs(x - (p.x + ox));
      if (dx > b.sp * 1.1 || (best && dx >= best.dx)) continue;
      const st = staves[p.staff];
      if (below ? y <= st.bottom + oy : y >= st.top + oy) continue;
      // Not too far out (the line above or below is nearer then).
      const ny = p.y + oy;
      const dist = below ? y - Math.max(st.bottom + oy, ny) : Math.min(st.top + oy, ny) - y;
      if (dist > b.sp * 7) continue;
      best = { b, id, p, dx };
    }
  }
  if (!best) return null;
  const { b, p } = best;
  const oy = b.oy ?? 0;
  const below = (b.staves?.length ?? 1) > 1 && p.staff === (b.staves?.length ?? 1) - 1;
  // The chord: notes of that staff standing in the same place.
  const chord = Object.entries(b.notes ?? {})
    .filter(([, q]) => q.staff === p.staff && Math.abs(q.x - p.x) < b.sp * 1.2)
    .map(([id, q]) => ({ id, y: q.y + oy }))
    // From the staff outwards: lowest note first above, highest first below.
    .sort((a, c) => (below ? a.y - c.y : c.y - a.y));
  const st = b.staves![p.staff];
  const edge = below ? Math.max(st.bottom + oy, ...chord.map((c) => c.y + b.sp * 0.5)) : Math.min(st.top + oy, ...chord.map((c) => c.y - b.sp * 0.5));
  const dist = below ? y - edge : edge - y;
  if (dist < -b.sp * 0.6 || dist > b.sp * 7) return null;
  const want = Math.max(0, Math.min(chord.length - 1, Math.floor(Math.max(0, dist) / Math.max(size, b.sp * 1.4))));
  let pick = want;
  for (let d = 0; d < chord.length; d++) {
    const cands = [want - d, want + d].filter((i) => i >= 0 && i < chord.length);
    const free = cands.find((i) => !taken.has(chord[i].id));
    if (free !== undefined) {
      pick = free;
      break;
    }
  }
  return { box: b, note: chord[pick].id };
}

/**
 * Replace what one page shows inside the full anchored list: items that were
 * on this page (their measure is here) are swapped for the new ones.
 */
export function mergePage(all: AnnotItem[], boxes: MeasureBox[], nextPageItems: AnnotItem[]): AnnotItem[] {
  const known = new Set(all.map((it) => it.id));
  const fingered = new Set((all as Anchored[]).filter((it) => it.t === 'finger' && it.n && !it.del).map((it) => it.n!));
  const here = new Set(boxes.map((b) => b.id));
  const mine = (all as Anchored[]).filter((it) => it.m && here.has(it.m));
  const keep = (all as Anchored[]).filter((it) => !it.m || !here.has(it.m));
  // Items the person did not touch keep their stored form (and sync clock).
  const shown = new Map(toPage(all, boxes).map((it) => [it.id, JSON.stringify(it)]));
  const original = new Map(mine.map((it) => [it.id, it]));
  const changed: AnnotItem[] = [];
  const out: AnnotItem[] = [...keep];
  for (const it of nextPageItems) {
    const same = shown.get(it.id) === JSON.stringify(it);
    if (it.id.includes(PART_SEP)) {
      // Another line's piece of a range box: it belongs to its box, unless moved.
      if (!same) changed.push({ ...it, id: it.id.split(PART_SEP).join('-') });
      continue;
    }
    if (same && original.has(it.id)) out.push(original.get(it.id)!);
    else changed.push(it);
  }
  const placed: AnnotItem[] = [];
  for (const it of changed) {
    // A new digit right above or below a note hangs on that note: it gets the
    // room Verovio keeps, like エルマ 建議, and follows the note on any screen.
    const on = it.t === 'finger' && !it.s && !known.has(it.id) ? noteAt(boxes, it.x, it.y, it.size, fingered) : null;
    if (on) {
      fingered.add(on.note);
      placed.push({ ...anchorIn(it, on.box), n: on.note } as AnnotItem);
    } else placed.push(...fromPage([it], boxes));
  }
  return [...out, ...placed];
}

function parseLine(d: string | null): { x1: number; y: number; x2: number } | null {
  if (!d) return null;
  const m = /M\s*([-\d.]+)[ ,]+([-\d.]+)\s*L\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(d);
  if (!m) return null;
  return { x1: Number(m[1]), y: Number(m[2]), x2: Number(m[3]) };
}

/** Plain text (its box is where it looks): chord names, words like rit., lyrics and note names. */
const BUSY = 'g.harm, g.dir, g.reh, g.verse';

/** An element's box in its group's units, where the browser lays the page out (not in tests or detached copies). */
function bboxOf(el: Element): DOMRect | null {
  const g = el as SVGGraphicsElement;
  if (typeof g.getBBox !== 'function') return null;
  try {
    const r = g.getBBox();
    return r.width || r.height ? r : null;
  } catch {
    return null;
  }
}

/**
 * The digit's place in a <fing> Verovio drew (fingerView.ts), read from the
 * text itself rather than measured, so it is the same in the browser and in a
 * detached copy (export): x is the text's centre, y its baseline.
 */
function keptOf(el: Element, k: number): Kept | null {
  const t = el.querySelector('text');
  const x = Number(t?.getAttribute('x'));
  const y = Number(t?.getAttribute('y'));
  const sized = Array.from(el.querySelectorAll('[font-size]'))
    .map((e) => parseFloat(e.getAttribute('font-size') ?? ''))
    .filter((v) => v > 0);
  const fs = sized.length ? sized[sized.length - 1] : 0;
  if (!t || !Number.isFinite(x) || !Number.isFinite(y) || !fs) return null;
  // Verovio keeps the font's full height (ascent and descent) for the text.
  return { x: x * k, y: (y - fs * FING_MID) * k, size: fs * FING_SIZE * k };
}

/** Middle of a digit above its baseline, in font sizes (the room Verovio keeps for it). */
const FING_MID = 0.34;
/** A digit fills the height Verovio keeps for it: about one font size. */
const FING_SIZE = 1.04;

function translateOf(use: Element | null): { x: number; y: number } | null {
  if (!use) return null;
  const t = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(use.getAttribute('transform') ?? '');
  if (t) return { x: Number(t[1]), y: Number(t[2]) };
  const x = use.getAttribute('x');
  const y = use.getAttribute('y');
  return x !== null && y !== null ? { x: Number(x), y: Number(y) } : null;
}

/** Where every measure sits on the page, in page units (page width 1000). */
export function measureBoxes(root: Element): { boxes: MeasureBox[]; aspect: number } {
  const def = root.querySelector('svg.definition-scale');
  const outer = root.querySelector('svg');
  const vb = (def?.getAttribute('viewBox') ?? '0 0 1000 1000').split(/\s+/).map(Number);
  const ovb = (outer?.getAttribute('viewBox') ?? '0 0 1000 1000').split(/\s+/).map(Number);
  const k = 1000 / (vb[2] || 1000);
  const aspect = (ovb[2] || 1) / (ovb[3] || 1);
  const margin = translateOf(root.querySelector('g.page-margin')) ?? { x: 0, y: 0 };
  const ox = margin.x * k;
  const oy = margin.y * k;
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
    const staffBounds: { top: number; bottom: number }[] = [];
    const notes: Record<string, NotePos> = {};
    const busy: Rect[] = [];
    m.querySelectorAll(BUSY).forEach((el) => {
      const r = bboxOf(el);
      // Music-font glyphs report boxes far taller than they look: skip those.
      if (r && r.height < sp * 4) busy.push({ x1: r.x * k, y1: r.y * k, x2: (r.x + r.width) * k, y2: (r.y + r.height) * k });
    });
    const th: Record<string, Rect> = {};
    m.querySelectorAll('g.elma-chord, g.elma-th-br').forEach((el) => {
      const r = bboxOf(el);
      if (r && el.id) th[el.id] = { x1: r.x * k, y1: r.y * k, x2: (r.x + r.width) * k, y2: (r.y + r.height) * k };
    });
    const fg: Record<string, Kept> = {};
    m.querySelectorAll('g.elma-fing').forEach((el) => {
      const kept = el.id.startsWith(FING_ID) ? keptOf(el, k) : null;
      if (kept) fg[el.id.slice(FING_ID.length)] = kept;
    });
    staves.forEach((st, si) => {
      const ls = lines(st);
      const t = ls.length ? Math.min(...ls.map((l) => l.y)) : top;
      const b = ls.length ? Math.max(...ls.map((l) => l.y)) : bottom;
      staffBounds.push({ top: t * k, bottom: b * k });
      st.querySelectorAll('g.note').forEach((n) => {
        const p = translateOf(n.querySelector('g.notehead use, use'));
        if (n.id && p) notes[n.id] = { x: (p.x + sp * 0.59) * k, y: p.y * k, staff: si };
      });
    });
    boxes.push({ id: m.id, x: x1 * k, y: top * k, w: (x2 - x1) * k, h: (bottom - top) * k, sp: sp * k, ox, oy, staves: staffBounds, notes, busy, ...(Object.keys(th).length ? { th } : {}), ...(Object.keys(fg).length ? { fg } : {}) });
  });
  return { boxes, aspect };
}
