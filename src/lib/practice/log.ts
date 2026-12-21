import type { Follower } from '../follow/follower';
import type { PracticeLog, Session } from '../types';

// What practising leaves behind: per sitting (in the 日記's session record)
// how many rounds, how many notes right and wrong, and where the mistakes
// were. The 錯誤熱點 and 今天該加強 are worked out from recent sittings.

/** A round counts as played right from this share of right notes. */
export const CLEAN = 0.9;

type Errors = Record<string, [number, number]>;

function emptyLog(input: 'mic' | 'midi'): PracticeLog {
  return { rounds: 0, clean: 0, correct: 0, missed: 0, wrong: 0, err: {}, input };
}

export function isEmpty(l: PracticeLog | null | undefined): boolean {
  return !l || (l.rounds === 0 && l.correct === 0 && l.missed === 0 && l.wrong === 0);
}

/**
 * Keeps what a follower counted that has not been written to the 日記 yet.
 * Followers come and go (a new A–B stretch makes a new one); `absorb` takes
 * the part of a follower's counts that is new since it last looked.
 */
export class Tally {
  private log: PracticeLog;
  private seen = new WeakMap<Follower, { rounds: number; correct: number; missed: number; wrong: number; err: Map<number, [number, number]> }>();

  constructor(input: 'mic' | 'midi') {
    this.log = emptyLog(input);
  }

  absorb(f: Follower, extra: { loop?: [number, number] | null; pct?: number | null; input: 'mic' | 'midi' }) {
    const s = this.seen.get(f) ?? { rounds: 0, correct: 0, missed: 0, wrong: 0, err: new Map() };
    const l = this.log;
    for (const r of f.rounds.slice(s.rounds)) {
      if (!r.complete) continue;
      l.rounds += 1;
      if (r.accuracy >= CLEAN) l.clean += 1;
    }
    const played = f.correct - s.correct + (f.missed - s.missed) + (f.wrong - s.wrong) > 0;
    l.correct += f.correct - s.correct;
    l.missed += f.missed - s.missed;
    l.wrong += f.wrong - s.wrong;
    const err = new Map<number, [number, number]>();
    for (const [num, [r, h]] of f.errors) {
      const [r0, h0] = s.err.get(num) ?? [0, 0];
      if (r > r0 || h > h0) {
        const cur = l.err[num] ?? [0, 0];
        l.err[num] = [cur[0] + r - r0, cur[1] + h - h0];
      }
      err.set(num, [r, h]);
    }
    this.seen.set(f, { rounds: f.rounds.length, correct: f.correct, missed: f.missed, wrong: f.wrong, err });
    l.input = extra.input;
    // The stretch practised, once something was played in it (a later whole-piece pass keeps it).
    if (played && extra.loop) l.loop = extra.loop;
    if (extra.pct !== undefined) l.pct = extra.pct;
  }

  /** What has gathered since the last take, or null if nothing was played. */
  take(): PracticeLog | null {
    const l = this.log;
    this.log = emptyLog(l.input);
    return isEmpty(l) ? null : l;
  }

  peek(): PracticeLog {
    return this.log;
  }
}

// ---- the 日記 asks for it when it writes a sitting -----------------------------------

type Collector = () => PracticeLog | null;
const collectors = new Map<string, Collector>();
const flushers = new Map<string, Set<() => void>>();

/** The score view registers where its practice counts can be fetched. */
export function registerCollector(scoreId: string, fn: Collector): () => void {
  collectors.set(scoreId, fn);
  return () => {
    if (collectors.get(scoreId) === fn) collectors.delete(scoreId);
  };
}

export function collectPractice(scoreId: string): PracticeLog | null {
  return collectors.get(scoreId)?.() ?? null;
}

const doneNotes = new Map<string, string[]>();

/** 「練好了」 on a practice step: a line for today's 日記, written with the sitting. */
export function noteDone(scoreId: string, text: string) {
  doneNotes.set(scoreId, [...(doneNotes.get(scoreId) ?? []), text]);
}

export function collectDone(scoreId: string): string[] {
  const list = doneNotes.get(scoreId) ?? [];
  doneNotes.delete(scoreId);
  return list;
}

/** The session tracker listens: 「結束，寫進日記」 writes the sitting right away. */
export function onFlushRequest(scoreId: string, fn: () => void): () => void {
  const set = flushers.get(scoreId) ?? new Set();
  set.add(fn);
  flushers.set(scoreId, set);
  return () => set.delete(fn);
}

export function requestFlush(scoreId: string) {
  flushers.get(scoreId)?.forEach((fn) => fn());
}

// ---- heat map and weak spots -------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

/** Mistakes per measure over recent sittings (older days count a little less). */
export function heatOf(sessions: Session[], now: number, extra?: Errors | null, days = 14): Map<number, [number, number]> {
  const heat = new Map<number, [number, number]>();
  const add = (err: Errors, w: number) => {
    for (const [k, [r, l]] of Object.entries(err)) {
      const cur = heat.get(Number(k)) ?? [0, 0];
      heat.set(Number(k), [cur[0] + r * w, cur[1] + l * w]);
    }
  };
  for (const s of sessions) {
    if (!s.practice?.err || s.deleted) continue;
    const age = (now - s.startedAt) / DAY;
    if (age > days) continue;
    add(s.practice.err, age < 1 ? 1 : Math.max(0.4, 1 - age / (days * 1.5)));
  }
  if (extra) add(extra, 1);
  return heat;
}

/** Heat level 0–4 for a number of mistakes. */
export function heatLevel(n: number): number {
  if (n < 0.5) return 0;
  if (n < 1.5) return 1;
  if (n < 3.5) return 2;
  if (n < 5.5) return 3;
  return 4;
}

export type WeakSpot = { from: number; to: number; errors: number; hand: 'right' | 'left' | 'both' };

/** 今天該加強: the stretches with the most mistakes, a few measures each. */
export function weakSpots(heat: Map<number, [number, number]>, max = 3, longest = 6): WeakSpot[] {
  const nums = [...heat.keys()].filter((k) => heat.get(k)![0] + heat.get(k)![1] >= 1).sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const n of nums) {
    const g = groups[groups.length - 1];
    // Measures next to each other (one clean measure between is still one stretch).
    if (g && n - g[g.length - 1] <= 2 && n - g[0] < longest) g.push(n);
    else groups.push([n]);
  }
  const spots = groups.map((g) => {
    let r = 0;
    let l = 0;
    for (const n of g) {
      r += heat.get(n)![0];
      l += heat.get(n)![1];
    }
    const hand: WeakSpot['hand'] = r >= l * 2 ? 'right' : l >= r * 2 ? 'left' : 'both';
    return { from: g[0], to: g[g.length - 1], errors: Math.round(r + l), hand };
  });
  return spots
    .filter((s) => s.errors >= 2)
    .sort((a, b) => b.errors - a.errors)
    .slice(0, max);
}

/** Days of a log merged for the 日記: rounds, accuracy. */
export function sumLogs(logs: (PracticeLog | null | undefined)[]): { rounds: number; clean: number; accuracy: number | null } {
  let rounds = 0;
  let clean = 0;
  let correct = 0;
  let all = 0;
  for (const l of logs) {
    if (!l) continue;
    rounds += l.rounds;
    clean += l.clean;
    correct += l.correct;
    all += l.correct + l.missed + l.wrong;
  }
  return { rounds, clean, accuracy: all ? correct / all : null };
}
