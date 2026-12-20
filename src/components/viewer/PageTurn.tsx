import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { reduced, rubber, shouldCommit, spring, Velocity, type Spring } from '../../lib/motion';

// Turning pages side by side (並排): the pages are one long strip of paper. While the
// finger moves, the strip follows it 1:1 and the next page comes in beside it, its
// first measures first. Let go past a third of the width, or with a flick, and it
// carries on with the finger's speed to the next page; otherwise it springs back.
// Edge taps, arrow keys, pedals and turns during playback use the same slide, shorter.
// At the first and last page the strip gives a little and springs back.
//
// The three groups (previous, current, next; a group is one page or a two-page
// spread) are keyed by page number, so when a turn ends the page that slid in stays
// the same element: nothing is redrawn.

export type Slot = { n: number; pos: -1 | 0 | 1 };

export type PageTurn = {
  trackRef: React.RefObject<HTMLDivElement | null>;
  slots: Slot[];
  /** From the stage's pointer handlers. `up` is true when the gesture was a drag (not a tap). */
  down: (e: React.PointerEvent) => void;
  move: (e: React.PointerEvent) => boolean;
  up: (e: React.PointerEvent) => boolean;
  cancel: () => void;
  /** One step back or forward (edge tap, keys, pedal, buttons), sliding. */
  turn: (dir: 1 | -1) => void;
  /** Show page `n`, sliding there if it is not on screen (turns during playback and following). */
  turnTo: (n: number) => void;
};

type Opts = {
  /** First page of the group on screen. */
  base: number;
  total: number;
  /** 2 for a two-page spread. */
  step: number;
  /** Put page `n` on screen (the parent's setPage). */
  onTurn: (n: number) => void;
  /** Pages slide (single pages and spreads; not while scrolling line by line). */
  enabled: boolean;
  /** The finger can drag them (not while editing notes). */
  draggable?: boolean;
  /** A drag must not start now (pencil writing nearby). */
  blocked?: () => boolean;
};

type Flight = { dir: 1 | -1 | 0; to: number; spring: Spring };
type Drag = { id: number; sx: number; sy: number; x0: number; locked: boolean; vel: Velocity };

