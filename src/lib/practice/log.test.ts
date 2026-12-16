import { describe, expect, it } from 'vitest';
import { buildEvents } from '../follow/events';
import { Follower } from '../follow/follower';
import { numberOfTestMeasure, testSong } from '../follow/testSong';
import type { PracticeLog, Session } from '../types';
import { heatLevel, heatOf, sumLogs, Tally, weakSpots } from './log';

const DAY = 24 * 60 * 60 * 1000;

function session(startedAt: number, err: Record<string, [number, number]>, extra: Partial<PracticeLog> = {}): Session {
  return {
    id: String(startedAt),
    updatedAt: startedAt,
    scoreId: 's',
    startedAt,
    durationSec: 60,
    pages: [1],
    practice: { rounds: 1, clean: 0, correct: 10, missed: 1, wrong: 1, err, input: 'midi', ...extra },
  } as Session;
}

function play(f: Follower, upto: number, t0 = 0) {
  let t = t0;
  for (const e of f.events.slice(0, upto)) f.observe({ kind: 'keys', pitches: e.pitches, t: (t += 0.4) });
  return t;
}

describe('practice log', () => {
  it('takes only what is new from a follower, and the stretch practised', () => {
    const s = testSong();
    const whole = new Follower(buildEvents(s, { staves: 2, numberOf: numberOfTestMeasure }), 'keys');
    const tally = new Tally('midi');
    play(whole, 10);
    tally.absorb(whole, { input: 'midi', loop: null });
    tally.absorb(whole, { input: 'midi', loop: null }); // nothing new
    expect(tally.peek().correct).toBe(whole.correct);

    // An A–B stretch that is set but not played is not written down.
    const loop = new Follower(buildEvents(s, { staves: 2, numberOf: numberOfTestMeasure, range: { from: 5, to: 6 } }), 'keys');
    tally.absorb(loop, { input: 'midi', loop: [5, 6] });
    expect(tally.peek().loop).toBeUndefined();
    play(loop, 3);
    tally.absorb(loop, { input: 'midi', loop: [5, 6] });
    expect(tally.peek().loop).toEqual([5, 6]);

    const log = tally.take()!;
    expect(log.correct).toBe(whole.correct + loop.correct);
    expect(tally.take()).toBeNull();
  });

  it('weighs recent mistakes more and finds the weak spots', () => {
    const now = Date.UTC(2026, 11, 16, 12);
    const heat = heatOf(
      [
        session(now - 1000, { 5: [3, 0], 6: [2, 1] }),
        session(now - 3 * DAY, { 6: [2, 0], 12: [0, 1] }),
        session(now - 30 * DAY, { 20: [9, 9] }), // too old
      ],
      now,
      { 13: [0, 2] },
    );
    expect(heat.has(20)).toBe(false);
    expect(heat.get(5)).toEqual([3, 0]);
    expect(heat.get(6)![0]).toBeGreaterThan(3);
    expect(heat.get(6)![0]).toBeLessThan(4);
    const spots = weakSpots(heat);
    expect(spots[0]).toMatchObject({ from: 5, to: 6, hand: 'right' });
    // One slip three days ago weighs less than one: not a weak spot by itself.
    expect(spots[1]).toMatchObject({ from: 13, to: 13, hand: 'left' });
    expect(spots).toHaveLength(2);
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(6)).toBe(4);
  });

  it('adds up a day for the 日記', () => {
    const sum = sumLogs([
      { rounds: 2, clean: 1, correct: 90, missed: 5, wrong: 5, err: {}, input: 'midi' },
      null,
      { rounds: 1, clean: 1, correct: 10, missed: 0, wrong: 0, err: {}, input: 'mic' },
    ]);
    expect(sum).toEqual({ rounds: 3, clean: 2, accuracy: 100 / 110 });
  });
});
