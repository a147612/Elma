// MEI document helpers.
//
// A playable score is stored as MEI (the format Verovio uses inside). Every
// element keeps a stable xml:id, so a tap on the engraved SVG finds the same
// element here, and edits are small DOM changes inside one measure.

export const MEI_NS = 'http://www.music-encoding.org/ns/mei';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export const HIDDEN = 'elma-hidden';
export const NAME_TYPE = 'elma-name';

const STEPS = ['c', 'd', 'e', 'f', 'g', 'a', 'b'] as const;
export type PName = (typeof STEPS)[number];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER: PName[] = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];
const FLAT_ORDER: PName[] = ['b', 'e', 'a', 'd', 'g', 'c', 'f'];

const ACCID_ALTER: Record<string, number> = { s: 1, f: -1, n: 0, x: 2, ss: 2, ff: -2, su: 1, fd: -1, ns: 1, nf: -1 };

export function idOf(el: Element): string {
  return el.getAttributeNS(XML_NS, 'id') ?? el.getAttribute('xml:id') ?? '';
}

export function setId(el: Element, id: string) {
  el.setAttributeNS(XML_NS, 'xml:id', id);
}

export function typeTokens(el: Element): string[] {
  return (el.getAttribute('type') ?? '').split(/\s+/).filter(Boolean);
}

export function hasType(el: Element, t: string): boolean {
  return typeTokens(el).includes(t);
}

export function setType(el: Element, t: string, on: boolean) {
  const tokens = typeTokens(el).filter((x) => x !== t);
  if (on) tokens.push(t);
  if (tokens.length) el.setAttribute('type', tokens.join(' '));
  else el.removeAttribute('type');
}

/** "3f" → -3, "2s" → 2, "0" → 0. */
export function parseKeySig(sig: string | null | undefined): number {
  if (!sig) return 0;
  const m = /^(\d)([sf])?$/.exec(sig.trim());
  if (!m) return 0;
  const n = Number(m[1]);
  return m[2] === 'f' ? -n : n;
}

export function keySigString(fifths: number): string {
  if (fifths === 0) return '0';
  return `${Math.abs(fifths)}${fifths > 0 ? 's' : 'f'}`;
}

/** Alteration the key signature gives a pitch name: +1, −1 or 0. */
export function keyAlter(fifths: number, pname: string): number {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(pname as PName) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, -fifths).includes(pname as PName) ? -1 : 0;
  return 0;
}

export function stepIndex(pname: string): number {
  return STEPS.indexOf(pname.toLowerCase() as PName);
}

export function midiOf(pname: string, oct: number, alter: number): number {
  return (oct + 1) * 12 + NATURAL[stepIndex(pname)] + alter;
}

function accidAlter(v: string | null | undefined): number | null {
  if (!v) return null;
  return ACCID_ALTER[v] ?? null;
}

function alterAccid(alter: number): string {
  return alter === 1 ? 's' : alter === -1 ? 'f' : alter === 2 ? 'x' : alter === -2 ? 'ff' : 'n';
}

const CONTROL_TAGS = new Set(['dynam', 'hairpin', 'dir', 'tempo', 'fermata', 'pedal', 'tie', 'slur', 'trill', 'mordent', 'turn', 'arpeg', 'fing', 'octave', 'breath', 'harm', 'phrase', 'reh', 'gliss', 'bend', 'lv', 'repeatMark']);

export type Meter = { count: number; unit: number };

/** A parsed MEI file with an id index and the edits エルマ needs. */
export class MeiDoc {
  readonly doc: XMLDocument;
  private index = new Map<string, Element>();
  private seq = 0;
  private stateCache: { keys: Map<Element, Map<number, number>>; meters: Map<Element, Meter> } | null = null;

