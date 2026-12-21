import { useCallback, useEffect, useRef, useState } from 'react';
import { leaveLine, lineSeen, lineSide, SLIDE_MS, stripTarget, type Line } from '../../lib/follow/flow';
import { reduced } from '../../lib/motion';

// 跟彈 without page turns (see lib/follow/flow.ts):
//  - 'strip' (a single page, e.g. a phone upright): the pages are one strip that
//    slides up a line when a new line starts; far jumps show what comes next.
//  - 'lines' (a phone on its side, one line at a time): unchanged, except that
//    a scroll by hand is not undone while the line played is still on screen.
// Either way, a scroll by hand wins until the line being played leaves the
// screen; then エルマ follows again. 「回到彈的地方」 brings it back at once.

export type FlowKind = 'strip' | 'lines' | null;

/** A far jump coming up: the line it lands on, shown at the bottom (strip only). */
export type FlowPeek = {
  /** Measure id the music jumps to. */
  to: string;
  fromNum: number;
  toNum: number;
  /** An A–B stretch going round again. */
  loop: boolean;
};

/** What the follower knows about where the music goes. */
export type FlowContext = {
  steps: { pass: number; m: string }[];
  pos: number;
  /** The steps go round (an A–B stretch). */
  wrap: boolean;
  numberOf: (id: string) => number;
};

type Opts = {
  stageRef: React.RefObject<HTMLDivElement | null>;
  kind: FlowKind;
  /** One line at a time, 放大一行: the line is centred rather than put at the top. */
  center?: boolean;
  /** The page the line being played is on (strip): the header follows it. */
  onPage?: (n: number) => void;
  /** A measure on a page not drawn yet is needed (a far jump's line). */
  need?: (measureId: string) => void;
};

const esc = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id);

