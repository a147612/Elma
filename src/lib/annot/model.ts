import { getStroke } from 'perfect-freehand';
import type { NoteNames } from '../settings';
import type { AnnotItem, AnnotLayer, InkColor, StrokeItem } from '../types';

// Pure helpers for annotations: merging, diffing, labels, colours and
// geometry. Everything here is unit tested and has no DOM or database access.

/** Page width in page units. Height is PAGE_W / aspect. */
export const PAGE_W = 1000;

export const LAYERS: AnnotLayer[] = ['fingering', 'names', 'highlight', 'pen', 'cover'];

export const LAYER_LABEL: Record<AnnotLayer, string> = {
  fingering: '指法',
  names: '音名',
  highlight: '重點',
  pen: '手寫',
  cover: '修正帶',
  suggest: 'エルマ 建議',
};

export function layerOf(item: AnnotItem): AnnotLayer {
  // Suggestions from Claude stay in their own layer until Luke accepts them.
  if (item.s) return 'suggest';
  switch (item.t) {
    case 'finger':
      return 'fingering';
    case 'name':
      return 'names';
    case 'box':
      return 'highlight';
    case 'stroke':
      return item.layer;
    case 'text':
      return 'pen';
    case 'cover':
      return 'cover';
  }
}

export function liveItems(items: AnnotItem[]): AnnotItem[] {
  return items.filter((i) => !i.del);
}

// ---- merge & diff ---------------------------------------------------------------

/** Which of two versions of the same item to keep: newer clock wins; on a tie a deletion wins. */
function newer(a: AnnotItem, b: AnnotItem): AnnotItem {
  if (a.u !== b.u) return a.u > b.u ? a : b;
  if (!!a.del !== !!b.del) return a.del ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

/** Union of two item lists by id, keeping the newer version of each. Order follows `a`, then new ones from `b`. */
export function mergeItems(a: AnnotItem[], b: AnnotItem[]): AnnotItem[] {
  const byId = new Map<string, AnnotItem>();
  for (const i of a) byId.set(i.id, byId.has(i.id) ? newer(byId.get(i.id)!, i) : i);
  for (const i of b) byId.set(i.id, byId.has(i.id) ? newer(byId.get(i.id)!, i) : i);
  return [...byId.values()];
}

export function sameItems(a: AnnotItem[], b: AnnotItem[]): boolean {
  if (a.length !== b.length) return false;
  const m = new Map(a.map((i) => [i.id, i]));
  for (const i of b) {
    const j = m.get(i.id);
    if (!j || j.u !== i.u || !!j.del !== !!i.del) return false;
  }
  return true;
}

function content(i: AnnotItem): string {
  const { u: _u, del: _d, ...rest } = i;
  return JSON.stringify(rest);
}

function tombstone(i: AnnotItem, now: number): AnnotItem {
  const t = { ...i, u: now, del: 1 as const };
  if (t.t === 'stroke') t.pts = [];
  if (t.t === 'text') t.text = '';
  if (t.t === 'box') delete t.label;
  return t;
}

/** Tombstones older than this are dropped; every device has synced by then. */
const TOMBSTONE_TTL = 1000 * 60 * 60 * 24 * 60;

/**
 * Turn "the page should now show exactly these items" into a new stored list:
 * unchanged items keep their clock, changed and new ones get `now`, and items
 * that disappeared become tombstones.
 */
export function diffItems(current: AnnotItem[], nextLive: AnnotItem[], now: number): AnnotItem[] {
  const cur = new Map(current.map((i) => [i.id, i]));
  const out: AnnotItem[] = [];
  const seen = new Set<string>();
  for (const n of nextLive) {
    seen.add(n.id);
    const c = cur.get(n.id);
    if (c && !c.del && content(c) === content({ ...n, u: 0 })) out.push(c);
    else {
      const { del: _d, ...rest } = n;
      out.push({ ...rest, u: now } as AnnotItem);
    }
  }
  for (const c of current) {
    if (seen.has(c.id)) continue;
    if (c.del) {
      if (now - c.u < TOMBSTONE_TTL) out.push(c);
    } else out.push(tombstone(c, now));
  }
  return out;
}

// ---- note names -----------------------------------------------------------------

const NAMES: Record<Exclude<NoteNames, 'off'>, string[]> = {
  ja: ['ド', 'レ', 'ミ', 'ファ', 'ソ', 'ラ', 'シ'],
  solfege: ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'],
  letter: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
};

export function noteName(step: number, alt: number, style: NoteNames): string {
  const names = NAMES[style === 'off' ? 'ja' : style];
  const base = names[((step % 7) + 7) % 7];
  return base + (alt > 0 ? '♯' : alt < 0 ? '♭' : '');
}

export function noteNamesOf(style: NoteNames): string[] {
  return NAMES[style === 'off' ? 'ja' : style];
}

// ---- colours --------------------------------------------------------------------

export type Palette = Record<InkColor, string> & { fing: string; name: string; hl: string; hlLabel: string; select: string };

/** Light paper; also used for export so printed pages look like paper. */
export const PAPER_PALETTE: Palette = {
  warm: '#A3532F',
  blue: '#2F5DA8',
  yellow: '#E2B94A',
  ink: '#28262E',
  green: '#3E7D4F',
  fing: '#2F5DA8',
  name: '#6A6459',
  hl: 'rgba(236, 199, 96, 0.38)',
  hlLabel: '#A3532F',
  select: '#2E4677',
};

export const NIGHT_PALETTE: Palette = {
  warm: '#EFA57C',
  blue: '#9DBBF0',
  yellow: '#E2B94A',
  ink: '#ECE5D5',
  green: '#8FC79D',
  fing: '#9DBBF0',
  name: '#A0A9BF',
  hl: 'rgba(227, 194, 122, 0.24)',
  hlLabel: '#EFA57C',
  select: '#E3C27A',
};

export const INK_COLORS: InkColor[] = ['warm', 'blue', 'yellow', 'ink', 'green'];

export const INK_LABEL: Record<InkColor, string> = {
  warm: '赤陶',
  blue: '藍',
  yellow: '黃',
  ink: '墨',
  green: '綠',
};

/** Highlighter strokes are translucent on top of the score. */
export function highlighterAlpha(color: InkColor): number {
  return color === 'yellow' ? 0.45 : 0.3;
}

// ---- strokes ----------------------------------------------------------------------

export function strokePoints(item: StrokeItem): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i + 2 < item.pts.length; i += 3) out.push([item.pts[i], item.pts[i + 1], item.pts[i + 2]]);
  return out;
}

