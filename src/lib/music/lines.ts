// Phone landscape reads one line at a time. How many measures a line holds
// follows the music: as many as fit at their natural spacing (lyrics and note
// names included), at most a few, so sparse music keeps the 4 (or 3)
// measures a line it always had and dense music drops to 2, or 1.
//
// Verovio fills the lines (it knows how wide each measure is), but has no
// limit on how many a line holds. So: let it fill lines freely; where lines
// hold more than the limit, start a line every `cap` measures and let it fill
// the rest again around those; whatever still holds too many is shared out.

/**
 * Lines are filled a little wider than the screen and squeezed back when
 * drawn, so a line is not cut short for a few percent: 10 %, 15 % with
 * 放大一行 (whose text is relatively larger).
 */
export const LINE_SLACK = { normal: 1.1, big: 1.15 } as const;

/** Measure ids in document order. */
export function measureIds(mei: string): string[] {
  const out: string[] = [];
  const re = /<measure\b[^>]*?\sxml:id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(mei))) out.push(m[1]);
  return out;
}

/**
 * Where lines over the cap must break (indices of the measures that start a
 * line), given how many measures fit on each line (`runs`, in order). Lines
 * over the cap next to each other make one sparse passage, which is cut every
 * `cap` measures from its start.
 */
export function capBreaks(runs: number[], cap: number): number[] {
  const out: number[] = [];
  let at = 0;
  let from = -1; // start of the sparse passage being read
  const close = (end: number) => {
    if (from < 0) return;
    for (let b = from + cap; b <= end; b += cap) out.push(b);
    from = -1;
  };
  for (const n of runs) {
    if (n > cap) {
      if (from < 0) from = at;
    } else close(at);
    at += n;
  }
  close(at);
  // A break after the last measure is no break.
  return out.filter((b) => b < at);
}

/**
 * Measures per line, at most `cap`: lines that still hold more are shared out
 * evenly (lines over the cap next to each other pooled), never dropping a
 * measure.
 */
export function capLines(runs: number[], cap: number): number[] {
  const out: number[] = [];
  let pool = 0;
  const flush = () => {
    const parts = Math.ceil(pool / cap);
    for (let i = 0; i < parts; i++) {
      const take = Math.ceil(pool / (parts - i));
      out.push(take);
      pool -= take;
    }
  };
  for (const n of runs) {
    if (n > cap) pool += n;
    else {
      flush();
      if (n > 0) out.push(n);
    }
  }
  flush();
  return out;
}

const BREAK = /<(sb|pb)\b[^>]*?(?:\/>|>\s*<\/\1>)/g;
const MEASURE = /<measure(?=[\s>/])/g;

/** Breaks already there taken out, and a `tag` before the measures at `starts`. */
function breaksBefore(mei: string, starts: Set<number>, tag: 'sb' | 'pb'): string {
  let i = 0;
  return mei.replace(BREAK, '').replace(MEASURE, (m) => (starts.has(i++) ? `<${tag}/>${m}` : m));
}

/**
 * The same MEI with a line break before each measure at `starts` (indices),
 * for Verovio to fill the lines around them (breaks 'line').
 */
export function withForcedBreaks(mei: string, starts: number[]): string {
  return breaksBefore(mei, new Set(starts.filter((s) => s > 0)), 'sb');
}

/**
 * The same MEI with a page break before each line but the first (each line is
 * its own page, laid out with breaks 'encoded'). Breaks already there go.
 */
export function withLineBreaks(mei: string, lines: number[]): string {
  const starts = new Set<number>();
  let at = 0;
  for (const n of lines.slice(0, -1)) starts.add((at += n));
  return breaksBefore(mei, starts, 'pb');
}
