// Metronome voices, synthesised once per AudioContext (no sound files to load).

export type SoundId = 'wood' | 'click' | 'bell' | 'piano' | 'beep';

export const SOUNDS: { id: SoundId; label: string }[] = [
  { id: 'wood', label: '木魚' },
  { id: 'click', label: '清脆 Click' },
  { id: 'bell', label: '鈴' },
  { id: 'piano', label: '鋼琴單音' },
  { id: 'beep', label: '電子音' },
];

export function isSoundId(s: unknown): s is SoundId {
  return SOUNDS.some((x) => x.id === s);
}

/** strong = accented beat, beat = other beats, sub = subdivisions, count = count-in. */
export type Level = 'strong' | 'beat' | 'sub' | 'count';

type Voice = (t: number, f: number) => number;

function render(ctx: BaseAudioContext, seconds: number, freq: number, voice: Voice, gain: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(seconds * sr));
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    d[i] = voice(i / sr, freq);
    peak = Math.max(peak, Math.abs(d[i]));
  }
  const k = peak ? gain / peak : 0;
  // Short fade at the end so nothing clicks.
  const fade = Math.min(n, Math.floor(sr * 0.004));
  for (let i = 0; i < n; i++) d[i] *= k * (i > n - fade ? (n - i) / fade : 1);
  return buf;
}

// Deterministic noise so every device sounds the same.
function noise(t: number): number {
  const x = Math.sin(t * 12_989.8 + 78.233) * 43_758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

const wood: Voice = (t, f) => {
  const env = Math.exp(-t * 55);
  return env * (Math.sin(2 * Math.PI * f * t) * 0.8 + Math.sin(2 * Math.PI * f * 1.48 * t) * 0.35) + noise(t) * Math.exp(-t * 400) * 0.25;
};

const click: Voice = (t, f) => Math.exp(-t * 260) * (Math.sin(2 * Math.PI * f * t) * 0.6 + noise(t) * 0.4);

const bell: Voice = (t, f) => {
  const partials: [number, number, number][] = [
    [1, 1, 5],
    [2.76, 0.5, 8],
    [5.4, 0.25, 13],
    [8.93, 0.12, 20],
  ];
  let s = 0;
  for (const [r, a, k] of partials) s += a * Math.exp(-t * k) * Math.sin(2 * Math.PI * f * r * t);
  return s * Math.min(1, t * 800);
};

const piano: Voice = (t, f) => {
  let s = 0;
  const B = 0.0004; // string stiffness: partials run slightly sharp
  for (let n = 1; n <= 8; n++) {
    const fn = f * n * Math.sqrt(1 + B * n * n);
    s += (1 / Math.pow(n, 1.4)) * Math.exp(-t * (3 + n * 1.6)) * Math.sin(2 * Math.PI * fn * t);
  }
  const hammer = noise(t) * Math.exp(-t * 300) * 0.08;
  return (s + hammer) * Math.min(1, t * 500);
};

const beep: Voice = (t, f) => {
  const env = t < 0.05 ? 1 : Math.exp(-(t - 0.05) * 80);
  return env * Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.5 * Math.min(1, t * 2000);
};

const SPEC: Record<SoundId, { voice: Voice; len: number; f: Record<Level, number> }> = {
  wood: { voice: wood, len: 0.09, f: { strong: 1250, beat: 950, sub: 820, count: 1500 } },
  click: { voice: click, len: 0.03, f: { strong: 3800, beat: 2600, sub: 2200, count: 4400 } },
  bell: { voice: bell, len: 0.5, f: { strong: 1760, beat: 1320, sub: 1175, count: 2093 } },
  piano: { voice: piano, len: 0.7, f: { strong: 880, beat: 659.3, sub: 523.3, count: 1046.5 } },
  beep: { voice: beep, len: 0.09, f: { strong: 1500, beat: 1000, sub: 800, count: 1800 } },
};

const RATIOS: Record<SoundId, number[]> = {
  wood: [1, 1.48],
  click: [1],
  bell: [1, 2.76, 5.4, 8.93],
  piano: [1, 2, 3, 4, 5, 6, 7, 8],
  beep: [1, 3, 5, 7],
};

/** Frequencies a click is made of, so score following can tell it from a note. */
export function clickFrequencies(id: SoundId, level: Level): number[] {
  const f = SPEC[id].f[level];
  return RATIOS[id].map((r) => f * r);
}

const GAIN: Record<Level, number> = { strong: 0.9, beat: 0.62, sub: 0.32, count: 0.75 };

const cache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

export function soundBuffer(ctx: BaseAudioContext, id: SoundId, level: Level): AudioBuffer {
  let m = cache.get(ctx);
  if (!m) {
    m = new Map();
    cache.set(ctx, m);
  }
  const key = `${id}:${level}`;
  let b = m.get(key);
  if (!b) {
    const s = SPEC[id];
    b = render(ctx, s.len, s.f[level], s.voice, GAIN[level]);
    m.set(key, b);
  }
  return b;
}
