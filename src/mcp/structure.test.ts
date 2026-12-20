// @vitest-environment node
// rewrite / meter / clef / add_measure: the bigger repairs for photographed
// scores. Each result must still load and play in Verovio.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeHandlers } from '../lib/music/verovioCore';
import { MeiDoc, closest, idOf } from '../lib/music/mei';
import { clefAt, parseStaffText } from '../lib/music/structure';
import { applyEdits } from './edits';
import { installDom } from './dom';
import { measuresText } from './musicText';
import { playOrder } from '../lib/music/unfold';
import { viewCopy } from '../lib/music/view';
import xml from '../lib/music/__fixtures__/test.musicxml?raw';

let mei = '';
let tk: VerovioToolkit;
beforeAll(async () => {
  installDom(true);
  tk = new VerovioToolkit(await createVerovioModule());
  mei = makeHandlers(() => tk).convert({ text: xml });
}, 60_000);

function read(doc: MeiDoc, from: number, to = from): string {
  return measuresText(doc, from - 1, to - 1);
}

/** Loads in Verovio; returns the beat (quarters) where each measure starts playing. */
function play(doc: MeiDoc): number[] {
  expect(tk.loadData(doc.toString())).toBeTruthy();
  expect(tk.renderToSVG(1)).toContain('<svg');
  const map = tk.renderToTimemap({ includeMeasures: true }) as { qstamp: number; measureOn?: string }[];
  return map.filter((e) => e.measureOn).map((e) => e.qstamp);
}

describe('parseStaffText', () => {
  it('reads notes, chords, rests, dots and ties', () => {
    const ev = parseStaffText('D5/8. [Bb3 F4~]/2 r/16 A5/8~ R');
    expect(ev).toHaveLength(5);
    expect(ev[0]).toMatchObject({ kind: 'note', dur: '8', dots: 1 });
    expect(ev[1]).toMatchObject({ kind: 'note', dur: '2', pitches: [{ pname: 'b', alter: -1, oct: 3, tie: false }, { pname: 'f', tie: true }] });
    expect(ev[2]).toMatchObject({ kind: 'rest', dur: '16' });
    expect(ev[3]).toMatchObject({ kind: 'note', pitches: [{ pname: 'a', tie: true }] });
    expect(ev[4]).toMatchObject({ kind: 'mRest' });
    expect(() => parseStaffText('H5/4')).toThrow();
    expect(() => parseStaffText('C5/3')).toThrow();
  });
});

describe('rewrite', () => {
  it('replaces a staff, beams by beat and writes the accidentals the bar needs', () => {
    const doc = new MeiDoc(mei);
    const out = applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 1, text: 'D5/8 E5/16 F#5/16 G5/8 F5/16 E5/16 Bb4/2' }]);
    expect(out[0]).toMatch(/m2 staff 1: rewritten, 7 events/);
    const text = read(doc, 2);
    expect(text).toContain('RH v1: D5/8');
    expect(text).toContain('F♯5*/16');
    expect(text).toContain('F5*/16'); // natural after the F♯ in the same bar
    expect(text).toContain('B♭4*/2');
    expect(text).not.toContain('⚠');
    const m2 = doc.measures()[1];
    expect(doc.all('beam', m2)).toHaveLength(2);
    expect(doc.all('verse', m2).length).toBe(0); // the old notes' lyrics went with them
    play(doc);
  });

  it('refuses events that do not fill the bar', () => {
    const doc = new MeiDoc(mei);
    expect(() => applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 1, text: 'C5/4 D5/4' }])).toThrow(/last 2 beats, the bar has 4/);
  });

  it('ties into the next measure and keeps ties coming in', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [
      { op: 'rewrite', measure: 2, staff: 1, text: 'B4/2 A4/2' },
      { op: 'rewrite', measure: 1, staff: 1, text: 'E4/4 G4/4 C5/4 B4/4~' },
    ]);
    expect(read(doc, 1)).toContain('B4~/4');
    // Writing m2 again with the same first pitch keeps the tie.
    applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 1, text: 'B4/4 C5/4 D5/2' }]);
    expect(read(doc, 1)).toContain('B4~/4');
    expect(doc.all('tie')).toHaveLength(1);
    // A different first pitch drops it.
    applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 1, text: 'A4/1' }]);
    expect(read(doc, 1)).not.toContain('~');
    play(doc);
  });

  it('writes chords and a whole-bar rest in the left hand', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [
      { op: 'rewrite', measure: 6, staff: 2, text: '[G2 D3]/4 [A2 E3]/4 [D3 A3]/2' },
      { op: 'rewrite', measure: 7, staff: 2, text: 'R' },
    ]);
    expect(read(doc, 6)).toContain('LH v5: [G2');
    expect(read(doc, 7)).toContain('LH v5: R (whole bar');
    play(doc);
  });

  it('clears the pickup mark once the bar is full', () => {
    const doc = new MeiDoc(mei);
    doc.measures()[0].setAttribute('metcon', 'false');
    expect(read(doc, 1)).toContain('pickup');
    applyEdits(doc, [{ op: 'rewrite', measure: 1, staff: 1, text: 'E4/4 G4/4 C5/4 B4/4' }]);
    expect(read(doc, 1)).not.toContain('pickup');
  });
});

