// Shared timing for エルマ's movement. Four rules (from the approved proposal):
// while a finger moves something, it follows 1:1 and carries on with the finger's
// speed; things go back the way they came; nothing moves much while music plays;
// everything is short (0.1–0.35 s). With 減少動態效果 on, what moves by itself
// fades instead, and what follows a finger still follows it.

export const EASE = 'cubic-bezier(.2,.8,.2,1)';
/** iOS-like curve for sheets coming up from the bottom. */
export const EASE_SHEET = 'cubic-bezier(.32,.72,0,1)';

const reducedQuery = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** 減少動態效果 is on. */
export const reduced = () => !!reducedQuery?.matches;

export type Spring = { stop: () => void };

/**
 * A critically damped spring: carries the finger's speed on and never bounces past
 * the end. k ≈ 380 follows a release (about 0.3 s), k ≈ 520 is a short programmatic
 * move (about 0.2 s).
 */
export function spring({
  from,
  to,
  v0 = 0,
  k = 380,
  onUpdate,
  onDone,
}: {
  from: number;
  to: number;
  v0?: number;
  k?: number;
  onUpdate: (x: number) => void;
  onDone?: () => void;
}): Spring {
  let x = from;
  let v = Math.max(-3200, Math.min(3200, v0));
  let last = performance.now();
  let raf = 0;
  let stopped = false;
  const c = 2 * Math.sqrt(k);
  const step = (now: number) => {
    if (stopped) return;
    const dt = Math.min(0.032, (now - last) / 1000) / 2;
    last = now;
    for (let n = 0; n < 2; n++) {
      v += (-k * (x - to) - c * v) * dt;
      x += v * dt;
    }
    if (Math.abs(x - to) < 0.5 && Math.abs(v) < 14) {
      onUpdate(to);
      onDone?.();
      return;
    }
    onUpdate(x);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return {
    stop: () => {
      stopped = true;
      cancelAnimationFrame(raf);
    },
  };
}

/** Recent positions of a finger, for its speed when it lets go. */
export class Velocity {
  private pts: { t: number; v: number }[] = [];
  add(v: number, t = performance.now()) {
    this.pts.push({ t, v });
    if (this.pts.length > 6) this.pts.shift();
  }
  /** px/s over the last ~120 ms. */
  speed(now = performance.now()): number {
    const pts = this.pts.filter((p) => now - p.t < 120);
    if (pts.length < 2) return 0;
    const a = pts[0];
    const b = pts[pts.length - 1];
    return ((b.v - a.v) / Math.max(1, b.t - a.t)) * 1000;
  }
}

/** Pulled past the end: the further, the harder (x · 0.55, approaching one page). */
export function rubber(x: number, size: number): number {
  if (!size) return 0;
  return Math.sign(x) * size * (1 - 1 / ((Math.abs(x) * 0.55) / size + 1));
}

/** Whether a released drag of `x` px (of `size`) moving at `v` px/s turns the page. */
export function shouldCommit(x: number, v: number, size: number): boolean {
  if (!x) return false;
  const dir = x < 0 ? 1 : -1;
  const along = -v * dir; // speed in the direction of the turn
  return (Math.abs(x) > size * 0.3 && along > -250) || along > 480;
}

// ---- leaving: a copy of what React has just removed plays its way out ---------------------

/**
 * Call from a layout effect's cleanup: React is about to remove `node`. A copy of it
 * stays in the same place for the length of the animation, so things that close
 * from anywhere (a button inside, a parent closing them, a timer) all leave the same
 * way. Nothing happens when the parent goes too (leaving the page).
 */
export function exitGhost(node: HTMLElement | null, keyframes: Keyframe[] | ((ghost: HTMLElement) => Keyframe[] | null), opts: KeyframeAnimationOptions) {
  if (!node || !node.isConnected) return;
  const parent = node.parentNode as HTMLElement | null;
  if (!parent) return;
  const next = node.nextSibling;
  const ghost = node.cloneNode(true) as HTMLElement;
  // What the copy cannot carry over by itself.
  const scrolls: [number, number][] = [];
  node.querySelectorAll<HTMLElement>('*').forEach((el, i) => {
    if (el.scrollTop) scrolls.push([i, el.scrollTop]);
  });
  queueMicrotask(() => {
    // Still there: React only ran the effect twice (development), nothing closed.
    if (node.isConnected || !parent.isConnected) return;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    ghost.style.pointerEvents = 'none';
    ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.removeAttribute('id');
    parent.insertBefore(ghost, next && next.parentNode === parent ? next : null);
    if (scrolls.length) {
      const all = ghost.querySelectorAll<HTMLElement>('*');
      for (const [i, top] of scrolls) if (all[i]) all[i].scrollTop = top;
    }
    const frames = typeof keyframes === 'function' ? keyframes(ghost) : keyframes;
    if (!frames) {
      ghost.remove();
      return;
    }
    const a = ghost.animate(frames, { fill: 'forwards', ...opts });
    const done = () => ghost.remove();
    a.onfinish = done;
    a.oncancel = done;
    // Never leave a copy behind (a tab in the background does not run animations).
    setTimeout(done, Number(opts.duration ?? 300) + Number(opts.delay ?? 0) + 400);
  });
}

// ---- growing out of the thing that opened it ---------------------------------------------

/**
 * The point of `el` that stays put while it grows: the point nearest to `from`
 * (the button or finger that opened it), in the element's own box, accounting for
 * a translate in its CSS (e.g. translateX(-50%) to centre it).
 */
export function originToward(el: HTMLElement, from: { x: number; y: number }): string {
  const r = el.getBoundingClientRect();
  let dx = 0;
  let dy = 0;
  const t = getComputedStyle(el).transform;
  if (t && t !== 'none') {
    const m = new DOMMatrixReadOnly(t);
    dx = m.m41;
    dy = m.m42;
  }
  const x = Math.min(Math.max(from.x, r.left), r.right) - (r.left - dx);
  const y = Math.min(Math.max(from.y, r.top), r.bottom) - (r.top - dy);
  return `${Math.round(x)}px ${Math.round(y)}px`;
}

/** Centre of a rect, or a point. */
export function pointOf(a: DOMRect | { x: number; y: number } | null | undefined): { x: number; y: number } | null {
  if (!a) return null;
  if ('width' in a) return { x: a.left + a.width / 2, y: a.top + a.height / 2 };
  return a;
}

/** A popover or bubble grows out of `from` (0.15 s) and shrinks back into it (0.1 s). */
export function popIn(el: HTMLElement, from: { x: number; y: number } | null) {
  if (from) el.style.transformOrigin = originToward(el, from);
  if (reduced()) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
    return;
  }
  el.animate([{ scale: '0.82', opacity: 0 }, { scale: '1', opacity: 1 }], { duration: 150, easing: EASE });
}
export function popOut(node: HTMLElement | null) {
  exitGhost(node, reduced() ? [{ opacity: 1 }, { opacity: 0 }] : [{ scale: '1', opacity: 1 }, { scale: '0.86', opacity: 0 }], { duration: 100, easing: 'ease-in' });
}

