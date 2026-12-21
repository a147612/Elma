import { describe, expect, it } from 'vitest';
import { autoMoment, blocked, FRESH_MS, IDLE_MS, isScorePath, offerInScore, type Ctx } from './appUpdate';

const T0 = 1_000_000;
const base: Ctx = { now: T0, frontSince: T0, lastInput: 0, visible: true, scoreOpen: false, busy: [], typing: false };
const at = (p: Partial<Ctx>): Ctx => ({ ...base, ...p });

describe('when a waiting version is swapped in by itself', () => {
  it('right after opening, before any touch', () => {
    expect(autoMoment(at({ now: T0 + 2_000 }))).toBe('fresh');
    expect(autoMoment(at({ now: T0 + FRESH_MS }))).toBe('fresh');
  });

  it('not once the person has touched the screen since coming back', () => {
    expect(autoMoment(at({ now: T0 + 5_000, lastInput: T0 + 1_000 }))).toBeNull();
  });

  it('a touch before going away does not count', () => {
    expect(autoMoment(at({ now: T0 + 3_000, lastInput: T0 - 60_000 }))).toBe('fresh');
  });

  it('after the first 10 s it waits for a minute without input', () => {
    expect(autoMoment(at({ now: T0 + FRESH_MS + 1 }))).toBeNull();
    expect(autoMoment(at({ now: T0 + IDLE_MS - 1 }))).toBeNull();
    expect(autoMoment(at({ now: T0 + IDLE_MS }))).toBe('idle');
    expect(autoMoment(at({ now: T0 + 5 * IDLE_MS, lastInput: T0 + 5 * IDLE_MS - 30_000 }))).toBeNull();
    expect(autoMoment(at({ now: T0 + 5 * IDLE_MS, lastInput: T0 + 4 * IDLE_MS }))).toBe('idle');
  });

  it('the minute counts from coming back to the front, not from the last touch long ago', () => {
    const back = T0 + 3_600_000;
    expect(autoMoment(at({ frontSince: back, lastInput: T0, now: back + 30_000 }))).toBeNull();
  });

  it('never in a score', () => {
    expect(autoMoment(at({ now: T0 + 1_000, scoreOpen: true }))).toBeNull();
    expect(autoMoment(at({ now: T0 + 10 * IDLE_MS, scoreOpen: true }))).toBeNull();
  });

  it('never while something is going on, typing, or hidden', () => {
    for (const busy of [['metronome'], ['sheet'], ['sync'], ['import'], ['omr'], ['backup'], ['restore'], ['download']] as const) {
      expect(autoMoment(at({ now: T0 + 1_000, busy }))).toBeNull();
      expect(autoMoment(at({ now: T0 + 10 * IDLE_MS, busy }))).toBeNull();
    }
    expect(autoMoment(at({ now: T0 + 1_000, typing: true }))).toBeNull();
    expect(autoMoment(at({ now: T0 + 1_000, visible: false }))).toBeNull();
  });

  it('a page change only needs nothing going on (it may lead into a score)', () => {
    expect(blocked(at({ scoreOpen: true }))).toBe(false);
    expect(blocked(at({ busy: ['metronome'] }))).toBe(true);
    expect(blocked(at({ typing: true }))).toBe(true);
  });
});

describe('「現在更新」 inside a score', () => {
  it('offered while just reading the score', () => {
    expect(offerInScore(at({ scoreOpen: true }))).toBe(true);
  });

  it('not during playback, 跟彈, marks, note editing, the metronome or a sheet', () => {
    for (const r of ['play', 'follow', 'annotate', 'edit', 'metronome', 'sheet'] as const) expect(offerInScore(at({ scoreOpen: true, busy: [r] }))).toBe(false);
  });

  it('a background sync does not hold it back', () => {
    expect(offerInScore(at({ scoreOpen: true, busy: ['sync'] }))).toBe(true);
  });

  it('only in a score', () => {
    expect(offerInScore(at({}))).toBe(false);
  });
});

it('score paths', () => {
  expect(isScorePath('/score/abc')).toBe(true);
  expect(isScorePath('/library')).toBe(false);
  expect(isScorePath('/')).toBe(false);
});
