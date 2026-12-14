import { useSyncExternalStore } from 'react';
import type { Score, ScoreMetro } from '../types';
import { DEFAULT_CONFIG, type MetroConfig } from './engine';
import { clampBpm, fitAccents, parseMeter, type Meter } from './meter';
import { isSoundId } from './sounds';

// The standalone metronome remembers its settings on this device. The
// in-score metronome takes tempo and meter from the score; the percentage
// and voice are kept per score (synced with the reading progress).

const KEY = 'elma.metronome';

function load(): MetroConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<MetroConfig>;
    const c = { ...DEFAULT_CONFIG, ...raw, ramp: { ...DEFAULT_CONFIG.ramp, ...(raw.ramp ?? {}) } };
    if (!isSoundId(c.sound)) c.sound = DEFAULT_CONFIG.sound;
    if (!Array.isArray(c.accents) || c.accents.length !== c.beats) c.accents = DEFAULT_CONFIG.accents.slice(0, c.beats);
    return c;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

let free = typeof localStorage !== 'undefined' ? load() : { ...DEFAULT_CONFIG };
const subs = new Set<() => void>();

export function getFreeConfig(): MetroConfig {
  return free;
}

export function setFreeConfig(patch: Partial<MetroConfig>) {
  free = { ...free, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(free));
  } catch {
    /* private mode */
  }
  subs.forEach((fn) => fn());
}

export function useFreeConfig(): MetroConfig {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    getFreeConfig,
    getFreeConfig,
  );
}

/** Meter for a free config's beats + note. */
export function meterOfConfig(c: Pick<MetroConfig, 'beats' | 'note'>): Meter {
  const sig = c.note === 'dotted' ? `${c.beats * 3}/8` : c.note === 'eighth' ? `${c.beats}/8` : c.note === 'half' ? `${c.beats}/2` : `${c.beats}/4`;
  return parseMeter(sig);
}

export const SCORE_DEFAULT_BPM = 80;

export const DEFAULT_SCORE_METRO: ScoreMetro = { pct: 100 };

export function clampPct(n: number): number {
  return Math.max(40, Math.min(150, Math.round(n)));
}

/** The in-score metronome for a score: its tempo × pct, its meter, and the per-score choices. */
export function scoreConfig(score: Pick<Score, 'tempo' | 'timeSig'>, metro: ScoreMetro | null | undefined, base: MetroConfig): MetroConfig {
  const m = parseMeter(score.timeSig);
  const pct = clampPct(metro?.pct ?? 100);
  const tempo = score.tempo || SCORE_DEFAULT_BPM;
  const sub = metro?.sub && m.subs.includes(metro.sub) ? metro.sub : m.sub;
  return {
    ...base,
    bpm: clampBpm((tempo * pct) / 100),
    beats: m.beats,
    note: m.note,
    sub,
    accents: fitAccents(metro?.accents, m),
    sound: isSoundId(metro?.sound) ? metro!.sound : base.sound,
    countIn: metro?.countIn ?? 1,
    ramp: { ...base.ramp, on: false },
  };
}
