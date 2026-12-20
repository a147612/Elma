// @vitest-environment jsdom
// The whole path a playable score takes, with the real Verovio engine:
// MusicXML → MEI → edits → engraving → playback schedule.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { beforeAll, describe, expect, it } from 'vitest';
import { addControl, deleteNote, fillLyrics, hideOthers, isHidden, keepOnly, lyricOf, restToNote, setAccidental, setDuration, setLyric, simplifyAll, splitLyrics, stepPitch, tieFrom, toggleHidden, toggleJump, toggleRepeat, toggleTie } from './edit';
import { musicXmlText, tidyMusicXml } from './musicxml';
import { zipSync, strToU8 } from 'fflate';
import { idOf, MeiDoc, restore } from './mei';
import { buildSchedule, factsOf, type Schedule } from './schedule';
import { makeHandlers } from './verovioCore';
import { addNoteNames, nameFor, viewCopy, widenCjk } from './view';
import { playOrder, withExpansion } from './unfold';
import { fromPage, measureBoxes, mergePage, toPage, type MeasureBox } from './anchor';
import { PRINT_OPTIONS, printHead, svgAspect } from './print';
import { capBreaks, capLines, withForcedBreaks, withLineBreaks } from './lines';
import type { AnnotItem } from '../types';
import xml from './__fixtures__/test.musicxml?raw';



let v: ReturnType<typeof makeHandlers>;
let mei = '';

beforeAll(async () => {
  const tk = new VerovioToolkit(await createVerovioModule());
  v = makeHandlers(() => tk);
  mei = v.convert({ text: xml });
}, 60_000);

const PAGE = { pageWidth: 2100, pageHeight: 2970, scale: 40 };

function scheduleOf(text: string, hands: 'both' | 'right' | 'left' = 'both'): Schedule {
  const doc = new MeiDoc(text);
  v.load({ mei: text, options: PAGE, transpose: '', withPitches: false, returnMei: false });
  return buildSchedule(v.timing(), factsOf(doc), hands);
}

function pitchesOf(text: string): Record<string, number> {
  return v.load({ mei: text, options: PAGE, transpose: '', withPitches: true, returnMei: false }).pitches ?? {};
}

describe('MusicXML import', () => {
  it('keeps title, composer, tempo, meter and every measure', () => {
    const doc = new MeiDoc(mei);
    expect(doc.title()).toBe('夜明けの手紙');
    expect(doc.composer()).toBe('テスト');
    expect(doc.measures()).toHaveLength(8);
    expect(doc.staffCount()).toBe(2);
    expect(doc.firstTempo()).toBe(76);
    expect(doc.firstMeter()).toMatchObject({ count: 4, unit: 4 });
    expect(doc.all('verse').length).toBeGreaterThan(0);
  });
});

