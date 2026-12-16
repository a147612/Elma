import type { Hands } from '../types';
import type { Schedule } from '../music/schedule';

// What the score follower listens for: the notes of the piece in the order
// they are played (repeats, 1./2. endings and D.S./Coda already unfolded by
// the schedule), grouped into "events" — everything that starts together.

export type Hand = 'right' | 'left';

export type FollowEvent = {
  /** Index in the list. */
  i: number;
  /** Score seconds at 100 % speed. */
  t: number;
  /** Index into schedule.measures: which pass through which measure. */
  pass: number;
  /** Measure id in the engraved score. */
  m: string;
  /** Measure number as the app shows it (1 = first measure of the score). */
  num: number;
  /** First event of its measure: where people start again after stopping. */
  first: boolean;
  /** Distinct pitches (MIDI numbers), low to high. */
  pitches: number[];
  /** Hand that plays each pitch (same order). */
  hands: Hand[];
  /** Engraved note ids, for showing where the follower is. */
  notes: string[];
};

export type Segment = {
  events: FollowEvent[];
  /** Measure numbers the segment covers, as asked (A–B), or the whole piece. */
  from: number;
  to: number;
};

/** Notes starting this close together (score seconds) are one event. */
const TOGETHER = 0.035;

export function handOf(staff: number, staves: number): Hand {
  return staves >= 2 && staff === staves ? 'left' : 'right';
}

/**
 * Passes (indexes into the play order of measures) of an A–B stretch: from
 * the first time measure A is played to the next time measure B is played.
 */
export function passRange(nums: number[], from: number, to: number): [number, number] | null {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const start = nums.findIndex((n) => n === a);
  if (start < 0) return null;
  let end = start;
  for (let i = start; i < nums.length; i++) {
    // Left the stretch (a repeat jumped back past A): stop at what we have.
    if (i > start && (nums[i] < a || nums[i] > b)) break;
    end = i;
    if (nums[i] === b) break;
  }
  return [start, end];
}

/** Score seconds an A–B stretch starts and ends at, for looping playback. */
export function loopTimes(schedule: Schedule, numberOf: (id: string) => number, from: number, to: number): { from: number; until: number } | null {
  const passes = schedule.measures;
  const r = passRange(passes.map((p) => numberOf(p.base)), from, to);
  if (!r) return null;
  return { from: passes[r[0]].t, until: r[1] + 1 < passes.length ? passes[r[1] + 1].t : schedule.length };
}

/**
 * Events to follow. `schedule` must contain both hands (built with hands =
 * 'both'); `listen` keeps only what one hand plays. With `range` (measure
 * numbers A–B) only that stretch is kept: from the first time measure A is
 * played to the next time measure B is played.
 */
export function buildEvents(
  schedule: Schedule,
  opts: { staves: number; numberOf: (measureId: string) => number; listen?: Hands; range?: { from: number; to: number } | null },
): Segment {
  const listen = opts.listen ?? 'both';
  const passes = schedule.measures;
  const nums = passes.map((p) => opts.numberOf(p.base));
  const total = nums.length ? Math.max(...nums) : 0;

  // Which passes to keep.
  let p0 = 0;
  let p1 = passes.length - 1;
  let from = 1;
  let to = total;
  const r = opts.range ? passRange(nums, opts.range.from, opts.range.to) : null;
  if (r) {
    [p0, p1] = r;
    from = Math.min(opts.range!.from, opts.range!.to);
    to = Math.max(opts.range!.from, opts.range!.to);
  }
  const t0 = passes[p0]?.t ?? 0;
  const t1 = p1 + 1 < passes.length ? passes[p1 + 1].t : Infinity;

  const passAt = (t: number) => {
    let lo = 0;
    let hi = passes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (passes[mid].t <= t + 1e-6) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const events: FollowEvent[] = [];
  let cur: FollowEvent | null = null;
  for (const n of schedule.notes) {
    if (n.on < t0 - 1e-6 || n.on >= t1 - 1e-6) continue;
    const hand = handOf(n.staff, opts.staves);
    if (listen !== 'both' && hand !== listen) continue;
    if (!cur || n.on - cur.t > TOGETHER) {
      const pass = passAt(n.on);
      cur = { i: events.length, t: n.on, pass, m: passes[pass]?.base ?? '', num: nums[pass] ?? 0, first: false, pitches: [], hands: [], notes: [] };
      events.push(cur);
    }
    const k = cur.pitches.indexOf(n.pitch);
    if (k < 0) {
      cur.pitches.push(n.pitch);
      cur.hands.push(hand);
    }
    cur.notes.push(n.base);
  }
  let lastPass = -1;
  for (const e of events) {
    // Keep pitches sorted with their hands.
    const order = e.pitches.map((p, i) => [p, e.hands[i]] as const).sort((a, b) => a[0] - b[0]);
    e.pitches = order.map((o) => o[0]);
    e.hands = order.map((o) => o[1]);
    e.first = e.pass !== lastPass;
    lastPass = e.pass;
  }
  return { events, from, to };
}
