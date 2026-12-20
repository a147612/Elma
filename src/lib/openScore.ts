import type { MouseEvent } from 'react';
import type { NavigateFunction } from 'react-router';
import { navTransition } from './motion';

// Opening a score: its thumbnail grows into the page. Going back: the page shrinks
// into its place in the list, so the song just played is easy to find again.
// (Only the app's own 返回 does this. iPhone's edge swipe in Safari plays its own
// animation, which must not be doubled.)

const THUMB = (id: string) => `[data-thumb="${CSS.escape(id)}"]`;

/** onClick for a link to a score. Keeps ⌘-click and the like as they are. */
export function openScore(e: MouseEvent, id: string, navigate: NavigateFunction) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const thumb = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(THUMB(id)) ?? (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.thumb');
  navTransition('open', () => navigate(`/score/${id}`), {
    before: () => thumb?.classList.add('vt-paper'),
    // The viewer has a page (or the blank page it shows while engraving) to land on.
    ready: () => !!document.querySelector('.viewer__stage .vt-paper'),
    wait: 450,
    after: () => thumb?.classList.remove('vt-paper'),
  });
}

/** The viewer's 返回 (and Escape). */
export function closeScore(id: string, navigate: NavigateFunction) {
  const go = () => (history.length > 1 ? navigate(-1) : navigate('/library'));
  let landed: HTMLElement | null = null;
  navTransition('close', go, {
    ready: () => {
      const t = document.querySelector<HTMLElement>(THUMB(id));
      if (!t) return false;
      if (!(t.querySelector('img') as HTMLImageElement | null)?.complete && !t.querySelector('.thumb__sketch')) return false;
      const r = t.getBoundingClientRect();
      // Out of sight (the list starts from the top again): bring it to the middle.
      if (r.bottom < 0 || r.top > innerHeight) t.scrollIntoView({ block: 'center' });
      t.classList.add('vt-paper');
      landed = t;
      return true;
    },
    wait: 300,
    after: () => landed?.classList.remove('vt-paper'),
  });
}
