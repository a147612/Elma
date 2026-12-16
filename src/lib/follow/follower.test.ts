import { describe, expect, it } from 'vitest';
import { buildEvents, type FollowEvent } from './events';
import { Follower, PARTIALS, type Observation } from './follower';
import { numberOfTestMeasure, testSong } from './testSong';

const song = testSong(16);
const seg = (opts: Partial<Parameters<typeof buildEvents>[1]> = {}) => buildEvents(song, { staves: 2, numberOf: numberOfTestMeasure, ...opts });

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Keys for an event, as a MIDI piano would send them (all together). */
const keys = (e: FollowEvent, t: number): Observation => ({ kind: 'keys', pitches: e.pitches, t });

/** What the microphone picks up for an event: overtones, uneven loudness, a little noise. */
function sound(e: FollowEvent, t: number, r: () => number, opts: { quietLeft?: boolean; noise?: number } = {}): Observation {
  const v = new Float32Array(128);
  e.pitches.forEach((p, i) => {
    const loud = (e.hands[i] === 'left' && opts.quietLeft ? 0.35 : 1) * (0.6 + 0.4 * r());
    for (const [d, w] of PARTIALS) if (p + d < 128) v[p + d] += loud * w * (0.5 + r());
  });
  const noise = opts.noise ?? 0.15;
  for (let k = 21; k < 128; k++) v[k] += noise * r() * r();
  return { kind: 'sound', v, t };
}

describe('follow events', () => {
  it('groups notes that start together and knows the hands', () => {
    const { events } = seg();
    expect(events.length).toBeGreaterThan(50);
    const first = events[0];
    expect(first.num).toBe(1);
    expect(first.first).toBe(true);
    expect(first.hands).toContain('left');
    expect(first.hands).toContain('right');
    for (const e of events) expect([...e.pitches].sort((a, b) => a - b)).toEqual(e.pitches);
  });

  it('keeps one hand only', () => {
    const { events } = seg({ listen: 'right' });
    for (const e of events) expect(e.hands.every((h) => h === 'right')).toBe(true);
  });

  it('cuts an A–B stretch', () => {
    const s = seg({ range: { from: 5, to: 8 } });
    expect(s.from).toBe(5);
    expect(s.to).toBe(8);
    expect(new Set(s.events.map((e) => e.num))).toEqual(new Set([5, 6, 7, 8]));
  });
});

