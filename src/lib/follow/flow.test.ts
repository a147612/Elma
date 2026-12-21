import { describe, expect, it } from 'vitest';
import { leaveLine, lineSeen, lineSide, nextPage, rollSpread, stripTarget, systemsOf, LINE_PAD } from './flow';

// Lines 150 px tall with 30 px between them, on a 547 px screen (an iPhone upright with the 跟彈 chip).
const lines = Array.from({ length: 12 }, (_, i) => ({ top: 20 + i * 180, bottom: 170 + i * 180 }));
const H = 547;
const MAX = lines[11].bottom + 20 - H;

describe('stripTarget', () => {
  it('puts the line played second, with the one just played above it', () => {
    const y = stripTarget(lines, 4, H, MAX);
    expect(y).toBe(lines[3].top - LINE_PAD);
    // The line after it is fully on screen too.
    expect(lineSeen(lines[5], y, H)).toBe(true);
  });
  it('lets the next line win on a short screen, but never hides the line played', () => {
    const y = stripTarget(lines, 4, 400, MAX);
    expect(y).toBe(lines[5].bottom + LINE_PAD - 400);
    expect(lineSeen(lines[4], y, 400)).toBe(true);
    const tiny = stripTarget(lines, 4, 200, MAX);
    expect(tiny).toBe(lines[4].top - LINE_PAD);
  });
  it('does not scroll above the top or past the end', () => {
    expect(stripTarget(lines, 0, H, MAX)).toBe(lines[0].top - LINE_PAD);
    expect(stripTarget([{ top: 4, bottom: 150 }, ...lines.slice(1)], 0, H, MAX)).toBe(0);
    expect(stripTarget(lines, 11, H, MAX)).toBe(MAX);
  });
});

describe('lineSide', () => {
  it('tells where a line off screen is', () => {
    expect(lineSide(lines[4], 0, H)).toBe('down');
    expect(lineSide(lines[0], 1000, H)).toBe('up');
    expect(lineSide(lines[1], 0, H)).toBeNull();
  });
});

// Measures 1–8 on lines of 2, measures 3–4 repeated: 1 2 3 4 3 4 5 6 7 8.
const lineOfM: Record<string, number> = { m1: 0, m2: 0, m3: 1, m4: 1, m5: 2, m6: 2, m7: 3, m8: 3 };
const order = ['m1', 'm2', 'm3', 'm4', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'];
// Two events a measure.
const steps = order.flatMap((m, pass) => [
  { pass, m },
  { pass, m },
]);

describe('leaveLine', () => {
  it('finds where the music goes after this line, in play order', () => {
    const on = (l: number) => (m: string) => lineOfM[m] === l;
    expect(leaveLine(steps, 0, on(0), false)).toEqual({ from: 'm2', to: 'm3' });
    // The repeat goes back to the same line: it is not left until measure 5.
    expect(leaveLine(steps, 4, on(1), false)).toEqual({ from: 'm4', to: 'm5' });
    expect(leaveLine(steps, 16, on(3), false)).toBeNull();
    // An A–B stretch goes round.
    expect(leaveLine(steps, 16, on(3), true)).toEqual({ from: 'm8', to: 'm1' });
  });
});

describe('nextPage', () => {
  // Pages of two lines: m1–m4 on page 1, m5–m8 on page 2.
  const pageOf = async (m: string) => (lineOfM[m] < 2 ? 1 : 2);
  it('is the page of the first measure in play order not on this page', async () => {
    expect(await nextPage(steps, 0, 1, pageOf, false)).toBe(2);
    expect(await nextPage(steps, 14, 2, pageOf, false)).toBeNull();
    expect(await nextPage(steps, 14, 2, pageOf, true)).toBe(1);
  });
  it('skips measures whose page is not known yet', async () => {
    const some = async (m: string) => (m === 'm5' ? 0 : await pageOf(m));
    expect(await nextPage(steps, 0, 1, some, false)).toBe(2);
  });
});

describe('rollSpread', () => {
  it('keeps the page played in place and shows what comes next from its second line', () => {
    // 1|2, playing page 2: nothing on its first line, page 3 replaces page 1 on the second.
    expect(rollSpread([1, 2], 2, 0, 3, 6)).toBeNull();
    expect(rollSpread([1, 2], 2, 1, 3, 6)).toEqual([3, 2]);
    // 3|2, playing page 3: the first line keeps page 2 beside it, then page 4 comes.
    expect(rollSpread([3, 2], 3, 0, 4, 6)).toBeNull();
    expect(rollSpread([3, 2], 3, 1, 4, 6)).toEqual([3, 4]);
  });
  it('changes nothing when the next page is already there, or there is none', () => {
    expect(rollSpread([1, 2], 1, 2, 2, 6)).toBeNull();
    expect(rollSpread([5, 6], 6, 1, null, 6)).toBeNull();
    expect(rollSpread([5, 6], 6, 1, 7, 6)).toBeNull();
    // A repeat going back to the page beside it.
    expect(rollSpread([3, 2], 3, 1, 2, 6)).toBeNull();
  });
  it('leaves a page not on screen to the page turn', () => {
    expect(rollSpread([1, 2], 4, 1, 5, 6)).toBeNull();
  });
});

describe('systemsOf', () => {
  it('lists the measures of each line in an engraved page', () => {
    const svg = `<svg><g id="p" class="page-margin"><g id="s1" class="system"><g id="a" class="measure"></g><g id="b" class="measure"></g></g><g id="s2" class="system"><g id="c" class="measure"></g></g></g></svg>`;
    expect(systemsOf(svg)).toEqual([['a', 'b'], ['c']]);
  });
});
