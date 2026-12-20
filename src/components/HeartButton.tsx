import { useRef } from 'react';
import { reduced } from '../lib/motion';
import { IconHeart } from './Icons';

// 最愛: it gives a little squeeze, then pops out filled. Taking it back is just a small dip.

export function pulseHeart(el: Element | null, on: boolean) {
  if (!el || reduced()) return;
  if (on)
    el.animate([{ transform: 'scale(1)' }, { transform: 'scale(.78)', offset: 0.25 }, { transform: 'scale(1.22)', offset: 0.6 }, { transform: 'scale(1)' }], {
      duration: 380,
      easing: 'ease-out',
    });
  else el.animate([{ transform: 'scale(1)' }, { transform: 'scale(.88)' }, { transform: 'scale(1)' }], { duration: 180 });
}

export function HeartButton({ on, onToggle, size = 21 }: { on: boolean; onToggle: () => void; size?: number }) {
  const icon = useRef<HTMLSpanElement>(null);
  return (
    <button
      className={`icon-btn heart-btn${on ? ' is-on' : ''}`}
      aria-label={on ? '取消最愛' : '加入最愛'}
      aria-pressed={on}
      onClick={() => {
        pulseHeart(icon.current, !on);
        onToggle();
      }}
    >
      <span ref={icon} className="heart-btn__icon">
        <IconHeart filled={on} size={size} />
      </span>
    </button>
  );
}
