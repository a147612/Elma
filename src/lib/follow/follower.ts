import type { FollowEvent, Hand, Segment } from './events';

// Score following: where in the piece is the person playing?
//
// A small hidden Markov model over the events of the piece (see events.ts).
// After each thing heard — keys pressed on a MIDI piano, or a note attack
// picked up by the microphone — the belief moves on: usually to the next
// event, sometimes a little further (a note was missed), sometimes it stays
// (the rest of a chord, a note struck again), rarely back a few events
// (playing a bit again), and very rarely anywhere at all (starting over from
// another measure, most likely at the start of a measure). A sound that fits
// nothing near the current place is taken as a wrong note or a noise and
// does not move it. Nothing here depends on tempo, so stopping, slowing down
// or getting stuck never loses the place.
//
// Along the way it counts what went right and wrong per measure and per
// hand, and in "rounds": one pass through the stretch being practised.

export type Observation =
  /** Keys from a MIDI piano pressed together. `t` in seconds. */
  | { kind: 'keys'; pitches: number[]; t: number }
  /** A note attack from the microphone: rise in loudness per MIDI pitch (index 0–127). */
  | { kind: 'sound'; v: Float32Array; t: number };

export type Move = 'start' | 'same' | 'next' | 'skip' | 'back' | 'restart' | 'jump' | 'wrap' | 'noise';

export type RoundResult = {
  n: number;
  /** Played through to the end of the stretch (not started over halfway). */
  complete: boolean;
  correct: number;
  missed: number;
  wrong: number;
  /** 0–1. */
  accuracy: number;
};

export type FollowUpdate = {
  /** Event index the player is at, −1 before the first note. */
  pos: number;
  move: Move;
  /** The observation counted as playing (not a wrong note or a noise). */
  heard: boolean;
  /** A round just ended (the stretch was played through, or started over). */
  round?: RoundResult;
};

export type MeasureErrors = Map<number, [right: number, left: number]>;

const LOCAL: Record<number, number> = { 0: 0.1, 1: 0.7, 2: 0.07, 3: 0.03, 4: 0.015, 5: 0.007, 6: 0.005, 7: 0.004, 8: 0.003, [-1]: 0.012, [-2]: 0.004, [-3]: 0.003, [-4]: 0.002 };
// The rest of a chord, or keys pressed together but heard a moment apart.
const QUICK: Record<number, number> = { 0: 0.55, 1: 0.35, 2: 0.03, 3: 0.01, 4: 0.005, [-1]: 0.005 };
const JUMP = 0.02;
// After a pause people often start again somewhere: listen more widely.
const JUMP_AFTER_PAUSE = 0.2;
const PAUSE = 1.5;
const FIRST_WEIGHT = 6;
const MAX_SKIP = 8;
// Skipping ahead faster than the notes in between could have been played is
// unlikely: once the playing speed is known, such skips are scaled down.
const SKIP_FLOOR = 0.03;
const RATE_SAMPLES = 3;

const MODEL = {
  keys: { quick: 0.09, noiseP: 0.12, noiseL: 0.25, miss: 0.02 },
  sound: { quick: 0.06, noiseP: 0.2, noiseL: 0.1, miss: 0.02 },
};

/** Overtones of a piano note, in semitones above it, and how strong they show. */
export const PARTIALS: [number, number][] = [
  [0, 1],
  [12, 0.6],
  [19, 0.45],
  [24, 0.35],
  [28, 0.28],
  [31, 0.22],
  [34, 0.18],
  [36, 0.15],
];

type Template = { idx: number[]; w: number[] };

function templateOf(e: FollowEvent): Template {
  const acc = new Map<number, number>();
  for (const p of e.pitches) for (const [d, w] of PARTIALS) if (p + d < 128) acc.set(p + d, (acc.get(p + d) ?? 0) + w);
  const idx = [...acc.keys()];
  let norm = 0;
  for (const k of idx) norm += acc.get(k)! ** 2;
  norm = Math.sqrt(norm) || 1;
  return { idx, w: idx.map((k) => acc.get(k)! / norm) };
}

