// @vitest-environment jsdom
// 剪輯版: cutting measures out of a score, with the real Verovio engine.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { beforeAll, describe, expect, it } from 'vitest';
import { cutMusic, parseMeasureRanges } from './cut';
import { idOf, MeiDoc } from './mei';
import { buildSchedule, factsOf } from './schedule';
import { jumpOf, playOrder } from './unfold';
import { makeHandlers } from './verovioCore';
import { musicXmlText } from './musicxml';
import { strToU8 } from 'fflate';
import { viewCopy } from './view';

let v: ReturnType<typeof makeHandlers>;
beforeAll(async () => {
  const tk = new VerovioToolkit(await createVerovioModule());
  v = makeHandlers(() => tk);
}, 60_000);

const STEPS = 'CDEFGAB';
type Marks = { before?: string; after?: string; left?: string; right?: string; attrs?: string; note?: string; dur?: number; type?: string };

/** One whole note per measure (two verses of lyrics); `marks[n]` goes into measure n. */
function score(count: number, marks: Record<number, Marks> = {}): string {
  let body = '';
  for (let n = 1; n <= count; n++) {
    const m = marks[n] ?? {};
    const first = n === 1 ? '<divisions>1</divisions><key><fifths>-1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef>' : '';
    const attrs = first || m.attrs ? `<attributes>${first}${m.attrs ?? ''}</attributes>` : '';
    const note = `<note><pitch><step>${STEPS[(n - 1) % 7]}</step><octave>4</octave></pitch><duration>${m.dur ?? 4}</duration><voice>1</voice><type>${m.type ?? 'whole'}</type>${m.note ?? ''}<lyric number="1"><text>a${n}</text></lyric><lyric number="2"><text>b${n}</text></lyric></note>`;
    body += `<measure number="${n}">${m.left ?? ''}${attrs}${m.before ?? ''}${note}${m.after ?? ''}${m.right ?? ''}</measure>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>`;
}
const words = (text: string, sound = '') => `<direction placement="above"><direction-type><words>${text}</words></direction-type>${sound}</direction>`;
const TEMPO = '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>165</per-minute></metronome></direction-type><sound tempo="165"/></direction>';
const SEGNO = '<direction placement="above"><direction-type><segno/></direction-type><sound segno="s"/></direction>';
const CODA = '<direction placement="above"><direction-type><coda/></direction-type><sound coda="c"/></direction>';

/** Like Butter-Fly: intro, a repeated verse with 1./2. endings, D.S. back to the chorus, then the coda. */
function song(): string {
  return score(12, {
    1: { before: TEMPO },
    2: { left: '<barline location="left"><repeat direction="forward"/></barline>' },
    3: { before: SEGNO },
    4: { after: words('To Coda', '<sound tocoda="c"/>') },
    5: { left: '<barline location="left"><ending number="1" type="start"/></barline>', right: '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>' },
    6: { left: '<barline location="left"><ending number="2" type="start"/></barline>', right: '<barline location="right"><ending number="2" type="discontinue"/></barline>' },
    8: { after: words('D.S. al Coda', '<sound dalsegno="s"/>') },
    9: { before: CODA },
    12: { right: '<barline location="right"><bar-style>light-heavy</bar-style></barline>' },
  });
}

function played(mei: string): number[] {
  const view = viewCopy(new MeiDoc(mei), { showHidden: false, lyrics: true });
  v.load({ mei: view, options: { pageWidth: 2100, pageHeight: 2970, scale: 40 }, transpose: '', withPitches: false, returnMei: false });
  const s = buildSchedule(v.timing(), factsOf(new MeiDoc(view)), 'both');
  const doc = new MeiDoc(mei);
  const n = new Map(doc.measures().map((m) => [idOf(m), Number(m.getAttribute('n'))]));
  return s.measures.map((m) => n.get(m.base)!);
}

const labels = (doc: MeiDoc) => doc.measures().map((m) => m.getAttribute('n') ?? '');

describe('measure ranges', () => {
  const ns = Array.from({ length: 118 }, (_, i) => String(i + 1));
  it('reads ranges in play order', () => {
    const order = parseMeasureRanges('1-53, 108-118', ns);
    expect(order).toHaveLength(64);
    expect(order[53]).toBe(107);
    expect(parseMeasureRanges('5–6，1 ~ 2、9', ns)).toEqual([4, 5, 0, 1, 8]);
  });
  it('explains what is wrong', () => {
    expect(() => parseMeasureRanges('1-200', ns)).toThrow(/No measure 200/);
    expect(() => parseMeasureRanges('9-3', ns)).toThrow(/backwards/);
    expect(() => parseMeasureRanges('', ns)).toThrow(/empty/);
  });
});

describe('cutting a song', () => {
  it('plays the original with its repeats and jumps', () => {
    const mei = v.convert({ text: song() });
    expect(played(mei)).toEqual([1, 2, 3, 4, 5, 2, 3, 4, 6, 7, 8, 3, 4, 9, 10, 11, 12]);
  });

  it('keeps the measures asked for, straight through, numbered again', () => {
    const src = new MeiDoc(v.convert({ text: song() }));
    const order = parseMeasureRanges('1-4, 9-12', labels(src));
    const cut = cutMusic(src, order, { verses: [1] });
    const doc = new MeiDoc(cut.mei);
    expect(cut.measures).toBe(8);
    expect(cut.beats).toBe(32);
    expect(labels(doc)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(doc.measures().map(idOf)).toEqual(order.map((i) => idOf(src.measures()[i])));
    expect(playOrder(doc)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(played(cut.mei)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // No repeats, endings or jump marks left; the last barline ends the piece.
    expect(cut.mei).not.toMatch(/rptstart|rptend|<ending/);
    for (const m of doc.measures()) for (const c of Array.from(m.children)) expect(jumpOf(c)).toBeNull();
    expect(doc.measures()[7].getAttribute('right')).toBe('end');
    // Only the first verse, and the tempo is still there.
    expect(doc.all('verse').every((x) => x.getAttribute('n') === '1')).toBe(true);
    expect(doc.all('syl').map((s) => s.textContent)).toEqual(['a1', 'a2', 'a3', 'a4', 'a9', 'a10', 'a11', 'a12']);
    expect(doc.firstTempo()).toBe(165);
    // The original is untouched.
    expect(src.measures()).toHaveLength(12);
  });

  it('reads back as its own starting point (還原 on the cut)', () => {
    const src = new MeiDoc(v.convert({ text: song() }));
    const cut = cutMusic(src, parseMeasureRanges('1-4, 9-12', labels(src)), { verses: [1] });
    const again = new MeiDoc(v.convert({ text: musicXmlText(strToU8(cut.mei).buffer as ArrayBuffer) }));
    expect(again.measures().map(idOf)).toEqual(new MeiDoc(cut.mei).measures().map(idOf));
    expect(played(again.toString())).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('makes a verse the only one, as verse 1', () => {
    const src = new MeiDoc(v.convert({ text: song() }));
    const doc = new MeiDoc(cutMusic(src, [1, 2], { verses: [2] }).mei);
    expect(doc.all('syl').map((s) => s.textContent)).toEqual(['b2', 'b3']);
    expect(doc.all('verse').every((x) => x.getAttribute('n') === '1')).toBe(true);
  });

  it('brings the tempo along when the cut starts later', () => {
    const src = new MeiDoc(v.convert({ text: song() }));
    const cut = cutMusic(src, parseMeasureRanges('3-4', labels(src)));
    const doc = new MeiDoc(cut.mei);
    expect(doc.firstTempo()).toBe(165);
    expect(played(cut.mei)).toEqual([1, 2]);
  });

  it('gives a measure used twice its own ids', () => {
    const x = score(3, { 1: { note: '<notations><slur type="start" number="1"/></notations>' }, 2: { note: '<notations><slur type="stop" number="1"/></notations>' } });
    const src = new MeiDoc(v.convert({ text: x }));
    const cut = cutMusic(src, [0, 1, 0, 1, 2]);
    const doc = new MeiDoc(cut.mei);
    const ids = Array.from(doc.doc.getElementsByTagName('*')).map(idOf).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    const slurs = doc.all('slur');
    expect(slurs).toHaveLength(2);
    // Each slur ends on the note of its own copy of measure 2.
    const notes = doc.all('note').map(idOf);
    expect(slurs.map((s) => s.getAttribute('endid'))).toEqual([`#${notes[1]}`, `#${notes[3]}`]);
    expect(played(cut.mei)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('cutting across changes', () => {
  const N = (step: string, extra = '', dur = 4, type = 'whole') => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${dur}</duration><voice>1</voice><type>${type}</type>${extra}</note>`;
  const changes = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><key><fifths>-1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${N('C', '<notations><slur type="start" number="1"/></notations>')}</measure>
<measure number="2"><direction><direction-type><wedge type="crescendo"/></direction-type></direction>${N('D', '<tie type="start"/><notations><tied type="start"/><slur type="stop" number="1"/></notations>')}</measure>
<measure number="3"><attributes><key><fifths>2</fifths></key></attributes>${N('D', '<tie type="stop"/><notations><tied type="stop"/></notations>')}<direction><direction-type><wedge type="stop"/></direction-type></direction></measure>
<measure number="4"><attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>${N('E', '', 3, 'half')}</measure>
<measure number="5"><attributes><clef><sign>F</sign><line>4</line></clef></attributes>${N('F', '', 3, 'half')}</measure>
<measure number="6">${N('G', '', 3, 'half')}</measure>
</part></score-partwise>`;

  it('drops ties and shortens hairpins that ran into cut measures, keeps the rest', () => {
    const src = new MeiDoc(v.convert({ text: changes }));
    const doc = new MeiDoc(cutMusic(src, [0, 1, 4, 5]).mei);
    expect(doc.all('tie')).toHaveLength(0);
    expect(doc.all('slur')).toHaveLength(1);
    expect(doc.all('hairpin')[0].getAttribute('tstamp2')).toBe('0m+5');
    // Joined measures keep their tie.
    const whole = new MeiDoc(cutMusic(src, [0, 1, 2]).mei);
    expect(whole.all('tie')).toHaveLength(1);
    expect(whole.all('hairpin')[0].getAttribute('tstamp2')).toBe('1m+5');
  });

  it('writes key, meter and clef again where the cut jumps', () => {
    const src = new MeiDoc(v.convert({ text: changes }));
    const doc = new MeiDoc(cutMusic(src, [0, 1, 4, 5]).mei);
    const third = doc.measures()[2];
    expect(doc.keyAt(doc.all('note', third)[0])).toBe(2);
    expect(doc.meterAt(third)).toEqual({ count: 3, unit: 4 });
    const clef = doc.all('clef', third)[0];
    expect([clef.getAttribute('shape'), clef.getAttribute('line')]).toEqual(['F', '4']);
    // The clef change written at the end of measure 4 went with it.
    expect(doc.all('clef').filter((c) => c.parentElement?.localName === 'layer')).toHaveLength(1);
    expect(played(doc.toString())).toEqual([1, 2, 3, 4]);
  });

  it('starts in the key, meter and clef of the first measure kept', () => {
    const src = new MeiDoc(v.convert({ text: changes }));
    const doc = new MeiDoc(cutMusic(src, [4, 5]).mei);
    expect(doc.firstKey().fifths).toBe(2);
    expect(doc.firstMeter()).toEqual({ count: 3, unit: 4 });
    const def = doc.all('staffDef')[0];
    const clef = doc.all('clef', def)[0];
    expect([clef.getAttribute('shape'), clef.getAttribute('line')]).toEqual(['F', '4']);
    expect(doc.all('scoreDef')).toHaveLength(1);
  });
});