describe('playback schedule', () => {
  it('plays repeats and 1st / 2nd endings in order', () => {
    const s = scheduleOf(mei);
    const doc = new MeiDoc(mei);
    const index = (base: string) => doc.measures().findIndex((m) => idOf(m) === base) + 1;
    expect(s.measures.map((m) => index(m.base))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 8]);
  });

  it('starts with E4 at ♩=76 and every note has a sound', () => {
    const s = scheduleOf(mei);
    const first = s.notes.filter((n) => n.on === 0).map((n) => n.pitch);
    expect(first).toContain(64);
    for (const n of s.notes) {
      expect(n.off).toBeGreaterThan(n.on);
      expect(n.vel).toBeGreaterThan(0);
      expect(n.vel).toBeLessThanOrEqual(1);
    }
    // One 4/4 bar at ♩=76 lasts 4 × 60/76 s.
    expect(s.measures[1].t - s.measures[0].t).toBeCloseTo((4 * 60) / 76, 1);
  });

  it('slows down at rit. and comes back at a tempo', () => {
    const s = scheduleOf(mei);
    const bar = (i: number) => s.measures[i + 1].t - s.measures[i].t;
    const normal = bar(0);
    expect(bar(6)).toBeGreaterThan(normal * 1.05); // m5 (rit.)
    // m7 (a tempo): back to one beat = 60/76 s…
    const m7 = s.notes.filter((n) => n.staff === 1 && n.on >= s.measures[8].t - 0.001).slice(0, 2);
    expect(m7[1].on - m7[0].on).toBeCloseTo(60 / 76, 2);
    // …and its half note with a fermata is held about twice as long.
    expect(bar(8)).toBeGreaterThan(normal * 1.3);
  });

  it('plays pp softer than mf', () => {
    const s = scheduleOf(mei);
    const at = (i: number) => s.notes.filter((n) => n.on >= s.measures[i].t && n.on < (s.measures[i + 1]?.t ?? Infinity));
    const mf = Math.max(...at(2).map((n) => n.vel)); // m3 (mf)
    const pp = Math.max(...at(9).map((n) => n.vel)); // m8 (pp)
    expect(pp).toBeLessThan(mf);
  });

  it('keeps notes under the pedal sounding', () => {
    const s = scheduleOf(mei);
    const m7 = s.measures[8].t;
    const bass = s.notes.find((n) => n.on >= m7 - 0.01 && n.on < m7 + 0.01 && n.staff === 2)!;
    expect(bass.off).toBeGreaterThanOrEqual(bass.up);
  });

  it('can play one hand only', () => {
    const right = scheduleOf(mei, 'right');
    const left = scheduleOf(mei, 'left');
    expect(right.notes.every((n) => n.staff === 1)).toBe(true);
    expect(left.notes.every((n) => n.staff === 2)).toBe(true);
    expect(right.notes.length + left.notes.length).toBe(scheduleOf(mei).notes.length);
  });
});