describe('meter', () => {
  it('changes the meter for one bar and back', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [
      { op: 'meter', measure: 6, text: '2/4' },
      { op: 'rewrite', measure: 6, staff: 1, text: 'F#4/4 E4/4' },
      { op: 'rewrite', measure: 6, staff: 2, text: 'G2/2' },
      { op: 'meter', measure: 7, text: '4/4' },
    ]);
    expect(read(doc, 6)).toMatch(/m6 \([^)]*\) · 2\/4 · \[meter\]/);
    expect(read(doc, 7)).toMatch(/m7 \([^)]*\) · 4\/4 · \[meter\]/);
    expect(read(doc, 6, 7)).not.toContain('⚠');
    const starts = play(doc);
    // Play order 1 2 3 1 2 4 5 6 7 8: m6 (the 8th bar played) lasts 2 beats.
    expect(starts[8] - starts[7]).toBe(2);
    expect(starts[7] - starts[6]).toBe(4);
    // Setting it back where it already is removes the change.
    applyEdits(doc, [{ op: 'meter', measure: 7, text: '2/4' }]);
    expect(read(doc, 7)).not.toContain('[meter]');
  });
});

describe('clef', () => {
  it('adds and removes a clef change', () => {
    const doc = new MeiDoc(mei);
    const m3 = doc.measures()[2];
    expect(clefAt(doc, m3, 2)).toBe('F');
    applyEdits(doc, [{ op: 'clef', measure: 3, staff: 2, kind: 'G' }]);
    expect(read(doc, 3)).toContain('[clef G2]');
    expect(clefAt(doc, doc.measures()[3], 2)).toBe('G');
    play(doc);
    applyEdits(doc, [{ op: 'clef', measure: 3, staff: 2, kind: 'F' }]);
    expect(read(doc, 3)).not.toContain('clef');
    expect(clefAt(doc, doc.measures()[3], 2)).toBe('F');
  });
});

