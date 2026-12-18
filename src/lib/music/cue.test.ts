import { describe, expect, it } from 'vitest';
import { measureOfTime, nearestPass, passTimes, startTime, timeNear } from './cue';
import type { Schedule } from './schedule';

// m1 m2 m3 | repeat m2 m3 | m4: m2 and m3 are played twice.
const s: Schedule = {
  notes: [],
  length: 12,
  measures: [
    { id: 'm1', base: 'm1', t: 0, q: 0 },
    { id: 'm2', base: 'm2', t: 2, q: 4 },
    { id: 'm3', base: 'm3', t: 4, q: 8 },
    { id: 'm2-rend2', base: 'm2', t: 6, q: 12 },
    { id: 'm3-rend2', base: 'm3', t: 8, q: 16 },
    { id: 'm4', base: 'm4', t: 10, q: 20 },
  ],
};

describe('passes', () => {
  it('lists every time through a measure', () => {
    expect(passTimes(s, 'm2')).toEqual([2, 6]);
    expect(passTimes(s, 'm4')).toEqual([10]);
    expect(passTimes(s, 'nope')).toEqual([]);
    expect(passTimes(null, 'm2')).toEqual([]);
  });
  it('picks the first pass with no position, else the nearest', () => {
    expect(nearestPass([2, 6], null)).toBe(0);
    expect(nearestPass([2, 6], 0)).toBe(0);
    expect(nearestPass([2, 6], 8.5)).toBe(1);
    expect(nearestPass([], 3)).toBe(-1);
    expect(timeNear(s, 'm3', 7)).toBe(8);
    expect(timeNear(s, 'm3', null)).toBe(4);
  });
  it('knows which measure sounds at a time', () => {
    expect(measureOfTime(s, 0)).toBe('m1');
    expect(measureOfTime(s, 6.5)).toBe('m2');
    expect(measureOfTime(s, 11)).toBe('m4');
  });
});

describe('where ▶ starts', () => {
  const all = () => true;
  const none = () => false;
  it('continues where it was paused when that measure is on screen', () => {
    expect(startTime(s, { paused: 6.7, onScreen: all, firstShown: 'm1', atTop: true })).toBe(6.7);
  });
  it('plays what is on screen after turning away from the paused measure', () => {
    expect(startTime(s, { paused: 6.7, onScreen: (m) => m !== 'm2', firstShown: 'm3', atTop: false })).toBe(8);
    expect(startTime(s, { paused: null, onScreen: none, firstShown: 'm3', atTop: false })).toBe(4);
  });
  it('starts at the very beginning on the first page', () => {
    expect(startTime(s, { paused: null, onScreen: none, firstShown: 'm1', atTop: true })).toBe(0);
    expect(startTime(s, { paused: 9, onScreen: none, firstShown: 'm1', atTop: true })).toBe(0);
  });
  it('goes to A of an A–B stretch unless paused inside view', () => {
    expect(startTime(s, { paused: 9, onScreen: none, firstShown: 'm4', atTop: false, loop: { from: 2 } })).toBe(2);
    expect(startTime(s, { paused: 4.5, onScreen: all, firstShown: 'm1', atTop: true, loop: { from: 2 } })).toBe(4.5);
  });
});
