// @vitest-environment node
// Fingering on notes takes room on the page: Verovio keeps note names and
// other text clear of it, and the overlay draws the digit where it kept room.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { DOMParser as LinkeDOMParser } from 'linkedom';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeHandlers } from './verovioCore';
import { closest, idOf, MeiDoc } from './mei';
import { addNoteNames, shownName, viewCopy } from './view';
import { chordGroup, FING_ID, fingerMarks } from './fingerView';
import { measureBoxes, toPage } from './anchor';
import { installDom } from '../../mcp/dom';
import type { AnnotItem } from '../types';
import xml from './__fixtures__/test.musicxml?raw';

let mei = '';
let tk: VerovioToolkit;
let core: ReturnType<typeof makeHandlers>;
beforeAll(async () => {
  installDom(true);
  tk = new VerovioToolkit(await createVerovioModule());
  core = makeHandlers(() => tk);
  mei = core.convert({ text: xml });
}, 60_000);

type F = AnnotItem & { t: 'finger' };
const finger = (id: string, n: string, text = '1', more: Partial<F> = {}) => ({ id, u: 1, t: 'finger', x: 0, y: 0, text, size: 1.8, n, ...more }) as F;

/** Notes of a staff (1 = right hand) in measure `m` (0 = first). */
function notesOf(doc: MeiDoc, m: number, staff: number): Element[] {
  return doc.all('note', doc.measures()[m]).filter((n) => closest(n, 'staff')?.getAttribute('n') === String(staff) && !n.getAttribute('grace'));
}

/** Draw the score with fingering (and note names) the way the screen does, and read page 1 back. */
function engrave(items: AnnotItem[], names = true) {
  const doc = new MeiDoc(mei);
  const view = viewCopy(doc, { showHidden: false, lyrics: true, fingers: fingerMarks(items, []) });
  const opts = { scale: 40, pageWidth: 2200, pageHeight: 3000, breaks: 'auto' as const };
  let text = view;
  if (names) {
    const r = core.load({ mei: view, options: opts, transpose: '', withPitches: true, returnMei: true });
    text = addNoteNames(r.mei!, r.pitches ?? {}, 'ja');
  }
  core.load({ mei: text, options: opts, transpose: '', withPitches: false, returnMei: false });
  const svg = core.page({ n: 1 });
  const root = new LinkeDOMParser().parseFromString(`<div>${svg}</div>`, 'text/html').querySelector('div') as unknown as Element;
  return { svg, root, ...measureBoxes(root) };
}

