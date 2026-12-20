import { jumpOf, type Jump } from './unfold';
import { alterAccid, closest, hasType, HIDDEN, idOf, keyAlter, MeiDoc, setType, snapshot, stepIndex, STEPS, type Snapshot } from './mei';

// Note edits for fixing recognition mistakes and making simpler versions.
// Every edit stays inside the measures it names, so undo just puts those
// measures back (see snapshot / restore in mei.ts).

export type EditResult = { before: Snapshot; after: Snapshot; label: string; select?: string | null };

export type Dur = '1' | '2' | '4' | '8' | '16' | '32';

export type ControlKind =
  | { kind: 'dynam'; text: string }
  | { kind: 'hairpin'; form: 'cres' | 'dim' }
  | { kind: 'dir'; text: string }
  | { kind: 'tempo'; text: string; bpm?: number | null }
  | { kind: 'fermata' }
  | { kind: 'pedal'; dir: 'down' | 'up' }
  | { kind: 'reh'; text: string };

/** MIDI-like loudness that playback uses for each dynamic mark. */
export const DYNAMIC_VELOCITY: Record<string, number> = {
  ppp: 24,
  pp: 36,
  p: 50,
  mp: 64,
  mf: 78,
  f: 92,
  ff: 106,
  fff: 118,
  sf: 100,
  sfz: 104,
  fp: 92,
};

class Editor {
  private measures: Element[] = [];
  constructor(readonly doc: MeiDoc) {}

  touch(el: Element | null) {
    const m = el && (el.localName === 'measure' ? el : this.doc.measureOf(el));
    if (m && !this.measures.includes(m)) this.measures.push(m);
    return m;
  }

  /** `targets`: every element (or measure) the edit may change, so undo can restore them. */
  run(label: string, targets: (Element | null)[], fn: () => string | null | void): EditResult {
    targets.forEach((t) => this.touch(t));
    const before = snapshot(this.doc, this.measures);
    const select = fn();
    this.doc.reindex();
    return { before, after: snapshot(this.doc, this.measures), label, select: select ?? undefined };
  }
}

function need(doc: MeiDoc, id: string): Element {
  const el = doc.el(id);
  if (!el) throw new Error('找不到這個音符，可能已經刪掉了');
  return el;
}

function clearAccid(note: Element) {
  note.removeAttribute('accid');
  note.removeAttribute('accid.ges');
  for (const c of Array.from(note.children)) if (c.localName === 'accid') note.removeChild(c);
}

/** After a pitch change: drop written accidentals and spell it the way the key does. */
function respell(doc: MeiDoc, note: Element) {
  clearAccid(note);
  const alter = doc.impliedAlter(note);
  if (alter !== 0) note.setAttribute('accid.ges', alterAccid(alter));
}

function controlsInMeasure(m: Element): Element[] {
  return Array.from(m.children).filter((c) => !['staff', 'sb', 'pb'].includes(c.localName));
}

/** Measures whose control events point at `ids` (ties and slurs can cross barlines). */
function measuresReferencing(doc: MeiDoc, ids: string[]): Element[] {
  const out: Element[] = [];
  for (const id of ids) for (const c of doc.referencing(id)) {
    const m = doc.measureOf(c);
    if (m && !out.includes(m)) out.push(m);
  }
  return out;
}

function retarget(doc: MeiDoc, fromId: string, toId: string | null) {
  for (const c of doc.referencing(fromId)) {
    const tag = c.localName;
    if (!toId || tag === 'tie' || tag === 'slur' || tag === 'arpeg' || tag === 'fing') {
      c.parentNode?.removeChild(c);
      continue;
    }
    for (const a of ['startid', 'endid']) if (c.getAttribute(a) === `#${fromId}`) c.setAttribute(a, `#${toId}`);
  }
}

// ---- pitch ------------------------------------------------------------------------

export function stepPitch(doc: MeiDoc, id: string, dir: 1 | -1): EditResult {
  const note = need(doc, id);
  return new Editor(doc).run(dir > 0 ? '音高往上' : '音高往下', [note], () => {
    const i = stepIndex(note.getAttribute('pname') ?? 'c');
    let oct = Number(note.getAttribute('oct') ?? 4);
    let j = i + dir;
    if (j > 6) {
      j = 0;
      oct++;
    } else if (j < 0) {
      j = 6;
      oct--;
    }
    note.setAttribute('pname', STEPS[j]);
    note.setAttribute('oct', String(oct));
    respell(doc, note);
    return id;
  });
}