/** Cosine similarity between a heard attack and what an event should sound like. */
export function soundFit(v: Float32Array, tpl: Template, vNorm: number): number {
  if (!vNorm) return 0;
  let dot = 0;
  for (let i = 0; i < tpl.idx.length; i++) dot += v[tpl.idx[i]] * tpl.w[i];
  return Math.max(0, dot / vNorm);
}

export function keysFit(pitches: number[], e: FollowEvent): number {
  let hit = 0;
  for (const p of pitches) if (e.pitches.includes(p)) hit++;
  if (!hit) return 0;
  return (hit / pitches.length) * (0.55 + 0.45 * Math.min(1, hit / e.pitches.length));
}

type RoundState = { n: number; startedAt: number; correct: number; missed: number; wrong: number; reached: Set<number> };

export class Follower {
  readonly events: FollowEvent[];
  readonly from: number;
  readonly to: number;
  readonly n: number;
  /** Event the player is at; −1 before the first note. */
  pos = -1;
  /** Errors per measure number: [right hand, left hand]. */
  readonly errors: MeasureErrors = new Map();
  readonly rounds: RoundResult[] = [];
  /** Notes (or, from the microphone, events) played right so far; notes missed; wrong keys. */
  correct = 0;
  missed = 0;
  wrong = 0;

  private alpha: Float64Array;
  private pred: Float64Array;
  private jumpW: Float64Array;
  private templates: Template[] | null = null;
  private lastT = -Infinity;
  /** When the last note counted as playing was heard. */
  private heardT = -Infinity;
  /** Playing speed: score seconds per second (log, smoothed), once a few steps were heard. */
  private logRate = 0;
  private rateN = 0;
  private start: number;
  /** Keys heard at each event (MIDI), to find the notes of a chord left out. */
  private played = new Map<number, Set<number>>();
  private round: RoundState;

  constructor(
    seg: Segment,
    readonly kind: 'keys' | 'sound',
    opts: { start?: number } = {},
  ) {
    this.events = seg.events;
    this.from = seg.from;
    this.to = seg.to;
    this.n = seg.events.length;
    this.alpha = new Float64Array(this.n);
    this.pred = new Float64Array(this.n);
    this.jumpW = new Float64Array(this.n);
    let sum = 0;
    for (const e of this.events) sum += e.first ? FIRST_WEIGHT : 1;
    for (const e of this.events) this.jumpW[e.i] = (e.first ? FIRST_WEIGHT : 1) / (sum || 1);
    this.start = Math.max(0, Math.min(this.n - 1, opts.start ?? 0));
    this.round = this.newRound(1, this.start);
    this.resetBelief(this.start);
  }

  /** Where the next note is expected: the start, or after what was played. */
  get expected(): number {
    if (!this.n) return -1;
    return this.pos < 0 ? this.start : (this.pos + 1) % this.n;
  }

  get event(): FollowEvent | null {
    return this.pos >= 0 ? this.events[this.pos] : null;
  }

  /** The round in progress. */
  get current(): { n: number; accuracy: number | null; correct: number; missed: number; wrong: number } {
    const r = this.round;
    const all = r.correct + r.missed + r.wrong;
    return { n: r.n, accuracy: all ? r.correct / all : null, correct: r.correct, missed: r.missed, wrong: r.wrong };
  }

  /** Put the follower at an event (a tap on a measure): the next note heard is expected there. */
  moveTo(i: number) {
    if (!this.n) return;
    const s = Math.max(0, Math.min(this.n - 1, i));
    this.start = s;
    this.pos = -1;
    this.played.clear();
    this.resetBelief(s);
  }

  /** First event of a measure (by number) in the segment, or −1. */
  eventOfMeasure(num: number): number {
    const e = this.events.find((x) => x.num === num);
    return e ? e.i : -1;
  }