export function usePageTurn({ base, total, step, onTurn, enabled, draggable = true, blocked }: Opts): PageTurn {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const x = useRef(0);
  /** Offset while a finished turn waits for React to show its page (then 0). */
  const shift = useRef(0);
  const flight = useRef<Flight | null>(null);
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Set<number>());
  /** A turn that has ended, waiting for React to show page `to` (its group). */
  const committed = useRef<{ from: number; to: number } | null>(null);
  const queued = useRef<(() => void) | null>(null);
  const [target, setTarget] = useState<{ dir: 1 | -1; n: number } | null>(null);
  const launch = useRef<(() => void) | null>(null);
  const live = useRef({ base, total, step, onTurn, enabled, draggable, blocked });
  live.current = { base, total, step, onTurn, enabled, draggable, blocked };

  const groupOf = useCallback((n: number) => (live.current.step === 2 ? n - ((n - 1) % 2) : n), []);
  const width = () => trackRef.current?.parentElement?.clientWidth || window.innerWidth;
  const apply = () => {
    const el = trackRef.current;
    if (el) el.style.transform = x.current + shift.current ? `translate3d(${x.current + shift.current}px,0,0)` : '';
  };
  /** The group on screen, counting a turn that has ended but is not drawn yet. */
  const effBase = () => committed.current?.to ?? live.current.base;
  const hasPrev = () => effBase() - live.current.step >= 1;
  const hasNext = () => effBase() + live.current.step <= live.current.total;

  /** The page in `dir` is in place: tell the parent, and keep it there until React shows it. */
  const settle = (dir: 1 | -1, to: number, carry = 0) => {
    flight.current = null;
    const w = width();
    x.current = carry;
    shift.current = -dir * w;
    committed.current = { from: live.current.base, to: groupOf(to) };
    apply();
    live.current.onTurn(to);
    // The parent may not move (it refused): put things back.
    const mine = committed.current;
    setTimeout(() => {
      if (!mine || committed.current !== mine || live.current.base !== mine.from) return;
      committed.current = null;
      queued.current = null;
      shift.current = 0;
      x.current = 0;
      setTarget(null);
      apply();
    }, 250);
  };

  const fly = (to: number, v0: number, dir: 1 | -1 | 0, dest: number, k?: number) => {
    flight.current?.spring.stop();
    const s = spring({
      from: x.current,
      to,
      v0,
      k,
      onUpdate: (nx) => {
        x.current = nx;
        apply();
      },
      onDone: () => {
        if (dir) settle(dir, dest);
        else {
          flight.current = null;
          setTarget(null);
        }
      },
    });
    flight.current = { dir, to: dest, spring: s };
  };

  /** Something new starts while a page is still moving: that turn counts as done. */
  const finishNow = (keepOffset: boolean): number => {
    const f = flight.current;
    if (!f) return x.current;
    f.spring.stop();
    flight.current = null;
    if (f.dir) {
      const carry = keepOffset ? x.current + f.dir * width() : 0;
      settle(f.dir, f.to, carry);
      return carry;
    }
    if (!keepOffset) x.current = 0;
    apply();
    return x.current;
  };

  const turnNow = (dir: 1 | -1) => {
    const { base: b, step: st, total: t } = live.current;
    const n = b + dir * st;
    if (n < 1 || n > t) {
      if (!reduced()) fly(0, -dir * 900, 0, b, 520); // a nudge against the end
      return;
    }
    if (reduced()) {
      live.current.onTurn(n);
      fadeIn();
      return;
    }
    x.current = 0;
    fly(-dir * width(), -dir * 1100, dir, n, 520);
  };
  const fadeIn = () => requestAnimationFrame(() => trackRef.current?.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' }));

  /** Run now, or once React shows the page a finished turn moved to. */
  const whenSettled = (fn: () => void) => {
    if (committed.current) queued.current = fn;
    else fn();
  };

  const turn = (dir: 1 | -1) => {
    if (!live.current.enabled) {
      const { base: b, step: st, total: t } = live.current;
      const n = b + dir * st;
      if (n >= 1 && n <= t) live.current.onTurn(n);
      return;
    }
    if (drag.current?.locked) return;
    finishNow(false);
    whenSettled(() => turnNow(dir));
  };

  const turnTo = (n: number) => {
    if (!live.current.enabled || drag.current) {
      if (!drag.current) live.current.onTurn(n);
      return;
    }
    const go = () => {
      const { base: b, step: st, total: t } = live.current;
      const g = groupOf(Math.min(Math.max(1, n), t));
      if (g === b) {
        live.current.onTurn(n);
        return;
      }
      const dir = g > b ? 1 : -1;
      if (reduced()) {
        live.current.onTurn(n);
        fadeIn();
        return;
      }
      x.current = 0;
      if (g === b + dir * st) {
        fly(-dir * width(), -dir * 1100, dir, n, 520);
        return;
      }
      // Further away (a repeat going back): that page comes in beside this one.
      launch.current = () => fly(-dir * width(), -dir * 1100, dir, n, 520);
      setTarget({ dir, n: g });
    };
    finishNow(false);
    whenSettled(go);
  };

  // React has drawn a new page: the one a turn brought in, or one reached some other
  // way (slider, page jump, rotating), which starts from rest.
  const lastBase = useRef(base);
  useLayoutEffect(() => {
    if (lastBase.current !== base) {
      lastBase.current = base;
      const fromTurn = !!committed.current;
      committed.current = null;
      if (!fromTurn) {
        flight.current?.spring.stop();
        flight.current = null;
        drag.current = null;
        x.current = 0;
        launch.current = null;
      }
      shift.current = 0;
      if (target) setTarget(null);
      apply();
      const q = queued.current;
      queued.current = null;
      if (fromTurn) q?.();
      return;
    }
    if (launch.current && target) {
      const l = launch.current;
      launch.current = null;
      l();
    }
  });
  // A finger lifted somewhere else.
  useEffect(() => {
    const off = (e: PointerEvent) => pointers.current.delete(e.pointerId);
    window.addEventListener('pointerup', off, true);
    window.addEventListener('pointercancel', off, true);
    return () => {
      window.removeEventListener('pointerup', off, true);
      window.removeEventListener('pointercancel', off, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (enabled) return;
    flight.current?.spring.stop();
    flight.current = null;
    drag.current = null;
    x.current = 0;
    shift.current = 0;
    apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, step]);

  // ---- the finger ----
  const down = (e: React.PointerEvent) => {
    pointers.current.add(e.pointerId);
    if (!live.current.enabled || !live.current.draggable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (pointers.current.size > 1) {
      // Two fingers: a pinch, not a turn.
      if (drag.current) {
        drag.current = null;
        if (x.current) fly(0, 0, 0, live.current.base);
      }
      return;
    }
    if (live.current.blocked?.()) return;
    const x0 = finishNow(true);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0, locked: false, vel: new Velocity() };
  };

  const move = (e: React.PointerEvent): boolean => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return false;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.locked) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        d.locked = true;
        try {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
        } catch {
          /* synthetic pointer */
        }
      } else if (Math.abs(dy) > 10) {
        drag.current = null;
        if (x.current) fly(0, 0, 0, live.current.base);
        return false;
      } else return false;
    }
    if (live.current.blocked?.()) {
      drag.current = null;
      fly(0, 0, 0, live.current.base);
      return false;
    }
    const w = width();
    let raw = d.x0 + dx;
    if ((raw > 0 && !hasPrev()) || (raw < 0 && !hasNext())) raw = rubber(raw, w);
    x.current = Math.max(-w, Math.min(w, raw));
    d.vel.add(e.clientX);
    apply();
    return true;
  };

  const up = (e: React.PointerEvent): boolean => {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return false;
    drag.current = null;
    if (!d.locked) {
      if (x.current) fly(0, 0, 0, live.current.base);
      return false;
    }
    const w = width();
    const v = d.vel.speed();
    const dir: 1 | -1 = x.current < 0 ? 1 : -1;
    const can = dir === 1 ? hasNext() : hasPrev();
    if (can && shouldCommit(x.current, v, w)) fly(-dir * w, v, dir, effBase() + dir * live.current.step);
    else fly(0, v, 0, effBase());
    return true;
  };

  const cancel = () => {
    pointers.current.clear();
    if (!drag.current) return;
    drag.current = null;
    if (x.current) fly(0, 0, 0, live.current.base);
  };

  const slots = useMemo(() => {
    const out: Slot[] = [];
    let prev: number | null = base - step >= 1 ? base - step : null;
    let next: number | null = base + step <= total ? base + step : null;
    // Once a far turn has landed, the page it brought in is this one (until the target is cleared).
    if (target && target.n !== base) {
      if (target.dir === -1) prev = target.n;
      else next = target.n;
    }
    if (prev !== null) out.push({ n: prev, pos: -1 });
    out.push({ n: base, pos: 0 });
    if (next !== null && enabled) out.push({ n: next, pos: 1 });
    if (!enabled) return out.filter((s) => s.pos === 0);
    return out;
  }, [base, step, total, target, enabled]);

  return { trackRef, slots, down, move, up, cancel, turn, turnTo };
}

/** The strip of pages. `render` draws one group (a page, or two side by side). */
export function PageTrack({ pager, render }: { pager: PageTurn; render: (n: number, pos: -1 | 0 | 1) => ReactNode }) {
  return (
    <div className="turn">
      <div className="turn__track" ref={pager.trackRef}>
        {pager.slots.map(({ n, pos }) => (
          <div key={n} className={`turn__slot${pos ? '' : ' turn__slot--cur'}`} style={{ left: `${pos * 100}%` }} aria-hidden={pos ? true : undefined} inert={pos ? true : undefined}>
            {render(n, pos)}
          </div>
        ))}
      </div>
    </div>
  );
}
