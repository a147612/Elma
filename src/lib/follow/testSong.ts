import type { PlayNote, Schedule } from '../music/schedule';

// A made-up piece for tests: a C-major melody over a bass line, built from
// four-bar phrases where the first phrase comes back (like a chorus), so the
// follower has to tell repeated music apart.

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const SCALE = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76];
const BASS = [36, 41, 43, 45, 38, 40];

/** `bars` 4/4 bars at ♩ = `bpm`. Phrase A (bars 1–4) returns at bars 9–12. */
export function testSong(bars = 16, bpm = 90, seed = 7): Schedule {
  const r = rng(seed);
  const beat = 60 / bpm;
  const notes: PlayNote[] = [];
  const measures: Schedule['measures'] = [];
  const phrases = new Map<number, { rh: [number, number][]; lh: number[] }>();
  let id = 0;
  for (let b = 0; b < bars; b++) {
    const t0 = b * 4 * beat;
    measures.push({ id: `m${b + 1}`, base: `m${b + 1}`, t: t0, q: b * 4 });
    const phraseBar = b % 8 < 4 && b >= 8 ? b - 8 : -1;
    let bar = phraseBar >= 0 ? phrases.get(phraseBar) : undefined;
    if (!bar) {
      const rh: [number, number][] = [];
      let k = 2 + Math.floor(r() * 5);
      let q = 0;
      while (q < 4) {
        const len = r() < 0.3 && q <= 3 ? 0.5 : 1;
        rh.push([q, SCALE[k]]);
        q += len;
        k = Math.max(0, Math.min(SCALE.length - 1, k + Math.floor(r() * 5) - 2));
      }
      bar = { rh, lh: [BASS[Math.floor(r() * BASS.length)], BASS[Math.floor(r() * BASS.length)]] };
      phrases.set(b, bar);
    }
    bar.rh.forEach(([q, p], i) => {
      const next = bar!.rh[i + 1]?.[0] ?? 4;
      const on = t0 + q * beat;
      const off = t0 + next * beat;
      notes.push({ id: `n${id}`, base: `n${id++}`, on, off, up: off, pitch: p, vel: 0.6, staff: 1 });
      // Now and then a third under the melody.
      if (q === 0 && b % 3 === 0) notes.push({ id: `n${id}`, base: `n${id++}`, on, off, up: off, pitch: p - 4, vel: 0.5, staff: 1 });
    });
    bar.lh.forEach((p, i) => {
      const on = t0 + i * 2 * beat;
      notes.push({ id: `n${id}`, base: `n${id++}`, on, off: on + 2 * beat, up: on + 2 * beat, pitch: p, vel: 0.5, staff: 2 });
    });
  }
  notes.sort((a, b) => a.on - b.on || a.pitch - b.pitch);
  return { notes, measures, length: bars * 4 * beat };
}

export const numberOfTestMeasure = (id: string) => Number(id.slice(1));
