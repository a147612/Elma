import { useSyncExternalStore } from 'react';

export type ThemePref = 'light' | 'dark' | 'auto';
export type NoteNames = 'ja' | 'solfege' | 'letter' | 'off';
export type SpreadPref = 'auto' | 'single';
/** What score following listens to. auto: a MIDI piano when one is connected, else the microphone. */
export type FollowInput = 'auto' | 'mic' | 'midi';

export type Settings = {
  theme: ThemePref;
  /** Note-name labels for later phases; default Japanese ドレミ. */
  noteNames: NoteNames;
  /** Dark mode turns score pages into night paper. */
  nightPaper: boolean;
  /** Two-page spread on wide landscape screens. */
  spread: SpreadPref;
  /** Start 樂譜辨識 right after importing a PDF or photos. */
  omrAuto: boolean;
  followInput: FollowInput;
  /** Microphone: 0 only clear, loud notes … 1 every little sound. */
  micSensitivity: number;
  /** MIDI input to listen to (id), or null for the first piano found. */
  midiIn: string | null;
  /** Play scores on the MIDI piano instead of the built-in 平台鋼琴. */
  midiOut: boolean;
  midiOutId: string | null;
};

export const NOTE_NAMES_LABEL: Record<NoteNames, string> = {
  ja: 'ドレミ',
  solfege: 'Do Re Mi',
  letter: 'C D E',
  off: '關閉',
};

const KEY = 'elma.settings';
const DEFAULTS: Settings = {
  theme: 'light',
  noteNames: 'ja',
  nightPaper: true,
  spread: 'auto',
  omrAuto: true,
  followInput: 'auto',
  micSensitivity: 0.5,
  midiIn: null,
  midiOut: false,
  midiOutId: null,
};

function load(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const subs = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  subs.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

// ---- theme -------------------------------------------------------------------

const darkQuery = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;

export function resolvedDark(pref: ThemePref = current.theme): boolean {
  return pref === 'dark' || (pref === 'auto' && !!darkQuery?.matches);
}

export function applyTheme() {
  const dark = resolvedDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.nightPaper = current.nightPaper ? 'on' : 'off';
  const color = dark ? '#0D1423' : '#F4EFE5';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

export function useDark(): boolean {
  const s = useSettings();
  const sys = useSyncExternalStore(
    (fn) => {
      darkQuery?.addEventListener('change', fn);
      return () => darkQuery?.removeEventListener('change', fn);
    },
    () => !!darkQuery?.matches,
    () => false,
  );
  return s.theme === 'dark' || (s.theme === 'auto' && sys);
}

export function initTheme() {
  applyTheme();
  subscribe(applyTheme);
  darkQuery?.addEventListener('change', applyTheme);
}