/**
 * Set a note to an exact pitch. The accidental is written only when the key
 * and the bar would not give it already (`alter`: −2 … 2).
 */
export function setPitch(doc: MeiDoc, id: string, pname: string, oct: number, alter: number): EditResult {
  const note = need(doc, id);
  if (note.localName !== 'note') throw new Error('先選一個音符');
  const step = pname.toLowerCase();
  if (stepIndex(step) < 0 || !Number.isInteger(oct) || oct < 0 || oct > 9 || ![-2, -1, 0, 1, 2].includes(alter)) throw new Error('音高不對');
  return new Editor(doc).run('改音高', [note], () => {
    note.setAttribute('pname', step);
    note.setAttribute('oct', String(oct));
    clearAccid(note);
    const implied = doc.impliedAlter(note);
    if (implied === alter) {
      if (alter !== 0) note.setAttribute('accid.ges', alterAccid(alter));
    } else {
      note.appendChild(doc.create('accid', { accid: alterAccid(alter) }));
    }
    return id;
  });
}

/** Written accidental: 's' ♯, 'f' ♭, 'n' ♮, or null to follow the key again. */
export function setAccidental(doc: MeiDoc, id: string, accid: 's' | 'f' | 'n' | null): EditResult {
  const note = need(doc, id);
  const label = accid === 's' ? '加升記號' : accid === 'f' ? '加降記號' : accid === 'n' ? '加還原記號' : '拿掉臨時記號';
  return new Editor(doc).run(label, [note], () => {
    clearAccid(note);
    if (accid) {
      const a = doc.create('accid', { accid });
      note.appendChild(a);
    } else respell(doc, note);
    return id;
  });
}

// ---- duration ---------------------------------------------------------------------

export function setDuration(doc: MeiDoc, id: string, dur: Dur, dots: number): EditResult {
  const el = need(doc, id);
  const target = doc.eventOf(el);
  return new Editor(doc).run('改時值', [target], () => {
    target.setAttribute('dur', dur);
    if (dots > 0) target.setAttribute('dots', String(dots));
    else target.removeAttribute('dots');
    target.removeAttribute('dur.ppq');
    if (target.localName === 'chord') for (const n of doc.chordNotes(target)) {
      n.removeAttribute('dur');
      n.removeAttribute('dots');
      n.removeAttribute('dur.ppq');
    }
    return id;
  });
}

function durOf(el: Element): { dur: string; dots: string | null } {
  return { dur: el.getAttribute('dur') ?? '4', dots: el.getAttribute('dots') };
}

// ---- delete, hide ----------------------------------------------------------------

export function deleteNote(doc: MeiDoc, id: string): EditResult {
  const el = need(doc, id);
  const isRest = el.localName === 'rest' || el.localName === 'mRest';
  const event = doc.eventOf(el);
  const refs = measuresReferencing(doc, [id, idOf(event)]);
  return new Editor(doc).run(isRest ? '刪除休止符' : '刪除音符', [el, ...refs], () => {
    if (isRest) {
      // A rest only goes away visually: keep the beat with an invisible space.
      const space = doc.create('space', { dur: el.getAttribute('dur') ?? '4' });
      const dots = el.getAttribute('dots');
      if (dots) space.setAttribute('dots', dots);
      el.parentNode!.replaceChild(space, el);
      retarget(doc, id, null);
      return null;
    }
    if (event.localName === 'chord') {
      const rest = doc.chordNotes(event).filter((n) => n !== el);
      if (rest.length) {
        event.removeChild(el);
        retarget(doc, id, idOf(rest[0]));
        if (rest.length === 1) unwrapChord(doc, event);
        return idOf(rest[0]);
      }
    }
    const { dur, dots } = durOf(event);
    const restEl = doc.create('rest', { dur });
    if (dots) restEl.setAttribute('dots', dots);
    event.parentNode!.replaceChild(restEl, event);
    retarget(doc, id, idOf(restEl));
    if (event !== el) retarget(doc, idOf(event), idOf(restEl));
    return idOf(restEl);
  });
}

