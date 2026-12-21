// Updating エルマ without closing it.
//
// The service worker downloads a new version in the background, and the new
// version then waits: the page keeps running the version it started with until
// エルマ itself says 「換上」 (SKIP_WAITING) and reloads. That reload is the
// only visible part of an update, so it only happens at a moment that does not
// interrupt anything:
//
//   - within 10 s of opening or coming back to the front, before any touch;
//   - on a page change (tab, into or out of a score): the reload lands on the
//     page the person was going to;
//   - after 1 minute without input on any page but a score;
//   - when the person presses 現在更新 (設定, or the note inside a score).
//
// Never while a score is open (a reload starts it again from measure 1), nor
// while anything in lib/busy is going on (metronome, a sheet, an upload, sync…),
// nor while typing.
//
// Checks are cheap and do not touch the screen: on open, on coming back to the
// front (at most once a minute), every 30 minutes while open, when the network
// comes back, and from 設定. None during playback or 跟彈 (one runs right after).

import { useSyncExternalStore } from 'react';
import { busyReasons, isBusy, onBusyChange, typing, type BusyReason } from './busy';

export const FRESH_MS = 10_000;
export const IDLE_MS = 60_000;
export const RETURN_CHECK_MS = 60_000;
export const PERIODIC_CHECK_MS = 30 * 60_000;
const TICK_MS = 5_000;

/** Service worker and version file, next to index.html (base './'). */
const SW_URL = './sw.js';
const VERSION_URL = './version.json';

const RELOAD_KEY = 'elma.update.reload';
const SEEN_KEY = 'elma.version.seen';
const CHECKED_KEY = 'elma.update.checkedAt';
const RESCUE_KEY = 'elma.update.rescueAt';

// ---- when to swap (pure, for tests) ----------------------------------------------

export type Moment = 'fresh' | 'idle' | 'page' | 'manual' | 'rescue';

export type Ctx = {
  now: number;
  /** When エルマ was opened or last came back to the front. */
  frontSince: number;
  /** Last touch, click, key or scroll wheel (0: none yet). */
  lastInput: number;
  visible: boolean;
  scoreOpen: boolean;
  busy: readonly BusyReason[];
  typing: boolean;
};

/** Something going on that a reload would cut off. */
export function blocked(c: Ctx): boolean {
  return !c.visible || c.busy.length > 0 || c.typing;
}

/** A quiet moment to swap in a version that is ready, without being asked. */
export function autoMoment(c: Ctx): 'fresh' | 'idle' | null {
  if (blocked(c) || c.scoreOpen) return null;
  if (c.lastInput < c.frontSince && c.now - c.frontSince <= FRESH_MS) return 'fresh';
  if (c.now - Math.max(c.lastInput, c.frontSince) >= IDLE_MS) return 'idle';
  return null;
}

/** Inside a score these keep the 「新版本 · 現在更新」 note away. */
const SCORE_QUIET: readonly BusyReason[] = ['play', 'follow', 'annotate', 'edit', 'metronome', 'sheet'];

/** May the score offer 「現在更新」? */
export function offerInScore(c: Ctx): boolean {
  return c.visible && c.scoreOpen && !c.typing && !c.busy.some((r) => SCORE_QUIET.includes(r));
}

export const isScorePath = (path: string) => path.startsWith('/score/');

// ---- state ------------------------------------------------------------------------

export type UpdatePhase =
  | 'off' // no service worker (development, or a browser without one)
  | 'idle' // up to date as far as we know
  | 'checking' // asking, or downloading what was found
  | 'ready' // a new version is downloaded and waits for a quiet moment
  | 'offline'
  | 'error';

export type UpdateState = {
  phase: UpdatePhase;
  /** Last check that reached the server. */
  checkedAt: number | null;
  /** The version that is waiting, once known. */
  next: string | null;
  /** This page load swapped in a new version (from this one; '' when not known). */
  updatedFrom: string | null;
};

let state: UpdateState = { phase: 'off', checkedAt: readNumber(CHECKED_KEY), next: null, updatedFrom: null };
const subs = new Set<() => void>();

function set(p: Partial<UpdateState>) {
  state = { ...state, ...p };
  subs.forEach((fn) => fn());
}

export function getUpdateState(): UpdateState {
  return state;
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}

// ---- the page -------------------------------------------------------------------------

