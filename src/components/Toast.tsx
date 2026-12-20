import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { EASE, exitGhost, reduced } from '../lib/motion';

let message: { text: string; id: number } | null = null;
const subs = new Set<() => void>();

export function toast(text: string) {
  message = { text, id: Date.now() };
  subs.forEach((fn) => fn());
}

export function ToastHost() {
  const m = useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => message,
  );
  useEffect(() => {
    if (!m) return;
    const t = setTimeout(() => {
      message = null;
      subs.forEach((fn) => fn());
    }, 3200);
    return () => clearTimeout(t);
  }, [m]);
  if (!m) return null;
  return <ToastItem key={m.id} text={m.text} />;
}

/** Rises in, and sinks out when its time is up (or a new one takes its place). */
function ToastItem({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    else el.animate([{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 220, easing: EASE });
    return () => exitGhost(el, reduced() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 10px' }], { duration: 180, easing: 'ease-in' });
  }, []);
  return (
    <div ref={ref} className="toast" role="status">
      {text}
    </div>
  );
}
