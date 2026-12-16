// The microphone path end to end: piano sound → note attacks → follower.
import { describe, expect, it } from 'vitest';
import { OnsetDetector } from './dsp';
import { buildEvents } from './events';
import { Follower } from './follower';
import { frames, hasFfmpeg, render, SR, type RenderNote } from './testAudio';
import { numberOfTestMeasure, testSong } from './testSong';

const ffmpeg = hasFfmpeg();

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Played = { t: number; event: number };

/**
 * A person playing the test song: rubato, uneven touch, a quieter left hand.
 * `plan` lists event indexes in the order they are played.
 */
function perform(events: ReturnType<typeof buildEvents>['events'], plan: number[], seed = 1, opts: { gain?: number; noise?: number } = {}) {
  const r = rng(seed);
  const notes: RenderNote[] = [];
  const played: Played[] = [];
  let t = 0.5;
  let prev = -1;
  for (const i of plan) {
    const e = events[i];
    if (prev >= 0) {
      const next = events[prev + 1];
      // Written gap (scaled ×1.1 with ±15 % rubato), or a breath when jumping.
      const gap = next && next.i === i ? (e.t - events[prev].t) * 1.1 * (0.85 + 0.3 * r()) : 1.2;
      t += Math.max(0.09, gap);
    }
    const hold = events[i + 1] ? Math.max(0.15, (events[i + 1].t - e.t) * 1.1) : 1;
    e.pitches.forEach((p, k) => notes.push({ pitch: p, on: t + r() * 0.012, off: t + hold, vel: (e.hands[k] === 'left' ? 0.5 : 0.85) * (0.75 + 0.25 * r()) }));
    played.push({ t, event: i });
    prev = i;
  }
  return { audio: render(notes, t + 1.5, { gain: opts.gain, noise: opts.noise, seed }), played };
}

function follow(audio: Float32Array, f: Follower, sensitivity = 0.5) {
  const det = new OnsetDetector({ sampleRate: SR, fftSize: 4096, sensitivity });
  const track: { t: number; pos: number }[] = [];
  let onsets = 0;
  for (const fr of frames(audio)) {
    const o = det.push(fr.db, fr.t);
    if (!o) continue;
    onsets++;
    const u = f.observe({ kind: 'sound', v: o.v, t: o.t });
    track.push({ t: o.t, pos: u.pos });
  }
  return { track, onsets };
}

/** Where the follower thought the player was, just before each event was played next. */
function lagBehind(played: Played[], track: { t: number; pos: number }[]) {
  let right = 0;
  for (let k = 1; k < played.length; k++) {
    // Just before the next note: the previous one must have been found.
    const at = played[k].t - 0.01;
    const last = [...track].reverse().find((x) => x.t <= at);
    if (last?.pos === played[k - 1].event) right++;
  }
  return right / (played.length - 1);
}

describe.skipIf(!ffmpeg)('microphone following with real piano sound', () => {
  const song = testSong(16, 96);
  const seg = buildEvents(song, { staves: 2, numberOf: numberOfTestMeasure });

  it('hears the attacks of a played piece', { timeout: 60_000 }, () => {
    const plan = seg.events.map((e) => e.i);
    const { audio, played } = perform(seg.events, plan);
    const f = new Follower(seg, 'sound');
    const { onsets, track } = follow(audio, f);
    // Close to one attack per event (chords are one attack).
    expect(onsets).toBeGreaterThan(plan.length * 0.85);
    expect(onsets).toBeLessThan(plan.length * 1.25);
    const ok = lagBehind(played, track);
    expect(ok).toBeGreaterThan(0.9);
    expect(track[track.length - 1].pos).toBe(plan[plan.length - 1]);
  });

  it('follows a quiet player in a noisy room', { timeout: 60_000 }, () => {
    const plan = seg.events.map((e) => e.i);
    const { audio, played } = perform(seg.events, plan, 4, { gain: 0.05, noise: 0.004 });
    const f = new Follower(seg, 'sound');
    const { track } = follow(audio, f);
    expect(lagBehind(played, track)).toBeGreaterThan(0.85);
  });

  it('comes along when the player goes back and plays a passage again', { timeout: 60_000 }, () => {
    const m5 = seg.events.findIndex((e) => e.num === 5);
    const m7 = seg.events.findIndex((e) => e.num === 7);
    const plan = [...seg.events.slice(0, m7 + 3).map((e) => e.i), ...seg.events.slice(m5).map((e) => e.i)];
    const { audio, played } = perform(seg.events, plan, 9);
    const f = new Follower(seg, 'sound');
    const { track } = follow(audio, f);
    expect(track[track.length - 1].pos).toBe(plan[plan.length - 1]);
    // Back in step soon after going back.
    const back = played.findIndex((p, k) => k > 0 && p.event < played[k - 1].event);
    expect(lagBehind(played.slice(back + 5), track)).toBeGreaterThan(0.85);
  });
});
