import { noteName } from '../annot/model';
import type { NoteNames } from '../settings';
import { closest, hasType, HIDDEN, idOf, MeiDoc, NAME_TYPE, stepIndex } from './mei';
import { withExpansion } from './unfold';

// What Verovio engraves is a copy of the stored score, adjusted for the view:
// hidden notes taken out (or dimmed while editing), lyrics on or off, line
// breaks for the phone's landscape layout, and note names written under the
// notes as extra lyric lines (so Verovio makes room for them).

export type ViewOptions = {
  /** Editing: show hidden notes dimmed instead of removing them. */
  showHidden: boolean;
  lyrics: boolean;
  /** Fixed measures per line (phone landscape); each line becomes a page. */
  measuresPerLine?: number | null;
  /** Printing: our own title block and page numbers instead of the recognised header. */
  head?: PrintHead | null;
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
  // A lone "Piano" label only takes room from the first line.
  const labels = doc.all('label').filter((l) => closest(l, 'scoreDef'));
  if (labels.length <= 1) for (const l of [...labels, ...doc.all('labelAbbr')]) l.parentNode?.removeChild(l);
  // Play order from the repeat and jump marks as they are now (edits too).
  withExpansion(doc);
  if (o.head) setPrintHead(doc, o.head);
  if (o.measuresPerLine) fixedLines(doc, o.measuresPerLine);
  return doc.toString();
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

/** Every `n` measures a line break, and every line its own page. */
function fixedLines(doc: MeiDoc, n: number) {
  for (const tag of ['sb', 'pb']) for (const b of doc.all(tag)) b.parentNode?.removeChild(b);
  const measures = doc.measures();
  measures.forEach((m, i) => {
    if (i === 0 || i % n !== 0) return;
    const pb = doc.doc.createElementNS(m.namespaceURI, 'pb');
    m.parentNode!.insertBefore(pb, m);
  });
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