  observe(o: Observation): FollowUpdate {
    if (!this.n) return { pos: -1, move: 'noise', heard: false };
    const m = MODEL[o.kind];
    const gap = o.t - this.lastT;
    const quick = gap < m.quick;
    const jump = gap > PAUSE ? JUMP_AFTER_PAUSE : JUMP;
    this.lastT = o.t;

    // ---- predict ----
    const pred = this.pred;
    if (this.pos < 0) {
      pred.set(this.alpha);
    } else {
      pred.fill(0);
      const w = quick ? QUICK : LOCAL;
      const n = this.n;
      const since = o.t - this.heardT;
      const timed = !quick && this.rateN >= RATE_SAMPLES && since < PAUSE;
      const rate = Math.exp(this.logRate);
      for (let e = 0; e < n; e++) {
        const a = this.alpha[e];
        if (a < 1e-12) continue;
        for (const k in w) {
          const d = Number(k);
          let p = w[d];
          if (timed && d >= 2 && e + d < n) {
            // Half the written time still passes (rushing, a hurried miss).
            const need = (0.5 * (this.events[e + d].t - this.events[e].t)) / rate;
            if (need > since) p *= Math.max(SKIP_FLOOR, (since / need) ** 1.5);
          }
          pred[(e + d + n) % n] += a * p;
        }
      }
      const keep = 1 - jump;
      for (let e = 0; e < n; e++) pred[e] = pred[e] * keep + jump * this.jumpW[e];
    }

    // ---- update ----
    let vNorm = 0;
    if (o.kind === 'sound') {
      if (!this.templates) this.templates = this.events.map(templateOf);
      for (let k = 0; k < o.v.length; k++) vNorm += o.v[k] * o.v[k];
      vNorm = Math.sqrt(vNorm);
    }
    const next = new Float64Array(this.n);
    const match = new Float64Array(this.n);
    let total = 0;
    for (let e = 0; e < this.n; e++) {
      const fit = o.kind === 'keys' ? keysFit(o.pitches, this.events[e]) : soundFit(o.v, this.templates![e], vNorm);
      const L = o.kind === 'keys' ? m.miss + (1 - m.miss) * fit : m.miss + Math.exp(6 * (fit - 1));
      match[e] = (1 - m.noiseP) * pred[e] * L;
      next[e] = match[e] + m.noiseP * this.alpha[e] * m.noiseL;
      total += next[e];
    }
    if (!(total > 0)) {
      this.resetBelief(this.expected);
      return { pos: this.pos, move: 'noise', heard: false };
    }
    let best = 0;
    for (let e = 0; e < this.n; e++) {
      next[e] /= total;
      if (next[e] > next[best]) best = e;
    }
    this.alpha = next;
    const heard = match[best] / total > next[best] / 2;
    if (!heard) {
      this.noteWrong(o);
      return { pos: this.pos, move: 'noise', heard: false };
    }
    const from = this.pos;
    const u = this.moveOn(best, o);
    if (u.move === 'next' && !quick) this.learnRate(from, best, o.t - this.heardT);
    this.heardT = o.t;
    return u;
  }

  // ---- bookkeeping ----

  private learnRate(from: number, to: number, gap: number) {
    const sg = this.events[to].t - this.events[from].t;
    if (sg < 0.03 || !(gap > 0.02) || gap > PAUSE) return;
    const r = Math.log(Math.max(0.25, Math.min(4, sg / gap)));
    this.logRate = this.rateN ? this.logRate * 0.75 + r * 0.25 : r;
    this.rateN++;
  }

  private resetBelief(s: number) {
    this.alpha.fill(0);
    const rest = 0.2;
    this.alpha[s] = 0.74;
    if (this.n > 1) this.alpha[(s + 1) % this.n] += 0.06;
    for (let e = 0; e < this.n; e++) this.alpha[e] += rest * this.jumpW[e];
  }

  private newRound(n: number, at: number): RoundState {
    return { n, startedAt: at, correct: 0, missed: 0, wrong: 0, reached: new Set() };
  }

  private addError(num: number, hand: Hand, k = 1) {
    const cur = this.errors.get(num) ?? [0, 0];
    cur[hand === 'right' ? 0 : 1] += k;
    this.errors.set(num, cur);
  }

