import { describe, expect, it } from 'vitest';
import { rubber, shouldCommit, Velocity } from './motion';

describe('rubber band at the first and last page', () => {
  it('gives less the further it is pulled, never a whole page', () => {
    const w = 400;
    expect(rubber(0, w)).toBe(0);
    const a = rubber(100, w);
    const b = rubber(200, w);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(100);
    expect(b - a).toBeLessThan(a);
    expect(rubber(10_000, w)).toBeLessThan(w);
    expect(rubber(-100, w)).toBeCloseTo(-a);
  });
});

describe('a released drag turns the page', () => {
  const w = 390;
  it('past 30% of the width', () => {
    expect(shouldCommit(-0.31 * w, 0, w)).toBe(true);
    expect(shouldCommit(0.31 * w, 0, w)).toBe(true);
    expect(shouldCommit(-0.25 * w, 0, w)).toBe(false);
  });
  it('with a flick even when short', () => {
    expect(shouldCommit(-30, -600, w)).toBe(true); // finger moving left, towards the next page
    expect(shouldCommit(30, 600, w)).toBe(true);
    expect(shouldCommit(-30, -300, w)).toBe(false);
  });
  it('not when the finger is going back', () => {
    expect(shouldCommit(-0.4 * w, 400, w)).toBe(false);
    expect(shouldCommit(0, -900, w)).toBe(false);
  });
});

describe('finger speed', () => {
  it('measures the last moments in px/s', () => {
    const v = new Velocity();
    v.add(0, 1000);
    v.add(-10, 1010);
    v.add(-30, 1020);
    expect(v.speed(1020)).toBeCloseTo(-1500);
  });
  it('is zero once the finger has rested', () => {
    const v = new Velocity();
    v.add(0, 1000);
    v.add(-50, 1016);
    expect(v.speed(1300)).toBe(0);
  });
});
