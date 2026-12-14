import type { AnnotItem } from '../types';

// Marks drawn on an engraved score are stored against a measure, not a page:
// the same score is laid out differently on a phone, a tablet, or after a
// transposition. Each item keeps the measure's id (`m`) and its coordinates
// relative to that measure's top-left staff line, in staff spaces. On screen
// they are turned back into page units (page width 1000) for the drawing layer.

/** A measure's place on a page, in page units. */
export type MeasureBox = { id: string; x: number; y: number; w: number; h: number; sp: number };

type Anchored = AnnotItem & { m?: string };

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

/** Stored (anchored) items → page items for one laid-out page. */
export function toPage(items: AnnotItem[], boxes: MeasureBox[]): AnnotItem[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const out: AnnotItem[] = [];
  for (const it of items as Anchored[]) {
    const b = it.m ? byId.get(it.m) : undefined;
    if (!b) continue;
    const { m: _m, ...rest } = it;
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

/** Page items (after drawing) → anchored items. */
export function fromPage(items: AnnotItem[], boxes: MeasureBox[]): AnnotItem[] {
  const out: AnnotItem[] = [];
  for (const it of items) {
    const p = refPoint(it);
    const b = boxFor(boxes, p.x, p.y);
    if (!b) continue;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    const mapped = mapItem(it, (x) => r((x - b.x) / b.sp), (y) => r((y - b.y) / b.sp), (s) => r(s / b.sp));
    out.push({ ...mapped, m: b.id } as AnnotItem);
  }
  return out;
}

/**
 * Replace what one page shows inside the full anchored list: items that were
 * on this page (their measure is here) are swapped for the new ones.
 */
export function mergePage(all: AnnotItem[], boxes: MeasureBox[], nextPageItems: AnnotItem[]): AnnotItem[] {
  const here = new Set(boxes.map((b) => b.id));
  const mine = (all as Anchored[]).filter((it) => it.m && here.has(it.m));
  const keep = (all as Anchored[]).filter((it) => !it.m || !here.has(it.m));
  // Items the person did not touch keep their stored form (and sync clock).
  const shown = new Map(toPage(mine, boxes).map((it) => [it.id, JSON.stringify(it)]));
  const original = new Map(mine.map((it) => [it.id, it]));
  const changed: AnnotItem[] = [];
  const out: AnnotItem[] = [...keep];
  for (const it of nextPageItems) {
    if (shown.get(it.id) === JSON.stringify(it)) out.push(original.get(it.id)!);
    else changed.push(it);
  }
  return [...out, ...fromPage(changed, boxes)];
}