/** A chord left with one note becomes that note, taking the chord's duration. */
function unwrapChord(doc: MeiDoc, chord: Element) {
  const [only] = doc.chordNotes(chord);
  for (const a of ['dur', 'dots', 'stem.dir', 'grace', 'tie']) {
    const v = chord.getAttribute(a);
    if (v && !only.getAttribute(a)) only.setAttribute(a, v);
  }
  // Lyrics and articulations on the chord move to the note.
  for (const c of Array.from(chord.children)) if (c !== only) only.appendChild(c);
  chord.parentNode!.replaceChild(only, chord);
  retarget(doc, idOf(chord), idOf(only));
}

export function isHidden(el: Element): boolean {
  return hasType(el, HIDDEN);
}

/** Hidden notes stay in the file (dimmed while editing) but are not shown or played. */
export function toggleHidden(doc: MeiDoc, id: string): EditResult {
  const note = need(doc, id);
  const hide = !isHidden(note);
  return new Editor(doc).run(hide ? '隱藏音符' : '顯示音符', [note], () => {
    setType(note, HIDDEN, hide);
    return id;
  });
}

/** In a chord, hide every note but the lowest (or highest). */
export function keepOnly(doc: MeiDoc, id: string, which: 'lowest' | 'highest'): EditResult {
  const el = need(doc, id);
  const chord = doc.eventOf(el);
  if (chord.localName !== 'chord') throw new Error('這不是和弦');
  return new Editor(doc).run(which === 'lowest' ? '只留最低音' : '只留最高音', [chord], () => {
    const notes = doc.chordNotes(chord).sort((a, b) => doc.midi(a) - doc.midi(b));
    const keep = which === 'lowest' ? notes[0] : notes[notes.length - 1];
    for (const n of notes) setType(n, HIDDEN, n !== keep);
    return idOf(keep);
  });
}

/** In a chord, hide every note except this one. */
export function hideOthers(doc: MeiDoc, id: string): EditResult {
  const el = need(doc, id);
  const chord = doc.eventOf(el);
  if (chord.localName !== 'chord') throw new Error('這不是和弦');
  return new Editor(doc).run('隱藏和音', [chord], () => {
    for (const n of doc.chordNotes(chord)) setType(n, HIDDEN, n !== el);
    return id;
  });
}

/** Show every hidden note in a chord again. */
export function showChord(doc: MeiDoc, id: string): EditResult {
  const el = need(doc, id);
  const chord = doc.eventOf(el);
  return new Editor(doc).run('顯示和音', [chord], () => {
    for (const n of chord.localName === 'chord' ? doc.chordNotes(chord) : [chord]) setType(n, HIDDEN, false);
    return id;
  });
}

// ---- add ---------------------------------------------------------------------------

/** Add a note a third above (or `steps` above) to make or grow a chord. */
export function addChordTone(doc: MeiDoc, id: string, steps = 2): EditResult {
  const note = need(doc, id);
  if (note.localName !== 'note') throw new Error('先選一個音符');
  return new Editor(doc).run('新增音符', [note], () => {
    let chord = doc.eventOf(note);
    if (chord.localName !== 'chord') {
      chord = doc.create('chord');
      for (const a of ['dur', 'dots', 'stem.dir', 'grace']) {
        const v = note.getAttribute(a);
        if (v) {
          chord.setAttribute(a, v);
          note.removeAttribute(a);
        }
      }
      note.removeAttribute('dur.ppq');
      note.parentNode!.replaceChild(chord, note);
      chord.appendChild(note);
      // Lyrics belong to the chord now.
      for (const c of Array.from(note.children)) if (c.localName === 'verse') chord.appendChild(c);
    }
    const top = doc.chordNotes(chord).sort((a, b) => doc.midi(b) - doc.midi(a))[0] ?? note;
    const i = stepIndex(top.getAttribute('pname') ?? 'c') + steps;
    const oct = Number(top.getAttribute('oct') ?? 4) + Math.floor(i / 7);
    const added = doc.create('note', { pname: STEPS[i % 7], oct });
    chord.appendChild(added);
    respell(doc, added);
    return idOf(added);
  });
}

/** Turn a rest into a note on the middle of the staff. */
export function restToNote(doc: MeiDoc, id: string): EditResult {
  const rest = need(doc, id);
  return new Editor(doc).run('休止符改成音符', [rest, ...measuresReferencing(doc, [id])], () => {
    const staffN = doc.staffOf(rest);
    const bass = isBassStaff(doc, staffN);
    const note = doc.create('note', { pname: bass ? 'd' : 'b', oct: bass ? 3 : 4, dur: rest.getAttribute('dur') ?? '4' });
    const dots = rest.getAttribute('dots');
    if (dots) note.setAttribute('dots', dots);
    rest.parentNode!.replaceChild(note, rest);
    retarget(doc, id, idOf(note));
    respell(doc, note);
    return idOf(note);
  });
}