describe('note editing', () => {
  const firstNote = (doc: MeiDoc) => doc.all('note')[0];

  it('moves a note up a step and follows the key signature', () => {
    const doc = new MeiDoc(mei);
    const id = idOf(firstNote(doc))!; // E4
    stepPitch(doc, id, 1);
    expect(pitchesOf(doc.toString())[id]).toBe(65); // F4 in C major

    const g = new MeiDoc(mei);
    g.all('keySig').forEach((k) => k.setAttribute('sig', '1s'));
    stepPitch(g, id, 1);
    expect(pitchesOf(g.toString())[id]).toBe(66); // F♯4 in G major
  });

  it('adds and removes accidentals', () => {
    const doc = new MeiDoc(mei);
    const id = idOf(firstNote(doc))!;
    setAccidental(doc, id, 'f');
    expect(pitchesOf(doc.toString())[id]).toBe(63);
    setAccidental(doc, id, null);
    expect(pitchesOf(doc.toString())[id]).toBe(64);
  });

  it('undoes an edit exactly', () => {
    const doc = new MeiDoc(mei);
    const before = doc.toString();
    const r = setDuration(doc, idOf(firstNote(doc))!, '8', 0);
    expect(doc.toString()).not.toBe(before);
    restore(doc, r.before);
    expect(doc.toString()).toBe(before);
    restore(doc, r.after);
    expect(doc.toString()).not.toBe(before);
  });

  it('hides chord notes, keeps the melody, and can show them again', () => {
    const doc = new MeiDoc(mei);
    const chord = doc.all('chord')[0];
    const notes = doc.chordNotes(chord);
    const top = notes.reduce((a, b) => (doc.midi(a) >= doc.midi(b) ? a : b));
    hideOthers(doc, idOf(top)!);
    expect(doc.chordNotes(chord).filter((n) => !isHidden(n))).toEqual([top]);
    toggleHidden(doc, idOf(notes.find((n) => n !== top)!)!);
    expect(doc.chordNotes(chord).filter((n) => !isHidden(n))).toHaveLength(2);
  });

  it('keeps only the lowest note of a left-hand chord', () => {
    const doc = new MeiDoc(mei);
    const chord = doc.all('chord').find((c) => doc.staffOf(c) === 2)!;
    keepOnly(doc, idOf(doc.chordNotes(chord)[0])!, 'lowest');
    const shown = doc.chordNotes(chord).filter((n) => !isHidden(n));
    expect(shown).toHaveLength(1);
    expect(doc.midi(shown[0])).toBe(48); // C3
  });

  it('simplifies the whole score: melody on top, bass below', () => {
    const doc = new MeiDoc(mei);
    const hidden = simplifyAll(doc);
    expect(hidden).toBe(3); // C5 under E5 in the right hand, E3 and G3 above C3 in the left
    // Hidden notes do not sound.
    const view = viewCopy(doc, { showHidden: false, lyrics: true });
    expect(scheduleOf(view).notes.length).toBe(scheduleOf(mei).notes.length - 3);
  });

  it('deletes a note (it becomes a rest) and a rest can become a note again', () => {
    const doc = new MeiDoc(mei);
    const id = idOf(firstNote(doc))!;
    const r = deleteNote(doc, id);
    const rest = doc.el(r.select ?? '') ?? doc.all('rest')[0];
    expect(rest?.localName).toBe('rest');
    restToNote(doc, idOf(rest!)!);
    expect(doc.all('rest')).toHaveLength(0);
  });

  it('adds a dynamic that playback follows', () => {
    const doc = new MeiDoc(mei);
    const m1 = doc.measures()[0];
    const first = doc.all('note').find((n) => doc.measureOf(n) === m1)!;
    const quiet = scheduleOf(mei).notes[0].vel;
    addControl(doc, idOf(first)!, { kind: 'dynam', text: 'ff' });
    const loud = scheduleOf(doc.toString()).notes.find((n) => n.on === 0)!.vel;
    expect(loud).toBeGreaterThan(quiet);
  });

  it('edits lyrics', () => {
    const doc = new MeiDoc(mei);
    const id = idOf(firstNote(doc))!;
    setLyric(doc, id, 1, 'ゆ');
    expect(doc.toString()).toContain('ゆ');
  });

  it('ties a note to the same pitch in the next measure, and playback holds it', () => {
    const doc = new MeiDoc(mei);
    const m7 = doc.measures()[6];
    const c3 = doc.all('note').find((n) => doc.measureOf(n) === m7 && n.getAttribute('pname') === 'c' && n.getAttribute('oct') === '3')!;
    const id = idOf(c3)!;
    const before = scheduleOf(doc.toString()).notes.length;
    const r = toggleTie(doc, id);
    expect(tieFrom(doc, id)).not.toBeNull();
    expect(scheduleOf(doc.toString()).notes.length).toBe(before - 1);
    toggleTie(doc, id);
    expect(tieFrom(doc, id)).toBeNull();
    restore(doc, r.after);
    expect(tieFrom(doc, id)).not.toBeNull();
    // Different pitches cannot be tied.
    expect(() => toggleTie(doc, idOf(firstNote(doc))!)).toThrow();
  });

  it('fills pasted lyrics one syllable per note', () => {
    const doc = new MeiDoc(mei);
    const id = idOf(firstNote(doc))!;
    const r = fillLyrics(doc, id, 2, ['ら', 'りー', 'る']);
    expect(lyricOf(doc, id, 2)).toBe('ら');
    expect(lyricOf(doc, r.select!, 2)).toBe('る');
    // Undo puts the old lyrics back.
    restore(doc, r.before);
    expect(lyricOf(doc, id, 2)).toBe('あ');
  });
});