describe('which fingering takes room', () => {
  it('only fingering on notes, in layers that are shown', () => {
    const items = [finger('a', 'n1', '1', { s: 1, by: 'elma' }), finger('b', 'n2', '2'), { ...finger('c', 'n3'), n: undefined }, finger('d', 'n4', '3', { del: 1 })];
    expect(fingerMarks(items, [])?.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(fingerMarks(items, ['suggest'])?.items.map((i) => i.id)).toEqual(['b']);
    expect(fingerMarks(items, ['fingering'])?.items.map((i) => i.id)).toEqual(['a']);
    expect(fingerMarks(items, ['suggest', 'fingering'])).toBeNull();
  });

  it('accepting a suggestion keeps the room as it is; deleting one gives it back', () => {
    const before = [finger('a', 'n1', '1', { s: 1, by: 'elma', why: '因為' }), finger('b', 'n2', '2', { s: 1, by: 'elma' })];
    const accepted = [finger('a', 'n1', '1', { by: 'elma' }), before[1]];
    expect(fingerMarks(accepted, [])?.key).toBe(fingerMarks(before, [])?.key);
    expect(fingerMarks([before[1]], [])?.key).not.toBe(fingerMarks(before, [])?.key);
    expect(fingerMarks([finger('a', 'n1', '4', { s: 1 }), before[1]], [])?.key).not.toBe(fingerMarks(before, [])?.key);
  });
});

describe('room on the page', () => {
  it('the copy that is drawn carries one invisible <fing> per finger; the stored score is untouched', () => {
    const doc = new MeiDoc(mei);
    const rh = notesOf(doc, 0, 1)[0];
    const lh = notesOf(doc, 0, 2)[0];
    const view = new MeiDoc(viewCopy(doc, { showHidden: false, lyrics: true, fingers: fingerMarks([finger('r', idOf(rh), '3'), finger('l', idOf(lh), '5')], []) }));
    expect(doc.toString()).not.toContain('elma-fing');
    const r = view.el(`${FING_ID}r`)!;
    const l = view.el(`${FING_ID}l`)!;
    expect(r.getAttribute('place')).toBe('above');
    expect(r.getAttribute('staff')).toBe('1');
    expect(r.getAttribute('startid')).toBe(`#${idOf(rh)}`);
    expect(l.getAttribute('place')).toBe('below');
    expect(l.getAttribute('staff')).toBe('2');
    // Wider than one digit, so Verovio keeps it clear of the note's own stem.
    expect(r.textContent).toBe('00');
  });

  it('a finger on a note that is gone takes no room', () => {
    const doc = new MeiDoc(mei);
    const view = new MeiDoc(viewCopy(doc, { showHidden: false, lyrics: true, fingers: fingerMarks([finger('x', 'nope')], []) }));
    expect(view.el(`${FING_ID}x`)).toBeNull();
  });

  it('the right hand above the staff, the left hand below it and above the note names', () => {
    const doc = new MeiDoc(mei);
    const rh = notesOf(doc, 0, 1)[0];
    const lh = notesOf(doc, 0, 2)[0];
    const items = [finger('r', idOf(rh), '3', { m: idOf(doc.measures()[0]) }), finger('l', idOf(lh), '5', { m: idOf(doc.measures()[0]) })];
    const { svg, root, boxes } = engrave(items);
    expect(svg).toMatch(/class="fing elma-fing"/);
    const b = boxes[0];
    expect(Object.keys(b.fg ?? {}).sort()).toEqual(['l', 'r']);
    const page = toPage(items, boxes) as F[];
    const r = page.find((i) => i.id === 'r')!;
    const l = page.find((i) => i.id === 'l')!;
    const oy = b.oy ?? 0;
    expect(r.y + r.size / 2).toBeLessThanOrEqual(b.staves![0].top + oy);
    expect(l.y - r.size / 2).toBeGreaterThanOrEqual(b.staves![1].bottom + oy - 0.5);
    // The first line of note names under the bass staff comes after the digit.
    const k = 1000 / Number(root.querySelector('svg.definition-scale')!.getAttribute('viewBox')!.split(/\s+/)[2]);
    const nameYs = Array.from(root.querySelectorAll('g.measure')[0].querySelectorAll('g.staff'))
      .slice(-1)
      .flatMap((st) => Array.from(st.querySelectorAll('g.verse.elma-name text')).map((t) => Number(t.getAttribute('y')) * k + oy));
    expect(nameYs.length).toBeGreaterThan(0);
    expect(Math.min(...nameYs) - l.size * 0.7).toBeGreaterThan(l.y);
    // Each digit sits over its own note.
    expect(Math.abs(r.x - (b.notes![idOf(rh)].x + (b.ox ?? 0)))).toBeLessThan(b.sp * 1.2);
  });

  it('the fingers of a chord stack, the higher note on top', () => {
    const doc = new MeiDoc(mei);
    const chord = doc.all('chord')[0];
    const notes = doc.chordNotes(chord).sort((a, b) => doc.midi(a) - doc.midi(b));
    const m = idOf(doc.measureOf(chord)!);
    const items = [finger('hi', idOf(notes[notes.length - 1]), '5', { m }), finger('lo', idOf(notes[0]), '1', { m })];
    const page = toPage(items, engrave(items, false).boxes) as F[];
    const hi = page.find((i) => i.id === 'hi')!;
    const lo = page.find((i) => i.id === 'lo')!;
    expect(Math.abs(hi.x - lo.x)).toBeLessThan(1);
    expect(hi.y).toBeLessThan(lo.y);
    // They just touch, never cover each other.
    expect(lo.y - hi.y).toBeGreaterThanOrEqual(hi.size * 0.9);
  });
});

describe('a tap opens the fingers of one chord', () => {
  it('the chord together, top first; a lone note alone', () => {
    const doc = new MeiDoc(mei);
    const chord = doc.all('chord')[0];
    const notes = doc.chordNotes(chord).sort((a, b) => doc.midi(a) - doc.midi(b));
    const other = doc.all('note').find((n) => n.parentElement?.localName !== 'chord')!;
    const items = [finger('lo', idOf(notes[0]), '1', { s: 1 }), finger('hi', idOf(notes[notes.length - 1]), '5', { s: 1 }), finger('solo', idOf(other), '2', { s: 1 }), finger('mine', idOf(notes[0]), '3')];
    expect(chordGroup(doc, items, 'lo', (i) => !!i.s).map((i) => i.id)).toEqual(['hi', 'lo']);
    expect(chordGroup(doc, items, 'solo', (i) => !!i.s).map((i) => i.id)).toEqual(['solo']);
  });

  it('names the notes as they are shown, transposed too', () => {
    const doc = new MeiDoc(mei);
    const e4 = doc.all('note').find((n) => n.getAttribute('pname') === 'e' && n.getAttribute('oct') === '4')!;
    expect(shownName(doc, idOf(e4), 0, false, 'ja')).toBe('ミ');
    expect(shownName(doc, idOf(e4), 0, false, 'off')).toBe('ミ');
    expect(shownName(doc, idOf(e4), 2, false, 'ja')).toBe('ファ♯');
    expect(shownName(doc, idOf(e4), 2, true, 'ja')).toBe('ソ♭');
    expect(shownName(doc, idOf(e4), -1, true, 'ja')).toBe('ミ♭');
    expect(shownName(doc, 'nope', 0, false, 'ja')).toBe('');
  });
});
