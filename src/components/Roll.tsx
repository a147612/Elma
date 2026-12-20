import { useLayoutEffect, useRef } from 'react';
import { EASE, reduced } from '../lib/motion';

// A number that rolls to its new value: up when it grows, down when it shrinks, so
// the change has a direction (tempo, page, key, speed).

export function Roll({ value, text, className }: { value: number; text?: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const prev = useRef<{ value: number; text: string } | null>(null);
  const shown = text ?? String(value);
  useLayoutEffect(() => {
    const el = box.current;
    const was = prev.current;
    prev.current = { value, text: shown };
    if (!el || !was || was.text === shown || reduced()) return;
    const dir = value > was.value ? 1 : value < was.value ? -1 : 0;
    if (!dir) return;
    // The old value leaves the other way, as a copy laid over the new one.
    const old = document.createElement('span');
    old.className = 'roll__old';
    old.textContent = was.text;
    old.setAttribute('aria-hidden', 'true');
    el.append(old);
    const cur = el.firstElementChild as HTMLElement | null;
    old.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${-dir * 80}%)`, opacity: 0 }], { duration: 200, easing: EASE }).onfinish = () => old.remove();
    cur?.animate([{ transform: `translateY(${dir * 80}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: EASE });
    setTimeout(() => old.remove(), 400);
  }, [value, shown]);
  return (
    <span ref={box} className={`roll${className ? ` ${className}` : ''}`}>
      <span className="roll__now">{shown}</span>
    </span>
  );
}
