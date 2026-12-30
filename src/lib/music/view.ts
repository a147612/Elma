import { noteName } from '../annot/model';
import type { NoteNames } from '../settings';
import { closest, hasType, HIDDEN, idOf, MeiDoc, NAME_TYPE, parseKeySig, stepIndex } from './mei';
import { addTheory, type TheoryMarks } from './theoryView';
import { addFingers, type FingerMarks } from './fingerView';
import { withExpansion } from './unfold';

// What Verovio engraves is a copy of the stored score, adjusted for the view:
// hidden notes taken out (or dimmed while editing), lyrics on or off, and note
// names written under the notes as extra lyric lines (so Verovio makes room
// for them). Line breaks for the phone's landscape layout: lines.ts.

export type ViewOptions = {
  /** Editing: show hidden notes dimmed instead of removing them. */
  showHidden: boolean;
  lyrics: boolean;
  /** Printing: our own title block and page numbers instead of the recognised header. */
  head?: PrintHead | null;
  /** The 樂理 layer: room for chord numbers above and 積木 brackets below (theoryView.ts). */
  theory?: TheoryMarks | null;
  /** Fingering on notes: room for it above / below the staves (fingerView.ts). */
  fingers?: FingerMarks | null;
};

/** What goes above the music on the first printed page. */
export type PrintHead = { title: string; left?: string; right?: string };

export function viewCopy(src: MeiDoc, o: ViewOptions): string {
  const doc = src.clone();
  // Hidden notes.
  for (const note of doc.all('note')) {
    if (!hasType(note, HIDDEN)) continue;
    if (o.showHidden) continue; // CSS dims .elma-hidden
    const chord = note.parentElement?.localName === 'chord' ? note.parentElement : null;
    if (chord) {
      const left = doc.chordNotes(chord).filter((n) => n !== note && !hasType(n, HIDDEN));
      if (left.length) {
        chord.removeChild(note);
        continue;
      }
      replaceWithSpace(doc, chord);
    } else replaceWithSpace(doc, note);
  }
  if (!o.lyrics) for (const v of doc.all('verse')) v.parentNode?.removeChild(v);
  showAllStaves(doc);
  dropRestatedSignatures(doc);
  // A lone "Piano" label only takes room from the first line.
  const labels = doc.all('label').filter((l) => closest(l, 'scoreDef'));
  if (labels.length <= 1) for (const l of [...labels, ...doc.all('labelAbbr')]) l.parentNode?.removeChild(l);
  if (o.theory) addTheory(doc, o.theory);
  if (o.fingers) addFingers(doc, o.fingers);
  // Play order from the repeat and jump marks as they are now (edits too).
  withExpansion(doc);
  if (o.head) setPrintHead(doc, o.head);
  return doc.toString();
}

/**
 * Where Audiveris read a line of piano as separate one-staff parts, it marks the
 * piano's own staves "not printed" there, and Verovio leaves those measures
 * blank although they play. エルマ never hides a whole staff.
 */
export function showAllStaves(doc: MeiDoc) {
  for (const st of doc.all('staff')) if (st.getAttribute('visible') === 'false') st.removeAttribute('visible');
  for (const sd of doc.all('staffDef')) if (sd.getAttribute('visible') === 'false') sd.removeAttribute('visible');
}

const KEEP_EMPTY = new Set(['xml:id', 'n', 'ppq']);

/**
 * The key and time signature an original restates at the top of every page
 * (Audiveris copies them) would be drawn again in the middle of エルマ's own
 * lines. Only real changes stay.
 */
