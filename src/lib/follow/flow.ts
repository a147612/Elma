// 跟彈 without page turns: how the score moves while it is followed.
//
// Phone upright (and any single page): the pages are joined into one strip that
// slides up a line when the first note of a new line is heard, so the line being
// played sits second from the top, with the line just played above it. Two-page
// spreads keep their pages and change one page at a time. These are the sums
// behind both, kept apart from the DOM so they can be tested.

/** A line of music (a system) in scroll coordinates, CSS px. */
export type Line = { top: number; bottom: number };

/** Room left above and below a line placed at an edge of the screen. */
export const LINE_PAD = 10;
/** How long sliding one line up takes. */
export const SLIDE_MS = 420;

/**
 * Where the strip should be scrolled to for line `i`: the line before it at the
 * top, so the line being played is the second one, and the line after it fully
 * on screen (on a short screen that wins over the line before). Never past line
 * `i` itself, and never beyond what can be scrolled.
 */
export function stripTarget(lines: Line[], i: number, viewH: number, maxScroll: number): number {
  const cur = lines[i];
  if (!cur) return 0;
  let y = (lines[i - 1] ?? cur).top - LINE_PAD;
  const next = lines[i + 1];
  if (next) y = Math.max(y, next.bottom + LINE_PAD - viewH);
  y = Math.min(y, cur.top - LINE_PAD);
  return Math.round(Math.max(0, Math.min(maxScroll, y)));
}

/** Is the whole line on screen with the strip scrolled to `y`? (Text boxes reach a little past what is drawn.) */
export function lineSeen(line: Line, y: number, viewH: number): boolean {
  return line.top >= y - 12 && line.bottom <= y + viewH + 12;
}

/** Where a line is when it is not on screen: above or below. */
export function lineSide(line: Line, y: number, viewH: number): 'up' | 'down' | null {
  if (lineSeen(line, y, viewH)) return null;
  return line.bottom <= y + viewH / 2 ? 'up' : 'down';
}

/** One step of the play order, as the follower lists it (only these fields are read). */
type Step = { pass: number; m: string };

/**
 * Where the music goes when it leaves the line being played: from the event at
 * `pos`, the last measure still on the line and the first one after it (in play
 * order, so repeats, D.S. and Coda are already unfolded). `wrap`: the steps go
 * round (an A–B stretch practised again and again). Null when the piece ends
 * on this line.
 */
export function leaveLine(steps: Step[], pos: number, onLine: (m: string) => boolean, wrap: boolean): { from: string; to: string } | null {
  const n = steps.length;
  if (pos < 0 || pos >= n) return null;
  let from = steps[pos].m;
  for (let k = 1; k < n; k++) {
    const j = pos + k;
    if (j >= n && !wrap) return null;
    const s = steps[j % n];
    if (!onLine(s.m)) return { from, to: s.m };
    from = s.m;
  }
  return null;
}

/**
 * The next page in play order after page `p`: the page of the first measure
 * after `pos` that is not on `p`. `pageOf` answers 0 for a measure whose page
 * is not known yet (it is then skipped). Null at the end of the piece.
 */
export async function nextPage(steps: Step[], pos: number, p: number, pageOf: (m: string) => Promise<number>, wrap: boolean, limit = 400): Promise<number | null> {
  const n = steps.length;
  let last = '';
  for (let k = 1; k < Math.min(n, limit); k++) {
    const j = pos + k;
    if (j >= n && !wrap) return null;
    const m = steps[j % n].m;
    if (m === last) continue;
    last = m;
    const q = await pageOf(m);
    if (q > 0 && q !== p) return q;
  }
  return null;
}

/**
 * Two pages side by side while following: the page being played never moves.
 * From its second line on, the other side already shows the page that comes
 * next; until then it keeps the page just played. A page that is not shown
 * (a far jump) is not handled here: the spread turns there as usual.
 *
 * `shown` is [left, right]; `p` the page being played and `line` its line on
 * that page (0 = first); `next` the next page in play order. Returns the pages
 * to show, or null when nothing changes.
 */
export function rollSpread(shown: [number, number], p: number, line: number, next: number | null, total: number): [number, number] | null {
  const side = shown[0] === p ? 0 : shown[1] === p ? 1 : -1;
  if (side < 0 || line < 1 || next === null || next < 1 || next > total || shown.includes(next)) return null;
  return side === 0 ? [p, next] : [next, p];
}

/** The measures of each line (system) of an engraved page, top to bottom. */
export function systemsOf(svg: string): string[][] {
  const out: string[][] = [];
  const re = /<g\s+id="([^"]+)"\s+class="(system|measure)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    if (m[2] === 'system') out.push([]);
    else if (out.length) out[out.length - 1].push(m[1]);
  }
  return out;
}
