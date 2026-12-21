import { useSyncExternalStore } from 'react';
import { playbackSession } from '../audioSession';
import { allNotesOff, midiAccess, midiOutput } from '../follow/midi';
import { getSettings } from '../settings';
import { keepAwake, letSleep } from '../wakeLock';
import { Piano, type Voice } from './piano';
import { measureAt, type Schedule } from './schedule';
import type { PlayItem } from '../types';

// One player for the whole app (like the metronome). Notes are handed to Web
// Audio a little ahead of time, so playback stays steady while the page
// scrolls or re-renders. Positions are "score seconds": time at 100 % speed.

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused';

export type PlayerState = {
  status: PlayerStatus;
  scoreId: string | null;
  /** Speed, 0.25–1.5. */
  pct: number;
  /** Score seconds where a paused player will continue. */
  at: number;
  loading: number;
  error: string | null;
};

const LOOKAHEAD = 0.18;
const INTERVAL = 30;

let state: PlayerState = { status: 'idle', scoreId: null, pct: 1, at: 0, loading: 0, error: null };
const subs = new Set<() => void>();
function set(p: Partial<PlayerState>) {
  state = { ...state, ...p };
  syncAwake();
  subs.forEach((fn) => fn());
}

/** The screen stays on while the samples load and while it plays. */
function syncAwake() {
  if (state.status === 'playing' || state.status === 'loading') keepAwake('play');
  else letSleep('play');
}

let ctx: AudioContext | null = null;
let piano: Piano | null = null;
let schedule: Schedule | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let voices: Voice[] = [];
let next = 0; // index of the next note to schedule
// Mapping: ctxTime = ctx0 + (scoreT - t0) / pct
let ctx0 = 0;
let t0 = 0;
let endAt = Infinity;
let onEnd: (() => void) | null = null;

// 設定 ›「用電鋼琴發聲」: notes go to the MIDI piano instead of the samples.
// Note-offs are kept here and sent shortly before they are due, so a pause
// or a re-struck key never leaves a stale note-off queued in the browser.
type MidiOut = NonNullable<ReturnType<typeof midiOutput>>;
let out: MidiOut | null = null;
let offs: { pitch: number; at: number }[] = [];

function midiOut(): MidiOut | null {
  return getSettings().midiOut ? midiOutput() : null;
}

/** performance.now() ms for an AudioContext time. */
function perfAt(c: AudioContext, t: number): number {
  return performance.now() + (t - c.currentTime) * 1000;
}

function sendOffs(until: number) {
  if (!out) return;
  const due = offs.filter((o) => o.at <= until);
  if (!due.length) return;
  offs = offs.filter((o) => o.at > until);
  try {
    for (const o of due) out.send([0x80, o.pitch, 0], o.at);
  } catch {
    out = null; // unplugged
  }
}

function midiNote(c: AudioContext, pitch: number, at: number, vel: number, off: number) {
  if (!out) return;
  const on = perfAt(c, at);
  // The same key again: lift it just before, and forget the older lift.
  if (offs.some((o) => o.pitch === pitch && o.at >= on - 1)) {
    offs = offs.filter((o) => !(o.pitch === pitch && o.at >= on - 1));
    offs.push({ pitch, at: on - 1 });
    sendOffs(on - 1);
  }
  try {
    out.send([0x90, pitch, Math.max(1, Math.min(127, Math.round(vel * 127)))], on);
  } catch {
    out = null;
    return;
  }
  offs.push({ pitch, at: perfAt(c, off) });
}

function audio(): AudioContext {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    piano = new Piano(ctx);
    // iOS: play even with the ring / silent switch on silent.
    playbackSession();
  }
  return ctx;
}

function firstNoteFrom(t: number): number {
  const notes = schedule?.notes ?? [];
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].on < t - 1e-4) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function tick() {
  if (!ctx || !piano || !schedule || state.status !== 'playing') return;
  const now = ctx.currentTime;
  const horizon = t0 + (now + LOOKAHEAD - ctx0) * state.pct;
  const notes = schedule.notes;
  while (next < notes.length && notes[next].on <= horizon) {
    const n = notes[next++];
    if (n.on < t0 - 1e-4 || n.on >= endAt) continue;
    const at = ctx0 + (n.on - t0) / state.pct;
    const off = ctx0 + (Math.min(n.off, endAt) - t0) / state.pct;
    if (out) midiNote(ctx, n.pitch, Math.max(at, now), n.vel, Math.max(off, at + 0.05));
    else {
      const v = piano.play(n.pitch, Math.max(at, now), n.vel, Math.max(off, at + 0.05));
      if (v) voices.push(v);
    }
  }
  sendOffs(perfAt(ctx, now + LOOKAHEAD));
  // Forget voices that have finished.
  if (voices.length > 64) voices = voices.filter((v) => v.end > now - 1);
  if (position() >= Math.min(endAt, schedule.length + 0.3)) {
    const done = onEnd;
    stopVoices(0.4);
    halt();
    set({ status: 'idle', at: 0 });
    done?.();
  }
}

function stopVoices(release = 0.05) {
  const t = ctx?.currentTime ?? 0;
  for (const v of voices) v.stop(t, release);
  voices = [];
  if (out) {
    const o = out as MidiOut & { clear?: () => void };
    try {
      o.clear?.(); // drop notes already queued (where the browser can)
    } catch {
      /* not supported */
    }
    for (const x of offs) {
      try {
        out.send([0x80, x.pitch, 0]);
      } catch {
        break;
      }
    }
    allNotesOff(out);
  }
  offs = [];
}

