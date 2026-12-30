// @vitest-environment node
// The 樂理 layer: Verovio leaves room for chord numbers above and 積木
// brackets below, with ids the layer finds again on the page.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeHandlers } from './verovioCore';
import { idOf, MeiDoc } from './mei';
import { viewCopy } from './view';
import { bracketBlocks, theoryMarks } from './theoryView';
import { installDom } from '../../mcp/dom';
import type { Analysis } from '../types';
import xml from './__fixtures__/test.musicxml?raw';

let mei = '';
let tk: VerovioToolkit;
beforeAll(async () => {
  installDom(true);
  tk = new VerovioToolkit(await createVerovioModule());
  mei = makeHandlers(() => tk).convert({ text: xml });
}, 60_000);

function analysis(doc: MeiDoc): Analysis {
  const bass = doc.all('note', doc.measures()[0]).find((n) => doc.measureOf(n) && n.closest?.('staff')?.getAttribute('n') === '2') ?? doc.all('note', doc.measures()[0])[0];
  return {
    id: 's1',
    at: 1000,
    basis: { file: 'f', original: 'o', fixes: 0, measures: doc.measures().length },
    headline: '只有兩種段落',
    stats: [],
    sections: [],
    blocks: [
      { concept: 'cadence-4-5-1', hand: 'left', bars: [1, 2] },
      { concept: 'motif-x', hand: 'right', bars: [1] },
      { concept: 'from-6', hand: 'left', bars: [2, 3] },
    ],
    steps: [],
    chords: [
      { bar: 1, note: idOf(bass), name: 'Am7', deg: '6' },
      { bar: 2, name: 'C/E', deg: '3', beat: 3 },
      { bar: 2, name: 'F', deg: '4' },
    ],
    updatedAt: 1,
    deleted: 0,
    dirty: 0,
  };
}

describe('樂理 layer room', () => {
  it('brackets go under left-hand 積木, the first one per measure', () => {
    const a = analysis(new MeiDoc(mei));
    expect([...bracketBlocks(a).entries()]).toEqual([
      [1, 'cadence-4-5-1'],
      [2, 'cadence-4-5-1'],
      [3, 'from-6'],
    ]);
    expect(theoryMarks(a).brackets).toEqual([1, 2, 3]);
  });

  it('Verovio draws the chords and brackets with the ids the layer looks for', () => {
    const doc = new MeiDoc(mei);
    const a = analysis(doc);
    const text = viewCopy(doc, { showHidden: false, lyrics: true, theory: theoryMarks(a) });
    // The stored score is untouched.
    expect(doc.toString()).not.toContain('elma-chord');
    tk.setOptions({ breaks: 'none' });
    expect(tk.loadData(text)).toBeTruthy();
    const svg = tk.renderToSVG(1);
    for (const id of ['elma-th-c0', 'elma-th-c1', 'elma-th-c2', 'elma-th-b1', 'elma-th-b2', 'elma-th-b3']) expect(svg).toContain(`id="${id}"`);
    expect(svg).toMatch(/class="harm elma-chord"/);
    // Brackets take room as one more lyric line under the bottom staff.
    expect(svg).toMatch(/class="verse elma-th-br"/);
    // The chord on a note hangs on it; the others sit on beats.
    const view = new MeiDoc(text);
    expect(view.el('elma-th-c0')?.getAttribute('startid')).toBe(`#${a.chords[0].note}`);
    expect(view.el('elma-th-c1')?.getAttribute('tstamp')).toBe('3');
    expect(Number(view.el('elma-th-c2')?.getAttribute('tstamp'))).toBeGreaterThan(1);
  });

  it('a printed chord name is replaced, not drawn twice', () => {
    const doc = new MeiDoc(mei);
    const m1 = doc.measures()[0];
    const h = doc.create('harm', { staff: '1', tstamp: '1' });
    h.textContent = 'Am7';
    m1.appendChild(h);
    const a = analysis(doc);
    a.chords[0].harm = idOf(h);
    const view = new MeiDoc(viewCopy(doc, { showHidden: false, lyrics: true, theory: theoryMarks(a) }));
    expect(view.el(idOf(h))).toBeNull();
    expect(view.all('harm').filter((x) => x.textContent === 'Am7')).toHaveLength(0);
    expect(view.el('elma-th-c0')?.textContent).toBe('600 Am7');
  });
});
