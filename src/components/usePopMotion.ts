import { useLayoutEffect, useRef } from 'react';
import { pointOf, popIn, popOut } from '../lib/motion';

/**
 * For a popover or bubble: it grows out of `from` (the button that opened it, or the
 * finger) and shrinks back into it when it goes, however it is closed.
 */
export function usePopMotion<T extends HTMLElement>(from: DOMRect | { x: number; y: number } | null | undefined) {
  const ref = useRef<T>(null);
  const origin = useRef(from);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    popIn(el, pointOf(origin.current));
    return () => popOut(el);
  }, []);
  return ref;
}