export function dropRestatedSignatures(doc: MeiDoc) {
  const defs: Element[] = [];
  const walker = doc.doc.createTreeWalker(doc.doc.documentElement, 1 /* SHOW_ELEMENT */);
  for (let n = walker.currentNode as Element | null; n; n = walker.nextNode() as Element | null) {
    if (n.localName === 'scoreDef' || n.localName === 'staffDef') defs.push(n);
  }
  const keys = new Map<number, number>(); // staff → fifths, where it differs from `all`
  const staves = new Set<number>();
  let all = 0;
  const keyOf = (n: number) => keys.get(n) ?? all;
  let meter = '';
  const changes = new Set<Element>();
  for (const def of defs) {
    const inBody = !!closest(def, 'section');
    const staffN = def.localName === 'staffDef' ? Number(def.getAttribute('n') ?? 0) : 0;
    if (staffN) staves.add(staffN);
    const ks = Array.from(def.children).find((c) => c.localName === 'keySig');
    const sig = def.getAttribute('key.sig') ?? ks?.getAttribute('sig') ?? null;
    if (sig !== null) {
      const f = parseKeySig(sig);
      const same = staffN ? keyOf(staffN) === f : staves.size ? [...staves].every((n) => keyOf(n) === f) : all === f;
      if (inBody && same) {
        def.removeAttribute('key.sig');
        def.removeAttribute('key.mode');
        if (ks) def.removeChild(ks);
        changes.add(def);
      } else if (staffN) keys.set(staffN, f);
      else {
        all = f;
        keys.clear();
      }
    }
    const ms = Array.from(def.children).find((c) => c.localName === 'meterSig');
    const count = def.getAttribute('meter.count') ?? ms?.getAttribute('count');
    const unit = def.getAttribute('meter.unit') ?? ms?.getAttribute('unit');
    if (count && unit) {
      const m = `${count}/${unit}`;
      if (inBody && m === meter) {
        for (const a of ['meter.count', 'meter.unit', 'meter.sym']) def.removeAttribute(a);
        if (ms) def.removeChild(ms);
        changes.add(def);
      } else meter = m;
    }
  }
  // Take away what is left empty, innermost first.
  for (const def of [...changes].reverse()) {
    let el: Element | null = def;
    while (el && el.localName !== 'section' && isEmptyDef(el)) {
      const parent: Element | null = el.parentElement;
      parent?.removeChild(el);
      el = parent;
    }
  }
}

function isEmptyDef(el: Element): boolean {
  if (!['scoreDef', 'staffDef', 'staffGrp'].includes(el.localName)) return false;
  if (el.children.length) return false;
  return Array.from(el.attributes).every((a) => KEEP_EMPTY.has(a.name));
}

/** Verovio's transpose option for a number of semitones. */
export function transposeArg(semitones: number): string {
  if (!semitones) return '';
  return semitones > 0 ? `+${semitones}` : String(semitones);
}

/**
 * Title (and composer) on the first page, page numbers on every page. The
 * header a recognised score comes with is mostly stray words, so it goes.
 * Verovio draws these with `header` / `footer` set to 'encoded'.
 */
function setPrintHead(doc: MeiDoc, h: PrintHead) {
  for (const tag of ['pgHead', 'pgFoot']) for (const el of doc.all(tag)) el.parentNode?.removeChild(el);
  const scoreDef = doc.all('scoreDef')[0];
  if (!scoreDef) return;
  const text = (s: string, attrs: Record<string, string> = {}) => {
    const r = doc.create('rend', attrs);
    r.textContent = s;
    return r;
  };
  const head = doc.create('pgHead', { func: 'first' });
  const title = doc.create('rend', { halign: 'center', valign: 'top' });
  title.appendChild(text(h.title, { fontsize: 'x-large' }));
  head.appendChild(title);
  if (h.left) head.appendChild(text(h.left, { halign: 'left', valign: 'bottom' }));
  if (h.right) head.appendChild(text(h.right, { halign: 'right', valign: 'bottom' }));
  const foot = doc.create('pgFoot', { func: 'all' });
  const num = doc.create('rend', { halign: 'center', valign: 'bottom' });
  const n = doc.create('num', { label: 'page' });
  n.textContent = '#';
  num.appendChild(n);
  foot.appendChild(num);
  scoreDef.insertBefore(foot, scoreDef.firstChild);
  scoreDef.insertBefore(head, foot);
}

function replaceWithSpace(doc: MeiDoc, el: Element) {
  if (!el.parentNode) return;
  const space = doc.doc.createElementNS(el.namespaceURI, 'space');
  space.setAttribute('dur', el.getAttribute('dur') ?? '4');
  const dots = el.getAttribute('dots');
  if (dots) space.setAttribute('dots', dots);
  const id = idOf(el);
  if (id) space.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:id', id);
  el.parentNode.replaceChild(space, el);
}