// ---- page-to-page transitions (View Transitions where the browser has them) -------------

export type NavKind = 'open' | 'close' | 'push' | 'pop' | 'theme';

type VTDoc = Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void>; ready: Promise<void> } };

/** Counts route changes that React has put on screen (see RouteMark in App). */
let routeCommits = 0;
export function markRouteCommit() {
  routeCommits++;
}
let navKind: NavKind | null = null;
/** The page change in progress animates itself: other page-change effects stay out. */
export const navInProgress = () => navKind;

function waitFor(ok: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    // Rendering is paused while the browser waits for the new page, so no rAF here.
    const check = () => {
      if (ok() || performance.now() - t0 > ms) resolve();
      else setTimeout(check, 8);
    };
    check();
  });
}

/**
 * Change page with a transition. `go` changes the route; the new page is captured once
 * React has drawn it and `ready()` holds (or after `wait` ms). Without View
 * Transitions (or with 減少動態效果 and a moving kind), it just changes page.
 */
export function navTransition(kind: NavKind, go: () => void, opts: { ready?: () => boolean; wait?: number; before?: () => void; after?: () => void } = {}) {
  const d = document as VTDoc;
  const moving = kind !== 'theme';
  if (!d.startViewTransition || navKind) {
    go();
    return;
  }
  const root = document.documentElement;
  root.dataset.vt = moving && reduced() ? 'fade' : kind;
  navKind = kind;
  opts.before?.();
  const start = routeCommits;
  let t: ReturnType<NonNullable<VTDoc['startViewTransition']>>;
  try {
    t = d.startViewTransition(async () => {
      go();
      if (kind === 'theme') return;
      await waitFor(() => routeCommits > start && (opts.ready?.() ?? true), opts.wait ?? 350);
    });
  } catch {
    navKind = null;
    delete root.dataset.vt;
    go();
    return;
  }
  const end = () => {
    navKind = null;
    delete root.dataset.vt;
    opts.after?.();
  };
  t.finished.then(end, end);
}

/** 深色／淺色: the colours cross-fade over 0.3 s instead of flashing. */
export function fadeTheme(change: () => void) {
  if ((document as VTDoc).startViewTransition) {
    navTransition('theme', change);
    return;
  }
  const root = document.documentElement;
  root.classList.add('theme-fading');
  change();
  setTimeout(() => root.classList.remove('theme-fading'), 360);
}
