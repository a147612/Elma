import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for navigator.wakeLock that behaves like Safari's: the system can
// drop a lock (fires 'release'), and a request can be refused (no tap yet).

class FakeSentinel {
  released = false;
  private fns: (() => void)[] = [];
  addEventListener(_t: 'release', fn: () => void) {
    this.fns.push(fn);
  }
  async release() {
    if (this.released) return;
    this.released = true;
    this.fns.forEach((f) => f());
  }
}

let requests = 0;
let refuse = false;
let sentinels: FakeSentinel[] = [];
let visibility: 'visible' | 'hidden' = 'visible';

async function load() {
  vi.resetModules();
  return import('./wakeLock');
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  requests = 0;
  refuse = false;
  sentinels = [];
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: async () => {
        requests++;
        if (refuse) throw new DOMException('Permission was denied', 'NotAllowedError');
        const s = new FakeSentinel();
        sentinels.push(s);
        return s;
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('wakeLock', () => {
  it('holds one lock while any reason needs it', async () => {
    const w = await load();
    w.keepAwake('follow');
    w.keepAwake('metronome');
    await settle();
    expect(requests).toBe(1);
    expect(w.awake()).toBe(true);
    w.letSleep('metronome');
    expect(w.awake()).toBe(true);
    w.letSleep('follow');
    expect(w.awake()).toBe(false);
    expect(sentinels[0].released).toBe(true);
  });

  it('asks again when the system drops the lock while still needed', async () => {
    const w = await load();
    w.keepAwake('play');
    await settle();
    vi.useFakeTimers();
    await sentinels[0].release(); // e.g. the system let it go
    expect(w.awake()).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(requests).toBe(2);
    expect(w.awake()).toBe(true);
    w.letSleep('play');
  });

  it('asks again when the app comes back from the background', async () => {
    const w = await load();
    w.keepAwake('follow');
    await settle();
    visibility = 'hidden';
    await sentinels[0].release(); // hiding the page releases it
    await new Promise((r) => setTimeout(r, 1100));
    expect(requests).toBe(1); // not while hidden
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(requests).toBe(2);
    expect(w.awake()).toBe(true);
    w.letSleep('follow');
  });

  it('when refused (no tap yet), the next touch asks again', async () => {
    const w = await load();
    refuse = true;
    w.keepAwake('play');
    await settle();
    expect(w.awake()).toBe(false);
    refuse = false;
    document.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(requests).toBe(2);
    expect(w.awake()).toBe(true);
    w.letSleep('play');
    // Nothing needs it now: touches no longer ask.
    document.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(requests).toBe(2);
  });

  it('lets go of a lock that arrives after nothing needs it', async () => {
    const w = await load();
    w.keepAwake('play');
    w.letSleep('play');
    await settle();
    expect(sentinels[0].released).toBe(true);
    expect(w.awake()).toBe(false);
  });

  it('does nothing where the browser has no wake lock', async () => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
    const w = await load();
    expect(() => w.keepAwake('play')).not.toThrow();
    w.letSleep('play');
  });
});
