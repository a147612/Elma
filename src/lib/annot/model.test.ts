import { describe, expect, it } from 'vitest';
import type { AnnotItem, FingerItem, StrokeItem } from '../types';
import { diffItems, hitTest, itemAt, lassoSelect, layerOf, liveItems, mergeItems, moveItem, noteName, sameItems } from './model';

const finger = (id: string, u: number, x = 10, y = 10, text = '1'): FingerItem => ({ id, u, t: 'finger', x, y, text, size: 30 });
const stroke = (id: string, u: number, pts: number[]): StrokeItem => ({ id, u, t: 'stroke', layer: 'pen', color: 'warm', width: 5, pts });

describe('diffItems', () => {
  it('keeps clocks of unchanged items, stamps new and changed ones, tombstones removed ones', () => {
    const cur: AnnotItem[] = [finger('a', 1), finger('b', 2), finger('c', 3)];
    const next: AnnotItem[] = [finger('a', 1), { ...finger('b', 2), text: '4' }, finger('d', 0)];
    const out = diffItems(cur, next, 100);
    const by = new Map(out.map((i) => [i.id, i]));
    expect(by.get('a')!.u).toBe(1);
    expect(by.get('b')!.u).toBe(100);
    expect((by.get('b') as FingerItem).text).toBe('4');
    expect(by.get('d')!.u).toBe(100);
    expect(by.get('c')).toMatchObject({ del: 1, u: 100 });
    expect(liveItems(out).map((i) => i.id)).toEqual(['a', 'b', 'd']);
  });

  it('brings a deleted item back when it reappears (undo of an erase)', () => {
    const cur: AnnotItem[] = [{ ...finger('a', 5), del: 1 }];
    const out = diffItems(cur, [finger('a', 1)], 9);
    expect(out).toEqual([{ ...finger('a', 9) }]);
  });

  it('drops very old tombstones', () => {
    const old = { ...finger('x', 1), del: 1 as const };
    expect(diffItems([old], [], 1 + 1000 * 60 * 60 * 24 * 61)).toEqual([]);
  });

  it('empties the payload of a deleted stroke', () => {
    const out = diffItems([stroke('s', 1, [1, 2, 0.5, 3, 4, 0.5])], [], 2);
    expect(out[0]).toMatchObject({ id: 's', del: 1, pts: [] });
  });
});

describe('mergeItems', () => {
  it('unions both sides and keeps the newer version of each item', () => {
    const a = [finger('a', 1), finger('b', 5, 0, 0, '2'), finger('c', 3)];
    const b = [finger('a', 1), finger('b', 4, 0, 0, '3'), { ...finger('c', 7), del: 1 as const }, finger('d', 2)];
    const m = mergeItems(a, b);
    const by = new Map(m.map((i) => [i.id, i]));
    expect((by.get('b') as FingerItem).text).toBe('2');
    expect(by.get('c')!.del).toBe(1);
    expect(by.has('d')).toBe(true);
    expect(sameItems(mergeItems(b, a), m)).toBe(true);
  });

  it('a deletion wins a tie', () => {
    const m = mergeItems([finger('a', 4)], [{ ...finger('a', 4), del: 1 }]);
    expect(m[0].del).toBe(1);
  });
});

describe('geometry', () => {
  it('hits a stroke near its line only', () => {
    const s = stroke('s', 1, [0, 0, 0.5, 100, 0, 0.5]);
    expect(hitTest(s, 50, 3, 2)).toBe(true);
    expect(hitTest(s, 50, 20, 2)).toBe(false);
  });

  it('finds the topmost visible item', () => {
    const items = [finger('a', 1, 10, 10), finger('b', 1, 10, 10)];
    expect(itemAt(items, 10, 10, 2)?.id).toBe('b');
    expect(itemAt(items, 10, 10, 2, (i) => i.id !== 'b')?.id).toBe('a');
  });

  it('selects items inside a lasso', () => {
    const items = [finger('in', 1, 50, 50), finger('out', 1, 500, 500), stroke('s', 1, [40, 40, 0.5, 60, 60, 0.5])];
    const poly = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    expect(lassoSelect(items, poly).sort()).toEqual(['in', 's']);
  });

  it('moves strokes and labels', () => {
    expect(moveItem(finger('a', 1, 10, 10), 5, -5)).toMatchObject({ x: 15, y: 5 });
    expect(moveItem(stroke('s', 1, [0, 0, 0.5, 10, 10, 0.7]), 1, 2).pts).toEqual([1, 2, 0.5, 11, 12, 0.7]);
  });
});

describe('labels', () => {
  it('writes note names in each style', () => {
    expect(noteName(0, 0, 'ja')).toBe('ド');
    expect(noteName(3, 1, 'ja')).toBe('ファ♯');
    expect(noteName(6, -1, 'solfege')).toBe('Si♭');
    expect(noteName(2, -1, 'letter')).toBe('E♭');
    // Off still has a name for the picker; the layer itself is hidden.
    expect(noteName(4, 0, 'off')).toBe('ソ');
  });

  it('knows which layer each item is on', () => {
    expect(layerOf(finger('a', 1))).toBe('fingering');
    expect(layerOf({ id: 'c', u: 1, t: 'cover', x: 0, y: 0, w: 1, h: 1 })).toBe('cover');
    expect(layerOf({ ...stroke('s', 1, []), layer: 'highlight' })).toBe('highlight');
  });
});
