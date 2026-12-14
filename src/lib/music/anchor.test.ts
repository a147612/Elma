// @vitest-environment node
// Placing エルマ 建議 fingering next to its note, clear of text Verovio drew.
import { describe, expect, it } from 'vitest';
import { toPage, type MeasureBox } from './anchor';
import type { AnnotItem } from '../types';

// One measure as measureBoxes reports it in a browser (page units).
const m1: MeasureBox = {
  id: 'm1',
  x: 0,
  y: 79.3,
  w: 400,
  h: 351,
  sp: 19.93,
  ox: 44.3,
  oy: 44.3,
  staves: [
    { top: 79.3, bottom: 159 },
    { top: 350.6, bottom: 430.3 },
  ],
  notes: { rh: { x: 120, y: 120, staff: 0 }, lh: { x: 206.6, y: 400.4, staff: 1 } },
  // The note name ド under the bass staff.
  busy: [{ x1: 184.8, y1: 464.9, x2: 220.2, y2: 507.7 }],
};

const finger = (id: string, n: string) => ({ id, u: 1, t: 'finger', x: 0, y: 0, text: '1', size: 1.8, m: 'm1', n, s: 1 }) as unknown as AnnotItem;
const at = (items: AnnotItem[], id: string) => items.find((i) => i.id === id) as unknown as { x: number; y: number; size: number };

describe('fingering on notes', () => {
  it('sits above the treble staff and below the bass staff, page margin included', () => {
    const out = toPage([finger('a', 'rh')], [m1]);
    expect(at(out, 'a').x).toBeCloseTo(120 + 44.3, 1);
    expect(at(out, 'a').y).toBeLessThan(79.3 + 44.3);
    expect(at(out, 'a').size).toBeCloseTo(1.8 * 19.93, 0);
  });

  it('steps below a note name in the way', () => {
    const out = toPage([finger('b', 'lh')], [m1]);
    const y = at(out, 'b').y;
    const r = 1.8 * 19.93 * 0.62;
    expect(y - r).toBeGreaterThan(507.7 + 44.3);
  });

  it('stays close when the way out is too far', () => {
    const crowded: MeasureBox = { ...m1, busy: [...m1.busy!, { x1: 184.8, y1: 507.7, x2: 220.2, y2: 700 }] };
    const out = toPage([finger('c', 'lh')], [crowded]);
    expect(at(out, 'c').y).toBeLessThan(430.3 + 44.3 + 19.93 * 2);
  });

  it('stacks a chord, nearest the staff first', () => {
    const chord: MeasureBox = { ...m1, notes: { lo: { x: 120, y: 140, staff: 0 }, hi: { x: 121, y: 110, staff: 0 } } };
    const out = toPage([finger('lo', 'lo'), finger('hi', 'hi')], [chord]);
    expect(at(out, 'hi').y).toBeLessThan(at(out, 'lo').y);
  });
});
