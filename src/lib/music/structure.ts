import { toggleTie } from './edit';
import { alterAccid, closest, idOf, keySigString, MeiDoc, type Meter } from './mei';

// Bigger repairs for recognised scores that the note-by-note edits cannot
// make: write a staff of a measure out again, change the meter or clef from
// a measure on, add a measure the recogniser left out. Used by the エルマ MCP
// server (edit_music); like the rest of the editing code they only touch the
// MEI, so 還原成辨識時的樣子 still brings back the recognised version.

const DURS = new Set(['1', '2', '4', '8', '16', '32', '64']);
const EVENTS = new Set(['note', 'chord', 'rest', 'space', 'mRest', 'mSpace']);

type PitchSpec = { pname: string; oct: number; alter: number; tie: boolean };
type Ev =
  | { kind: 'note'; pitches: PitchSpec[]; dur: string; dots: number }
  | { kind: 'rest'; dur: string; dots: number }
  | { kind: 'space'; dur: string; dots: number }
  | { kind: 'mRest' };

/** "Eb5", "F#4", "C4", "Bbb3", "Fx4", optionally followed by ~ (tie). */
function parsePitchTok(text: string): PitchSpec {
  let t = text.trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/𝄪/g, 'x').replace(/𝄫/g, 'bb').replace(/♮/g, '');
  const tie = t.endsWith('~');
  if (tie) t = t.slice(0, -1);
  const m = /^([A-Ga-g])(##|#|x|bb|b)?(-?\d)$/.exec(t);
  if (!m) throw new Error(`"${text}" is not a pitch like C4, F#4, Eb5`);
  const acc = m[2] ?? '';
  const alter = acc === '#' ? 1 : acc === '##' || acc === 'x' ? 2 : acc === 'b' ? -1 : acc === 'bb' ? -2 : 0;
  return { pname: m[1].toLowerCase(), oct: Number(m[3]), alter, tie };
}

/**
 * Parse a staff written out as text, the way read_music shows it:
 * `D5/8 E5/16 F5/16 [Bb3 F4]/2 r/4 A5/8.~ R`. Notes and chords take a
 * duration (1 … 64, dots after it); `~` after a pitch or the whole event ties
 * it to the same pitch in the next event; `r` is a rest, `s` a hidden space,
 * `R` a whole-bar rest.
 */
export function parseStaffText(text: string): Ev[] {
  const tokens = text.match(/\[[^\]]*\][^\s]*|\S+/g) ?? [];
  if (!tokens.length) throw new Error('no notes given');
  return tokens.map((tok) => {
    if (tok === 'R') return { kind: 'mRest' } as Ev;
    const m = /^(\[[^\]]*\]|[^/[\]]+)\/(\d+)(\.*)(~?)$/.exec(tok);
    if (!m) throw new Error(`"${tok}" is not like C5/8, [C4 E4]/2, r/4 or R`);
    const [, head, dur, dotStr, tieAll] = m;
    if (!DURS.has(dur)) throw new Error(`"${tok}": duration must be 1, 2, 4, 8, 16, 32 or 64`);
    const dots = dotStr.length;
    if (dots > 2) throw new Error(`"${tok}": at most two dots`);
    if (head === 'r' || head === 's') return { kind: head === 'r' ? 'rest' : 'space', dur, dots } as Ev;
    const names = head.startsWith('[') ? head.slice(1, -1).trim().split(/\s+/) : [head];
    const pitches = names.filter(Boolean).map(parsePitchTok);
    if (!pitches.length) throw new Error(`"${tok}": empty chord`);
    if (tieAll) for (const p of pitches) p.tie = true;
    return { kind: 'note', pitches, dur, dots } as Ev;
  });
}

function quarters(dur: string, dots: number): number {
  return (4 / Number(dur)) * (2 - 1 / 2 ** dots);
}

function staffEl(measure: Element, staffN: number): Element | null {
  return Array.from(measure.children).find((c) => c.localName === 'staff' && Number(c.getAttribute('n') ?? 1) === staffN) ?? null;
}