describe('add_measure', () => {
  it('adds a measure at the end, moves the final barline and numbers on', () => {
    const doc = new MeiDoc(mei);
    const last = doc.measures()[7];
    expect(last.getAttribute('right')).toBe('end');
    const out = applyEdits(doc, [
      { op: 'add_measure', measure: 8, side: 'after' },
      { op: 'rewrite', measure: 9, staff: 1, text: '[C5 E5]/2 [B4 D5]/2' },
      { op: 'rewrite', measure: 9, staff: 2, text: 'G2/2 C3/2' },
    ]);
    expect(out[0]).toMatch(/new measure m9/);
    const ms = doc.measures();
    expect(ms).toHaveLength(9);
    expect(ms.map((m) => m.getAttribute('n'))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(last.getAttribute('right')).toBeNull();
    expect(ms[8].getAttribute('right')).toBe('end');
    expect(read(doc, 9)).toContain('RH v1: [C5');
    expect(play(doc)).toHaveLength(9 + 2); // m3 repeats: 1 2 3 1 2 4 …
  });

  it('adds a measure in the middle and renumbers the rest', () => {
    const doc = new MeiDoc(mei);
    const m6 = doc.measures()[5];
    applyEdits(doc, [{ op: 'add_measure', measure: 6, side: 'before' }]);
    const ms = doc.measures();
    expect(ms[5].getAttribute('n')).toBe('6');
    expect(m6.getAttribute('n')).toBe('7');
    expect(idOf(ms[6])).toBe(idOf(m6));
    play(doc);
  });
});

describe('key', () => {
  it('puts back a flat one staff lost and spells its notes', () => {
    const doc = new MeiDoc(mei);
    // Recognition gave the left hand of m5 no key while the right hand has 1♭.
    applyEdits(doc, [{ op: 'key', measure: 1, text: '1b' }]);
    const m5 = doc.measures()[4];
    const def = doc.create('scoreDef');
    const grp = doc.create('staffGrp');
    const sd = doc.create('staffDef', { n: 2 });
    sd.appendChild(doc.create('keySig', { sig: '0' }));
    grp.appendChild(sd);
    def.appendChild(grp);
    m5.parentNode!.insertBefore(def, m5);
    doc.reindex();
    applyEdits(doc, [{ op: 'rewrite', measure: 5, staff: 2, text: 'B2/2 B3/2' }]);
    expect(read(doc, 5)).toContain('key LH 0');
    expect(read(doc, 5)).toContain('LH v5: B2/2');
    applyEdits(doc, [{ op: 'key', measure: 5, text: '1b' }]);
    const text = read(doc, 5);
    expect(text).not.toContain('key');
    expect(text).toContain('LH v5: B♭2/2');
    expect(doc.all('note', doc.measures()[4]).filter((n) => n.getAttribute('accid.ges') === 'f').length).toBeGreaterThan(0);
    play(doc);
  });

  it('uses the voice number the staff usually has', () => {
    const doc = new MeiDoc(mei);
    // A measure whose left hand recognition put in voice 1.
    const st = doc.measures()[6].getElementsByTagName('*');
    for (const x of Array.from(st)) if (x.localName === 'layer' && x.getAttribute('n') === '5') x.setAttribute('n', '1');
    applyEdits(doc, [{ op: 'rewrite', measure: 7, staff: 2, text: 'C3/1' }]);
    expect(read(doc, 7)).toContain('LH v5: C3/1');
  });
});

describe('ending', () => {
  const order = (doc: MeiDoc) => playOrder(doc).map((i) => i + 1);
  /** Measures Verovio plays in the app's view (sections rebuilt, expansion written). */
  const played = (doc: MeiDoc) => {
    expect(tk.loadData(viewCopy(new MeiDoc(doc.toString()), { showHidden: false, lyrics: true }))).toBeTruthy();
    const map = tk.renderToTimemap({ includeMeasures: true }) as { measureOn?: string }[];
    return map.filter((e) => e.measureOn).length;
  };

  it('takes endings off and puts new ones on, and the play order follows', () => {
    const doc = new MeiDoc(mei);
    expect(order(doc)).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 8]);
    const out = applyEdits(doc, [{ op: 'ending', measure: '3-4', text: '' }]);
    expect(out[0]).toBe('m3–4: ending none');
    expect(doc.all('ending')).toHaveLength(0);
    expect(order(doc)).toEqual([1, 2, 3, 1, 2, 3, 4, 5, 6, 7, 8]);
    applyEdits(doc, [
      { op: 'ending', measure: '2-3', text: '1' },
      { op: 'ending', measure: 4, text: '2.' },
    ]);
    expect(doc.all('ending').map((e) => [e.getAttribute('n'), doc.all('measure', e).map((m) => m.getAttribute('n')).join(' ')])).toEqual([
      ['1', '2 3'],
      ['2', '4'],
    ]);
    expect(order(doc)).toEqual([1, 2, 3, 1, 4, 5, 6, 7, 8]);
    expect(read(doc, 2)).toContain('ending 1');
    expect(played(doc)).toBe(9);
    play(doc);
  });

  it('replaces a wrong one-measure ending with a longer one', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [{ op: 'ending', measure: '3-5', text: '1' }]);
    expect(doc.all('ending').map((e) => doc.all('measure', e).length)).toEqual([3]);
    expect(() => applyEdits(doc, [{ op: 'ending', measure: '5-4', text: '1' }])).toThrow(/cannot come before/);
    play(doc);
  });
});