// Outlines are cached by id + clock: a stroke never changes without a new clock.
const outlineCache = new Map<string, string>();

/** Pen strokes: a filled outline whose width follows pencil pressure. */
export function penOutline(item: StrokeItem, live = false): string {
  const key = item.u ? `${item.id}:${item.u}` : '';
  const hit = live || !key ? undefined : outlineCache.get(key);
  if (hit) return hit;
  const pts = strokePoints(item);
  const pressured = pts.some((p) => p[2] !== 0.5);
  const outline = getStroke(pts, {
    size: item.width * 1.6,
    thinning: pressured ? 0.6 : 0.35,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure: !pressured,
    last: !live,
  });
  const d = polygonPath(outline);
  if (!live && key) {
    if (outlineCache.size > 4000) outlineCache.delete(outlineCache.keys().next().value!);
    outlineCache.set(key, d);
  }
  return d;
}

function polygonPath(pts: number[][]): string {
  if (!pts.length) return '';
  const r = (n: number) => Math.round(n * 10) / 10;
  let d = `M${r(pts[0][0])} ${r(pts[0][1])}`;
  // Quadratic curves through midpoints keep the outline smooth.
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    d += `Q${r(x0)} ${r(y0)} ${r((x0 + x1) / 2)} ${r((y0 + y1) / 2)}`;
  }
  return d + 'Z';
}

/** Highlighter strokes: a plain centre line drawn with a wide, round pen. */
export function centerLine(item: StrokeItem): string {
  const pts = strokePoints(item);
  if (!pts.length) return '';
  const r = (n: number) => Math.round(n * 10) / 10;
  if (pts.length === 1) return `M${r(pts[0][0])} ${r(pts[0][1])}l0.01 0`;
  return pts.map((p, i) => `${i ? 'L' : 'M'}${r(p[0])} ${r(p[1])}`).join('');
}

/** Round to one decimal so stored points stay small. */
export function q(n: number): number {
  return Math.round(n * 10) / 10;
}

// ---- geometry -------------------------------------------------------------------

