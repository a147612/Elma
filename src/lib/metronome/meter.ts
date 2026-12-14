// Meter, accents and tempo helpers for the metronome. Pure, unit tested.

export type BeatNote = 'half' | 'quarter' | 'dotted' | 'eighth';

export type Meter = {
  /** As written, e.g. "6/8". */
  sig: string;
  /** Clicks per bar at sub = 1. */
  beats: number;
  /** What one click is worth. */
  note: BeatNote;
  /** Subdivisions that make sense for this beat. */
  subs: number[];
  /** Default subdivision. */
  sub: number;
  /** Default accent pattern: 2 strong, 1 normal, 0 silent. */
  accents: number[];
};

export const BEAT_NOTE_GLYPH: Record<BeatNote, string> = {
  half: '𝅗𝅥',
  quarter: '♩',
  dotted: '♩.',
  eighth: '♪',
};

export const METERS = ['1/4', '2/4', '3/4', '4/4', '5/4', '6/4', '2/2', '3/8', '6/8', '9/8', '12/8', '5/8', '7/8'];

const SIMPLE_SUBS = [1, 2, 3, 4];

/** Parse a time signature. Unknown input falls back to 4/4. */
export function parseMeter(sig: string | null | undefined): Meter {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(sig ?? '');
  const n = m ? Number(m[1]) : 4;
  const d = m ? Number(m[2]) : 4;
  if (!m || n < 1 || n > 16 || ![2, 4, 8, 16].includes(d)) return parseMeter('4/4');
  const s = `${n}/${d}`;
  if (d === 8 && n % 3 === 0 && n >= 6) {
    const beats = n / 3;
    return { sig: s, beats, note: 'dotted', subs: [1, 3, 6], sub: 1, accents: strong(beats) };
  }
  if (d === 8 || d === 16) {
    return { sig: s, beats: n, note: 'eighth', subs: [1, 2], sub: 1, accents: groupedAccents(n) };
  }
  if (d === 2) return { sig: s, beats: n, note: 'half', subs: SIMPLE_SUBS, sub: 1, accents: strong(n) };
  // Six beats in a bar of quarters is two groups of three.
  if (n === 6) return { sig: s, beats: n, note: 'quarter', subs: SIMPLE_SUBS, sub: 1, accents: [2, 1, 1, 2, 1, 1] };
  return { sig: s, beats: n, note: 'quarter', subs: SIMPLE_SUBS, sub: 1, accents: strong(n) };
}

function strong(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i === 0 && n > 1 ? 2 : 1));
}

/** Odd eighth meters group in twos and threes: 5 = 3+2, 7 = 2+2+3. */
export function groupedAccents(n: number): number[] {
  const groups: Record<number, number[]> = { 5: [3, 2], 7: [2, 2, 3], 8: [3, 3, 2], 10: [3, 3, 2, 2], 11: [3, 3, 3, 2] };
  const g = groups[n];
  if (!g) return strong(n);
  const out: number[] = [];
  for (const len of g) for (let i = 0; i < len; i++) out.push(i === 0 ? 2 : 1);
  return out;
}

/** Accent pattern resized to `beats`, keeping what fits. */
export function fitAccents(accents: number[] | null | undefined, meter: Meter): number[] {
  if (!accents || accents.length !== meter.beats) return meter.accents.slice();
  return accents.map((a) => (a === 0 || a === 2 ? a : 1));
}

export function subLabel(sub: number, note: BeatNote): string {
  if (sub === 1) return '不細分';
  if (note === 'dotted') return sub === 3 ? '♪ 八分音符' : '♬ 十六分音符';
  if (note === 'eighth') return '♬ 十六分音符';
  if (note === 'half') return sub === 2 ? '♩ 四分音符' : sub === 3 ? '三連音' : '♪ 八分音符';
  return sub === 2 ? '♫ 八分音符' : sub === 3 ? '三連音' : '♬ 十六分音符';
}

export function accentLabel(accents: number[]): string {
  const strongBeats = accents.map((a, i) => (a === 2 ? i + 1 : 0)).filter(Boolean);
  const muted = accents.filter((a) => a === 0).length;
  const s = strongBeats.length ? `第 ${strongBeats.join('、')} 拍` : '沒有重音';
  return muted ? `${s} · ${muted} 拍靜音` : s;
}

// ---- tempo ------------------------------------------------------------------------

export const MIN_BPM = 20;
export const MAX_BPM = 300;

export function clampBpm(n: number): number {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(n)));
}

const MARKS: [number, string, string][] = [
  [40, 'Grave', '極慢板'],
  [60, 'Largo', '廣板'],
  [76, 'Adagio', '慢板'],
  [108, 'Andante', '行板'],
  [120, 'Moderato', '中板'],
  [168, 'Allegro', '快板'],
  [200, 'Presto', '急板'],
  [Infinity, 'Prestissimo', '最急板'],
];

/** Italian tempo word for a quarter-note tempo. */
export function tempoMark(bpm: number): { it: string; zh: string } {
  const m = MARKS.find(([lim]) => bpm < lim)!;
  return { it: m[1], zh: m[2] };
}

/** Quarter-note equivalent, so tempo words fit any beat note. */
export function quarterBpm(bpm: number, note: BeatNote): number {
  return note === 'half' ? bpm * 2 : note === 'dotted' ? bpm * 1.5 : note === 'eighth' ? bpm / 2 : bpm;
}

/**
 * Tap tempo: average of the recent intervals. A pause longer than 2 s starts
 * over. Returns the new tap list and the tempo once there are two taps.
 */
export function tapTempo(taps: number[], now: number): { taps: number[]; bpm: number | null } {
  const recent = taps.length && now - taps[taps.length - 1] > 2000 ? [] : taps;
  const next = [...recent, now].slice(-6);
  if (next.length < 2) return { taps: next, bpm: null };
  const gaps: number[] = [];
  for (let i = 1; i < next.length; i++) gaps.push(next[i] - next[i - 1]);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  return { taps: next, bpm: clampBpm(60000 / avg) };
}

/** Where a pulse falls: bar, beat in the bar, subdivision in the beat. */
export function pulsePosition(pulse: number, beats: number, sub: number) {
  const perBar = beats * sub;
  const bar = Math.floor(pulse / perBar);
  const inBar = pulse - bar * perBar;
  return { bar, beat: Math.floor(inBar / sub), sub: inBar % sub };
}

export type Ramp = { on: boolean; every: number; step: number; target: number };

/** Tempo for a bar when speeding up gradually: +step every `every` bars, up to target. */
export function rampedBpm(start: number, bar: number, ramp: Ramp): number {
  if (!ramp.on || ramp.every < 1) return start;
  const n = Math.floor(bar / ramp.every);
  if (ramp.target >= start) return Math.min(ramp.target, start + n * ramp.step);
  return Math.max(ramp.target, start - n * ramp.step);
}