function halt() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Where playback is now, in score seconds. */
export function position(): number {
  if (state.status !== 'playing' || !ctx) return state.at;
  return Math.max(t0, t0 + (ctx.currentTime - ctx0) * state.pct);
}

export const player = {
  get state() {
    return state;
  },
  get schedule() {
    return schedule;
  },

  /** Replace what is played (new transposition, hands, edits) keeping the position. */
  setSchedule(scoreId: string, s: Schedule) {
    const wasPlaying = state.status === 'playing' && state.scoreId === scoreId;
    const at = state.scoreId === scoreId ? position() : 0;
    schedule = s;
    if (wasPlaying) {
      stopVoices();
      begin(at);
    } else if (state.scoreId !== scoreId) {
      if (state.status === 'playing') {
        stopVoices();
        halt();
      }
      set({ scoreId, status: 'idle', at: 0 });
    }
  },

  /** Must be called from a tap (browsers only start audio after one). */
  async play(scoreId: string, from?: number, opts: { until?: number; onEnd?: () => void } = {}) {
    // Ask for the screen lock inside the tap: iOS refuses the first one after
    // an await (the piano samples can take seconds to load).
    keepAwake('play');
    const c = audio();
    void c.resume();
    if (!schedule || state.scoreId !== scoreId) {
      syncAwake();
      throw new Error('樂譜還沒準備好');
    }
    onEnd = opts.onEnd ?? null;
    endAt = opts.until ?? Infinity;
    const at = from ?? (state.status === 'paused' || state.status === 'idle' ? state.at : position());
    if (getSettings().midiOut) await midiAccess();
    out = midiOut();
    if (!out && !piano!.ready) {
      set({ status: 'loading', loading: 0, error: null });
      try {
        await piano!.load((d, t) => set({ loading: d / t }));
      } catch (e) {
        set({ status: 'idle', error: (e as Error).message });
        throw e;
      }
      if (state.status !== 'loading') return; // stopped while loading
    }
    begin(at);
  },

  pause() {
    if (state.status === 'loading') {
      set({ status: 'idle' });
      return;
    }
    if (state.status !== 'playing') return;
    const at = position();
    stopVoices();
    halt();
    set({ status: 'paused', at });
  },

  stop() {
    stopVoices();
    halt();
    set({ status: 'idle', at: 0 });
  },

  seek(t: number) {
    const at = Math.max(0, Math.min(t, schedule?.length ?? 0));
    if (state.status === 'playing') {
      stopVoices();
      begin(at);
    } else set({ at, status: state.status === 'idle' ? 'paused' : state.status });
  },

  setPct(pct: number) {
    const p = Math.max(0.25, Math.min(1.5, pct));
    if (state.status === 'playing') {
      const at = position();
      stopVoices();
      set({ pct: p });
      begin(at);
    } else set({ pct: p });
  },

  /** Index into schedule.measures of what is playing now. */
  measureIndex(): number {
    return schedule ? measureAt(schedule, position()) : -1;
  },
};

function begin(at: number) {
  const c = audio();
  t0 = at;
  ctx0 = c.currentTime + 0.08;
  next = firstNoteFrom(at);
  set({ status: 'playing', at });
  if (!timer) timer = setInterval(tick, INTERVAL);
  tick();
}

// ---- 聽聽看: a few notes of a 積木 -------------------------------------------------------

let previewVoices: Voice[] = [];
let previewTimers: ReturnType<typeof setTimeout>[] = [];
let previewDone: (() => void) | null = null;

export function stopPreview() {
  const t = ctx?.currentTime ?? 0;
  for (const v of previewVoices) v.stop(t, 0.08);
  previewVoices = [];
  previewTimers.forEach(clearTimeout);
  previewTimers = [];
  const done = previewDone;
  previewDone = null;
  done?.();
}

/**
 * Play a short phrase (MIDI pitch, length in beats; pitch 0 is a rest) with the
 * piano samples; an item may carry a chord to sound above its (bass) note.
 * `onNote` hears which one sounds now (null at the end). Must start from a
 * tap. Playback of the score pauses.
 */
export async function preview(seq: PlayItem[], bpm: number, onNote?: (i: number | null) => void): Promise<void> {
  const c = audio();
  void c.resume();
  if (state.status === 'playing' || state.status === 'loading') player.pause();
  stopPreview();
  if (!piano!.ready) await piano!.load();
  const beat = 60 / Math.max(30, Math.min(240, bpm));
  let at = c.currentTime + 0.06;
  const start = at;
  seq.forEach(([m, d, chord], i) => {
    const len = Math.max(0.05, d * beat);
    if (m > 0) {
      const v = piano!.play(m, at, 0.62, at + len * 0.92);
      if (v) previewVoices.push(v);
      // The chord a little softer than its bass, so the bass line still leads.
      for (const c of chord ?? []) {
        const cv = piano!.play(c, at, 0.42, at + len * 0.92);
        if (cv) previewVoices.push(cv);
      }
      if (onNote) previewTimers.push(setTimeout(() => onNote(i), (at - c.currentTime) * 1000));
    }
    at += len;
  });
  previewDone = onNote ? () => onNote(null) : null;
  previewTimers.push(setTimeout(() => stopPreview(), (at - start + 0.5) * 1000));
}

export function usePlayer(): PlayerState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}

// Pause when the app goes to the background (iOS would cut the sound anyway).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.status === 'playing') player.pause();
  });
}