/**
 * Note names as lyric lines under each staff: one line per chord note, the
 * highest first. Real lyrics move below them. `pitches` are the sounding MIDI
 * pitches Verovio computed (after transposing), keyed by note id.
 */
export function addNoteNames(meiText: string, pitches: Record<string, number>, style: NoteNames, maxLines = 3): string {
  if (style === 'off') return meiText;
  const doc = new MeiDoc(meiText);
  const tieEnds = doc.tieEnds();
  const events = new Map<Element, Element[]>();
  for (const note of doc.all('note')) {
    if (note.getAttribute('grace') || hasType(note, HIDDEN)) continue;
    if (doc.isTieEnd(note, tieEnds)) continue;
    if (!closest(note, 'layer')) continue;
    const ev = doc.eventOf(note);
    const list = events.get(ev) ?? [];
    list.push(note);
    events.set(ev, list);
  }
  let lines = 1;
  for (const notes of events.values()) lines = Math.max(lines, Math.min(maxLines, notes.length));
  // Lyrics go below the name lines.
  for (const v of doc.all('verse')) v.setAttribute('n', String(Number(v.getAttribute('n') ?? 1) + lines));
  for (const [ev, notes] of events) {
    const named = notes
      .map((n) => ({ n, midi: pitches[idOf(n)] }))
      .filter((x) => typeof x.midi === 'number')
      .sort((a, b) => b.midi - a.midi)
      .slice(0, maxLines);
    named.forEach(({ n, midi }, i) => {
      const verse = doc.create('verse', { n: i + 1, type: NAME_TYPE });
      const syl = doc.create('syl');
      syl.textContent = nameFor(n.getAttribute('pname') ?? 'c', Number(n.getAttribute('oct') ?? 4), midi, style);
      verse.appendChild(syl);
      ev.insertBefore(verse, ev.firstChild);
    });
  }
  return doc.toString();
}

/** Spelled name from the written letter and the sounding pitch. */
export function nameFor(pname: string, oct: number, midi: number, style: NoteNames): string {
  const step = stepIndex(pname);
  const natural = (oct + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][step];
  let alt = midi - natural;
  if (alt > 6) alt -= 12;
  if (alt < -6) alt += 12;
  if (alt === 2) return noteName(step, 0, style) + '𝄪';
  if (alt === -2) return noteName(step, 0, style) + '𝄫';
  return noteName(step, alt, style);
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/g;
const ZWSP = /\u200b/g;

/**
 * Verovio sizes text with Latin font metrics and takes a kana or kanji for
 * about half its real width, so Japanese lyrics and note names (ドレミ) run
 * into each other. A zero-width space after each one makes up the difference:
 * Verovio counts it, the screen shows nothing. Only for drawing, never stored.
 */
export function widenCjk(mei: string): string {
  return mei.replace(/(<syl\b[^>]*>)([^<]*)(<\/syl>)/g, (_, open: string, text: string, close: string) => open + text.replace(ZWSP, '').replace(CJK, (c) => c + '\u200b') + close);
}

/** The letter (0 = C … 6 = B) of each pitch class, spelled with sharps / with flats. */
const SHARP_STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const FLAT_STEP = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const LETTERS = 'cdefgab';

/** A note's name as it is shown (after transposing), for the tap popover. */
export function shownName(doc: MeiDoc | null, noteId: string | undefined, semis: number, flats: boolean, style: NoteNames): string {
  const note = doc?.el(noteId);
  if (!doc || !note) return '';
  const names = style === 'off' ? 'ja' : style;
  const midi = doc.midi(note);
  if (!semis) return nameFor(note.getAttribute('pname') ?? 'c', Number(note.getAttribute('oct') ?? 4), midi, names);
  const sounding = midi + semis;
  const step = (flats ? FLAT_STEP : SHARP_STEP)[((sounding % 12) + 12) % 12];
  return nameFor(LETTERS[step], Math.floor(sounding / 12) - 1, sounding, names);
}
