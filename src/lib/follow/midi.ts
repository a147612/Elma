import { useSyncExternalStore } from 'react';
import { getSettings } from '../settings';

// A MIDI piano (Luke's Roland FP-40, by USB or Bluetooth): exact notes for
// score following, and a speaker for playback. Web MIDI exists in Chrome,
// Edge and Firefox on computers and Android; Safari (so every browser on
// iPhone and iPad) has none.

export type MidiPort = { id: string; name: string };

export type MidiState = {
  supported: boolean;
  /** 'idle' until access is asked for (it needs a tap the first time in some browsers). */
  status: 'idle' | 'asking' | 'ready' | 'denied' | 'error';
  inputs: MidiPort[];
  outputs: MidiPort[];
  error: string | null;
};

type PortMap<T> = { values(): IterableIterator<T> };
type Access = {
  inputs: PortMap<MidiInputLike>;
  outputs: PortMap<MidiOutputLike>;
  onstatechange: ((e: unknown) => void) | null;
};
type MidiInputLike = { id: string; name?: string | null; onmidimessage: ((e: { data: Uint8Array; timeStamp: number }) => void) | null };
type MidiOutputLike = { id: string; name?: string | null; send(data: number[], timestamp?: number): void };

const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { requestMIDIAccess?: (o?: { sysex?: boolean }) => Promise<unknown> }) : null;

let state: MidiState = { supported: !!nav?.requestMIDIAccess, status: 'idle', inputs: [], outputs: [], error: null };
let access: Access | null = null;
let asking: Promise<Access | null> | null = null;
const subs = new Set<() => void>();
function set(p: Partial<MidiState>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}

function ports(m: PortMap<{ id: string; name?: string | null }>): MidiPort[] {
  return [...m.values()].map((p) => ({ id: p.id, name: p.name || 'MIDI 裝置' }));
}

function refresh() {
  if (!access) return;
  set({ inputs: ports(access.inputs), outputs: ports(access.outputs) });
  rebind();
}

/** Ask the browser for MIDI. Resolves null where there is none or it was refused. */
export function midiAccess(): Promise<Access | null> {
  if (access) return Promise.resolve(access);
  if (!nav?.requestMIDIAccess) return Promise.resolve(null);
  if (asking) return asking;
  set({ status: 'asking', error: null });
  const req: Promise<Access | null> = nav
    .requestMIDIAccess({ sysex: false })
    .then((x) => {
      const a = x as Access;
      access = a;
      a.onstatechange = () => refresh();
      set({ status: 'ready' });
      refresh();
      return a;
    })
    .catch((e: Error) => {
      set({ status: e?.name === 'SecurityError' || e?.name === 'NotAllowedError' ? 'denied' : 'error', error: e?.message ?? String(e) });
      return null;
    })
    .finally(() => {
      asking = null;
    });
  asking = req;
  return req;
}

const PIANO = /roland|fp-?\d|piano|digital/i;

/** The port to use: the one chosen in 設定, else one that looks like a piano, else the first. */
export function choosePort<T extends { id: string; name?: string | null }>(all: T[], wanted: string | null): T | null {
  return all.find((p) => p.id === wanted) ?? all.find((p) => PIANO.test(p.name ?? '')) ?? all[0] ?? null;
}

function pick<T extends { id: string; name?: string | null }>(m: PortMap<T>, wanted: string | null): T | null {
  return choosePort([...m.values()], wanted);
}

export function midiInput(): MidiPort | null {
  if (!access) return null;
  const p = pick(access.inputs, getSettings().midiIn);
  return p ? { id: p.id, name: p.name || 'MIDI 裝置' } : null;
}

export function midiOutput(): MidiOutputLike | null {
  if (!access) return null;
  return pick(access.outputs, getSettings().midiOutId);
}

// ---- listening -------------------------------------------------------------------

export type Keys = { pitches: number[]; t: number };
type KeyListener = (k: Keys) => void;
const keyListeners = new Set<KeyListener>();
let bound: MidiInputLike | null = null;
/** Keys pressed within this many ms count as pressed together. */
const TOGETHER = 30;
let pending: number[] = [];
let pendingT = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  flushTimer = null;
  if (!pending.length) return;
  const k = { pitches: pending, t: pendingT / 1000 };
  pending = [];
  keyListeners.forEach((fn) => fn(k));
}

function onMessage(e: { data: Uint8Array; timeStamp: number }) {
  const [st, note, vel] = e.data;
  // Note on (any channel) with a velocity; note on with 0 is a note off.
  if ((st & 0xf0) !== 0x90 || !vel) return;
  if (!pending.length) {
    pendingT = e.timeStamp || performance.now();
    flushTimer = setTimeout(flush, TOGETHER);
  }
  if (!pending.includes(note)) pending.push(note);
}

function rebind() {
  if (!access) return;
  const want = keyListeners.size ? pick(access.inputs, getSettings().midiIn) : null;
  if (bound && bound !== want) bound.onmidimessage = null;
  bound = want;
  if (bound) bound.onmidimessage = onMessage;
}

/** Hear keys from the MIDI piano. Returns a function that stops listening. */
export function listenKeys(fn: KeyListener): () => void {
  keyListeners.add(fn);
  rebind();
  return () => {
    keyListeners.delete(fn);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    pending = [];
    rebind();
  };
}

/** Settings changed (another input chosen). */
export function midiSettingsChanged() {
  rebind();
}

export function useMidi(): MidiState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}

// ---- playing on the piano ---------------------------------------------------------

/** Send a note now or later (performance.now() ms). */
export function sendNote(out: MidiOutputLike, pitch: number, vel: number, at: number, off: number) {
  const v = Math.max(1, Math.min(127, Math.round(vel * 127)));
  out.send([0x90, pitch, v], at);
  out.send([0x80, pitch, 0], off);
}

/** Silence everything (all notes off and sustain up on every channel we use). */
export function allNotesOff(out: MidiOutputLike | null) {
  if (!out) return;
  try {
    out.send([0xb0, 64, 0]);
    out.send([0xb0, 123, 0]);
  } catch {
    /* port gone */
  }
}