describe('lyrics_from', () => {
  it('starts at a measure and splits only at "/" when there is one', () => {
    const doc = new MeiDoc(mei);
    const out = applyEdits(doc, [{ op: 'lyrics_from', measure: 2, verse: 1, text: 'どう/ /し' }]);
    expect(out[0]).toMatch(/^verse 1: 3 syllables from /);
    const text = read(doc, 2);
    // Two kana on one note, the empty piece takes the second note's words off, the rest stays.
    expect(text).toContain('「1:どう 2:か」');
    expect(text).toMatch(/G4\/4 \(\w+\) 「2:り」/);
    expect(text).toContain('「1:し 2:が」');
    expect(text).toContain('「1:る 2:さ」');
    expect(() => applyEdits(doc, [{ op: 'lyrics_from', measure: 2, staff: 1, text: '/ /' }])).toThrow(/no syllables/);
  });
});

describe('rehearsal letters', () => {
  it('adds a boxed letter that Verovio draws and read_music lists', () => {
    const doc = new MeiDoc(mei);
    const first = doc.all('note', doc.measures()[1])[0];
    const out = applyEdits(doc, [{ op: 'mark', id: idOf(first), kind: 'reh', text: 'B' }]);
    expect(out[0]).toMatch(/^added reh/);
    const reh = doc.all('reh')[0];
    expect(reh.getAttribute('startid')).toBe(`#${idOf(first)}`);
    expect(doc.all('rend', reh)[0].getAttribute('rend')).toBe('box');
    expect(read(doc, 2)).toContain('reh "B"');
    expect(tk.loadData(doc.toString())).toBeTruthy();
    expect(tk.renderToSVG(1)).toMatch(/class="reh"/);
    expect(() => applyEdits(doc, [{ op: 'mark', id: idOf(first), kind: 'reh' }])).toThrow(/text like A/);
  });
});

describe('fingering', () => {
  it('writes printed fingering per note, replaces it on a second pass, and Verovio draws it', () => {
    const doc = new MeiDoc(mei);
    const out = applyEdits(doc, [{ op: 'fingering', measure: 2, staff: 1, text: '1 _ 3 4' }]);
    expect(out[0]).toBe('m2 staff 1: 3 fingers');
    const fings = () => doc.all('fing', doc.measures()[1]);
    expect(fings().map((f) => [f.textContent, f.getAttribute('place')])).toEqual([
      ['1', 'above'],
      ['3', 'above'],
      ['4', 'above'],
    ]);
    expect(read(doc, 2)).toContain('fingering "3"');
    applyEdits(doc, [{ op: 'fingering', measure: 2, staff: 1, text: '2 _ _ 1' }]);
    expect(fings().map((f) => f.textContent)).toEqual(['2', '1']);
    applyEdits(doc, [{ op: 'fingering', measure: 2, staff: 2, text: '5 1' }]);
    expect(fings().map((f) => f.getAttribute('place'))).toEqual(['above', 'above', 'below', 'below']);
    expect(() => applyEdits(doc, [{ op: 'fingering', measure: 2, staff: 1, text: '1 2' }])).toThrow(/has 4 notes or chords, the text gives 2/);
    expect(tk.loadData(doc.toString())).toBeTruthy();
    expect(tk.renderToSVG(1)).toMatch(/class="fing"/);
  });
});

describe('two voices in one staff', () => {
  it('writes an upper and a lower voice, ties each into the next measure, and Verovio plays both', () => {
    const doc = new MeiDoc(mei);
    const out = applyEdits(doc, [
      { op: 'rewrite', measure: 3, staff: 2, text: 'C4/4. C4/8~ C4/2 | G3/1' },
      { op: 'rewrite', measure: 2, staff: 2, text: 'r/4 r/8 C4/8~ C4/4. C4/8~ | G3/1~' },
    ]);
    expect(out[1]).toMatch(/m2 staff 2: rewritten, 6 events/);
    const m2 = read(doc, 2);
    expect(m2).toContain('LH v5: r/4');
    expect(m2).toMatch(/LH v6: G3~\/1/);
    expect(read(doc, 3)).toMatch(/LH v6: G3\/1/);
    expect(m2 + read(doc, 3)).not.toContain('⚠');
    // C4/8~ C4/4. in m2, C4/8~ into m3, G3 into m3, C4/8~ C4/2 in m3.
    expect(doc.all('tie')).toHaveLength(4);
    const ends = doc.all('tie').map((t) => doc.el((t.getAttribute('endid') ?? '').replace(/^#/, ''))!);
    expect(ends.filter((n) => n.getAttribute('pname') === 'g').map((n) => closest(n, 'layer')!.getAttribute('n'))).toEqual(['6']);
    play(doc);
    // One voice again takes the second away.
    applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 2, text: '[G3 C4]/1' }]);
    expect(read(doc, 2)).not.toContain('LH v6');
  });

  it('says which voice does not fill the bar', () => {
    const doc = new MeiDoc(mei);
    expect(() => applyEdits(doc, [{ op: 'rewrite', measure: 2, staff: 2, text: 'C4/1 | G3/2' }])).toThrow(/voice 2: these events last 2 beats/);
  });
});

