import { useSyncExternalStore } from 'react';
import { playbackSession } from '../audioSession';
import { clampBpm, pulsePosition, rampedBpm, type BeatNote, type Ramp } from './meter';
import { clickFrequencies, soundBuffer, type Level, type SoundId } from './sounds';

// One metronome for the whole app, so it keeps time while you move between
// the 節拍器 tab and a score. Web Audio schedules each click a little ahead
// of time ("lookahead"), which keeps it steady even when the page is busy.

export type MetroConfig = {
  bpm: number;
  beats: number;
  note: BeatNote;
  sub: number;
  /** Per beat: 2 strong, 1 normal, 0 silent. */
  accents: number[];
  sound: SoundId;
  /** 0–1. */
  volume: number;
  ramp: Ramp;
  /** Bars of count-in before the first bar. */
  countIn: number;
};

export type MetroSource = { kind: 'free' } | { kind: 'score'; scoreId: string; title: string };

export type MetroState = {
  playing: boolean;
  config: MetroConfig;
  source: MetroSource;
  /** Tempo right now (differs from config.bpm while speeding up). */
  bpm: number;
};

export type Tick = { beat: number; sub: number; bar: number; countIn: boolean; at: number };

const LOOKAHEAD = 0.12; // seconds of audio scheduled ahead
const INTERVAL = 25; // ms between scheduler runs

export const DEFAULT_CONFIG: MetroConfig = {
  bpm: 96,
  beats: 4,
  note: 'quarter',
  sub: 1,
  accents: [2, 1, 1, 1],
  sound: 'wood',
  volume: 0.8,
  ramp: { on: false, every: 8, step: 2, target: 120 },
  countIn: 0,
};

let state: MetroState = { playing: false, config: DEFAULT_CONFIG, source: { kind: 'free' }, bpm: DEFAULT_CONFIG.bpm };
let tick: Tick | null = null;
const subs = new Set<() => void>();
const tickSubs = new Set<() => void>();

function emit() {
  subs.forEach((fn) => fn());
}
function emitTick() {
  tickSubs.forEach((fn) => fn());
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let raf = 0;
let pulse = 0;
let nextTime = 0;
let queue: (Tick & { time: number })[] = [];
let wakeLock: { release(): Promise<void> } | null = null;
/** Clicks just played or about to be, in performance.now() time: score following ignores them. */
let clicks: { at: number; freqs: number[] }[] = [];

function audio(): AudioContext {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  return ctx;
}


async function keepAwake(on: boolean) {
  try {
    if (on && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen') ?? null;
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.playing) {
      wakeLock = null;
      void keepAwake(true);
      void ctx?.resume();
    }
  });
}

function countInPulses(c: MetroConfig) {
  return c.countIn * c.beats * c.sub;
}

function schedule() {
  const c = state.config;
  const a = ctx!;
  while (nextTime < a.currentTime + LOOKAHEAD) {
    const cin = countInPulses(c);
    const counting = pulse < cin;
    const p = counting ? pulse : pulse - cin;
    const pos = pulsePosition(p, c.beats, c.sub);
    const bpm = counting ? c.bpm : rampedBpm(c.bpm, pos.bar, c.ramp);
    if (bpm !== state.bpm && pos.beat === 0 && pos.sub === 0) {
      state = { ...state, bpm };
      emit();
    }
    let level: Level | null;
    if (counting) level = pos.sub === 0 ? 'count' : null;
    else if (pos.sub > 0) level = 'sub';
    else {
      const acc = c.accents[pos.beat] ?? 1;
      level = acc === 0 ? null : acc === 2 ? 'strong' : 'beat';
    }
    if (level) {
      const src = a.createBufferSource();
      src.buffer = soundBuffer(a, c.sound, level);
      src.connect(master!);
      src.start(nextTime);
      clicks.push({ at: performance.now() + (nextTime - a.currentTime) * 1000, freqs: clickFrequencies(c.sound, level) });
      if (clicks.length > 12) clicks.shift();
    }
    queue.push({ ...pos, countIn: counting, time: nextTime, at: 0 });
    nextTime += 60 / (bpm * c.sub);
    pulse++;
  }
}

function draw() {
  if (!ctx || !state.playing) return;
  const now = ctx.currentTime;
  let latest: (Tick & { time: number }) | null = null;
  while (queue.length && queue[0].time <= now) latest = queue.shift()!;
  if (latest) {
    tick = { beat: latest.beat, sub: latest.sub, bar: latest.bar, countIn: latest.countIn, at: performance.now() };
    emitTick();
  }
  raf = requestAnimationFrame(draw);
}

export const metronome = {
  get state() {
    return state;
  },

  /** Start (or restart) with a config. Call from a tap so audio may start. */
  start(config: MetroConfig, source: MetroSource) {
    playbackSession();
    const a = audio();
    void a.resume();
    master!.gain.value = config.volume;
    // Warm the sound cache before the first click.
    soundBuffer(a, config.sound, 'strong');
    if (timer) clearInterval(timer);
    cancelAnimationFrame(raf);
    pulse = 0;
    queue = [];
    nextTime = a.currentTime + 0.06;
    state = { playing: true, config: { ...config, bpm: clampBpm(config.bpm) }, source, bpm: clampBpm(config.bpm) };
    tick = null;
    emit();
    emitTick();
    timer = setInterval(schedule, INTERVAL);
    schedule();
    raf = requestAnimationFrame(draw);
    void keepAwake(true);
  },

  stop() {
    if (timer) clearInterval(timer);
    timer = null;
    cancelAnimationFrame(raf);
    queue = [];
    tick = null;
    state = { ...state, playing: false, bpm: state.config.bpm };
    emit();
    emitTick();
    void keepAwake(false);
  },

  /** Change settings; a running metronome picks them up from the next click. */
  update(patch: Partial<MetroConfig>) {
    const config = { ...state.config, ...patch };
    if (patch.bpm !== undefined) config.bpm = clampBpm(patch.bpm);
    const meterChanged = patch.beats !== undefined && patch.beats !== state.config.beats;
    const subChanged = patch.sub !== undefined && patch.sub !== state.config.sub;
    state = { ...state, config, bpm: patch.bpm !== undefined || !state.playing ? config.bpm : state.bpm };
    if (master) master.gain.value = config.volume;
    if (state.playing && (meterChanged || subChanged)) {
      // Restart the bar so the downbeat lands where you expect.
      pulse = countInPulses(config);
      queue = [];
    }
    if (patch.bpm !== undefined && state.playing && config.ramp.on) {
      // A manual tempo change restarts the gradual speed-up from here.
      pulse = countInPulses(config) + (pulse % (config.beats * config.sub));
    }
    emit();
  },

  /** Play one click now, e.g. to preview a sound. */
  preview(sound: SoundId) {
    playbackSession();
    const a = audio();
    void a.resume();
    master!.gain.value = state.config.volume;
    const src = a.createBufferSource();
    src.buffer = soundBuffer(a, sound, 'strong');
    src.connect(master!);
    src.start();
  },
};

/** Clicks of the last moments (performance.now() ms and their frequencies). */
export function recentClicks(): readonly { at: number; freqs: number[] }[] {
  return state.playing ? clicks : [];
}

export function useMetronome(): MetroState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}

export function useTick(): Tick | null {
  return useSyncExternalStore(
    (fn) => {
      tickSubs.add(fn);
      return () => tickSubs.delete(fn);
    },
    () => tick,
    () => tick,
  );
}