function isBassStaff(doc: MeiDoc, n: number): boolean {
  const def = doc.all('staffDef').find((d) => d.getAttribute('n') === String(n));
  const clef = def && Array.from(def.children).find((c) => c.localName === 'clef');
  const shape = clef?.getAttribute('shape') ?? def?.getAttribute('clef.shape');
  return shape === 'F';
}

// ---- markings ---------------------------------------------------------------------

export function addControl(doc: MeiDoc, id: string, c: ControlKind): EditResult {
  const el = need(doc, id);
  const event = doc.eventOf(el);
  const anchor = event.localName === 'chord' ? event : el;
  const measure = doc.measureOf(el)!;
  const staff = String(doc.staffOf(el));
  const labels: Record<ControlKind['kind'], string> = {
    dynam: '加力度',
    hairpin: c.kind === 'hairpin' && c.form === 'dim' ? '加漸弱' : '加漸強',
    dir: `加 ${c.kind === 'dir' ? c.text : ''}`,
    tempo: `加 ${c.kind === 'tempo' ? c.text : ''}`,
    fermata: '加延長記號',
    pedal: c.kind === 'pedal' && c.dir === 'up' ? '放開踏板' : '踩下踏板',
    reh: '加段落記號',
  };
  return new Editor(doc).run(labels[c.kind], [measure], () => {
    const ref = `#${idOf(anchor)}`;
    let ctl: Element;
    switch (c.kind) {
      case 'dynam':
        ctl = doc.create('dynam', { staff, startid: ref, place: 'below' });
        ctl.textContent = c.text;
        if (DYNAMIC_VELOCITY[c.text]) ctl.setAttribute('val', String(DYNAMIC_VELOCITY[c.text]));
        break;
      case 'hairpin': {
        const { count } = doc.meterAt(measure);
        ctl = doc.create('hairpin', { staff, startid: ref, tstamp2: `0m+${count + 1}`, form: c.form, place: 'below' });
        break;
      }
      case 'dir':
        ctl = doc.create('dir', { staff, startid: ref, place: 'above' });
        ctl.textContent = c.text;
        break;
      case 'tempo':
        ctl = doc.create('tempo', { staff, startid: ref, place: 'above' });
        ctl.textContent = c.text;
        if (c.bpm) ctl.setAttribute('midi.bpm', String(c.bpm));
        break;
      case 'fermata':
        ctl = doc.create('fermata', { staff, startid: ref, place: 'above' });
        break;
      case 'pedal':
        ctl = doc.create('pedal', { staff, startid: ref, dir: c.dir, place: 'below' });
        break;
      case 'reh': {
        // A rehearsal letter in a box, the way Verovio imports one from MusicXML.
        ctl = doc.create('reh', { staff, startid: ref, place: 'above' });
        const rend = doc.create('rend', { rend: 'box' });
        rend.textContent = c.text;
        ctl.appendChild(rend);
        break;
      }
    }
    measure.appendChild(ctl);
    return idOf(ctl);
  });
}

export function removeControl(doc: MeiDoc, id: string): EditResult {
  const ctl = need(doc, id);
  return new Editor(doc).run('刪除記號', [ctl], () => {
    ctl.parentNode!.removeChild(ctl);
    return null;
  });
}

/** Change the words of a text mark (chord name, dynamic, direction, tempo). */
export function setControlText(doc: MeiDoc, id: string, text: string): EditResult {
  const ctl = need(doc, id);
  if (!['harm', 'dir', 'dynam', 'tempo', 'reh'].includes(ctl.localName)) throw new Error('這個記號沒有文字可以改');
  return new Editor(doc).run('改文字', [ctl], () => {
    // Keep a <rend> wrapper (fonts, alignment) if there is one.
    const rend = Array.from(ctl.children).find((c) => c.localName === 'rend');
    const target = rend ?? ctl;
    while (target.firstChild) target.removeChild(target.firstChild);
    target.textContent = text;
    if (ctl.localName === 'dynam') {
      if (DYNAMIC_VELOCITY[text]) ctl.setAttribute('val', String(DYNAMIC_VELOCITY[text]));
      else ctl.removeAttribute('val');
    }
    return id;
  });
}

