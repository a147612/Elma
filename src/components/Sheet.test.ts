import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sheet as SheetType } from './Sheet';

// jsdom has neither matchMedia nor Web Animations.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
Element.prototype.animate = function () {
  return { finished: Promise.resolve(), cancel() {}, onfinish: null, oncancel: null } as unknown as Animation;
};

let Sheet: typeof SheetType;
beforeAll(async () => {
  ({ Sheet } = await import('./Sheet'));
});

let host: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
beforeEach(() => {
  opener = document.createElement('button');
  opener.textContent = '第 1 / 3 頁';
  document.body.append(opener);
  opener.focus();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

/** Like the score viewer: every render hands the sheet a new inline onClose. */
const render = (open: boolean, onClose: () => void, tick = 0) =>
  act(() =>
    root.render(
      createElement('div', { 'data-tick': tick }, open && createElement(Sheet, { title: '跳到', onClose: () => onClose(), children: createElement('input', { id: 'jump-measure', inputMode: 'numeric' }) })),
    ),
  );

describe('Sheet', () => {
  it('keeps the keyboard up: the field keeps focus when the page behind redraws', () => {
    const onClose = vi.fn();
    render(true, onClose);
    const input = document.getElementById('jump-measure') as HTMLInputElement;
    input.focus();
    // The iPhone keyboard resizes the window; the viewer renders again (a few times).
    for (let t = 1; t <= 3; t++) render(true, onClose, t);
    expect(document.activeElement).toBe(input);
    expect(document.body.style.overflow).toBe('hidden');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('takes focus when it opens and gives it back when it closes', () => {
    render(true, () => {});
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
    render(false, () => {});
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');
  });

  it('Escape closes with the latest onClose', () => {
    const first = vi.fn();
    const latest = vi.fn();
    render(true, first);
    render(true, latest, 1);
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
