import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { EASE, exitGhost, reduced } from '../lib/motion';

export type ToastAction = { label: string; onClick: () => void };
type ToastOptions = {
  /** Shown after the text in Garamond italic, as vX.Y.Z. */
  version?: string;
  /** One button on the right. A note with a button stays up a little longer. */
  action?: ToastAction;
};

let message: ({ text: string; id: number } & ToastOptions) | null = null;
const subs = new Set<() => void>();

function emit() {
  subs.forEach((fn) => fn());
}

export function toast(text: string, opts: ToastOptions = {}) {
  message = { text, id: Date.now(), ...opts };
  emit();
}

export function ToastHost() {
  const m = useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => message,
  );
  // Inside a score the note sits above the player bar.
  const inScore = useLocation().pathname.startsWith('/score/');
  useEffect(() => {
    if (!m) return;
    const t = setTimeout(
      () => {
        message = null;
        emit();
      },
      m.action ? 6000 : 3200,
    );
    return () => clearTimeout(t);
  }, [m]);
  if (!m) return null;
  const act = m.action;
  const press = act
    ? () => {
        message = null;
        emit();
        act.onClick();
      }
    : undefined;
  return <ToastItem key={m.id} text={m.text} version={m.version} action={act && press ? { label: act.label, onClick: press } : undefined} inScore={inScore} />;
}

/** Rises in, and sinks out when its time is up (or a new one takes its place). */
function ToastItem({ text, version, action, inScore }: { text: string; inScore: boolean } & ToastOptions) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    else el.animate([{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 220, easing: EASE });
    return () => exitGhost(el, reduced() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 10px' }], { duration: 180, easing: 'ease-in' });
  }, []);
  const cls = `toast${action ? ' toast--act' : ''}${inScore ? ' toast--score' : ''}`;
  if (!action && !version) {
    return (
      <div ref={ref} className={cls} role="status">
        {text}
      </div>
    );
  }
  return (
    <div ref={ref} className={cls} role="status">
      <span>
        {text}
        {version && <span className="garamond toast__v"> v{version}</span>}
      </span>
      {action && (
        <button type="button" className="toast__act" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