describe('slurs, articulations and barlines', () => {
  const notesOf = (doc: MeiDoc, n: number, staff = 1) =>
    doc.all('note', Array.from(doc.measures()[n - 1].children).find((c) => c.localName === 'staff' && c.getAttribute('n') === String(staff))!);

  it('adds a slur, also across a barline, and takes it away', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [
      { op: 'rewrite', measure: 1, staff: 1, text: 'C5/4 D5/4 E5/4 F5/4' },
      { op: 'rewrite', measure: 2, staff: 1, text: 'G5/2 E5/2' },
    ]);
    const [a, , c, d] = notesOf(doc, 1);
    const [e] = notesOf(doc, 2);
    const out = applyEdits(doc, [
      { op: 'slur', id: idOf(a), to: idOf(c) },
      { op: 'slur', id: idOf(d), to: idOf(e) },
    ]);
    expect(out[0]).toMatch(/^slur .+→.+ \(/);
    expect(doc.all('slur')).toHaveLength(2);
    expect(read(doc, 1)).toMatch(/slur \S+→\S+/);
    expect(tk.loadData(doc.toString())).toBeTruthy();
    expect(tk.renderToSVG(1)).toMatch(/class="slur"/);
    expect(() => applyEdits(doc, [{ op: 'slur', id: idOf(c), to: idOf(a) }])).toThrow(/must come after/);
    applyEdits(doc, [{ op: 'slur', id: idOf(a), on: false }]);
    expect(doc.all('slur')).toHaveLength(1);
  });

  it('puts a tenuto on a note, shows it, and takes it off', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [{ op: 'rewrite', measure: 1, staff: 1, text: 'C5/4 D5/4 E5/4 F5/4' }]);
    const [a, b] = notesOf(doc, 1);
    applyEdits(doc, [
      { op: 'artic', id: idOf(a), kind: 'ten' },
      { op: 'artic', id: idOf(b), kind: 'staccato' },
    ]);
    expect(read(doc, 1)).toContain('C5/4·ten (');
    expect(read(doc, 1)).toContain('D5/4·stacc (');
    expect(tk.loadData(doc.toString())).toBeTruthy();
    expect(tk.renderToSVG(1)).toMatch(/class="artic"/);
    applyEdits(doc, [{ op: 'artic', id: idOf(a), kind: 'ten', on: false }]);
    expect(read(doc, 1)).not.toContain('·ten');
    expect(() => applyEdits(doc, [{ op: 'artic', id: idOf(a), kind: 'wobble' }])).toThrow(/kind must be/);
  });

  it('sets a double bar and leaves repeat barlines to repeat', () => {
    const doc = new MeiDoc(mei);
    applyEdits(doc, [{ op: 'barline', measure: 2, kind: 'double' }]);
    expect(doc.measures()[1].getAttribute('right')).toBe('dbl');
    expect(read(doc, 2)).toContain('‖ double bar at end');
    play(doc);
    applyEdits(doc, [{ op: 'barline', measure: 2, kind: 'single' }]);
    expect(doc.measures()[1].hasAttribute('right')).toBe(false);
    applyEdits(doc, [{ op: 'repeat', measure: 3, side: 'end', on: true }]);
    expect(() => applyEdits(doc, [{ op: 'barline', measure: 3, kind: 'double' }])).toThrow(/repeat sign/);
  });
});
