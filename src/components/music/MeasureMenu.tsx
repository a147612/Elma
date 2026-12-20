import { useLayoutEffect, useState } from 'react';
import { IconMic, IconPlay } from '../Icons';
import { usePopMotion } from '../usePopMotion';

// Hold a measure (or right click it): a small bubble above the finger to play
// or follow from there. Playback starts from the button, a real tap, because
// iPhone only lets sound start from one (not from a timer while holding).

type Props = {
  num: number;
  /** Where the finger (or mouse) is, in window pixels. */
  x: number;
  y: number;
  /** Start times of each time this measure is played (repeats, D.S.). */
  passes: number[];
  pass: number;
  onPass: (i: number) => void;
  onPlay: () => void;
  onFollow: () => void;
  onClose: () => void;
  /** The finger that opened the bubble is still lifting: that is not a tap on the backdrop.
   * (The buttons sit above or below the finger, never under it.) */
  justOpened: () => boolean;
};

const W = 264;
const GAP = 26;

export function MeasureMenu({ num, x, y, passes, pass, onPass, onPlay, onFollow, onClose, justOpened }: Props) {
  // Grows out of the finger, where the tail points.
  const ref = usePopMotion<HTMLDivElement>({ x, y });
  const [below, setBelow] = useState(false);
  const left = Math.round(Math.min(Math.max(12, x - W / 2), window.innerWidth - W - 12));
  // Above the finger, so the hand does not cover it; below when there is no room.
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 120;
    setBelow(y - GAP - h < 56);
  }, [y, passes.length]);
  const tail = Math.round(Math.min(Math.max(22, x - left), W - 22));
  const ready = passes.length > 0;
  const guard = (fn: () => void) => () => {
    if (!justOpened()) fn();
  };
  return (
    <div
      ref={ref}
      className={`measure-menu${below ? ' measure-menu--below' : ''}`}
      role="dialog"
      aria-label={`第 ${num} 小節`}
      style={{ left, top: below ? y + GAP : y - GAP, width: W, ['--tail' as string]: `${tail}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="measure-menu__head">
        <strong>
          第 <span className="garamond">{num}</span> 小節
        </strong>
        {passes.length > 1 && (
          <div className="seg seg--small" role="radiogroup" aria-label="第幾次經過這一小節">
            {passes.map((_, i) => (
              <button key={i} role="radio" aria-checked={i === pass} onClick={() => onPass(i)}>
                第 {i + 1} 次
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="measure-menu__actions">
        <button className="btn btn--primary btn--small" disabled={!ready} onClick={onPlay}>
          <IconPlay size={14} />
          從這裡播放
        </button>
        <button className="btn btn--small" disabled={!ready} onClick={onFollow}>
          <IconMic size={16} />
          從這裡跟彈
        </button>
      </div>
      <div className="pop__scrim" onClick={guard(onClose)} />
    </div>
  );
}
