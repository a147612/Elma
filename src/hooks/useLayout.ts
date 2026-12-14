import { useSyncExternalStore } from 'react';

export type Layout = 'phone' | 'tablet' | 'wide';

function compute(): { layout: Layout; landscape: boolean; w: number; h: number } {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const landscape = w > h;
  let layout: Layout = 'phone';
  // A phone on its side is short, so it keeps the phone layout.
  if (h >= 520 && w >= 700) layout = w >= 1024 ? 'wide' : 'tablet';
  return { layout, landscape, w, h };
}

let snap = compute();
const subs = new Set<() => void>();
function onResize() {
  const next = compute();
  if (next.layout !== snap.layout || next.landscape !== snap.landscape || next.w !== snap.w || next.h !== snap.h) {
    snap = next;
    subs.forEach((fn) => fn());
  }
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 120));

export function useLayout() {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => snap,
    () => snap,
  );
}