describe('following a MIDI piano', () => {
  it('follows a clean performance note by note', () => {
    const f = new Follower(seg(), 'keys');
    let t = 0;
    for (const e of f.events) {
      const u = f.observe(keys(e, (t += 0.4)));
      expect(u.pos).toBe(e.i);
      expect(u.heard).toBe(true);
    }
    expect(f.errors.size).toBe(0);
    expect(f.current.accuracy).toBe(1);
  });

  it('takes the keys of a chord arriving a moment apart as one chord', () => {
    const f = new Follower(seg(), 'keys');
    let t = 0;
    for (const e of f.events) {
      t += 0.4;
      e.pitches.forEach((p, k) => {
        const u = f.observe({ kind: 'keys', pitches: [p], t: t + k * 0.025 });
        expect(u.pos).toBe(e.i);
      });
    }
    expect(f.errors.size).toBe(0);
  });

  it('keeps its place through wrong notes and counts them where they happened', () => {
    const f = new Follower(seg(), 'keys');
    const r = rng(3);
    let t = 0;
    let wrong = 0;
    const wrongAt = new Map<number, number>();
    for (const e of f.events) {
      if (e.i > 2 && r() < 0.12) {
        // A key nobody asked for, between two notes.
        const p = 61 + Math.floor(r() * 12) * 2 + (e.pitches.includes(61) ? 1 : 0);
        const bad = e.pitches.includes(p) || f.events[e.i + 1]?.pitches.includes(p) ? 98 : p;
        const u = f.observe({ kind: 'keys', pitches: [bad], t: (t += 0.4) });
        expect(u.heard).toBe(false);
        wrong++;
        wrongAt.set(e.num, (wrongAt.get(e.num) ?? 0) + 1);
      }
      const u = f.observe(keys(e, (t += 0.4)));
      expect(u.pos).toBe(e.i);
    }
    expect(wrong).toBeGreaterThan(3);
    expect(f.current.wrong).toBe(wrong);
    for (const [num, n] of wrongAt) {
      const [rh, lh] = f.errors.get(num) ?? [0, 0];
      expect(rh + lh).toBeGreaterThanOrEqual(n);
    }
  });

  it('does not run ahead through repeated notes when some are wrong', () => {
    // Bars 4–9 of a melody that keeps coming back to F5 (77): wrong keys a
    // semitone up (76 → 77) fit notes a little further on.
    const bars: [number, number, number[]][] = [
      [0, 4, [36, 43, 67]], [0.625, 4, [65]], [1.25, 4, [36, 40, 64]], [2.5, 5, [45, 52, 67]], [3.125, 5, [69]], [3.75, 5, [45, 48, 71]],
      [4.375, 5, [72]], [5, 6, [41, 48, 74]], [5.313, 6, [76]], [5.625, 6, [77]], [6.25, 6, [41, 45, 76]], [6.563, 6, [74]],
      [6.875, 6, [77]], [7.5, 7, [43, 50, 76]], [8.125, 7, [77]], [8.75, 7, [43, 47, 77]], [9.375, 7, [77]], [10, 8, [36, 43, 74]],
      [10.625, 8, [77]], [11.25, 8, [36, 40, 74]], [12.5, 9, [36, 43, 72]], [13.125, 9, [74]], [13.75, 9, [36, 40, 71]], [14.375, 9, [69]],
    ];
    const events: FollowEvent[] = bars.map(([t, num, pitches], i) => ({
      i, t, pass: num - 4, m: `m${num}`, num, first: i === 0 || bars[i - 1][1] !== num,
      pitches, hands: pitches.map((p) => (p < 60 ? 'left' : 'right')), notes: [],
    }));
    const f = new Follower({ events, from: 4, to: 9 }, 'keys');
    let ahead = 0;
    for (const e of events) {
      const wrong = (e.num === 5 || e.num === 6) && e.i % 2 === 0;
      const u = f.observe({ kind: 'keys', pitches: wrong ? e.pitches.map((p) => p + 1) : e.pitches, t: e.t * 1.05 });
      ahead = Math.max(ahead, u.pos - e.i);
    }
    expect(ahead).toBeLessThanOrEqual(1);
    expect([...f.errors.keys()].sort()).toEqual([5, 6]);
    expect(f.pos).toBe(events.length - 1);
  });

  it('moves on past a missed note and counts it', () => {
    const f = new Follower(seg(), 'keys');
    let t = 0;
    const skipped = [10, 25, 40];
    for (const e of f.events) {
      if (skipped.includes(e.i)) continue;
      const u = f.observe(keys(e, (t += 0.4)));
      expect(u.pos).toBe(e.i);
    }
    const missed = skipped.reduce((a, i) => a + f.events[i].pitches.length, 0);
    expect(f.current.missed).toBe(missed);
    for (const i of skipped) expect(f.errors.has(f.events[i].num)).toBe(true);
  });

  it('notices going back a few measures after getting stuck', () => {
    const f = new Follower(seg(), 'keys');
    const { events } = f;
    let t = 0;
    const m6 = events.findIndex((e) => e.num === 6);
    for (let i = 0; i < m6 + 2; i++) f.observe(keys(events[i], (t += 0.4)));
    // Stuck: a long pause, then from the start of measure 4.
    t += 5;
    const m4 = events.findIndex((e) => e.num === 4);
    const seen: number[] = [];
    for (let i = m4; i < m4 + 6; i++) seen.push(f.observe(keys(events[i], (t += 0.4))).pos);
    // Found again within a few notes, then exactly in step.
    expect(seen.slice(3)).toEqual([m4 + 3, m4 + 4, m4 + 5]);
    // Where it stopped counts as a weak spot.
    expect(f.errors.has(events[m6 + 2].num)).toBe(true);
  });

  it('counts a round when starting over from the top', () => {
    const f = new Follower(seg(), 'keys');
    const { events } = f;
    let t = 0;
    for (let i = 0; i < 30; i++) f.observe(keys(events[i], (t += 0.4)));
    let round;
    for (let i = 0; i < 5; i++) round ??= f.observe(keys(events[i], (t += 0.4))).round;
    expect(round).toMatchObject({ n: 1, complete: false });
    expect(f.current.n).toBe(2);
  });

  it('finds the place when playing starts somewhere else', () => {
    const f = new Follower(seg(), 'keys');
    const { events } = f;
    const m14 = events.findIndex((e) => e.num === 14);
    let t = 0;
    let pos = -1;
    for (let i = m14; i < m14 + 6; i++) pos = f.observe(keys(events[i], (t += 0.4))).pos;
    expect(pos).toBe(m14 + 5);
  });

  it('tells a returning phrase apart by where it is', () => {
    // Bars 9–12 repeat bars 1–4: playing on from bar 8 must land in bar 9, not bar 1.
    const f = new Follower(seg(), 'keys');
    let t = 0;
    for (const e of f.events) expect(f.observe(keys(e, (t += 0.4))).pos).toBe(e.i);
  });

  it('loops an A–B stretch and counts the rounds', () => {
    const f = new Follower(seg({ range: { from: 5, to: 8 } }), 'keys');
    let t = 0;
    const rounds = [];
    for (let k = 0; k < 3; k++)
      for (const e of f.events) {
        const u = f.observe(keys(e, (t += 0.4)));
        expect(u.pos).toBe(e.i);
        if (u.round) rounds.push(u.round);
      }
    expect(rounds).toHaveLength(2);
    expect(rounds.every((r) => r.complete && r.accuracy === 1)).toBe(true);
    expect(f.current.n).toBe(3);
  });

  it('listens to one hand only', () => {
    const f = new Follower(seg({ listen: 'right' }), 'keys');
    let t = 0;
    for (const e of f.events) expect(f.observe(keys(e, (t += 0.4))).pos).toBe(e.i);
  });
});

describe('following through the microphone', () => {
  it('follows note attacks with overtones and noise', () => {
    const f = new Follower(seg(), 'sound');
    const r = rng(11);
    let t = 0;
    let right = 0;
    for (const e of f.events) {
      const u = f.observe(sound(e, (t += 0.4), r, { quietLeft: true }));
      if (u.pos === e.i) right++;
    }
    expect(right / f.events.length).toBeGreaterThan(0.97);
  });

  it('is not moved by noises, and catches up after attacks it did not hear', () => {
    const f = new Follower(seg(), 'sound');
    const r = rng(5);
    let t = 0;
    let pos = -1;
    for (const e of f.events) {
      if (e.i > 0 && r() < 0.1) continue; // not heard
      if (r() < 0.1) {
        const v = new Float32Array(128);
        for (let k = 30; k < 128; k++) v[k] = r(); // a clatter
        const u = f.observe({ kind: 'sound', v, t: (t += 0.2) });
        expect(u.pos).toBe(pos);
      }
      pos = f.observe(sound(e, (t += 0.4), r)).pos;
    }
    expect(pos).toBe(f.events.length - 1);
    expect(f.current.accuracy).toBeGreaterThan(0.8);
  });
});