  /** The notes of event `i` that were not played (all of them if it was skipped). */
  private finish(i: number) {
    const e = this.events[i];
    const got = this.played.get(i);
    if (this.kind === 'keys') {
      let missed = 0;
      e.pitches.forEach((p, k) => {
        if (!got?.has(p)) {
          missed++;
          this.addError(e.num, e.hands[k]);
        }
      });
      this.round.missed += missed;
      this.missed += missed;
    } else if (!got) {
      this.round.missed += 1;
      this.missed += 1;
      for (const h of new Set(e.hands)) this.addError(e.num, h);
    }
    this.played.delete(i);
  }

  private hear(i: number, o: Observation) {
    const e = this.events[i];
    this.round.reached.add(i);
    let set = this.played.get(i);
    if (!set) {
      set = new Set();
      this.played.set(i, set);
      if (this.kind === 'sound') {
        this.round.correct += 1;
        this.correct += 1;
      }
    }
    if (o.kind === 'keys') {
      for (const p of o.pitches) {
        if (e.pitches.includes(p) && !set.has(p)) {
          set.add(p);
          this.round.correct += 1;
          this.correct += 1;
        } else if (!e.pitches.includes(p)) {
          this.wrongKey(p, e);
        }
      }
    } else set.add(-1);
  }

  private wrongKey(p: number, near: FollowEvent) {
    this.round.wrong += 1;
    this.wrong += 1;
    let hand: Hand = p >= 60 ? 'right' : 'left';
    let bestD = Infinity;
    near.pitches.forEach((q, k) => {
      if (Math.abs(q - p) < bestD) {
        bestD = Math.abs(q - p);
        hand = near.hands[k];
      }
    });
    this.addError(near.num, hand);
  }

  private noteWrong(o: Observation) {
    // From the microphone a sound that fits nothing is as likely a noise as a
    // wrong note: only a MIDI piano says for sure.
    if (o.kind !== 'keys' || this.pos < 0) return;
    const near = this.events[this.expected];
    for (const p of o.pitches) this.wrongKey(p, near);
  }

  private endRound(complete: boolean, at: number): RoundResult | undefined {
    const r = this.round;
    const all = r.correct + r.missed + r.wrong;
    this.round = this.newRound(r.n + 1, at);
    // Two notes and a restart is not a round.
    if (!complete && r.reached.size < 3) {
      this.round.n = r.n;
      return undefined;
    }
    const res: RoundResult = { n: r.n, complete, correct: r.correct, missed: r.missed, wrong: r.wrong, accuracy: all ? r.correct / all : 0 };
    this.rounds.push(res);
    return res;
  }

  private moveOn(to: number, o: Observation): FollowUpdate {
    const from = this.pos;
    const n = this.n;
    let move: Move;
    let round: RoundResult | undefined;
    if (from < 0) {
      move = 'start';
      this.round.startedAt = to;
    } else if (to === from) {
      move = 'same';
    } else {
      const d = (to - from + n) % n;
      if (d <= MAX_SKIP && to > from) {
        this.finish(from);
        for (let i = from + 1; i < to; i++) this.finish(i);
        move = d === 1 ? 'next' : 'skip';
      } else if (d <= MAX_SKIP && to < from) {
        // Past the end of the stretch and round again to its start.
        this.finish(from);
        for (let i = from + 1; i < n; i++) this.finish(i);
        for (let i = 0; i < to; i++) this.finish(i);
        const enough = this.round.reached.size >= Math.max(3, n * 0.6);
        round = this.endRound(enough, to);
        move = 'wrap';
      } else {
        // Back to an earlier place, or on to a far one: no misses counted.
        this.played.clear();
        const back = to < from;
        const restart = back && this.events[to].pass === this.events[0].pass;
        if (back) {
          // Stopping and going back counts against where it went wrong.
          const stuck = this.events[(from + 1) % n];
          if (from - to > 2) for (const h of new Set(stuck.hands)) this.addError(stuck.num, h);
        }
        if (restart) {
          round = this.endRound(false, to);
          move = 'restart';
        } else move = back ? 'back' : 'jump';
      }
    }
    this.pos = to;
    this.hear(to, o);
    return { pos: to, move, heard: true, round };
  }
}