/**
 * Remove one voice (layer) of a staff in a measure, e.g. a second voice that
 * recognition invented. Marks attached to its notes go with it.
 */
export function removeLayer(doc: MeiDoc, measureId: string, staffN: number, layerN: number): EditResult {
  const m = need(doc, measureId);
  if (m.localName !== 'measure') throw new Error('找不到這個小節');
  const staff = Array.from(m.children).find((c) => c.localName === 'staff' && Number(c.getAttribute('n') ?? 1) === staffN);
  const layers = staff ? Array.from(staff.children).filter((c) => c.localName === 'layer') : [];
  const layer = layers.find((l) => Number(l.getAttribute('n') ?? 1) === layerN);
  if (!staff || !layer) throw new Error('這個小節沒有這個聲部');
  if (layers.length < 2) throw new Error('這是這一行唯一的聲部，不能整個刪掉');
  const ids = [layer, ...Array.from(layer.getElementsByTagName('*'))].map(idOf).filter(Boolean);
  const refs = measuresReferencing(doc, ids);
  return new Editor(doc).run('刪除聲部', [m, ...refs], () => {
    for (const id of ids) for (const c of doc.referencing(id)) c.parentNode?.removeChild(c);
    staff.removeChild(layer);
    return null;
  });
}

/** Repeat barlines: start of a repeated section (left) or the end (right). */
export function toggleRepeat(doc: MeiDoc, measureId: string, side: 'start' | 'end'): EditResult {
  const m = need(doc, measureId);
  const attr = side === 'start' ? 'left' : 'right';
  const val = side === 'start' ? 'rptstart' : 'rptend';
  const on = m.getAttribute(attr) !== val && m.getAttribute(attr) !== 'rptboth';
  return new Editor(doc).run(on ? (side === 'start' ? '加反覆開始' : '加反覆結束') : '拿掉反覆記號', [m], () => {
    if (on) m.setAttribute(attr, val);
    else m.removeAttribute(attr);
    return null;
  });
}

/**
 * 跳記號 in this measure: 𝄋 segno and 𝄌 Coda where the measure starts; To Coda,
 * D.S., D.C. and Fine where it ends. The same mark again takes it away.
 * Playback follows them (see unfold.ts).
 */
export function toggleJump(doc: MeiDoc, measureId: string, kind: Jump): EditResult {
  const m = need(doc, measureId);
  const existing = Array.from(m.children).filter((c) => jumpOf(c) === kind);
  const names: Record<Jump, string> = { segno: 'segno', coda: 'Coda', tocoda: 'To Coda', ds: 'D.S.', dc: 'D.C.', fine: 'Fine' };
  if (existing.length)
    return new Editor(doc).run(`拿掉 ${names[kind]}`, [m], () => {
      for (const c of existing) m.removeChild(c);
      return null;
    });
  const { count } = doc.meterAt(m);
  const end = String(count + 1);
  const has = (j: Jump) => doc.measures().some((x) => Array.from(x.children).some((c) => jumpOf(c) === j));
  return new Editor(doc).run(`加 ${names[kind]}`, [m], () => {
    let el: Element;
    if (kind === 'segno' || kind === 'coda') {
      el = doc.create('repeatMark', { func: kind, staff: '1', tstamp: '1', place: 'above' });
    } else {
      el = doc.create('dir', { type: { tocoda: 'tocoda', ds: 'dalsegno', dc: 'dacapo', fine: 'fine' }[kind], staff: '1', tstamp: end, place: 'above' });
      const rend = doc.create('rend', { halign: 'right' });
      const al = has('tocoda') ? ' al Coda' : has('fine') ? ' al Fine' : '';
      rend.textContent = kind === 'tocoda' ? 'To Coda ' : kind === 'fine' ? 'Fine' : `${names[kind]}${al}`;
      el.appendChild(rend);
      if (kind === 'tocoda') el.appendChild(doc.create('symbol', { 'glyph.auth': 'smufl', 'glyph.name': 'coda' }));
    }
    m.appendChild(el);
    return null;
  });
}

// ---- lyrics ------------------------------------------------------------------------