export type Rect = { x: number; y: number; w: number; h: number };

/** Rough box a label of `size` units takes, centred on (x, y). */
function labelBox(x: number, y: number, size: number, chars: number): Rect {
  const w = Math.max(size * 0.7, size * 0.62 * chars);
  return { x: x - w / 2, y: y - size * 0.6, w, h: size * 1.2 };
}

export function textLines(text: string): string[] {
  return text.split('\n');
}

function textWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += /[\u0000-ÿ]/.test(ch) ? size * 0.55 : size;
  return w;
}

export function itemBBox(item: AnnotItem): Rect {
  switch (item.t) {
    case 'finger':
      return labelBox(item.x, item.y, item.size, item.text.length);
    case 'name':
      return labelBox(item.x, item.y, item.size, 2);
    case 'box':
    case 'cover':
      return { x: item.x, y: item.y, w: item.w, h: item.h };
    case 'text': {
      const lines = textLines(item.text);
      const w = Math.max(item.size, ...lines.map((l) => textWidth(l, item.size)));
      return { x: item.x, y: item.y, w, h: item.size * 1.3 * lines.length };
    }
    case 'stroke': {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i + 2 < item.pts.length; i += 3) {
        x0 = Math.min(x0, item.pts[i]);
        x1 = Math.max(x1, item.pts[i]);
        y0 = Math.min(y0, item.pts[i + 1]);
        y1 = Math.max(y1, item.pts[i + 1]);
      }
      const pad = item.width / 2;
      return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
    }
  }
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function inRect(r: Rect, x: number, y: number, pad = 0): boolean {
  return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
}

/** Is (x, y) on the item, within `r` units? */
export function hitTest(item: AnnotItem, x: number, y: number, r: number): boolean {
  if (item.t === 'stroke') {
    const b = itemBBox(item);
    if (!inRect(b, x, y, r)) return false;
    const reach = r + item.width / 2;
    const p = item.pts;
    if (p.length === 3) return Math.hypot(p[0] - x, p[1] - y) <= reach;
    for (let i = 3; i + 2 < p.length; i += 3) {
      if (distToSegment(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= reach) return true;
    }
    return false;
  }
  return inRect(itemBBox(item), x, y, r);
}

/** Topmost live item under the point, or null. */
export function itemAt(items: AnnotItem[], x: number, y: number, r: number, visible?: (i: AnnotItem) => boolean): AnnotItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.del || (visible && !visible(it))) continue;
    if (hitTest(it, x, y, r)) return it;
  }
  return null;
}

export function pointInPolygon(x: number, y: number, poly: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Items the lasso encloses: their centre, or most of a stroke's points, lie inside. */
export function lassoSelect(items: AnnotItem[], poly: number[][], visible?: (i: AnnotItem) => boolean): string[] {
  if (poly.length < 3) return [];
  const out: string[] = [];
  for (const it of items) {
    if (it.del || (visible && !visible(it))) continue;
    if (it.t === 'stroke') {
      let n = 0;
      let inside = 0;
      for (let i = 0; i + 2 < it.pts.length; i += 3) {
        n++;
        if (pointInPolygon(it.pts[i], it.pts[i + 1], poly)) inside++;
      }
      if (n && inside / n >= 0.6) out.push(it.id);
    } else {
      const b = itemBBox(it);
      if (pointInPolygon(b.x + b.w / 2, b.y + b.h / 2, poly)) out.push(it.id);
    }
  }
  return out;
}

export function moveItem<T extends AnnotItem>(item: T, dx: number, dy: number): T {
  if (item.t === 'stroke') {
    const pts = item.pts.slice();
    for (let i = 0; i + 2 < pts.length; i += 3) {
      pts[i] = q(pts[i] + dx);
      pts[i + 1] = q(pts[i + 1] + dy);
    }
    return { ...item, pts };
  }
  const m = item as Extract<AnnotItem, { x: number; y: number }>;
  return { ...m, x: q(m.x + dx), y: q(m.y + dy) } as T;
}

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A rectangle from two corners, any direction. */
export function rectFrom(x0: number, y0: number, x1: number, y1: number): Rect {
  return { x: q(Math.min(x0, x1)), y: q(Math.min(y0, y1)), w: q(Math.abs(x1 - x0)), h: q(Math.abs(y1 - y0)) };
}
