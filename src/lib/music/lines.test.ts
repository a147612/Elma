import { describe, expect, it } from 'vitest';
import { capBreaks, capLines, measureIds, withForcedBreaks, withLineBreaks } from './lines';

describe('measures per line (phone landscape)', () => {
  it('needs no extra breaks where every line is within the cap', () => {
    expect(capBreaks([2, 2, 2, 2, 3, 1], 3)).toEqual([]);
    expect(capBreaks([2, 3, 2, 4, 1], 4)).toEqual([]);
  });

  it('cuts a sparse passage every cap measures from its start', () => {
    expect(capBreaks([5, 3], 4)).toEqual([4]);
    expect(capBreaks([6, 6, 6], 4)).toEqual([4, 8, 12, 16]);
    // The passage starts after two dense lines and ends before the last one.
    expect(capBreaks([2, 8, 8, 1], 4)).toEqual([6, 10, 14, 18]);
    expect(capBreaks([2, 5, 2, 7], 3)).toEqual([5, 12, 15]);
    // Never a break after the last measure.
    expect(capBreaks([8], 4)).toEqual([4]);
  });

  it('keeps lines that fit within the cap as they are', () => {
    expect(capLines([2, 2, 2, 2, 3, 1], 3)).toEqual([2, 2, 2, 2, 3, 1]);
    expect(capLines([2, 3, 2, 4, 1], 4)).toEqual([2, 3, 2, 4, 1]);
  });

  it('shares out lines over the cap evenly', () => {
    expect(capLines([5], 4)).toEqual([3, 2]);
    expect(capLines([2, 6, 2], 4)).toEqual([2, 3, 3, 2]);
    expect(capLines([9], 3)).toEqual([3, 3, 3]);
  });

  it('reads a sparse passage at the cap, as a fixed count would', () => {
    // Three lines of 6 that each fit: 18 measures, 4 a line.
    expect(capLines([6, 6, 6], 4)).toEqual([4, 4, 4, 3, 3]);
    expect(capLines([2, 8, 8, 1], 4)).toEqual([2, 4, 4, 4, 4, 1]);
  });

  it('never drops a measure', () => {
    for (const runs of [[1], [7, 1, 5], [3, 3, 9, 2, 12], [4, 4, 4, 4]]) {
      for (const cap of [1, 2, 3, 4]) {
        const out = capLines(runs, cap);
        expect(out.reduce((a, b) => a + b, 0)).toBe(runs.reduce((a, b) => a + b, 0));
        expect(Math.max(...out)).toBeLessThanOrEqual(cap);
        expect(Math.min(...out)).toBeGreaterThanOrEqual(1);
      }
    }
  });

  const MEI =
    '<mei><music><body><mdiv><score><scoreDef/><section>' +
    '<measure xml:id="m1" n="1"/><sb xml:id="s1"/><measure n="2" xml:id="m2"><staff/></measure>' +
    '<pb xml:id="p1"></pb><measureSpan/><measure xml:id="m3"/><measure xml:id="m4"/><measure xml:id="m5"/>' +
    '</section></score></mdiv></body></music></mei>';

  it('lists measures in order', () => {
    expect(measureIds(MEI)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
  });

  it('writes line breaks in for Verovio to fill around', () => {
    const out = withForcedBreaks(MEI, [0, 3]);
    expect(out.match(/<sb\/>/g)).toHaveLength(1);
    expect(out).toContain('<sb/><measure xml:id="m4"/>');
    expect(out).not.toContain('xml:id="s1"');
    expect(out).not.toContain('<pb');
  });

  it('puts a page break before each line but the first, and drops the old ones', () => {
    const out = withLineBreaks(MEI, [2, 2, 1]);
    expect(out).not.toContain('<sb');
    expect(out).not.toContain('xml:id="p1"');
    expect(out.match(/<pb\/>/g)).toHaveLength(2);
    expect(out).toContain('<pb/><measure xml:id="m3"/>');
    expect(out).toContain('<pb/><measure xml:id="m5"/>');
    expect(out).toContain('<measureSpan/>');
    expect(out.indexOf('<pb/>')).toBeGreaterThan(out.indexOf('xml:id="m2"'));
  });
});