export function lyricOf(doc: MeiDoc, id: string, n: number): string {
  const el = doc.el(id);
  if (!el) return '';
  const host = doc.eventOf(el);
  const verse = Array.from(host.children).find((c) => c.localName === 'verse' && (c.getAttribute('n') ?? '1') === String(n));
  return verse?.textContent?.trim() ?? '';
}

export function setLyric(doc: MeiDoc, id: string, n: number, text: string): EditResult {
  const el = need(doc, id);
  const host = doc.eventOf(el);
  return new Editor(doc).run(text ? '改歌詞' : '刪歌詞', [host], () => {
    const verse = Array.from(host.children).find((c) => c.localName === 'verse' && (c.getAttribute('n') ?? '1') === String(n));
    if (!text.trim()) {
      if (verse) host.removeChild(verse);
      return id;
    }
    const v = verse ?? host.appendChild(doc.create('verse', { n }));
    while (v.firstChild) v.removeChild(v.firstChild);
    const syl = doc.create('syl');
    syl.textContent = text.trim();
    v.appendChild(syl);
    return id;
  });
}

const SMALL_KANA = new Set('ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶ');
const SOKUON = new Set('っッ');
const KANA_OR_KANJI = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
const LATIN = /[A-Za-z0-9\u00c0-\u024f'’]/;

/**
 * Pasted lyrics → one syllable per note. Each kana or kanji is a syllable,
 * a small kana (ゃ, ょ…) goes with the one before, and so does っ unless a
 * space comes first ("きー っと" → き ー っ と). ー is a syllable of its own
 * (a held vowel). Latin words stay whole; a hyphen splits them (Lo-ve).
 * Spaces and line breaks only separate; punctuation is dropped.
 */
export function splitLyrics(text: string): string[] {
  const out: string[] = [];
  let word = '';
  let spaced = true;
  const flush = () => {
    if (word) out.push(word);
    word = '';
  };
  for (const ch of text.normalize('NFKC').replace(/[\u200b]/g, '')) {
    if (LATIN.test(ch)) {
      word += ch;
      spaced = false;
      continue;
    }
    flush();
    if (/\s/.test(ch)) {
      spaced = true;
      continue;
    }
    if (ch === '-') continue;
    if ((SMALL_KANA.has(ch) || (SOKUON.has(ch) && !spaced)) && out.length && KANA_OR_KANJI.test(out[out.length - 1])) {
      out[out.length - 1] += ch;
    } else if (KANA_OR_KANJI.test(ch)) {
      out.push(ch);
    }
    spaced = false;
  }
  flush();
  return out;
}

/** The notes (or chords) that can take a syllable, from this one on: same staff and voice, no rests, no tied-over notes. */
function singableFrom(doc: MeiDoc, id: string): Element[] {
  const el = doc.el(id);
  if (!el) return [];
  const staffN = doc.staffOf(el);
  const layerN = closest(el, 'layer')?.getAttribute('n') ?? '1';
  const tieEnds = doc.tieEnds();
  const events: Element[] = [];
  for (const st of doc.all('staff')) {
    if (Number(st.getAttribute('n') ?? 1) !== staffN) continue;
    for (const ly of Array.from(st.children)) {
      if (ly.localName !== 'layer' || (ly.getAttribute('n') ?? '1') !== layerN) continue;
      for (const n of doc.all('note', ly)) {
        const ev = doc.eventOf(n);
        if (n.getAttribute('grace') || ev.getAttribute('grace') || events.includes(ev)) continue;
        const notes = ev.localName === 'chord' ? doc.chordNotes(ev) : [n];
        if (notes.every((x) => doc.isTieEnd(x, tieEnds))) continue;
        events.push(ev);
      }
    }
  }
  const start = events.indexOf(doc.eventOf(el));
  return start < 0 ? [] : events.slice(start);
}

/** The first note in this measure and staff that can take a syllable (no rests, no tied-over notes). */
export function firstSingableIn(doc: MeiDoc, measure: Element, staffN: number): string | null {
  const tieEnds = doc.tieEnds();
  for (const st of Array.from(measure.children)) {
    if (st.localName !== 'staff' || Number(st.getAttribute('n') ?? 1) !== staffN) continue;
    for (const ly of Array.from(st.children)) {
      if (ly.localName !== 'layer') continue;
      for (const n of doc.all('note', ly)) {
        const ev = doc.eventOf(n);
        if (n.getAttribute('grace') || ev.getAttribute('grace')) continue;
        const notes = ev.localName === 'chord' ? doc.chordNotes(ev) : [n];
        if (notes.every((x) => doc.isTieEnd(x, tieEnds))) continue;
        return idOf(notes[0]);
      }
    }
  }
  return null;
}

/** 貼上歌詞: one syllable per note from the selected note on, in verse `n`. */
export function fillLyrics(doc: MeiDoc, id: string, n: number, syllables: string[]): EditResult {
  const hosts = singableFrom(doc, id).slice(0, syllables.length);
  if (!hosts.length) throw new Error('從這個音往後沒有可以填歌詞的音');
  return new Editor(doc).run('貼上歌詞', hosts, () => {
    hosts.forEach((host, i) => {
      const verse = Array.from(host.children).find((c) => c.localName === 'verse' && (c.getAttribute('n') ?? '1') === String(n));
      // An empty syllable leaves this note without words in this verse.
      if (!syllables[i]) {
        verse?.parentNode?.removeChild(verse);
        return;
      }
      const v = verse ?? host.appendChild(doc.create('verse', { n }));
      while (v.firstChild) v.removeChild(v.firstChild);
      const syl = doc.create('syl');
      syl.textContent = syllables[i];
      v.appendChild(syl);
    });
    const last = hosts[hosts.length - 1];
    return last.localName === 'chord' ? idOf(doc.chordNotes(last)[0]) : idOf(last);
  });
}

// ---- whole-score simplification ---------------------------------------------------------

/**
 * 整首簡化: in every chord, the upper staves keep their top note (the melody)
 * and the lowest staff keeps its bottom note (the bass). Notes are hidden, not
 * deleted, so any of them can be shown again.
 */
export function simplifyAll(doc: MeiDoc): number {
  const staves = doc.staffCount();
  let hidden = 0;
  for (const chord of doc.all('chord')) {
    const staff = doc.staffOf(chord);
    const notes = doc.chordNotes(chord).filter((n) => !isHidden(n));
    if (notes.length < 2) continue;
    notes.sort((a, b) => doc.midi(a) - doc.midi(b));
    const keep = staff === staves && staves > 1 ? notes[0] : notes[notes.length - 1];
    for (const n of notes) if (n !== keep) {
      setType(n, HIDDEN, true);
      hidden++;
    }
  }
  return hidden;
}

/** Short description of a selected element for the edit panel. */
export function describe(doc: MeiDoc, id: string, nameOf: (midi: number, pname: string) => string): { title: string; detail: string } | null {
  const el = doc.el(id);
  if (!el) return null;
  const m = doc.measureOf(el);
  const mn = m?.getAttribute('n') ?? '';
  const staves = doc.staffCount();
  const staff = doc.staffOf(el);
  const hand = staves >= 2 ? (staff === staves ? '左手' : '右手') : '';
  const bar = mn ? `第 ${mn} 小節` : '';
  const where = [bar, hand].filter(Boolean).join(' · ');
  const DUR: Record<string, string> = { '1': '全音符', '2': '二分音符', '4': '四分音符', '8': '八分音符', '16': '十六分音符', '32': '三十二分音符' };
  if (el.localName === 'note') {
    const ev = doc.eventOf(el);
    const d = ev.getAttribute('dur') ?? '';
    const dur = (ev.getAttribute('dots') ? '附點' : '') + (DUR[d] ?? '');
    if (ev.localName === 'chord') {
      const names = doc
        .chordNotes(ev)
        .sort((a, b) => doc.midi(a) - doc.midi(b))
        .map((n) => (isHidden(n) ? `(${nameOf(doc.midi(n), n.getAttribute('pname') ?? 'c')})` : nameOf(doc.midi(n), n.getAttribute('pname') ?? 'c')));
      return { title: [bar, `${hand}和弦`].filter(Boolean).join(' · '), detail: `${names.join(' · ')}${dur ? `（${dur}）` : ''}` };
    }
    return { title: where || '音符', detail: `${nameOf(doc.midi(el), el.getAttribute('pname') ?? 'c')}${dur ? `（${dur}）` : ''}${isHidden(el) ? ' · 已隱藏' : ''}` };
  }
  if (el.localName === 'rest') return { title: where || '休止符', detail: `休止符（${DUR[el.getAttribute('dur') ?? ''] ?? ''}）` };
  const MARK: Record<string, string> = { dynam: '力度', hairpin: el.getAttribute('form') === 'dim' ? '漸弱' : '漸強', dir: jumpOf(el) ? '跳記號' : '文字記號', tempo: '速度記號', fermata: '延長記號', pedal: '踏板', repeatMark: '跳記號' };
  if (el.localName === 'repeatMark') return { title: where, detail: `跳記號 ${jumpOf(el) === 'segno' ? 'Segno' : jumpOf(el) === 'coda' ? 'Coda' : (el.getAttribute('func') ?? '')}` };
  return { title: where, detail: `${MARK[el.localName] ?? el.localName}${el.textContent?.trim() ? ` ${el.textContent.trim()}` : ''}` };
}

export { keyAlter, controlsInMeasure, closest };

/** The tie that starts on this note, if any (a <tie> element or the note's own @tie). */
export function tieFrom(doc: MeiDoc, id: string): Element | null {
  return doc.all('tie').find((t) => t.getAttribute('startid') === `#${id}`) ?? null;
}

/** The note of the same pitch in the very next event of this voice (rests stop it). */
function tieTarget(doc: MeiDoc, note: Element): Element | null {
  const staffN = doc.staffOf(note);
  const layerN = closest(note, 'layer')?.getAttribute('n') ?? '1';
  const events: Element[] = [];
  for (const st of doc.all('staff')) {
    if (Number(st.getAttribute('n') ?? 1) !== staffN) continue;
    for (const ly of Array.from(st.children)) {
      if (ly.localName !== 'layer' || (ly.getAttribute('n') ?? '1') !== layerN) continue;
      for (const x of Array.from(ly.getElementsByTagName('*'))) {
        if (!['note', 'rest', 'mRest', 'space'].includes(x.localName) || x.getAttribute('grace')) continue;
        const ev = doc.eventOf(x);
        if (!events.includes(ev)) events.push(ev);
      }
    }
  }
  const next = events[events.indexOf(doc.eventOf(note)) + 1];
  if (!next) return null;
  const notes = next.localName === 'chord' ? doc.chordNotes(next) : next.localName === 'note' ? [next] : [];
  const pname = note.getAttribute('pname');
  const oct = note.getAttribute('oct');
  return notes.find((n) => n.getAttribute('pname') === pname && n.getAttribute('oct') === oct) ?? null;
}

/** 連結線: tie this note to the same pitch in the next event, or take its tie away. */
export function toggleTie(doc: MeiDoc, id: string): EditResult {
  const note = need(doc, id);
  if (note.localName !== 'note') throw new Error('先點一個音符');
  const tie = tieFrom(doc, id);
  if (tie) {
    const end = doc.el((tie.getAttribute('endid') ?? '').replace(/^#/, ''));
    return new Editor(doc).run('拿掉連結線', [tie.parentElement, note, end], () => {
      tie.parentNode?.removeChild(tie);
      return id;
    });
  }
  const target = tieTarget(doc, note);
  if (!target) throw new Error('下一個音和這個音不一樣高，不能用連結線連起來');
  const measure = doc.measureOf(note)!;
  return new Editor(doc).run('加連結線', [measure, target], () => {
    measure.appendChild(doc.create('tie', { staff: String(doc.staffOf(note)), startid: `#${id}`, endid: `#${idOf(target)}` }));
    return id;
  });
}

/** The next note or chord in the same staff and voice (for typing lyrics). */
export function nextEvent(doc: MeiDoc, id: string, dir: 1 | -1 = 1): string | null {
  const el = doc.el(id);
  if (!el) return null;
  const staffN = doc.staffOf(el);
  const layer = closest(el, 'layer');
  const layerN = layer?.getAttribute('n') ?? '1';
  const events: Element[] = [];
  for (const st of doc.all('staff')) {
    if (Number(st.getAttribute('n') ?? 1) !== staffN) continue;
    for (const ly of Array.from(st.children)) {
      if (ly.localName !== 'layer' || (ly.getAttribute('n') ?? '1') !== layerN) continue;
      for (const n of doc.all('note', ly)) {
        const ev = doc.eventOf(n);
        if (n.getAttribute('grace') || ev.getAttribute('grace')) continue;
        if (!events.includes(ev)) events.push(ev);
      }
    }
  }
  const i = events.indexOf(doc.eventOf(el));
  const next = events[i + dir];
  if (!next) return null;
  return next.localName === 'chord' ? idOf(doc.chordNotes(next)[0]) : idOf(next);
}