/** Control events anywhere in the score that point at one of `ids`. */
function pointingAt(doc: MeiDoc, ids: Set<string>): Element[] {
  const out: Element[] = [];
  for (const m of doc.measures()) {
    for (const c of Array.from(m.children)) {
      if (c.localName === 'staff') continue;
      const refs = [c.getAttribute('startid'), c.getAttribute('endid'), ...(c.getAttribute('plist') ?? '').split(/\s+/)]
        .filter(Boolean)
        .map((r) => r!.replace(/^#/, ''));
      if (refs.some((r) => ids.has(r))) out.push(c);
    }
  }
  return out;
}

/** The voice number this staff uses in most measures (Verovio numbers the left hand's from 5). */
function usualLayer(doc: MeiDoc, staffN: number): string {
  const count = new Map<string, number>();
  for (const m of doc.measures()) {
    const st = staffEl(m, staffN);
    const ly = st && Array.from(st.children).find((c) => c.localName === 'layer');
    if (!ly || !doc.all('note', ly).length) continue;
    const n = ly.getAttribute('n') ?? '1';
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  let best = '1';
  let most = 0;
  for (const [n, c] of count) if (c > most) [best, most] = [n, c];
  return best;
}

/** Beats that beams group by: a dotted quarter in 6/8, 9/8, 12/8, else a quarter. */
function beatLength(m: Meter): number {
  return m.unit === 8 && m.count % 3 === 0 && m.count > 3 ? 1.5 : 1;
}

/**
 * Write one staff of a measure out again from text (see parseStaffText):
 * every voice of that staff is replaced by these events, beamed by beat,
 * accidentals written where the key and bar need them. Voices are separated
 * by "|" (upper voice first, each fills the bar); without one the staff gets
 * a single voice. Ties coming in from the previous measure stay when a new
 * first event has that pitch. Returns the ids of the new events.
 */
export function rewriteStaff(doc: MeiDoc, measure: Element, staffN: number, text: string): string[] {
  const meter = doc.meterAt(measure);
  const want = (meter.count * 4) / meter.unit;
  const parts = text.split('|').map((t) => t.trim());
  if (parts.length > 4) throw new Error('at most 4 voices');
  const voices = parts.map((part, v) => {
    const label = parts.length > 1 ? `voice ${v + 1}: ` : '';
    let events: Ev[];
    try {
      events = parseStaffText(part);
    } catch (e) {
      throw new Error(`${label}${(e as Error).message}`);
    }
    const total = events.reduce((s, e) => s + (e.kind === 'mRest' ? want : quarters(e.dur, e.dots)), 0);
    if (Math.abs(total - want) > 1e-6) throw new Error(`${label}these events last ${Math.round(total * 1000) / 1000} beats, the bar has ${want}`);
    if (events.some((e) => e.kind === 'mRest') && events.length > 1) throw new Error(`${label}R (whole-bar rest) must be alone`);
    return events;
  });
  let staff = staffEl(measure, staffN);
  if (!staff) {
    if (staffN < 1 || staffN > doc.staffCount()) throw new Error(`no staff ${staffN}`);
    staff = doc.create('staff', { n: staffN });
    const after = Array.from(measure.children).filter((c) => c.localName === 'staff' && Number(c.getAttribute('n') ?? 1) < staffN).pop();
    measure.insertBefore(staff, after ? after.nextSibling : measure.firstChild);
  }
  const layers = Array.from(staff.children).filter((c) => c.localName === 'layer');
  const layerN = usualLayer(doc, staffN);

  // What goes away, and the ties that come in from the previous measure.
  const gone = new Set<string>();
  for (const ly of layers) {
    for (const x of [ly, ...Array.from(ly.getElementsByTagName('*'))]) if (idOf(x)) gone.add(idOf(x));
  }
  const incoming = doc.all('tie').filter((t) => {
    const end = (t.getAttribute('endid') ?? '').replace(/^#/, '');
    const start = (t.getAttribute('startid') ?? '').replace(/^#/, '');
    return gone.has(end) && !gone.has(start) && doc.measureOf(t) !== measure;
  });

  // Build the new voices: the first keeps the staff's usual number, the others count on from it.
  const alters = new Map<Element, number>();
  const made: Element[] = [];
  const firsts: Element[] = [];
  const tied: Element[] = [];
  const beat = beatLength(meter);
  const newLayers = voices.map((events, v) => {
    const layer = doc.create('layer', { n: v === 0 ? layerN : String((Number(layerN) || 1) + v) });
    let pos = 0;
    let group: Element[] = [];
    let groupBeat = -1;
    const flush = () => {
      if (group.length > 1) {
        const beam = doc.create('beam');
        layer.insertBefore(beam, group[0]);
        for (const g of group) beam.appendChild(g);
      }
      group = [];
      groupBeat = -1;
    };
    for (const e of events) {
      let el: Element;
      if (e.kind === 'mRest') {
        el = doc.create('mRest');
      } else if (e.kind === 'rest' || e.kind === 'space') {
        el = doc.create(e.kind, { dur: e.dur });
        if (e.dots) el.setAttribute('dots', String(e.dots));
      } else {
        const notes = e.pitches.map((p) => {
          const n = doc.create('note', { pname: p.pname, oct: p.oct });
          alters.set(n, p.alter);
          if (p.tie) tied.push(n);
          return n;
        });
        if (notes.length === 1) {
          el = notes[0];
          el.setAttribute('dur', e.dur);
        } else {
          el = doc.create('chord', { dur: e.dur });
          for (const n of notes) el.appendChild(n);
        }
        if (e.dots) el.setAttribute('dots', String(e.dots));
      }
      layer.appendChild(el);
      made.push(el);
      if (pos === 0) firsts.push(el);
      // Beams: notes shorter than a quarter, within one beat, rests break them.
      if (e.kind === 'note' && Number(e.dur) >= 8) {
        const len = quarters(e.dur, e.dots);
        const b0 = Math.floor(pos / beat + 1e-9);
        const b1 = Math.floor((pos + len) / beat - 1e-9);
        if (b0 !== b1) flush();
        else {
          if (groupBeat !== b0) flush();
          group.push(el);
          groupBeat = b0;
        }
      } else flush();
      if (e.kind !== 'mRest') pos += quarters(e.dur, e.dots);
    }
    flush();
    return layer;
  });

  // Swap the voices, drop marks that pointed at the old notes.
  for (const c of pointingAt(doc, gone)) if (!incoming.includes(c)) c.parentNode?.removeChild(c);
  for (const ly of layers) staff.removeChild(ly);
  for (const ly of newLayers) staff.appendChild(ly);
  doc.reindex();

  // Accidentals: written only where the key and the bar do not give them.
  for (const ly of newLayers) {
    for (const n of doc.all('note', ly)) {
      const alter = alters.get(n) ?? 0;
      const implied = doc.impliedAlter(n);
      if (implied === alter) {
        if (alter !== 0) n.setAttribute('accid.ges', alterAccid(alter));
      } else n.appendChild(doc.create('accid', { accid: alterAccid(alter) }));
    }
  }
  doc.reindex();

  // Ties from the previous measure land on the same pitch at the start of a voice, or go.
  const firstNotes = firsts.flatMap((ev) => (ev.localName === 'chord' ? doc.chordNotes(ev) : ev.localName === 'note' ? [ev] : []));
  const taken = new Set<Element>();
  for (const t of incoming) {
    const start = doc.el((t.getAttribute('startid') ?? '').replace(/^#/, ''));
    const hit = start && firstNotes.find((n) => !taken.has(n) && n.getAttribute('pname') === start.getAttribute('pname') && n.getAttribute('oct') === start.getAttribute('oct'));
    if (hit) {
      t.setAttribute('endid', `#${idOf(hit)}`);
      taken.add(hit);
    } else t.parentNode?.removeChild(t);
  }
  for (const n of tied) toggleTie(doc, idOf(n));
  settleMetcon(doc, [measure]);
  doc.reindex();
  return made.map(idOf);
}

// ---- meter ---------------------------------------------------------------------

/** Non-measure siblings between the previous measure and this one (scoreDef, sb, pb). */
function before(measure: Element): Element[] {
  const out: Element[] = [];
  let e = measure.previousElementSibling;
  while (e && e.localName !== 'measure') {
    out.unshift(e);
    e = e.previousElementSibling;
  }
  return out;
}

function isEmptyDef(def: Element): boolean {
  if (def.children.length) return false;
  return Array.from(def.attributes).every((a) => a.name === 'xml:id' || a.localName === 'id' || a.name === 'ppq');
}

function clearMeter(def: Element) {
  for (const a of ['meter.count', 'meter.unit', 'meter.sym']) def.removeAttribute(a);
  for (const c of Array.from(def.children)) if (c.localName === 'meterSig' || c.localName === 'meterSigGrp') def.removeChild(c);
}

/** Time signature from this measure on (until the next change). */
export function setMeter(doc: MeiDoc, measure: Element, count: number, unit: number): string {
  if (!Number.isInteger(count) || count < 1 || count > 32 || ![1, 2, 4, 8, 16, 32].includes(unit)) throw new Error('meter: like 4/4, 2/4, 6/8');
  const all = doc.measures();
  const i = all.indexOf(measure);
  const defs = before(measure).filter((e) => e.localName === 'scoreDef');
  if (i <= 0) {
    // The first measure: change the score's own meter.
    const main = doc.all('scoreDef')[0];
    if (!main) throw new Error('no scoreDef');
    for (const sd of doc.all('staffDef', main)) for (const a of ['meter.count', 'meter.unit', 'meter.sym']) sd.removeAttribute(a);
    for (const d of defs) if (d !== main) clearMeter(d);
    clearMeter(main);
    const ms = doc.create('meterSig', { count, unit });
    const at = Array.from(main.children).find((c) => !['keySig', 'keyAccid'].includes(c.localName)) ?? null;
    main.insertBefore(ms, at);
  } else {
    const was = doc.meterAt(all[i - 1]);
    for (const d of defs) {
      clearMeter(d);
      if (isEmptyDef(d)) d.parentNode?.removeChild(d);
    }
    if (was.count !== count || was.unit !== unit) {
      let def = before(measure).filter((e) => e.localName === 'scoreDef').pop();
      if (!def) {
        def = doc.create('scoreDef');
        measure.parentNode!.insertBefore(def, measure);
      }
      const ms = doc.create('meterSig', { count, unit });
      const at = Array.from(def.children).find((c) => !['keySig', 'keyAccid'].includes(c.localName)) ?? null;
      def.insertBefore(ms, at);
    }
  }
  doc.reindex();
  return `${count}/${unit}`;
}

// ---- key ---------------------------------------------------------------------

function clearKey(def: Element) {
  for (const a of ['key.sig', 'key.mode', 'key.sig.show', 'keysig']) def.removeAttribute(a);
  for (const c of Array.from(def.children)) if (c.localName === 'keySig' || c.localName === 'keyAccid') def.removeChild(c);
}

function keyChangeBefore(m: Element): boolean {
  return before(m).some((d) => {
    const defs = d.localName === 'scoreDef' ? [d, ...Array.from(d.getElementsByTagName('*')).filter((x) => x.localName === 'staffDef')] : d.localName === 'staffDef' ? [d] : [];
    return defs.some((x) => x.hasAttribute('key.sig') || Array.from(x.children).some((c) => c.localName === 'keySig'));
  });
}

/**
 * Key signature of every staff from this measure on (`fifths`: −7 … 7, flats
 * negative). Removes key changes standing there (e.g. one staff read without
 * its flat) and spells the notes that follow, up to the next change, in it.
 */
export function setKey(doc: MeiDoc, measure: Element, fifths: number): string {
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) throw new Error('key: like "1b", "2#", "0"');
  const all = doc.measures();
  const i = all.indexOf(measure);
  for (const d of before(measure)) {
    if (d.localName !== 'scoreDef' && d.localName !== 'staffDef') continue;
    clearKey(d);
    for (const sd of Array.from(d.getElementsByTagName('*')).filter((x) => x.localName === 'staffDef')) clearKey(sd);
    if (d.localName === 'scoreDef') {
      for (const sd of Array.from(d.getElementsByTagName('*')).filter((x) => x.localName === 'staffDef')) {
        const bare = Array.from(sd.attributes).every((a) => a.name === 'n' || a.name === 'xml:id' || a.localName === 'id');
        if (bare && !sd.children.length) sd.parentNode?.removeChild(sd);
      }
      for (const g of doc.all('staffGrp', d)) if (!g.children.length) g.parentNode?.removeChild(g);
      if (isEmptyDef(d)) d.parentNode?.removeChild(d);
    }
  }
  if (i <= 0) {
    const main = doc.all('scoreDef')[0];
    if (!main) throw new Error('no scoreDef');
    for (const sd of doc.all('staffDef', main)) clearKey(sd);
    clearKey(main);
    main.insertBefore(doc.create('keySig', { sig: keySigString(fifths) }), main.firstChild);
  }
  doc.reindex();
  const wrong = Array.from({ length: doc.staffCount() }, (_, k) => k + 1).some((n) => doc.keyAt(staffEl(measure, n) ?? measure) !== fifths);
  if (wrong) {
    const def = doc.create('scoreDef');
    def.appendChild(doc.create('keySig', { sig: keySigString(fifths) }));
    measure.parentNode!.insertBefore(def, measure);
    doc.reindex();
  }
  // Spell the notes in the new key, up to the next key change.
  for (let k = Math.max(0, i); k < all.length; k++) {
    if (k > i && keyChangeBefore(all[k])) break;
    for (const n of doc.all('note', all[k])) {
      if (doc.writtenAccid(n)) continue;
      n.removeAttribute('accid.ges');
      for (const c of Array.from(n.children)) if (c.localName === 'accid' && !c.getAttribute('accid')) n.removeChild(c);
      const alter = doc.impliedAlter(n);
      if (alter !== 0) n.setAttribute('accid.ges', alterAccid(alter));
    }
  }
  doc.reindex();
  return keySigString(fifths);
}

// ---- clef ----------------------------------------------------------------------

const CLEFS: Record<string, { shape: string; line: string }> = {
  G: { shape: 'G', line: '2' },
  F: { shape: 'F', line: '4' },
  C: { shape: 'C', line: '3' },
};

function clefOfDef(sd: Element): string | null {
  const shape = sd.getAttribute('clef.shape');
  if (shape) return shape;
  const c = Array.from(sd.children).find((x) => x.localName === 'clef');
  return c?.getAttribute('shape') ?? null;
}

/** The clef of a staff where this measure starts, from the score's definitions and clef changes before it. */
export function clefAt(doc: MeiDoc, measure: Element, staffN: number): string {
  let clef = 'G';
  const walker = doc.doc.createTreeWalker(doc.doc.documentElement, 1);
  let node = walker.currentNode as Element | null;
  while (node && node !== measure) {
    if (node.localName === 'staffDef' && Number(node.getAttribute('n') ?? 0) === staffN) clef = clefOfDef(node) ?? clef;
    else if (node.localName === 'clef' && node.parentElement?.localName !== 'staffDef' && closest(node, 'layer') && doc.staffOf(node) === staffN) {
      clef = node.getAttribute('shape') ?? clef;
    }
    node = walker.nextNode() as Element | null;
  }
  return clef;
}

/** Clef changes in a layer before its first note or rest, or after its last. */
function edgeClefs(layer: Element, end: 'start' | 'end'): Element[] {
  const all = Array.from(layer.getElementsByTagName('*')).filter((x) => x.localName === 'clef' || EVENTS.has(x.localName));
  const list = end === 'start' ? all : all.reverse();
  const out: Element[] = [];
  for (const x of list) {
    if (x.localName !== 'clef') break;
    out.push(x);
  }
  return out;
}

/** Clef of a staff from this measure on: removes the clef changes standing where it starts, adds one if needed. */
export function setClef(doc: MeiDoc, measure: Element, staffN: number, shape: string): string {
  const want = CLEFS[shape.toUpperCase()];
  if (!want) throw new Error('clef: G (treble), F (bass) or C');
  const all = doc.measures();
  const i = all.indexOf(measure);
  // Changes in definitions between the previous measure and this one.
  for (const def of before(measure).filter((e) => e.localName === 'scoreDef' || e.localName === 'staffDef')) {
    const sds = def.localName === 'staffDef' ? [def] : doc.all('staffDef', def);
    for (const sd of sds) {
      if (Number(sd.getAttribute('n') ?? 0) !== staffN) continue;
      for (const a of ['clef.shape', 'clef.line', 'clef.dis', 'clef.dis.place']) sd.removeAttribute(a);
      for (const c of Array.from(sd.children)) if (c.localName === 'clef') sd.removeChild(c);
      const bare = Array.from(sd.attributes).every((a) => a.name === 'n' || a.name === 'xml:id' || a.localName === 'id');
      if (bare && !sd.children.length && def.localName === 'scoreDef') sd.parentNode?.removeChild(sd);
    }
    if (def.localName === 'scoreDef') {
      for (const g of doc.all('staffGrp', def)) if (!g.children.length) g.parentNode?.removeChild(g);
      if (isEmptyDef(def)) def.parentNode?.removeChild(def);
    }
  }
  // Changes at the end of the previous measure and the start of this one.
  const prev = i > 0 ? all[i - 1] : null;
  const prevStaff = prev && staffEl(prev, staffN);
  if (prevStaff) for (const ly of Array.from(prevStaff.children).filter((c) => c.localName === 'layer')) for (const c of edgeClefs(ly, 'end')) c.parentNode?.removeChild(c);
  const staff = staffEl(measure, staffN);
  if (!staff) throw new Error(`no staff ${staffN} in this measure`);
  const layers = Array.from(staff.children).filter((c) => c.localName === 'layer');
  for (const ly of layers) for (const c of edgeClefs(ly, 'start')) c.parentNode?.removeChild(c);
  doc.reindex();
  if (clefAt(doc, measure, staffN) !== want.shape) {
    const layer = layers[0];
    if (!layer) throw new Error('this staff has no voice');
    layer.insertBefore(doc.create('clef', { shape: want.shape, line: want.line }), layer.firstChild);
  }
  doc.reindex();
  return `${want.shape}${want.line}`;
}

// ---- measures ------------------------------------------------------------------

/** A new empty measure (whole-bar rests) after or before this one; later numbers move up by one. */
export function insertMeasure(doc: MeiDoc, measure: Element, where: 'after' | 'before'): Element {
  const all = doc.measures();
  const nums = all.map((m) => m.getAttribute('n') ?? '');
  const sequential = nums.every((n, k) => k === 0 || (/^\d+$/.test(n) && Number(n) === Number(nums[k - 1]) + 1));
  const m = doc.create('measure');
  for (let s = 1; s <= doc.staffCount(); s++) {
    const st = doc.create('staff', { n: s });
    const old = staffEl(measure, s);
    const ly = doc.create('layer', { n: Array.from(old?.children ?? []).find((c) => c.localName === 'layer')?.getAttribute('n') ?? '1' });
    ly.appendChild(doc.create('mRest'));
    st.appendChild(ly);
    m.appendChild(st);
  }
  const at = all.indexOf(measure) + (where === 'after' ? 1 : 0);
  if (where === 'after') {
    measure.parentNode!.insertBefore(m, measure.nextSibling);
    // The final barline moves to the new last measure.
    if (measure.getAttribute('right') === 'end' && at === all.length) {
      measure.removeAttribute('right');
      m.setAttribute('right', 'end');
    }
  } else measure.parentNode!.insertBefore(m, measure);
  if (sequential && nums.length && /^\d+$/.test(nums[0])) {
    const start = Number(nums[0]);
    doc.measures().forEach((x, k) => x.setAttribute('n', String(start + k)));
  } else m.setAttribute('n', `${nums[Math.max(0, at - 1)] || '0'}a`);
  doc.reindex();
  return m;
}

// ---- fingering ------------------------------------------------------------------

/**
 * Printed fingering for one staff of a measure: one token per note or chord
 * of that staff in order (rests left out, tied-over notes counted), "_" for
 * none, e.g. "1 _ 3 5". Fingering already there for that staff goes first, so
 * writing a measure again replaces it. Stored as Verovio imports MusicXML
 * fingering (<fing>), above the right hand and below the left.
 */
export function setFingering(doc: MeiDoc, measure: Element, staffN: number, text: string): number {
  const staff = staffEl(measure, staffN);
  const events: Element[] = [];
  for (const ly of Array.from(staff?.children ?? []).filter((c) => c.localName === 'layer')) {
    for (const x of Array.from(ly.getElementsByTagName('*'))) {
      if (x.localName !== 'note' || x.getAttribute('grace')) continue;
      const ev = doc.eventOf(x);
      if (ev.getAttribute('grace') || events.includes(ev)) continue;
      events.push(ev);
    }
  }
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== events.length) {
    throw new Error(`m${measure.getAttribute('n')} staff ${staffN} has ${events.length} notes or chords, the text gives ${tokens.length} fingers ("_" for a note without one)`);
  }
  const ids = new Set(events.flatMap((e) => [idOf(e), ...(e.localName === 'chord' ? doc.chordNotes(e).map(idOf) : [])]));
  for (const f of Array.from(measure.children).filter((c) => c.localName === 'fing')) {
    const start = (f.getAttribute('startid') ?? '').replace(/^#/, '');
    if (ids.has(start) || Number(f.getAttribute('staff') ?? 0) === staffN) measure.removeChild(f);
  }
  let made = 0;
  tokens.forEach((t, k) => {
    if (t === '_') return;
    const f = doc.create('fing', { staff: staffN, startid: `#${idOf(events[k])}`, place: staffN === 1 ? 'above' : 'below' });
    f.textContent = t;
    measure.appendChild(f);
    made++;
  });
  doc.reindex();
  return made;
}

// ---- slurs, articulations, barlines ---------------------------------------------

/** The note or chord an id stands for (a note in a chord means the chord). */
function eventFor(doc: MeiDoc, id: string, what: string): Element {
  const el = doc.el(id.replace(/^#/, ''));
  if (!el || !['note', 'chord'].includes(el.localName)) throw new Error(`${what}: ${id} is not a note or chord`);
  return doc.eventOf(el);
}

/** Position of an event in the score, for checking that a slur runs forwards. */
function eventOrder(doc: MeiDoc, ev: Element): [number, number] {
  const m = doc.measureOf(ev)!;
  const mi = doc.measures().indexOf(m);
  const layer = closest(ev, 'layer');
  const events = layer ? Array.from(layer.getElementsByTagName('*')).filter((x) => EVENTS.has(x.localName)) : [];
  let q = 0;
  for (const x of events) {
    if (x === ev) break;
    if (x.parentElement?.localName === 'chord' || x.getAttribute('grace')) continue;
    const dur = x.getAttribute('dur');
    if (dur && DURS.has(dur)) q += quarters(dur, Number(x.getAttribute('dots') ?? 0));
  }
  return [mi, q];
}

/**
 * A slur (phrase arc) from one note or chord to a later one, also across
 * barlines; or, with on = false, take away the slur that starts at `fromId`.
 */
export function setSlur(doc: MeiDoc, fromId: string, toId: string | undefined, on = true): string {
  const from = eventFor(doc, fromId, 'slur');
  const startRefs = new Set([idOf(from), ...(from.localName === 'chord' ? doc.chordNotes(from).map(idOf) : [])].map((x) => `#${x}`));
  const existing = doc.all('slur').filter((sl) => startRefs.has(sl.getAttribute('startid') ?? ''));
  if (!on) {
    if (!existing.length) throw new Error(`slur: no slur starts at ${fromId}`);
    for (const sl of existing) sl.parentNode?.removeChild(sl);
    doc.reindex();
    return `removed ${existing.length} slur${existing.length > 1 ? 's' : ''}`;
  }
  if (!toId) throw new Error('slur: needs to (the id of the last note under the slur)');
  const to = eventFor(doc, toId, 'slur');
  if (to === from) throw new Error('slur: from and to are the same note');
  const [m1, q1] = eventOrder(doc, from);
  const [m2, q2] = eventOrder(doc, to);
  if (m2 < m1 || (m2 === m1 && q2 <= q1)) throw new Error('slur: "to" must come after the first note');
  const staff = doc.staffOf(from);
  if (doc.staffOf(to) !== staff) throw new Error('slur: both notes must be on the same staff');
  for (const sl of existing) if (sl.getAttribute('endid') === `#${idOf(to)}`) sl.parentNode?.removeChild(sl);
  const slur = doc.create('slur', { staff, startid: `#${idOf(from)}`, endid: `#${idOf(to)}` });
  doc.measureOf(from)!.appendChild(slur);
  doc.reindex();
  return idOf(slur);
}

const ARTICS: Record<string, string> = {
  stacc: 'stacc', staccato: 'stacc', '.': 'stacc',
  ten: 'ten', tenuto: 'ten', '-': 'ten',
  acc: 'acc', accent: 'acc', '>': 'acc',
  marc: 'marc', marcato: 'marc', '^': 'marc',
  stacciss: 'stacciss', staccatissimo: 'stacciss',
};

/** Articulations written on a note or chord (`<artic>` children and @artic). */
export function articsOf(ev: Element): string[] {
  const own = (ev.getAttribute('artic') ?? '').split(/\s+/).filter(Boolean);
  const kids = Array.from(ev.children)
    .filter((c) => c.localName === 'artic')
    .flatMap((c) => (c.getAttribute('artic') ?? '').split(/\s+/).filter(Boolean));
  return [...own, ...kids];
}

/** Put an articulation (staccato, tenuto, accent, marcato) on a note or chord, or take it off. */
export function setArtic(doc: MeiDoc, id: string, kind: string, on = true): string {
  const ev = eventFor(doc, id, 'artic');
  const artic = ARTICS[kind.trim().toLowerCase()];
  if (!artic) throw new Error('artic: kind must be stacc, ten, acc, marc or stacciss');
  const own = (ev.getAttribute('artic') ?? '').split(/\s+/).filter((a) => a && a !== artic);
  if (own.length) ev.setAttribute('artic', own.join(' '));
  else ev.removeAttribute('artic');
  for (const c of Array.from(ev.children)) if (c.localName === 'artic' && c.getAttribute('artic') === artic) ev.removeChild(c);
  if (on) {
    // Verovio wants <artic> before the notes of a chord.
    const el = doc.create('artic', { artic });
    ev.insertBefore(el, ev.firstChild);
  }
  doc.reindex();
  return artic;
}

const BARLINES: Record<string, string | null> = { double: 'dbl', dbl: 'dbl', end: 'end', final: 'end', single: null, normal: null, dashed: 'dashed', dotted: 'dotted' };

/** The barline at the end of a measure: double, end (final), dashed, or a plain single one. */
export function setBarline(measure: Element, kind: string): string {
  const k = kind.trim().toLowerCase();
  if (!(k in BARLINES)) throw new Error('barline: kind must be double, end, single, dashed or dotted');
  const cur = measure.getAttribute('right') ?? '';
  if (/rpt/.test(cur)) throw new Error(`m${measure.getAttribute('n')} ends with a repeat sign; change it with repeat`);
  const val = BARLINES[k];
  if (val) measure.setAttribute('right', val);
  else measure.removeAttribute('right');
  return val ?? 'single';
}

// ---- endings --------------------------------------------------------------------

/** Put an element's children where it stands, and drop it. */
function unwrap(el: Element) {
  while (el.firstChild) el.parentNode!.insertBefore(el.firstChild, el);
  el.parentNode!.removeChild(el);
}

/**
 * 1./2. endings: measures `first`…`last` become one ending numbered `n`
 * ("1", "2", "1,2"). Endings already on any of those measures are taken
 * apart first, so a wrong one can be replaced; with `n` empty that is all.
 * Measures sit in nested sections after import; they are laid out flat in
 * the score's section so the ending can hold the run (the view rebuilds its
 * own sections for playing anyway, see withExpansion).
 */
export function setEnding(doc: MeiDoc, first: Element, last: Element, n: string): string {
  const ms = doc.measures();
  const a = ms.indexOf(first);
  const b = ms.indexOf(last);
  if (a < 0 || b < a) throw new Error('the last measure of an ending cannot come before its first');
  const span = ms.slice(a, b + 1);
  for (const e of new Set(span.map((m) => closest(m, 'ending')).filter((e): e is Element => !!e))) unwrap(e);
  const label = (n.match(/\d+/g) ?? []).join(',');
  if (label) {
    const score = doc.all('score')[0];
    const top = score && Array.from(score.children).find((c) => c.localName === 'section');
    if (!top) throw new Error('this score has no section to put an ending in');
    for (const s of doc.all('section', top)) if (s !== top && !closest(s, 'ending')) unwrap(s);
    if (span.some((m) => m.parentElement !== top)) throw new Error('these measures run into another ending');
    // A first ending closes with a hook; a later one usually stays open.
    const ending = doc.create('ending', { n: label, lendsym: label.split(',').includes('1') ? 'angledown' : 'none' });
    top.insertBefore(ending, first);
    for (let x: Element | null = first; x; ) {
      const next: Element | null = x === last ? null : x.nextElementSibling;
      ending.appendChild(x);
      x = next;
    }
  }
  doc.reindex();
  return label ? `${label}.` : 'none';
}

// ---- metcon --------------------------------------------------------------------

function layerQuarters(layer: Element): number | null {
  let total = 0;
  let whole = false;
  const walk = (parent: Element, scale: number) => {
    for (const el of Array.from(parent.children)) {
      if (el.localName === 'tuplet') {
        const num = Number(el.getAttribute('num') ?? 3);
        const base = Number(el.getAttribute('numbase') ?? 2);
        walk(el, num && base ? (scale * base) / num : scale);
      } else if (['beam', 'graceGrp', 'fTrem', 'bTrem'].includes(el.localName)) walk(el, scale);
      else if (el.localName === 'mRest' || el.localName === 'mSpace') whole = true;
      else if (['note', 'chord', 'rest', 'space'].includes(el.localName) && !el.getAttribute('grace')) {
        const d = Number(el.getAttribute('dur'));
        if (d) total += quarters(String(d), Number(el.getAttribute('dots') ?? 0)) * scale;
      }
    }
  };
  walk(layer, 1);
  return whole ? null : total;
}

/**
 * Verovio marks bars whose notes do not fill the meter metcon="false" (read
 * as pickups). Once a fix makes every voice fill the bar, the mark goes.
 */
export function settleMetcon(doc: MeiDoc, measures: Element[] = doc.measures()) {
  for (const m of measures) {
    if (m.getAttribute('metcon') !== 'false') continue;
    const meter = doc.meterAt(m);
    const want = (meter.count * 4) / meter.unit;
    const layers = doc.all('layer', m);
    const ok = layers.every((ly) => {
      const q = layerQuarters(ly);
      return q === null || Math.abs(q - want) < 1e-6;
    });
    if (ok) m.removeAttribute('metcon');
  }
}
