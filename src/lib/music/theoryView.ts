import type { Analysis } from '../types';
import { idOf, setId, type MeiDoc } from './mei';

// The 樂理 layer on an engraved score. Verovio leaves room for it: every
// chord becomes a chord symbol (<harm>) above the top staff, and every measure
// with a left-hand 積木 gets one more lyric line under the bottom staff (all
// on one line across the system). Their text is only there to take the space; the
// layer draws the chord numbers, names and 積木 brackets on top (TheoryLayer),
// where they can be tapped, dimmed and transposed.

export const CHORD_TYPE = 'elma-chord';
export const BRACKET_TYPE = 'elma-th-br';
export const CHORD_ID = 'elma-th-c';
export const BRACKET_ID = 'elma-th-b';
/** The lyric line that holds the brackets: below every other (note names and lyrics move up to 1…). */
export const BRACKET_LINE = 99;

export type TheoryMarks = {
  /** Changes whenever what is drawn changes. */
  key: string;
  chords: { i: number; bar: number; note?: string | null; beat?: number | null; harm?: string | null; text: string }[];
  /** Measures (1 = first) that get a bracket under them. */
  brackets: number[];
};

/** Which measures get a bracket: those of a left-hand or harmony 積木. */
export function bracketBlocks(a: Analysis): Map<number, string> {
  const own = new Map<number, string>();
  for (const b of a.blocks) {
    if (b.hand !== 'left' && b.hand !== 'both') continue;
    for (const bar of b.bars) if (!own.has(bar)) own.set(bar, b.concept);
  }
  return own;
}

export function theoryMarks(a: Analysis): TheoryMarks {
  // The layer draws the number in a round pill, wider than the digit Verovio
  // measures: two more characters keep a chord name clear of the next chord's number.
  const chords = a.chords.map((c, i) => ({ i, bar: c.bar, note: c.note, beat: c.beat, harm: c.harm, text: `${c.deg}00 ${c.name}` }));
  const brackets = [...bracketBlocks(a).keys()].sort((x, y) => x - y);
  return { key: `${a.id}@${a.at}`, chords, brackets };
}

/** Put the room-taking marks into the copy of the score that is drawn. */
export function addTheory(doc: MeiDoc, t: TheoryMarks) {
  const measures = doc.measures();
  const bottom = String(Math.max(1, doc.staffCount()));
  const perBar = new Map<number, number>();
  for (const c of t.chords) perBar.set(c.bar, (perBar.get(c.bar) ?? 0) + 1);
  const seen = new Map<number, number>();
  for (const c of t.chords) {
    const m = measures[c.bar - 1];
    if (!m) continue;
    // A printed chord is replaced: the layer draws it with its number.
    const printed = c.harm ? doc.el(c.harm) : null;
    if (printed?.localName === 'harm') printed.parentNode?.removeChild(printed);
    const attrs: Record<string, string | number> = { type: CHORD_TYPE, place: 'above', staff: '1' };
    const note = c.note ? doc.el(c.note) : null;
    if (note && doc.measureOf(note) === m) attrs.startid = `#${idOf(note)}`;
    else {
      // The note is gone (the music was edited): spread the chords of the bar over its beats.
      const k = seen.get(c.bar) ?? 0;
      seen.set(c.bar, k + 1);
      const beats = doc.meterAt(m).count || 4;
      attrs.tstamp = c.beat ?? Math.round((1 + (k * beats) / (perBar.get(c.bar) ?? 1)) * 100) / 100;
    }
    const h = doc.create('harm', attrs);
    setId(h, `${CHORD_ID}${c.i}`);
    h.textContent = c.text;
    m.appendChild(h);
  }
  // Room for a bracket: one more lyric line under the lowest staff (below the
  // note names, aligned across the line), on the measure's first note there.
  for (const bar of t.brackets) {
    const m = measures[bar - 1];
    if (!m) continue;
    const staff = doc.all('staff', m).find((st) => st.getAttribute('n') === bottom);
    const note = staff ? doc.all('note', staff).find((n) => !n.getAttribute('grace')) : undefined;
    if (note) {
      const v = doc.create('verse', { n: BRACKET_LINE, type: BRACKET_TYPE });
      setId(v, `${BRACKET_ID}${bar}`);
      const syl = doc.create('syl');
      syl.textContent = '·';
      v.appendChild(syl);
      const ev = doc.eventOf(note);
      ev.insertBefore(v, ev.firstChild);
      continue;
    }
    const d = doc.create('dir', { type: BRACKET_TYPE, place: 'below', staff: bottom, tstamp: '1', vgrp: '9100' });
    setId(d, `${BRACKET_ID}${bar}`);
    d.textContent = '·';
    m.appendChild(d);
  }
}
