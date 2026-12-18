import type { Schedule } from './schedule';
import { measureAt } from './schedule';

// Where ▶ starts. A measure can be played more than once (repeats, D.S.,
// D.C.), so a measure is a list of passes; picking one goes to the pass
// nearest to where the listener already is, which keeps "a few bars back"
// in the same time through the song.

/** Start times (score seconds) of every pass through a measure, in play order. */
export function passTimes(s: Schedule | null | undefined, base: string): number[] {
  return s ? s.measures.filter((m) => m.base === base).map((m) => m.t) : [];
}

/** Which pass of `base` to use: the one nearest `at`, or the first when there is no position yet. */
export function nearestPass(times: number[], at: number | null): number {
  if (!times.length) return -1;
  if (at === null) return 0;
  let best = 0;
  for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - at) < Math.abs(times[best] - at)) best = i;
  return best;
}

/** Start time of `base` in the pass nearest `at` (first pass when `at` is null). */
export function timeNear(s: Schedule | null | undefined, base: string, at: number | null): number | null {
  const times = passTimes(s, base);
  const i = nearestPass(times, at);
  return i < 0 ? null : times[i];
}

/** The measure (engraved id) sounding at `t`. */
export function measureOfTime(s: Schedule | null | undefined, t: number): string | null {
  if (!s) return null;
  const i = measureAt(s, t);
  return i >= 0 ? s.measures[i].base : null;
}

/**
 * Where ▶ starts when nothing is playing:
 * - where it was paused (or the measure picked by holding it, or 跳到), if that measure is on screen;
 * - otherwise the start of the A–B stretch, when there is one;
 * - otherwise the first measure on screen: turning the page means "play what I am looking at"
 *   (in the pass nearest to where it was paused).
 */
export function startTime(
  s: Schedule | null | undefined,
  o: { paused: number | null; onScreen: (base: string) => boolean; firstShown: string | null; atTop: boolean; loop?: { from: number } | null },
): number {
  if (o.paused !== null) {
    const m = measureOfTime(s, o.paused);
    if (m && o.onScreen(m)) return o.paused;
  }
  if (o.loop) return o.loop.from;
  if (o.atTop || !o.firstShown) return 0;
  return timeNear(s, o.firstShown, o.paused) ?? 0;
}
