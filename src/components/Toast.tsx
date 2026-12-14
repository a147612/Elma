import { useEffect, useSyncExternalStore } from 'react';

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
  return (
    <div className="toast" role="status" key={m.id}>
      {m.text}
    </div>
  );
}
