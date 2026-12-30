import { layerOf } from '../annot/model';
import type { AnnotItem, AnnotLayer } from '../types';
import { closest, idOf, setId, type MeiDoc } from './mei';

// Fingering that hangs on a note (エルマ 建議, the same marks once accepted,
// and digits Luke put right above or below a note) takes room on the page the
// way the 樂理 layer does: the copy of the score that is drawn carries an
// invisible <fing> per mark, so Verovio keeps note names, chord symbols,
// brackets and tempo marks clear of it. The overlay then draws the digit
// where Verovio put the <fing> (anchor.ts).

export const FING_TYPE = 'elma-fing';
export const FING_ID = 'elma-fg-';

export type FingerMarks = {
  /** Changes whenever the room taken changes: accepting a suggestion does not (`s` is left out). */
  key: string;
  items: { id: string; note: string; text: string }[];
};

/** The fingering that takes room: on a note, in a layer that is shown. */
export function fingerMarks(items: readonly AnnotItem[], hidden: readonly AnnotLayer[]): FingerMarks | null {
  const out: FingerMarks['items'] = [];
  for (const it of items) {
    if (it.del || it.t !== 'finger' || !it.n) continue;
    if (hidden.includes(layerOf(it))) continue;
    out.push({ id: it.id, note: it.n, text: it.text });
  }
  if (!out.length) return null;
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { key: `${out.length}~${hash(out.map((x) => `${x.id}:${x.note}:${x.text}`).join(','))}`, items: out };
}

/** FNV-1a: a short stand-in for a long key. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Put the room-taking fingering into the copy of the score that is drawn. */
export function addFingers(doc: MeiDoc, f: FingerMarks) {
  const staves = Math.max(1, doc.staffCount());
  for (const it of f.items) {
    const note = doc.el(it.note);
    if (!note || note.localName !== 'note') continue;
    const st = closest(note, 'staff');
    const m = doc.measureOf(note);
    if (!st || !m) continue;
    const n = Number(st.getAttribute('n') ?? 1);
    // Right hand above the staff, left hand below it. Verovio stacks the
    // fingers of a chord itself, the higher note on top.
    const e = doc.create('fing', { type: FING_TYPE, staff: n, startid: `#${idOf(note)}`, place: staves > 1 && n === staves ? 'below' : 'above' });
    setId(e, `${FING_ID}${it.id}`);
    // Wider than the digit: Verovio only moves apart what overlaps sideways, so a
    // lone digit would stay squeezed against its own note's stem, flag or tie.
    // Two characters lift it clear of them.
    e.textContent = it.text.length < 2 ? '00' : it.text;
    m.appendChild(e);
  }
}

/**
 * The fingers that open together when one is tapped: those on the notes of
 * the same chord (or the same note), top first (the highest note).
 */
export function chordGroup<T extends AnnotItem>(doc: MeiDoc | null, all: readonly T[], id: string, pick: (it: T) => boolean): T[] {
  const me = all.find((i) => i.id === id);
  if (!me || me.t !== 'finger' || !me.n || !doc) return me ? [me] : [];
  const note = doc.el(me.n);
  if (!note) return [me];
  const ev = doc.eventOf(note);
  const inEvent = new Set(ev === note ? [idOf(note)] : doc.chordNotes(ev).map(idOf));
  const group = all.filter((i) => i.id === id || (i.t === 'finger' && !!i.n && inEvent.has(i.n) && !i.del && pick(i)));
  const pitch = (i: T) => {
    const n = i.n ? doc.el(i.n) : null;
    return n ? doc.midi(n) : 0;
  };
  return group.sort((a, b) => pitch(b) - pitch(a));
}