export function useFlow({ stageRef, kind, center = false, onPage, need }: Opts) {
  const live = useRef({ kind, center, onPage, need });
  live.current = { kind, center, onPage, need };
  /** Measure last heard (or played), and its line on screen. */
  const cur = useRef<{ m: string; line: Element } | null>(null);
  /** Heard on a page not drawn yet: placed once it is. */
  const pending = useRef<{ m: string; ctx?: FlowContext } | null>(null);
  /** Moved by hand: エルマ leaves the score alone while the line played is on screen. */
  const hold = useRef(false);
  const anim = useRef(0);
  const [peek, setPeek] = useState<FlowPeek | null>(null);
  const peekRef = useRef<FlowPeek | null>(null);
  const [back, setBack] = useState<'up' | 'down' | null>(null);

  const stage = () => stageRef.current;

  const lineOf = useCallback(
    (m: string): Element | null => {
      const el = stage()?.querySelector(`[id="${esc(m)}"]`);
      if (!el) return null;
      return live.current.kind === 'lines' ? el.closest('[data-page]') : el.closest('g.system');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const allLines = (): Element[] => {
    const s = stage();
    if (!s) return [];
    return [...s.querySelectorAll(live.current.kind === 'lines' ? '.music-page--line' : 'g.system')];
  };
  const geo = (el: Element): Line => {
    const s = stage()!;
    const top = s.getBoundingClientRect().top - s.scrollTop;
    const r = el.getBoundingClientRect();
    return { top: r.top - top, bottom: r.bottom - top };
  };
  const view = () => {
    const s = stage()!;
    return { y: s.scrollTop, h: s.clientHeight, max: Math.max(0, s.scrollHeight - s.clientHeight) };
  };

  /** Where to scroll for this line. */
  const targetFor = (el: Element): number => {
    const v = view();
    if (live.current.kind === 'lines') {
      const g = geo(el);
      const y = live.current.center ? (g.top + g.bottom) / 2 - v.h / 2 : g.top;
      return Math.round(Math.max(0, Math.min(v.max, y)));
    }
    const lines = allLines();
    const i = lines.indexOf(el);
    return stripTarget(lines.map(geo), i, v.h, v.max);
  };

  const stop = () => {
    if (anim.current) cancelAnimationFrame(anim.current);
    anim.current = 0;
  };

  /** Slide there (one line, about 0.4 s). */
  const slide = (y: number, ms = SLIDE_MS) => {
    const s = stage();
    if (!s) return;
    stop();
    const from = s.scrollTop;
    if (Math.abs(from - y) < 2) return;
    if (reduced() || !ms) {
      s.scrollTop = y;
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - (1 - k) ** 3;
      s.scrollTop = from + (y - from) * e;
      anim.current = k < 1 ? requestAnimationFrame(step) : 0;
    };
    anim.current = requestAnimationFrame(step);
  };

  /** A far jump: the strip changes place under a short dip; it does not travel. */
  const cut = (y: number) => {
    const s = stage();
    if (!s) return;
    stop();
    if (reduced()) return slide(y, 0);
    s.animate([{ opacity: 1 }, { opacity: 0.15, offset: 0.45 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    window.setTimeout(() => slide(y, 0), 130);
  };

  /** Move for a line: slide when near, cut when far (or when its line was shown at the bottom). */
  const move = (el: Element, far = false) => {
    const v = view();
    const y = targetFor(el);
    // One line at a time scrolls as it always has.
    if (live.current.kind !== 'lines' && (far || Math.abs(y - v.y) > v.h * 0.9)) cut(y);
    else slide(y);
  };

  const syncBack = () => {
    const c = cur.current;
    const s = stage();
    if (!c || !s || !hold.current || !c.line.isConnected) {
      setBack(null);
      return;
    }
    const v = view();
    setBack(lineSide(geo(c.line), v.y, v.h));
  };

  const showPeek = (p: FlowPeek | null) => {
    const was = peekRef.current;
    if (was?.to === p?.to && was?.fromNum === p?.fromNum) return;
    peekRef.current = p;
    setPeek(p);
  };

  /** The line the music jumps to from this line, when it will not be on screen (strip). */
  const lookAhead = (line: Element, ctx: FlowContext | undefined) => {
    if (live.current.kind !== 'strip' || !ctx || hold.current) return showPeek(null);
    const j = leaveLine(ctx.steps, ctx.pos, (m) => lineOf(m) === line, ctx.wrap);
    if (!j) return showPeek(null);
    const lines = allLines();
    const i = lines.indexOf(line);
    const to = lineOf(j.to);
    if (to) {
      const k = lines.indexOf(to);
      if (k === i + 1 || k === i - 1) return showPeek(null); // the next line, or the one just played: on screen
      const v = view();
      if (lineSeen(geo(to), targetFor(line), v.h)) return showPeek(null);
    } else live.current.need?.(j.to);
    const fromNum = ctx.numberOf(j.from);
    const toNum = ctx.numberOf(j.to);
    showPeek({ to: j.to, fromNum, toNum, loop: ctx.wrap && toNum <= fromNum });
  };

  /**
   * A note of measure `m` was heard (or played). Moves the score when a new line
   * starts. `ctx` (the follower's play order) lets far jumps be seen coming.
   */
  const heard = (m: string, ctx?: FlowContext) => {
    const k = live.current.kind;
    if (!k || !stage()) return;
    const line = lineOf(m);
    if (!line) {
      pending.current = { m, ctx };
      live.current.need?.(m);
      return;
    }
    pending.current = null;
    const was = cur.current;
    const changed = !was || was.line !== line || !was.line.isConnected;
    cur.current = { m, line };
    if (changed) {
      if (k === 'lines') {
        stage()!
          .querySelectorAll('.music-page.is-current')
          .forEach((x) => x !== line && x.classList.remove('is-current'));
        line.classList.add('is-current');
      } else {
        const n = Number(line.closest('[data-page]')?.getAttribute('data-page'));
        if (n) live.current.onPage?.(n);
      }
      const v = view();
      const seen = lineSeen(geo(line), v.y, v.h);
      if (hold.current) {
        // Moved by hand: only once the line played has left the screen.
        if (!seen) {
          hold.current = false;
          move(line);
        }
      } else if (k === 'lines') {
        move(line);
      } else {
        const lines = allLines();
        const i = lines.indexOf(line);
        const pi = was && was.line.isConnected ? lines.indexOf(was.line) : -1;
        const landed = peekRef.current && lineOf(peekRef.current.to) === line;
        if (landed) move(line, true);
        // The first note (no jump when 跟彈 starts), or back a line or two: only if it is not on screen.
        else if (pi < 0 || i < pi) {
          if (!seen) move(line);
        } else move(line);
      }
    }
    lookAhead(line, ctx);
    syncBack();
  };

  /** Show this measure's line where the line being played goes (a jump asked for in the app). */
  const place = (m: string, smooth = true) => {
    const line = lineOf(m);
    if (!line || !live.current.kind) return false;
    hold.current = false;
    const y = targetFor(line);
    if (smooth) slide(y);
    else slide(y, 0);
    syncBack();
    return true;
  };

  /**
   * Show a page from its top, where it sits when pages are turned (a page picked,
   * or the pages laid out again). `byHand`: the reader asked for it.
   */
  const showPage = (page: Element, smooth: boolean, hand: boolean) => {
    const s = stage();
    if (!s || !(page instanceof HTMLElement)) return;
    if (hand) byHand();
    const y = Math.max(0, Math.round(page.offsetTop - (s.clientHeight - page.offsetHeight) / 2));
    slide(Math.min(y, view().max), smooth ? SLIDE_MS : 0);
    syncBack();
  };

  /** Scroll by hand (page jump sheet, keys): エルマ leaves it until the line played is off screen. */
  const byHand = () => {
    stop();
    if (!live.current.kind) return;
    hold.current = true;
    showPeek(null);
    syncBack();
  };

  /** 回到彈的地方. */
  const backToPlayed = () => {
    hold.current = false;
    const c = cur.current;
    if (c) {
      const line = c.line.isConnected ? c.line : lineOf(c.m);
      if (line) move(line);
    }
    setBack(null);
  };

  /** After the pages were laid out again (or drawn at last): put the line played back in place. */
  const settle = () => {
    if (!live.current.kind) return;
    const p = pending.current;
    if (p && lineOf(p.m)) {
      heard(p.m, p.ctx);
      return;
    }
    const c = cur.current;
    if (!c || c.line.isConnected) return;
    const line = lineOf(c.m);
    if (!line) return;
    cur.current = { m: c.m, line };
    if (!hold.current) slide(targetFor(line), 0);
    syncBack();
  };

  // Starting, stopping, or switching between the two ways: start afresh.
  useEffect(() => {
    cur.current = null;
    pending.current = null;
    hold.current = false;
    stop();
    showPeek(null);
    setBack(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  // The reader's own scrolling: a finger or a wheel (keys: the viewer calls byHand).
  useEffect(() => {
    const s = stageRef.current;
    if (!s || !kind) return;
    const hand = () => byHand();
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        syncBack();
      });
    };
    s.addEventListener('touchmove', hand, { passive: true });
    s.addEventListener('wheel', hand, { passive: true });
    s.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      s.removeEventListener('touchmove', hand);
      s.removeEventListener('wheel', hand);
      s.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => () => stop(), []);

  return { heard, place, showPage, byHand, backToPlayed, settle, peek, back };
}