describe('pasted lyrics', () => {
  it('splits Japanese into one syllable per note', () => {
    expect(splitLyrics('きょうは　いい天気')).toEqual(['きょ', 'う', 'は', 'い', 'い', '天', '気']);
    expect(splitLyrics('きっと')).toEqual(['きっ', 'と']);
    expect(splitLyrics('きー っと')).toEqual(['き', 'ー', 'っ', 'と']);
    expect(splitLyrics('シャボン玉')).toEqual(['シャ', 'ボ', 'ン', '玉']);
  });
  it('keeps Latin words whole and splits them at hyphens', () => {
    expect(splitLyrics('Lo-ve me, tender')).toEqual(['Lo', 've', 'me', 'tender']);
    expect(splitLyrics('Wow wow 夢')).toEqual(['Wow', 'wow', '夢']);
  });
});

describe('MusicXML clean-up', () => {
  // Eight beamed eighth-note chords, the beam repeated on every chord note
  // (as Audiveris writes it): Verovio's import used to fold them into one.
  const pairs = ['C4 E4', 'D4 F4', 'E4 G4', 'F4 A4', 'G4 B4', 'A4 C5', 'B4 D5', 'C5 E5'];
  const notes = pairs
    .map((pair, i) => {
      const beam = i % 4 === 0 ? 'begin' : i % 4 === 3 ? 'end' : 'continue';
      return pair
        .split(' ')
        .map((p, j) => `<note>${j ? '<chord/>' : ''}<pitch><step>${p[0]}</step><octave>${p[1]}</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><stem>up</stem><beam number="1">${beam}</beam></note>`)
        .join('');
    })
    .join('');
  const chords = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${notes}</measure></part></score-partwise>`;
  const count = (text: string) => new MeiDoc(text).all('note').length;

  it('keeps every note of beamed chords', () => {
    const tidy = tidyMusicXml(chords);
    expect(tidy.match(/<beam /g)?.length).toBe(8);
    expect(count(v.convert({ text: tidy }))).toBe(16);
  });
  it('reads .mxl files and tidies them', () => {
    const container = '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>';
    const zip = zipSync({ 'META-INF/container.xml': strToU8(container), 'score.xml': strToU8(chords) });
    const text = musicXmlText(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
    expect(count(v.convert({ text }))).toBe(16);
  });
  it('gives Japanese lyrics room without changing what is shown', () => {
    const w = widenCjk('<syl>ドレ</syl><syl>la</syl>');
    expect(w).toBe('<syl>ド\u200bレ\u200b</syl><syl>la</syl>');
    expect(widenCjk(w)).toBe(w);
  });
});

describe('note names and view copies', () => {
  it('names notes in each style', () => {
    expect(nameFor('c', 4, 60, 'ja')).toBe('ド');
    expect(nameFor('f', 4, 66, 'ja')).toBe('ファ♯');
    expect(nameFor('e', 4, 64, 'solfege')).toBe('Mi');
    expect(nameFor('b', 3, 58, 'letter')).toBe('B♭');
  });

  it('adds names under the notes, following transposition', () => {
    const t = v.load({ mei, options: PAGE, transpose: '+2', withPitches: true, returnMei: true });
    const named = addNoteNames(t.mei!, t.pitches!, 'ja');
    const first = new MeiDoc(named).all('note')[0];
    const names = [...first.getElementsByTagName('verse')].filter((x) => x.getAttribute('type')?.includes('elma-name'));
    expect(names[0]?.textContent).toContain('ファ♯'); // E4 + 2 = F♯4
    const svg = (() => {
      v.load({ mei: named, options: PAGE, transpose: '', withPitches: false, returnMei: false });
      return v.page({ n: 1 });
    })();
    expect(svg).toContain('elma-name');
  });

  it('drops lyrics when they are switched off', () => {
    const doc = new MeiDoc(mei);
    expect(viewCopy(doc, { showHidden: false, lyrics: false })).not.toContain('<verse');
  });

  it('breaks lines where the music fits, at most a few measures a line', () => {
    const text = widenCjk(viewCopy(new MeiDoc(mei), { showHidden: false, lyrics: true }));
    const opts = { ...PAGE, breaks: 'encoded' as const, adjustPageHeight: true, pageMarginLeft: 30, pageMarginRight: 30 };
    // Wide lines: every measure fits on one, so a line starts every 4.
    const wide = { ...opts, pageWidth: 20000 };
    expect(v.lineRuns({ mei: text, options: wide, transpose: '' })).toEqual([8]);
    expect(capBreaks([8], 4)).toEqual([4]);
    const lines = v.lineRuns({ mei: withForcedBreaks(text, [4]), options: wide, transpose: '', forced: true });
    expect(lines).toEqual([4, 4]);
    // Narrow lines: fewer measures each, none lost.
    const narrow = v.lineRuns({ mei: text, options: { ...opts, pageWidth: 900 }, transpose: '' });
    expect(narrow.length).toBeGreaterThan(2);
    expect(narrow.reduce((a, b) => a + b, 0)).toBe(8);
    // Each line its own page, laid out as written.
    const broken = withLineBreaks(text, capLines(lines, 4));
    expect(broken.match(/<pb\/>/g)).toHaveLength(1);
    const r = v.load({ mei: broken, options: opts, transpose: '', withPitches: false, returnMei: false });
    expect(r.pages).toBe(2);
    expect(v.timing().map.length).toBeGreaterThan(0);
  });
});

describe('annotations on measures', () => {
  const boxes: MeasureBox[] = [
    { id: 'm1', x: 50, y: 100, w: 400, h: 120, sp: 10 },
    { id: 'm2', x: 450, y: 100, w: 400, h: 120, sp: 10 },
  ];
  const moved: MeasureBox[] = [
    { id: 'm1', x: 50, y: 300, w: 200, h: 120, sp: 10 },
    { id: 'm2', x: 50, y: 500, w: 300, h: 120, sp: 10 },
  ];
  const item = { id: 'a', t: 'text', x: 470, y: 90, text: '1', color: 'ink', size: 20, u: 1 } as unknown as AnnotItem;

  it('stick to their measure when the layout changes', () => {
    const anchored = fromPage([item], boxes);
    expect(anchored[0].m).toBe('m2');
    const onPage = toPage(anchored, moved);
    expect((onPage[0] as unknown as { x: number }).x).toBeCloseTo(70, 0);
    expect((onPage[0] as unknown as { y: number }).y).toBeCloseTo(490, 0);
  });

  it('keep items of other pages when one page is saved', () => {
    const other = { ...fromPage([item], boxes)[0], id: 'b', m: 'm9' };
    const merged = mergePage([other], boxes, [item]);
    expect(merged.map((x) => x.id).sort()).toEqual(['a', 'b']);
  });
});

// A line of whole notes, one per measure, with marks: `marks[n]` is put in measure n.
function jumpScore(count: number, marks: Record<number, { before?: string; after?: string; left?: string; right?: string }>): string {
  const steps = 'CDEFGAB';
  let body = '';
  for (let n = 1; n <= count; n++) {
    const m = marks[n] ?? {};
    const attrs = n === 1 ? '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>' : '';
    body += `<measure number="${n}">${m.left ?? ''}${attrs}${m.before ?? ''}<note><pitch><step>${steps[(n - 1) % 7]}</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>${m.after ?? ''}${m.right ?? ''}</measure>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>`;
}
const words = (text: string, sound = '') => `<direction placement="above"><direction-type><words>${text}</words></direction-type>${sound}</direction>`;
const SEGNO = '<direction placement="above"><direction-type><segno/></direction-type><sound segno="s"/></direction>';
const CODA = '<direction placement="above"><direction-type><coda/></direction-type><sound coda="c"/></direction>';

describe('play order', () => {
  const measuresPlayed = (text: string) => {
    const s = scheduleOf(text);
    const doc = new MeiDoc(text);
    const n = new Map(doc.measures().map((m) => [idOf(m), m.getAttribute('n')]));
    return s.measures.map((m) => Number(n.get(m.base)));
  };
  const view = (text: string) => viewCopy(new MeiDoc(text), { showHidden: false, lyrics: true });

  it('plays repeats and endings like before', () => {
    expect(playOrder(new MeiDoc(mei))).toEqual([0, 1, 2, 0, 1, 3, 4, 5, 6, 7]);
    expect(measuresPlayed(view(mei))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 8]);
  });

  it('follows D.S. al Coda', () => {
    const x = jumpScore(8, { 2: { before: SEGNO }, 3: { after: words('To Coda', '<sound tocoda="c"/>') }, 5: { after: words('D.S. al Coda', '<sound dalsegno="s"/>') }, 6: { before: CODA } });
    const m = v.convert({ text: x });
    expect(measuresPlayed(view(m))).toEqual([1, 2, 3, 4, 5, 2, 3, 6, 7, 8]);
  });

  it('follows D.C. al Fine, written as plain words', () => {
    const x = jumpScore(6, { 3: { after: words('Fine') }, 6: { after: words('D.C. al Fine') } });
    const m = v.convert({ text: x });
    expect(measuresPlayed(view(m))).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3]);
  });

  it('takes the last ending and skips repeats after D.S.', () => {
    const x = jumpScore(7, {
      1: { left: '<barline location="left"><repeat direction="forward"/></barline>' },
      2: { before: SEGNO },
      3: { left: '<barline location="left"><ending number="1" type="start"/></barline>', right: '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>' },
      4: { left: '<barline location="left"><ending number="2" type="start"/></barline>', right: '<barline location="right"><ending number="2" type="discontinue"/></barline>' },
      6: { after: words('D.S.', '<sound dalsegno="s"/>') },
    });
    const m = v.convert({ text: x });
    expect(measuresPlayed(view(m))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 2, 4, 5, 6, 7]);
  });

  it('plays a repeat added in the editor', () => {
    const doc = new MeiDoc(mei);
    const ms = doc.measures();
    toggleRepeat(doc, idOf(ms[4])!, 'start');
    toggleRepeat(doc, idOf(ms[5])!, 'end');
    expect(measuresPlayed(view(doc.toString()))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 5, 6, 7, 8]);
  });

  it('follows jump marks added in the editor, and draws them', () => {
    const doc = new MeiDoc(mei);
    const ms = doc.measures();
    toggleJump(doc, idOf(ms[4])!, 'segno');
    toggleJump(doc, idOf(ms[5])!, 'tocoda');
    toggleJump(doc, idOf(ms[6])!, 'ds');
    toggleJump(doc, idOf(ms[7])!, 'coda');
    expect(doc.toString()).toContain('D.S. al Coda');
    expect(measuresPlayed(view(doc.toString()))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 5, 6, 8]);
    v.load({ mei: view(doc.toString()), options: PAGE, transpose: '', withPitches: false, returnMei: false });
    const svg = v.page({ n: 1 });
    expect(svg).toContain('repeatMark');
    // The same button again takes it away.
    toggleJump(doc, idOf(ms[6])!, 'ds');
    expect(measuresPlayed(view(doc.toString()))).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 8]);
  });

  it('keeps every measure on the page once', () => {
    const doc = new MeiDoc(mei);
    withExpansion(doc);
    expect(doc.measures().length).toBe(8);
    expect(doc.all('expansion').length).toBe(1);
  });
});

describe('printing on A4', () => {
  it('lays out pages with our title, page numbers and measure positions for annotations', () => {
    const score = { title: '夜明けの手紙', composer: 'テスト', arranger: '' } as Parameters<typeof printHead>[0];
    const src = new MeiDoc(mei);
    // A recognised score brings stray words as its header: they go.
    const junk = src.create('pgHead');
    junk.textContent = '駒F';
    src.all('scoreDef')[0].appendChild(junk);
    const view = viewCopy(src, { showHidden: false, lyrics: true, head: printHead(score, 2, 'D') });
    expect(view).not.toContain('駒F');
    const r = v.load({ mei: widenCjk(view), options: PRINT_OPTIONS, transpose: '+2', withPitches: false, returnMei: false });
    expect(r.pages).toBe(1);
    const svg = v.page({ n: 1 });
    expect(svg).toContain('class="pgHead"');
    expect(svg).toContain('作曲 テスト');
    expect(svg).toContain('移調 +2（D）');
    expect(/class="pgFoot"[\s\S]*?>1</.test(svg.replace(/\u200b/g, ''))).toBe(true);
    expect(svgAspect(svg)).toBeCloseTo(210 / 297, 2);
    const div = document.createElement('div');
    div.innerHTML = svg;
    const { boxes } = measureBoxes(div);
    expect(boxes).toHaveLength(8);
    const first = boxes[0];
    const shown = toPage([{ id: 't', u: 1, t: 'text', x: 1, y: -2, text: '慢', color: 'warm', size: 2, m: first.id } as AnnotItem], boxes);
    expect(shown).toHaveLength(1);
    expect((shown[0] as { x: number }).x).toBeCloseTo(first.x + first.sp, 0);
  });

  it('places suggested fingering by its note and key points over measure ranges', () => {
    const src = new MeiDoc(mei);
    const r = v.load({ mei: widenCjk(viewCopy(src, { showHidden: false, lyrics: true })), options: PRINT_OPTIONS, transpose: '', withPitches: false, returnMei: false });
    expect(r.pages).toBe(1);
    const div = document.createElement('div');
    div.innerHTML = v.page({ n: 1 });
    const { boxes } = measureBoxes(div);
    const m1 = boxes[0];
    expect(m1.staves).toHaveLength(2);
    const staffNotes = (n: string) => src.measures()[0].querySelector(`staff[n="${n}"]`)!.getElementsByTagName('note');
    const rh = idOf(staffNotes('1')[0]);
    const lh = idOf(staffNotes('2')[0]);
    expect(m1.notes?.[rh]).toBeDefined();
    expect(m1.notes?.[lh]?.staff).toBe(1);
    const items = [
      { id: 'f1', u: 1, t: 'finger', x: 0, y: 0, text: '1', size: 1.8, m: m1.id, n: rh, s: 1, by: 'elma' },
      { id: 'f2', u: 1, t: 'finger', x: 0, y: 0, text: '5', size: 1.8, m: m1.id, n: lh, s: 1, by: 'elma' },
      { id: 'k1', u: 1, t: 'box', x: 0, y: 0, w: 0, h: 0, color: 'green', label: '換氣', m: m1.id, ms: boxes.slice(0, 3).map((b) => b.id), s: 1, by: 'elma' },
    ] as unknown as AnnotItem[];
    const shown = toPage(items, boxes) as unknown as { id: string; x: number; y: number; w?: number; h?: number }[];
    const f1 = shown.find((i) => i.id === 'f1')!;
    const f2 = shown.find((i) => i.id === 'f2')!;
    // Verovio's page margin is added back for marks placed from the music.
    expect(m1.ox).toBeGreaterThan(0);
    expect(f1.x).toBeCloseTo(m1.notes![rh].x + m1.ox!, 0);
    expect(f1.y).toBeLessThan(m1.staves![0].top + m1.oy!);
    expect(f2.y).toBeGreaterThan(m1.staves![1].bottom + m1.oy!);
    const parts = shown.filter((i) => i.id.startsWith('k1'));
    expect(parts.length).toBeGreaterThanOrEqual(1);
    const k = parts[0];
    expect(k.id).toBe('k1');
    expect(k.x).toBeLessThan(m1.x + m1.ox!);
    expect(k.x).toBeGreaterThan(m1.x + m1.ox! - m1.sp);
    expect(k.x + k.w!).toBeGreaterThan(boxes[Math.min(2, boxes.length - 1)].x);
  });
});
