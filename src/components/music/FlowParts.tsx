import { useLayoutEffect, useRef, useState } from 'react';
import type { FlowPeek } from './useFlow';

// What 跟彈 shows over the bottom of the score while the strip flows up:
// 「接下來」, the line a far jump lands on, and 「回到彈的地方」 after a scroll by hand.

const esc = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id);
/** Room above and below the line in the card, CSS px. */
const PAD = 8;

/** A copy of one engraved line: ids taken out, so the score keeps the only ones. */
function copyLine(stage: HTMLElement, to: string): { node: HTMLElement; w: number; h: number } | null {
  const target = stage.querySelector(`[id="${esc(to)}"]`);
  const sys = target?.closest('g.system');
  const page = sys?.closest<HTMLElement>('[data-page]');
  const svg = page?.querySelector('.music-page__svg > svg');
  if (!sys || !page || !svg) return null;
  const pr = page.getBoundingClientRect();
  const sr = sys.getBoundingClientRect();
  if (!pr.width || !sr.height) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  // Only this line, with the measure it lands on marked.
  const systems = [...svg.querySelectorAll('g.system')];
  const k = systems.indexOf(sys);
  clone.querySelectorAll('g.system').forEach((g, j) => {
    if (j !== k) (g as SVGElement).style.display = 'none';
  });
  clone.querySelector(`[id="${esc(to)}"]`)?.setAttribute('data-next', '');
  clone.querySelectorAll('rect.measure-now, rect.measure-was, rect.measure-charge').forEach((r) => r.remove());
  clone.querySelectorAll('.is-heard, .is-playing, .is-selected').forEach((x) => x.classList.remove('is-heard', 'is-playing', 'is-selected'));
  clone.querySelectorAll('[id]').forEach((x) => {
    if (!x.closest('defs')) x.removeAttribute('id');
  });
  const box = document.createElement('div');
  box.className = 'flow-peek__svg music-page__svg';
  box.style.top = `${-(sr.top - pr.top - PAD)}px`;
  box.style.width = `${pr.width}px`;
  box.style.height = `${pr.height}px`;
  box.appendChild(clone);
  return { node: box, w: pr.width, h: sr.height + PAD * 2 };
}

/** The wash behind the measure the music lands on (the same shape as the one that follows playing). */
function markTarget(box: HTMLElement) {
  const g = box.querySelector('[data-next]') as SVGGraphicsElement | null;
  if (!g || typeof g.getBBox !== 'function') return;
  const b = g.getBBox();
  if (!b.width || !b.height) return;
  const pad = 60;
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('class', 'measure-next');
  r.setAttribute('x', String(b.x - pad / 2));
  r.setAttribute('y', String(b.y - pad));
  r.setAttribute('width', String(b.width + pad));
  r.setAttribute('height', String(b.height + pad * 2));
  r.setAttribute('rx', '90');
  g.insertBefore(r, g.firstChild);
}

export function FlowPeekCard({ peek, stageRef, rev, lifted }: { peek: FlowPeek | null; stageRef: React.RefObject<HTMLDivElement | null>; rev: number; lifted: boolean }) {
  const lineRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{ key: string; w: number; h: number; text: string } | null>(null);
  const key = peek ? `${peek.to}|${peek.fromNum}` : '';

  // Copy the line once its page is drawn (it may still be on its way).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const holder = lineRef.current;
    // Gone: the card slides away with what it showed.
    if (!peek || !stage || !holder) return;
    if (shown?.key === key) return;
    const c = copyLine(stage, peek.to);
    if (!c) return;
    holder.replaceChildren(c.node);
    markTarget(c.node);
    const text = peek.loop
      ? `練習 A–B：第 ${peek.fromNum} 小節後回到第 ${peek.toNum} 小節`
      : peek.toNum < peek.fromNum
        ? `第 ${peek.fromNum} 小節後，回到第 ${peek.toNum} 小節`
        : `第 ${peek.fromNum} 小節後，跳到第 ${peek.toNum} 小節`;
    setShown({ key, w: c.w, h: c.h, text });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, rev]);

  const on = !!peek && shown?.key === key;
  return (
    <div className={`flow-peek${on ? ' is-on' : ''}${lifted ? ' flow-peek--lifted' : ''}`} style={shown ? { width: shown.w } : undefined} aria-hidden={!on} role="note">
      <div className="flow-peek__label">
        <span className="flow-peek__badge">接下來</span>
        <span className="ellipsis">{shown?.text}</span>
      </div>
      <div ref={lineRef} className="flow-peek__line" style={shown ? { height: shown.h } : undefined} />
    </div>
  );
}

const ARROW = { up: '↑', down: '↓', left: '←', right: '→' } as const;

/** 回到彈的地方: `dir` is where the place played is (null: on screen, no button). */
export function FlowBack({ dir, onBack, lifted }: { dir: keyof typeof ARROW | null; onBack: () => void; lifted: boolean }) {
  // Keep the arrow while it slides away.
  const last = useRef<keyof typeof ARROW>('down');
  if (dir) last.current = dir;
  return (
    <button type="button" className={`flow-back${dir ? ' is-on' : ''}${lifted ? ' flow-back--lifted' : ''}`} onClick={onBack} tabIndex={dir ? 0 : -1} aria-hidden={!dir}>
      <span aria-hidden="true">{ARROW[last.current]}</span> 回到彈的地方
    </button>
  );
}