  constructor(text: string) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('樂譜檔案壞掉了（MEI 解析失敗）');
    this.doc = doc;
    this.reindex();
  }

  reindex() {
    this.index.clear();
    const all = this.doc.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const id = idOf(all[i]);
      if (id) this.index.set(id, all[i]);
    }
    this.stateCache = null;
  }

  el(id: string | null | undefined): Element | null {
    if (!id) return null;
    const e = this.index.get(id.replace(/^#/, ''));
    return e && e.ownerDocument === this.doc && this.doc.documentElement.contains(e) ? e : null;
  }

  newId(prefix = 'e'): string {
    let id: string;
    do id = `${prefix}${Date.now().toString(36)}${(this.seq++).toString(36)}`;
    while (this.index.has(id));
    return id;
  }

  create(tag: string, attrs: Record<string, string | number> = {}): Element {
    const e = this.doc.createElementNS(MEI_NS, tag);
    const id = this.newId(tag.slice(0, 1));
    setId(e, id);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    this.index.set(id, e);
    return e;
  }

  register(root: Element) {
    const id = idOf(root);
    if (id) this.index.set(id, root);
    const all = root.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const cid = idOf(all[i]);
      if (cid) this.index.set(cid, all[i]);
    }
  }

  toString(): string {
    return new XMLSerializer().serializeToString(this.doc);
  }

  clone(): MeiDoc {
    return new MeiDoc(this.toString());
  }

  all(tag: string, root: Element | Document = this.doc): Element[] {
    return Array.from(root.getElementsByTagNameNS(MEI_NS, tag));
  }

  measures(): Element[] {
    return this.all('measure');
  }

  measureOf(el: Element): Element | null {
    return closest(el, 'measure');
  }

  staffOf(el: Element): number {
    const st = closest(el, 'staff');
    if (st) return Number(st.getAttribute('n') ?? 1);
    const a = el.getAttribute('staff');
    return a ? Number(a.split(/\s+/)[0]) : 1;
  }

  /** How many staves the score has (first scoreDef). */
  staffCount(): number {
    const defs = this.all('staffDef');
    const ns = new Set(defs.map((d) => d.getAttribute('n')));
    return Math.max(1, ns.size);
  }

  title(): string {
    const t = this.all('title')[0];
    return t?.textContent?.trim() ?? '';
  }

  composer(): string {
    const p = this.all('persName').find((e) => /compos/i.test(e.getAttribute('role') ?? ''));
    return p?.textContent?.trim() ?? '';
  }

  // ---- key and meter in force ----------------------------------------------------

  private state() {
    if (this.stateCache) return this.stateCache;
    const keys = new Map<Element, Map<number, number>>();
    const meters = new Map<Element, Meter>();
    const cur = new Map<number, number>(); // staff → fifths
    let all = 0;
    let meter: Meter = { count: 4, unit: 4 };
    const walker = this.doc.createTreeWalker(this.doc.documentElement, 1 /* SHOW_ELEMENT */);
    let node = walker.currentNode as Element | null;
    while (node) {
      const tag = node.localName;
      if (tag === 'measure') {
        const snap = new Map(cur);
        snap.set(0, all);
        keys.set(node, snap);
        meters.set(node, meter);
      } else if (tag === 'scoreDef' || tag === 'staffDef') {
        const staffN = tag === 'staffDef' ? Number(node.getAttribute('n') ?? 0) : 0;
        const sigAttr = node.getAttribute('key.sig');
        const ks = Array.from(node.children).find((c) => c.localName === 'keySig');
        const sig = sigAttr ?? ks?.getAttribute('sig') ?? null;
        if (sig !== null) {
          const f = parseKeySig(sig);
          if (staffN) cur.set(staffN, f);
          else {
            all = f;
            cur.clear();
          }
        }
        const count = node.getAttribute('meter.count');
        const unit = node.getAttribute('meter.unit');
        const ms = Array.from(node.children).find((c) => c.localName === 'meterSig');
        const c2 = count ?? ms?.getAttribute('count');
        const u2 = unit ?? ms?.getAttribute('unit');
        if (c2 && u2) meter = { count: Number(c2) || 4, unit: Number(u2) || 4 };
      }
      node = walker.nextNode() as Element | null;
    }
    this.stateCache = { keys, meters };
    return this.stateCache;
  }

  keyAt(el: Element): number {
    const m = this.measureOf(el);
    if (!m) return 0;
    const snap = this.state().keys.get(m);
    if (!snap) return 0;
    const staff = this.staffOf(el);
    return snap.get(staff) ?? snap.get(0) ?? 0;
  }

  meterAt(measure: Element): Meter {
    return this.state().meters.get(measure) ?? { count: 4, unit: 4 };
  }

  /** First key signature of the score. */
  firstKey(): { fifths: number; mode: 'major' | 'minor' } {
    const ks = this.all('keySig')[0];
    const sd = this.all('scoreDef')[0];
    const sig = ks?.getAttribute('sig') ?? sd?.getAttribute('key.sig') ?? '0';
    const mode = (ks?.getAttribute('mode') ?? sd?.getAttribute('key.mode')) === 'minor' ? 'minor' : 'major';
    return { fifths: parseKeySig(sig), mode };
  }

  firstMeter(): Meter | null {
    const m = this.measures()[0];
    return m ? this.meterAt(m) : null;
  }

  firstTempo(): number | null {
    const t = this.all('tempo').find((e) => e.getAttribute('midi.bpm') || e.getAttribute('mm'));
    if (!t) return null;
    const bpm = Number(t.getAttribute('midi.bpm') ?? t.getAttribute('mm'));
    return bpm > 0 ? Math.round(bpm) : null;
  }

  // ---- pitches -----------------------------------------------------------------

  writtenAccid(note: Element): string | null {
    const attr = note.getAttribute('accid');
    if (attr) return attr;
    const child = Array.from(note.children).find((c) => c.localName === 'accid');
    return child?.getAttribute('accid') ?? null;
  }

  gesturalAccid(note: Element): string | null {
    const attr = note.getAttribute('accid.ges');
    if (attr) return attr;
    const child = Array.from(note.children).find((c) => c.localName === 'accid');
    return child?.getAttribute('accid.ges') ?? null;
  }

  /** Sounding alteration: written or gestural accidental, else key and earlier accidentals in the bar. */
  alterOf(note: Element): number {
    const w = accidAlter(this.writtenAccid(note));
    if (w !== null) return w;
    const g = accidAlter(this.gesturalAccid(note));
    if (g !== null) return g;
    return this.impliedAlter(note);
  }

  /** What a plain note would sound like here: carried accidental in the bar, or the key. */
  impliedAlter(note: Element): number {
    const pname = note.getAttribute('pname') ?? 'c';
    const oct = note.getAttribute('oct');
    const layer = closest(note, 'layer');
    if (layer) {
      const notes = this.all('note', layer);
      const i = notes.indexOf(note);
      for (let j = i - 1; j >= 0; j--) {
        const n = notes[j];
        if (n.getAttribute('pname') === pname && n.getAttribute('oct') === oct) {
          const w = accidAlter(this.writtenAccid(n));
          if (w !== null) return w;
        }
      }
    }
    return keyAlter(this.keyAt(note), pname);
  }

  midi(note: Element): number {
    return midiOf(note.getAttribute('pname') ?? 'c', Number(note.getAttribute('oct') ?? 4), this.alterOf(note));
  }

  // ---- structure -----------------------------------------------------------------

  /** The note, or the chord it belongs to: the thing that has a duration. */
  eventOf(el: Element): Element {
    return el.parentElement?.localName === 'chord' ? el.parentElement : el;
  }

  chordNotes(chord: Element): Element[] {
    return Array.from(chord.children).filter((c) => c.localName === 'note');
  }

  isTieEnd(note: Element, tieEnds: Set<string>): boolean {
    const t = note.getAttribute('tie');
    return t === 'm' || t === 't' || tieEnds.has(idOf(note));
  }

  tieEnds(): Set<string> {
    const s = new Set<string>();
    for (const t of this.all('tie')) {
      const end = t.getAttribute('endid');
      if (end) s.add(end.replace(/^#/, ''));
    }
    return s;
  }

  /** Control events (dynamics, ties…) that point at an element. */
  referencing(id: string): Element[] {
    const ref = `#${id}`;
    const out: Element[] = [];
    for (const m of this.measures()) {
      for (const c of Array.from(m.children)) {
        if (!CONTROL_TAGS.has(c.localName)) continue;
        const refs = [c.getAttribute('startid'), c.getAttribute('endid'), ...(c.getAttribute('plist') ?? '').split(/\s+/)];
        if (refs.includes(ref)) out.push(c);
      }
    }
    return out;
  }
}

export function closest(el: Element | null, tag: string): Element | null {
  let e: Element | null = el;
  while (e && e.localName !== tag) e = e.parentElement;
  return e;
}

// ---- undo snapshots -------------------------------------------------------------

export type Snapshot = { id: string; xml: string }[];

export function snapshot(_doc: MeiDoc, measures: Element[]): Snapshot {
  const ser = new XMLSerializer();
  const seen = new Set<string>();
  const out: Snapshot = [];
  for (const m of measures) {
    const id = idOf(m);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, xml: ser.serializeToString(m) });
  }
  return out;
}

export function restore(doc: MeiDoc, snap: Snapshot) {
  for (const s of snap) {
    const cur = doc.el(s.id);
    if (!cur) continue;
    const frag = new DOMParser().parseFromString(s.xml, 'application/xml').documentElement;
    const node = doc.doc.importNode(frag, true) as Element;
    cur.parentNode!.replaceChild(node, cur);
  }
  doc.reindex();
}

export { accidAlter, alterAccid, STEPS };