let reg: ServiceWorkerRegistration | null = null;
let applying = false;
let checking = false;
let checkWhenFree = false;
let reloaded = false;
let frontSince = Date.now();
let lastInput = 0;
let lastAttempt = 0;
let route: string | null = null;
let offeredFor: string | null = null;
let scoreOffer: ((version: string | null) => void) | null = null;
const flushers = new Set<() => unknown>();

function ctx(): Ctx {
  return {
    now: Date.now(),
    frontSince,
    lastInput,
    visible: document.visibilityState === 'visible',
    scoreOpen: isScorePath(route ?? currentPath()),
    busy: busyReasons(),
    typing: typing(),
  };
}

function currentPath(): string {
  return location.hash.replace(/^#/, '').split('?')[0] || '/';
}

/** Is a new version waiting for a quiet moment? */
export function updateReady(): boolean {
  return state.phase === 'ready';
}

/** Did this page load come from swapping in a new version? (Home skips its draw-in then.) */
export function reloadedForUpdate(): boolean {
  return reloaded;
}

/** Things to write down before the page reloads (each gets up to 1.5 s together). */
export function beforeUpdate(fn: () => unknown): () => void {
  flushers.add(fn);
  return () => void flushers.delete(fn);
}

/** Inside a score: called once per score and version when 「現在更新」 may be offered. */
export function onScoreOffer(fn: (version: string | null) => void): () => void {
  scoreOffer = fn;
  return () => {
    if (scoreOffer === fn) scoreOffer = null;
  };
}

/** The router's path changed (or was first seen). */
export function routeChanged(path: string) {
  const was = route;
  route = path;
  if (!isScorePath(path)) offeredFor = null;
  if (was !== null && was !== path && updateReady() && !applying && !blocked(ctx())) {
    void applyUpdate('page');
    return;
  }
  evaluate();
}

function evaluate() {
  if (!updateReady() || applying) return;
  const c = ctx();
  const m = autoMoment(c);
  if (m) {
    void applyUpdate(m);
    return;
  }
  const key = `${route ?? currentPath()}@${state.next ?? ''}`;
  if (scoreOffer && offeredFor !== key && offerInScore(c)) {
    offeredFor = key;
    scoreOffer(state.next);
  }
}

/** Swap the new version in now: write down what is pending, then reload into the same page. */
export async function applyUpdate(why: Moment) {
  if (applying) return;
  applying = true;
  try {
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ from: __APP_VERSION__, y: Math.round(scrollY), why, at: Date.now() }));
  } catch {
    /* private mode: the page still reloads */
  }
  await Promise.race([Promise.allSettled([...flushers].map(async (fn) => fn())), sleep(1500)]);
  const waiting = reg?.waiting;
  if (waiting && navigator.serviceWorker.controller) {
    const took = new Promise<void>((res) => navigator.serviceWorker.addEventListener('controllerchange', () => res(), { once: true }));
    waiting.postMessage({ type: 'SKIP_WAITING' });
    await Promise.race([took, sleep(3000)]);
  }
  location.reload();
}

/** Look for a new version now. `manual`: from 設定 (also during playback, and shown for at least half a second). */
export async function checkForUpdate(manual = false) {
  if (!reg || applying || checking) return;
  if (!navigator.onLine) {
    if (!updateReady()) set({ phase: 'offline' });
    return;
  }
  if (updateReady()) return;
  if (!manual && isBusy(['play', 'follow'])) {
    checkWhenFree = true;
    return;
  }
  checking = true;
  lastAttempt = Date.now();
  const started = Date.now();
  set({ phase: 'checking' });
  try {
    await reg.update();
    const now = Date.now();
    writeNumber(CHECKED_KEY, now);
    if (manual) await sleep(500 - (now - started));
    if (updateReady()) return;
    if (reg.waiting && navigator.serviceWorker.controller) void onWaiting();
    else if (reg.installing) set({ checkedAt: now }); // downloading: track() takes it from here
    else set({ phase: 'idle', checkedAt: now });
  } catch {
    if (manual) await sleep(500 - (Date.now() - started));
    if (!updateReady()) set({ phase: navigator.onLine ? 'error' : 'offline' });
  } finally {
    checking = false;
  }
}

async function onWaiting() {
  if (updateReady()) return;
  set({ phase: 'ready' });
  const v = await fetchVersion();
  if (v && v !== __APP_VERSION__) set({ next: v });
  evaluate();
}

