// @vitest-environment node
// Placing エルマ 建議 fingering next to its note, clear of text Verovio drew.
import { describe, expect, it } from 'vitest';
import { mergePage, noteAt, toPage, type MeasureBox } from './anchor';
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

describe('fingering in the room Verovio kept', () => {
  it('goes in the middle of it, page margin included, wherever the old rule would put it', () => {
    const kept: MeasureBox = { ...m1, fg: { a: { x: 121, y: 40, size: 33 } } };
    const out = toPage([finger('a', 'rh')], [kept]);
    expect(at(out, 'a')).toEqual({ ...at(out, 'a'), x: 121 + 44.3, y: 40 + 44.3, size: 33 });
  });

  it('one still waiting for its room stays clear of those that have theirs', () => {
    // The left-hand digit's usual place is taken by a kept one.
    const crowded: MeasureBox = { ...m1, busy: [], fg: { k: { x: 206.6, y: 430.3 + 19.93 * 1.8, size: 36 } } };
    const out = toPage([finger('b', 'lh')], [crowded]);
    expect(at(out, 'b').y - 1.8 * 19.93 * 0.62).toBeGreaterThan(430.3 + 19.93 * 1.8 + 18 + 44.3 - 1);
  });

  it("Luke's own digit on a note that is gone stays where he put it; エルマ's is not drawn", () => {
    const mine = { id: 'm', u: 1, t: 'finger', x: 3, y: -2, text: '2', size: 1.8, m: 'm1', n: 'gone' } as unknown as AnnotItem;
    const out = toPage([mine, { ...mine, id: 'e', by: 'elma' } as AnnotItem], [m1]);
    expect(out.map((i) => i.id)).toEqual(['m']);
    expect(at(out, 'm').x).toBeCloseTo(3 * 19.93, 0);
    expect(at(out, 'm').y).toBeCloseTo(79.3 - 2 * 19.93, 0);
  });
});

describe('a digit Luke puts right above or below a note hangs on it', () => {
  // Page items are in the frame without the margin (like x / y of the box).
  const ox = 44.3;
  const oy = 44.3;
  const two: MeasureBox = {
    ...m1,
    notes: {
      lo: { x: 120, y: 140, staff: 0 },
      hi: { x: 120, y: 110, staff: 0 },
      bass: { x: 206.6, y: 400.4, staff: 1 },
    },
  };
  const size = 36;

  it('above the treble staff: the right hand; below the bass staff: the left hand', () => {
    expect(noteAt([two], 120 + ox, 79.3 + oy - 10, size)?.note).toBe('lo');
    expect(noteAt([two], 206.6 + ox, 430.3 + oy + 12, size)?.note).toBe('bass');
  });

  it('farther out means the higher note of the chord; one already fingered gives way', () => {
    expect(noteAt([two], 120 + ox, 79.3 + oy - 10 - size * 1.2, size)?.note).toBe('hi');
    expect(noteAt([two], 120 + ox, 79.3 + oy - 10, size, new Set(['lo']))?.note).toBe('hi');
  });

  it('between the staves, inside a staff, beside the notes or far away: not on a note', () => {
    expect(noteAt([two], 120 + ox, 250 + oy, size)).toBeNull();
    expect(noteAt([two], 120 + ox, 120 + oy, size)).toBeNull();
    expect(noteAt([two], 120 + ox + 19.93 * 2, 79.3 + oy - 10, size)).toBeNull();
    expect(noteAt([two], 120 + ox, 79.3 + oy - 19.93 * 8, size)).toBeNull();
  });

  it('only new digits are hung on notes, never the ones already there or エルマ 建議', () => {
    const old = { id: 'old', u: 1, t: 'finger', x: 3.8, y: -0.5, text: '3', size: 1.8, m: 'm1' } as unknown as AnnotItem;
    const shown = toPage([old], [two]);
    const fresh = { id: 'new', u: 0, t: 'finger', x: 120 + ox, y: 79.3 + oy - 10, text: '1', size } as unknown as AnnotItem;
    const moved = { ...shown[0], x: 120 + ox, y: 79.3 + oy - 10 } as AnnotItem;
    const next = mergePage([old], [two], [moved, fresh]);
    expect(next.find((i) => i.id === 'new')).toMatchObject({ n: 'lo', m: 'm1' });
    expect(next.find((i) => i.id === 'old')?.n).toBeUndefined();
    // Two new ones over a chord share it out.
    const two1 = { ...fresh, id: 'n1' } as AnnotItem;
    const two2 = { ...fresh, id: 'n2', y: 79.3 + oy - 10 - size * 1.2 } as AnnotItem;
    const both = mergePage([], [two], [two1, two2]);
    expect(both.map((i) => i.n)).toEqual(['lo', 'hi']);
  });
});
