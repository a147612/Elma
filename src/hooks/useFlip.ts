import { useLayoutEffect, useRef } from 'react';
import { EASE, reduced } from '../lib/motion';

/**
 * A list whose items slide to their new places when it is sorted, filtered or an
 * item goes (FLIP: note where each item was, let it move, then animate from there).
 * New items fade in. Items are found by their `data-flip` key. Positions are taken
 * relative to the list, so scrolling in between does not count as moving.
 */
export function useFlip<T extends HTMLElement>(order: string) {
  const ref = useRef<T>(null);
  const was = useRef<{ order: string; width: number; at: Map<string, { x: number; y: number }> } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    // Same items in the same order: only note where they are (no reading of every row on each render).
    if (was.current?.order === order && was.current.at.size) {
      if (Math.abs(box.offsetWidth - was.current.width) <= 1) return;
    }
    const base = box.getBoundingClientRect();
    const items = [...box.querySelectorAll<HTMLElement>(':scope > [data-flip]')];
    const at = new Map<string, { x: number; y: number }>();
    for (const el of items) {
      const r = el.getBoundingClientRect();
      at.set(el.dataset.flip!, { x: r.left - base.left, y: r.top - base.top });
    }
    const prev = was.current;
    was.current = { order, width: base.width, at };
    // First time, the same order, or the list changed size (rotated): nothing to show.
    if (!prev || prev.order === order || Math.abs(prev.width - base.width) > 1 || reduced()) return;
    const view = { top: -base.top, bottom: innerHeight - base.top };
    for (const el of items) {
      const now = at.get(el.dataset.flip!)!;
      // Only what can be seen: a long list moves only its visible part.
      if (now.y > view.bottom + 200 || now.y < view.top - 400) continue;
      const old = prev.at.get(el.dataset.flip!);
      if (!old) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, easing: 'ease-out', fill: 'backwards' });
        continue;
      }
      const dx = old.x - now.x;
      const dy = old.y - now.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: EASE });
    }
  });
  return ref;
}
