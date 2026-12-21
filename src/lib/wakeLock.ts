// Keeps the screen on while something needs it: playback, 跟彈, the metronome.
//
// iOS gives the first screen wake lock of a page only inside a tap (transient
// activation) and then remembers the permission for the rest of the page's
// life. So each feature asks from its tap, before any await (loading samples,
// the microphone prompt), and the lock is asked for again without a tap when
// the system drops it: the app was hidden, or the lock was released for any
// other reason. If it still could not be had, the next touch asks again.

import { hold } from './busy';

type Sentinel = {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', fn: () => void): void;
};
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

export type AwakeReason = 'play' | 'follow' | 'metronome';

const wanted = new Set<AwakeReason>();
/** The same reasons also keep a new version from being swapped in (lib/busy). */
const busy = new Map<AwakeReason, () => void>();
let lock: Sentinel | null = null;
let asking = false;
let retry: ReturnType<typeof setTimeout> | null = null;
let watch: ReturnType<typeof setInterval> | null = null;

/** How often a held lock is checked, in case a release went unreported. */
const WATCH_MS = 15_000;
/** Wait before asking again after the system dropped the lock. */
const RETRY_MS = 1_000;

function api(): WakeLockApi | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
}

function held(): boolean {
  return !!lock && !lock.released;
}

function acquire() {
  const wl = api();
  if (!wl || !wanted.size || held() || asking || document.visibilityState !== 'visible') return;
  asking = true;
  let p: Promise<Sentinel>;
  try {
    p = wl.request('screen');
  } catch {
    asking = false;
    return;
  }
  p.then(
    (l) => {
      asking = false;
      if (!wanted.size) {
        void l.release().catch(() => {});
        return;
      }
      lock = l;
      l.addEventListener('release', () => {
        if (lock === l) lock = null;
        // Dropped by the system while still needed: ask again (no tap needed now).
        if (wanted.size && !retry) retry = setTimeout(() => ((retry = null), acquire()), RETRY_MS);
      });
    },
    () => {
      asking = false; // no permission yet (no tap): the next touch asks again
    },
  );
}

// Activation-triggering input: a lock that could not be had is asked for on the next touch or key.
const onInput = () => {
  if (wanted.size && !held()) acquire();
};
const onVisible = () => {
  if (document.visibilityState === 'visible') acquire();
};

function listen(on: boolean) {
  if (typeof document === 'undefined') return;
  const m = on ? 'addEventListener' : 'removeEventListener';
  for (const t of ['pointerup', 'touchend', 'click', 'keydown'] as const) document[m](t, onInput, true);
  document[m]('visibilitychange', onVisible);
  if (on && !watch) watch = setInterval(onInput, WATCH_MS);
  if (!on && watch) {
    clearInterval(watch);
    watch = null;
  }
}

/** Keep the screen on for `reason`. Call from the tap that starts it, before any await. */
export function keepAwake(reason: AwakeReason) {
  if (!wanted.size) listen(true);
  if (!busy.has(reason)) busy.set(reason, hold(reason));
  wanted.add(reason);
  acquire();
}

/** `reason` no longer needs the screen on; the lock goes once nothing does. */
export function letSleep(reason: AwakeReason) {
  busy.get(reason)?.();
  busy.delete(reason);
  if (!wanted.delete(reason) || wanted.size) return;
  listen(false);
  if (retry) clearTimeout(retry);
  retry = null;
  const l = lock;
  lock = null;
  if (l && !l.released) void l.release().catch(() => {});
}

/** For tests and the settings page: is a lock held right now? */
export function awake(): boolean {
  return held();
}
