// Segmented switches (.seg, 樂譜｜原譜): the chosen button's background slides over
// to the newly chosen one instead of jumping. One watcher for the whole app, so every
// switch gets it without each one keeping track: it draws the background as the
// switch's ::before, placed with CSS variables, and leaves React's children alone.

const SEL = '.seg, .view-switch';
const ON = '[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]';
const SVG = 'http://www.w3.org/2000/svg';

const known = new WeakSet<HTMLElement>();
let ro: ResizeObserver | null = null;

function place(seg: HTMLElement, moving: boolean) {
  const on = [...seg.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.tagName === 'BUTTON' && c.matches(ON));
  if (!on) {
    seg.removeAttribute('data-pill');
    return;
  }
  const was = seg.getAttribute('data-pill');
  // The attribute makes the switch position: relative, so the button's offsets are
  // measured from it (inside a fixed popover they would otherwise be the popover's).
  if (was === null) seg.setAttribute('data-pill', 'still');
  seg.style.setProperty('--pill-x', `${on.offsetLeft}px`);
  seg.style.setProperty('--pill-y', `${on.offsetTop}px`);
  seg.style.setProperty('--pill-w', `${on.offsetWidth}px`);
  seg.style.setProperty('--pill-h', `${on.offsetHeight}px`);
  if (!moving || was === null) {
    // Put in place without sliding; slide from the next change on.
    seg.setAttribute('data-pill', 'still');
    requestAnimationFrame(() => seg.isConnected && seg.getAttribute('data-pill') === 'still' && seg.setAttribute('data-pill', 'on'));
  } else if (was !== 'on') seg.setAttribute('data-pill', 'on');
}

function adopt(seg: HTMLElement) {
  if (known.has(seg)) return;
  known.add(seg);
  ro?.observe(seg);
  place(seg, false);
}

function scan(root: Element) {
  if (root.namespaceURI === SVG) return; // pages of music: nothing here
  if (root.matches(SEL)) adopt(root as HTMLElement);
  root.querySelectorAll<HTMLElement>(SEL).forEach(adopt);
}

export function initSegPills() {
  if (typeof MutationObserver === 'undefined') return;
  ro =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          for (const e of entries) if (e.target.isConnected) place(e.target as HTMLElement, false);
        })
      : null;
  const mo = new MutationObserver((records) => {
    const moved = new Set<HTMLElement>();
    for (const r of records) {
      if (r.type === 'attributes') {
        const seg = (r.target as Element).parentElement;
        if (seg && known.has(seg)) moved.add(seg);
        continue;
      }
      r.addedNodes.forEach((n) => n instanceof Element && scan(n));
      r.removedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement) || n.namespaceURI === SVG) return;
        const drop = (s: HTMLElement) => {
          if (!known.has(s)) return;
          known.delete(s);
          ro?.unobserve(s);
        };
        drop(n);
        n.querySelectorAll<HTMLElement>(SEL).forEach(drop);
      });
      // Buttons added to or taken from a switch.
      const t = r.target as HTMLElement;
      if (known.has(t)) moved.add(t);
    }
    moved.forEach((s) => s.isConnected && place(s, true));
  });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-checked'] });
  scan(document.body);
}
