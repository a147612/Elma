import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { hold } from '../lib/busy';
import { EASE, EASE_SHEET, exitGhost, reduced, spring, Velocity, type Spring } from '../lib/motion';
import { IconClose } from './Icons';

type Props = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Text button on the right of the title bar, e.g. 完成. */
  action?: ReactNode;
};

/** A bottom sheet (phones) or a dialog in the middle (tablets and computers). */
const isBottom = () => !matchMedia('(min-width: 700px) and (min-height: 520px)').matches;

/**
 * Bottom sheet on phones, centered dialog on tablets and computers. On a phone it
 * slides all the way up from the bottom and goes back down; its title bar can be
 * dragged down to close it. The dialog grows slightly as it fades in and shrinks
 * as it fades out.
 */
export function Sheet({ title, onClose, children, footer, wide, action }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // A new version is not swapped in (a reload) while a sheet is open.
  useEffect(() => hold('sheet'), []);

  // Once, when the sheet opens. Not again when the parent hands in a new onClose
  // (most pass an inline arrow): that happens on every render of the parent, and
  // re-running this would pull focus out of a field being typed into. On an
  // iPhone the keyboard opening resizes the window, the score viewer behind
  // redraws, and the keyboard closed again at once (跳到 › 小節).
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Only the sheet closes: the viewer behind must not take Escape as 「返回」.
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.({ preventScroll: true });
    };
  }, []);

  // ---- coming and going ----
  const bgRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scrim = scrimRef.current;
    const bg = bgRef.current;
    const sheet = ref.current;
    if (!scrim || !sheet || !bg) return;
    const bottom = isBottom();
    if (reduced()) {
      scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    } else if (bottom) {
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
      sheet.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 340, easing: EASE_SHEET });
    } else {
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      sheet.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: EASE });
    }
    return () =>
      exitGhost(
        scrim,
        (ghost) => {
          // Not a sheet that is open any more (keys go to the page again).
          ghost.classList.add('is-leaving');
          const s = ghost.querySelector<HTMLElement>('.sheet');
          const b = ghost.querySelector<HTMLElement>('.sheet-scrim__bg');
          if (reduced() || !s || !b) return [{ opacity: 1 }, { opacity: 0 }];
          b.animate([{ opacity: b.style.opacity || 1 }, { opacity: 0 }], { duration: bottom ? 280 : 150, easing: 'ease-in', fill: 'forwards' });
          if (bottom) {
            // From wherever the finger left it.
            const from = s.style.transform || 'none';
            const rest = Math.max(0.25, 1 - dragY.current / Math.max(1, s.offsetHeight));
            s.animate([{ transform: from }, { transform: 'translateY(100%)' }], { duration: Math.round(250 * rest + 30), easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
          } else s.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(.96)', opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
          // The copy itself just waits for the two above.
          return [{ opacity: 1 }, { opacity: 1 }];
        },
        { duration: reduced() ? 160 : bottom ? 290 : 160 },
      );
  }, []);

  // ---- dragging the title bar down (phones) ----
  const dragY = useRef(0);
  const drag = useRef<{ id: number; sy: number; y0: number; vel: Velocity } | null>(null);
  const settle = useRef<Spring | null>(null);
  const setY = (y: number) => {
    dragY.current = y;
    const s = ref.current;
    const bg = bgRef.current;
    if (!s || !bg) return;
    // Pulled up past the top it hardly moves.
    s.style.transform = y ? `translateY(${Math.max(0, y) + Math.min(0, y) * 0.15}px)` : '';
    bg.style.opacity = y > 0 ? String(Math.max(0, 1 - y / Math.max(1, s.offsetHeight))) : '';
  };
  const onHeadDown = (e: React.PointerEvent) => {
    if (!isBottom() || (e.pointerType === 'mouse' && e.button !== 0) || (e.target as Element).closest('button, a, input, select, textarea')) return;
    settle.current?.stop();
    drag.current = { id: e.pointerId, sy: e.clientY, y0: dragY.current, vel: new Velocity() };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
  };
  const onHeadMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setY(d.y0 + e.clientY - d.sy);
    d.vel.add(e.clientY);
  };
  const onHeadUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const v = e.type === 'pointercancel' ? 0 : d.vel.speed();
    const h = ref.current?.offsetHeight ?? 400;
    const y = dragY.current;
    if ((y > h / 3 && v > -200) || (v > 600 && y > 8)) {
      closeRef.current();
      // Still here (the parent kept it open): back up.
      setTimeout(() => {
        if (ref.current?.isConnected) settle.current = spring({ from: dragY.current, to: 0, onUpdate: setY });
      }, 60);
      return;
    }
    settle.current = spring({ from: y, to: 0, v0: v, onUpdate: setY });
  };
  useEffect(() => () => settle.current?.stop(), []);

  return createPortal(
    <div
      ref={scrimRef}
      className="sheet-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget || e.target === bgRef.current) onClose();
      }}
    >
      <div ref={bgRef} className="sheet-scrim__bg" />
      <div
        className={`sheet${wide ? ' sheet--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={ref}
      >
        <div className="sheet__head" onPointerDown={onHeadDown} onPointerMove={onHeadMove} onPointerUp={onHeadUp} onPointerCancel={onHeadUp}>
          <span className="sheet__grip" aria-hidden="true" />
          <h2 className="sheet__title" id={titleId}>
            {title}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            {action}
            <button className="icon-btn" aria-label="關閉" onClick={onClose} style={{ color: 'var(--sub)' }}>
              <IconClose size={22} />
            </button>
          </div>
        </div>
        <div className="sheet__body">{children}</div>
        {footer && <div className="sheet__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