function track(w: ServiceWorker) {
  // A first install has nothing to swap: it just makes エルマ work offline.
  if (!navigator.serviceWorker.controller) return;
  if (!updateReady()) set({ phase: 'checking' });
  w.addEventListener('statechange', () => {
    if (w.state === 'installed') void onWaiting();
    else if (w.state === 'redundant' && !reg?.waiting && state.phase === 'checking') set({ phase: 'idle' });
  });
}

async function fetchVersion(): Promise<string | null> {
  try {
    const r = await fetch(VERSION_URL, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { version?: unknown };
    return typeof j.version === 'string' ? j.version : null;
  } catch {
    return null;
  }
}

// ---- start --------------------------------------------------------------------------

/** Call once, before the first render. */
export function initAppUpdate() {
  const controlled = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
  arrive(controlled);
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;

  const onInput = () => {
    lastInput = Date.now();
  };
  for (const t of ['pointerdown', 'touchstart', 'keydown', 'wheel'] as const) addEventListener(t, onInput, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    frontSince = Date.now();
    if (Date.now() - lastAttempt >= RETURN_CHECK_MS) void checkForUpdate();
    evaluate();
  });
  addEventListener('online', () => void checkForUpdate());
  addEventListener('offline', () => {
    if (!updateReady() && !checking) set({ phase: 'offline' });
  });
  onBusyChange(() => {
    if (checkWhenFree && !isBusy(['play', 'follow'])) {
      checkWhenFree = false;
      void checkForUpdate();
    }
    evaluate();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - lastAttempt >= PERIODIC_CHECK_MS) void checkForUpdate();
    evaluate();
  }, TICK_MS);

  // Another tab swapped the new version in: this page runs the old one, whose
  // files are gone. Reload at the next quiet moment, like any update.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying || !controlled) return;
    set({ phase: 'ready' });
    void fetchVersion().then((v) => v && v !== __APP_VERSION__ && set({ next: v }));
    evaluate();
  });
  // An old page asked for a file the new version no longer has: reload rather than break.
  addEventListener('vite:preloadError', (e) => {
    const last = readNumber(RESCUE_KEY, sessionStorage) ?? 0;
    if (Date.now() - last < 30_000) return; // just did; let the error show instead of looping
    writeNumber(RESCUE_KEY, Date.now(), sessionStorage);
    e.preventDefault();
    void applyUpdate('rescue');
  });

  set({ phase: navigator.onLine ? 'idle' : 'offline' });
  navigator.serviceWorker
    .register(SW_URL, { scope: './' })
    .then((r) => {
      reg = r;
      if (r.waiting && controlled) void onWaiting();
      if (r.installing) track(r.installing);
      r.addEventListener('updatefound', () => r.installing && track(r.installing));
      void checkForUpdate();
    })
    .catch(() => set({ phase: 'error' }));
}

/** What this page load brings: a new version to announce, a scroll position to put back. */
function arrive(controlled: boolean) {
  let rec: { from?: string; y?: number; at?: number } | null = null;
  try {
    const raw = sessionStorage.getItem(RELOAD_KEY);
    sessionStorage.removeItem(RELOAD_KEY);
    if (raw) rec = JSON.parse(raw);
  } catch {
    /* ignore */
  }
  if (rec && Date.now() - (rec.at ?? 0) < 60_000) {
    reloaded = true;
    if (rec.y) restoreScroll(rec.y);
  }
  // Announce a version change however it came: our reload, or closing and opening
  // エルマ. Not on the very first visit (no service worker yet).
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(SEEN_KEY);
    localStorage.setItem(SEEN_KEY, __APP_VERSION__);
  } catch {
    /* ignore */
  }
  if (seen ? seen !== __APP_VERSION__ : controlled) set({ updatedFrom: seen ?? rec?.from ?? '' });
}

/** Back to where the page was, once the page is long enough (content loads from the database). */
function restoreScroll(y: number) {
  const until = Date.now() + 2500;
  const step = () => {
    if (lastInput) return; // the person already moved
    const room = document.documentElement.scrollHeight - innerHeight;
    if (room >= y - 1 || Date.now() > until) {
      scrollTo(0, y);
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---- helpers --------------------------------------------------------------------------

function sleep(ms: number) {
  return new Promise<void>((res) => setTimeout(res, Math.max(0, ms)));
}

function readNumber(key: string, store: Storage | undefined = globalThis.localStorage): number | null {
  try {
    const n = Number(store?.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeNumber(key: string, n: number, store: Storage | undefined = globalThis.localStorage) {
  try {
    store?.setItem(key, String(n));
  } catch {
    /* ignore */
  }
}
