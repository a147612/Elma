import { closest, idOf, MEI_NS, MeiDoc, setId } from './mei';
import { jumpOf } from './unfold';

// 剪輯版: a new score made of some of a score's measures, in a new order —
// a TV-size cut, only the chorus, a shorter practice version. The result
// plays straight through: repeats, 1./2. endings and D.S./Coda marks are
// dropped (the measures are listed in the order they are played instead),
// and key, meter and clef stay right where the cut jumps.

/** What is in force at a point of the score. */
type State = { key: string; meter: string; clefs: Map<string, string>; tempo: Element | null };

export type CutOptions = {
  /** Lyric verses to keep, in this order; they become verse 1, 2… Default: all. */
  verses?: number[] | null;
};

export type CutResult = { mei: string; measures: number; beats: number };

/**
 * "1-53, 108-118" → 0-based indexes into the score's measures. `labels` are
 * the measure numbers as shown (`n`), in document order. A number that occurs
 * twice (some recognised scores restart numbering) is looked for after the
 * previous one first.
 */
export function parseMeasureRanges(spec: string, labels: string[]): number[] {
  const parts = spec
    .replace(/\s*([-–~〜])\s*/g, '$1')
    .split(/[,，、;\s]+/)
    .filter(Boolean);
  if (!parts.length) throw new Error('measures is empty: give ranges like "1-53, 108-118"');
  const find = (label: string, from: number) => {
    let i = labels.indexOf(label, from);
    if (i < 0) i = labels.indexOf(label);
    if (i < 0) throw new Error(`No measure ${label} (measures run ${labels[0]}–${labels[labels.length - 1]})`);
    return i;
  };
  const out: number[] = [];
  let at = 0;
  for (const p of parts) {
    const m = /^([^-–~〜]+)(?:[-–~〜]([^-–~〜]+))?$/.exec(p);
    if (!m) throw new Error(`Cannot read "${p}": use ranges like 1-53`);
    const a = find(m[1], at);
    const b = m[2] === undefined ? a : find(m[2], a);
    if (b < a) throw new Error(`Range ${p} runs backwards`);
    for (let i = a; i <= b; i++) out.push(i);
    at = b + 1;
  }
  if (out.length > 2000) throw new Error('That is more than 2000 measures');
  return out;
}

function clefOf(el: Element): string | null {
  const shape = el.getAttribute('shape') ?? el.getAttribute('clef.shape');
  if (!shape) return null;
  return `${shape}${el.getAttribute('line') ?? el.getAttribute('clef.line') ?? ''}${el.getAttribute('dis') ?? el.getAttribute('clef.dis') ?? ''}${el.getAttribute('dis.place') ?? el.getAttribute('clef.dis.place') ?? ''}`;
}

const kids = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.localName === tag);

/** Read a scoreDef (top or mid-score) into the running state. */
function readDef(def: Element, st: State) {
  const key = def.getAttribute('key.sig') ?? kids(def, 'keySig')[0]?.getAttribute('sig');
  if (key) st.key = key;
  const count = def.getAttribute('meter.count') ?? kids(def, 'meterSig')[0]?.getAttribute('count');
  const unit = def.getAttribute('meter.unit') ?? kids(def, 'meterSig')[0]?.getAttribute('unit');
  if (count && unit) st.meter = `${count}/${unit}`;
  for (const sd of Array.from(def.getElementsByTagNameNS(MEI_NS, 'staffDef'))) {
    const n = sd.getAttribute('n') ?? '1';
    const c = clefOf(sd) ?? (kids(sd, 'clef')[0] ? clefOf(kids(sd, 'clef')[0]) : null);
    if (c) st.clefs.set(n, c);
    const k = sd.getAttribute('key.sig') ?? kids(sd, 'keySig')[0]?.getAttribute('sig');
    if (k) st.key = k;
    const mc = sd.getAttribute('meter.count') ?? kids(sd, 'meterSig')[0]?.getAttribute('count');
    const mu = sd.getAttribute('meter.unit') ?? kids(sd, 'meterSig')[0]?.getAttribute('unit');
    if (mc && mu) st.meter = `${mc}/${mu}`;
  }
}

const copyState = (s: State): State => ({ key: s.key, meter: s.meter, clefs: new Map(s.clefs), tempo: s.tempo });

const bpmOf = (t: Element | null) => (t ? Number(t.getAttribute('midi.bpm') ?? t.getAttribute('mm') ?? 0) || null : null);

/** What a measure changes for the ones after it: clefs written in its layers, its last tempo. */
function leave(m: Element, st: State) {
  for (const c of Array.from(m.getElementsByTagNameNS(MEI_NS, 'clef'))) {
    if (!closest(c, 'layer')) continue;
    const staff = closest(c, 'staff')?.getAttribute('n') ?? '1';
    const v = clefOf(c);
    if (v) st.clefs.set(staff, v);
  }
  const tempos = kids(m, 'tempo').filter((t) => bpmOf(t));
  if (tempos.length) st.tempo = tempos[tempos.length - 1];
}

/** Key, meter, clefs and tempo in force at the start of every measure, in document order. */
function startStates(doc: MeiDoc): State[] {
  const st: State = { key: '0', meter: '4/4', clefs: new Map(), tempo: null };
  const out: State[] = [];
  const all = doc.doc.getElementsByTagName('*');
  let measure: Element | null = null;
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === 'measure') {
      if (measure) leave(measure, st);
      measure = el;
      out.push(copyState(st));
    } else if (el.localName === 'scoreDef' && !closest(el, 'measure')) {
      if (measure) {
        leave(measure, st);
        measure = null;
      }
      readDef(el, st);
    }
  }
  return out;
}

/** Point the score's first scoreDef at a state (when the cut starts mid-score). */
function setDef(def: Element, st: State) {
  const base: State = { key: '0', meter: '', clefs: new Map(), tempo: null };
  readDef(def, base);
  if (base.key !== st.key) setKey(def, st.key);
  if (base.meter && base.meter !== st.meter) setMeter(def, st.meter);
  setClefs(def, st, base);
}

function setKey(def: Element, key: string) {
  const keySigs = Array.from(def.getElementsByTagNameNS(MEI_NS, 'keySig'));
  if (keySigs.length) keySigs.forEach((k) => k.setAttribute('sig', key));
  else def.setAttribute('key.sig', key);
  for (const el of [def, ...Array.from(def.getElementsByTagNameNS(MEI_NS, 'staffDef'))]) if (el.hasAttribute('key.sig')) el.setAttribute('key.sig', key);
}

function setMeter(def: Element, meter: string) {
  const [count, unit] = meter.split('/');
  const meters = Array.from(def.getElementsByTagNameNS(MEI_NS, 'meterSig'));
  if (meters.length)
    meters.forEach((m) => {
      m.setAttribute('count', count);
      m.setAttribute('unit', unit);
    });
  else {
    def.setAttribute('meter.count', count);
    def.setAttribute('meter.unit', unit);
  }
}

function setClefs(def: Element, st: State, base: State) {
  for (const sd of Array.from(def.getElementsByTagNameNS(MEI_NS, 'staffDef'))) {
    const n = sd.getAttribute('n') ?? '1';
    const want = st.clefs.get(n);
    if (!want || base.clefs.get(n) === want) continue;
    const m = /^([A-Z]+)(\d?)(\d*)(above|below)?$/.exec(want);
    if (!m) continue;
    const target = kids(sd, 'clef')[0] ?? null;
    const [, shape, line, dis, place] = m;
    if (target) {
      target.setAttribute('shape', shape);
      if (line) target.setAttribute('line', line);
      for (const [a, v] of [['dis', dis], ['dis.place', place]] as const) v ? target.setAttribute(a, v) : target.removeAttribute(a);
    } else {
      sd.setAttribute('clef.shape', shape);
      if (line) sd.setAttribute('clef.line', line);
    }
  }
}

function clefElement(doc: MeiDoc, v: string): Element | null {
  const m = /^([A-Z]+)(\d?)(\d*)(above|below)?$/.exec(v);
  if (!m) return null;
  const c = doc.create('clef', { shape: m[1] });
  if (m[2]) c.setAttribute('line', m[2]);
  if (m[3]) c.setAttribute('dis', m[3]);
  if (m[4]) c.setAttribute('dis.place', m[4]);
  return c;
}

const REF_ATTRS = ['startid', 'endid', 'plist'];

/**
 * A new MEI with `order` (0-based measure indexes, in play order) as its only
 * measures, numbered from 1. A measure listed twice gets new ids the second
 * time. Ties, slurs and hairpins that would run into a measure that is no
 * longer next are dropped.
 */
export function cutMusic(source: MeiDoc, order: number[], opts: CutOptions = {}): CutResult {
  if (!order.length) throw new Error('No measures to keep');
  const doc = source.clone();
  const measures = doc.measures();
  for (const i of order) if (i < 0 || i >= measures.length) throw new Error(`No measure #${i + 1}`);
  const starts = startStates(doc);
  const score = doc.all('score')[0];
  const mainDef = score && Array.from(score.children).find((c) => c.localName === 'scoreDef');
  if (!score || !mainDef) throw new Error('This score has no <score> to cut');

  // Every id in each measure, so references can be followed per copy.
  const idsOf = measures.map((m) => [idOf(m), ...Array.from(m.getElementsByTagName('*')).map(idOf)].filter(Boolean));
  const allIds = new Set<string>();
  for (const ids of idsOf) for (const id of ids) allIds.add(id);
  const homeOf = new Map<string, number>();
  idsOf.forEach((ids, i) => ids.forEach((id) => homeOf.set(id, i)));

  const seen = new Map<number, number>();
  const maps: Map<string, string>[] = [];
  const clones: Element[] = order.map((i) => {
    const copy = (seen.get(i) ?? 0) + 1;
    seen.set(i, copy);
    const map = new Map<string, string>();
    for (const id of idsOf[i]) {
      if (copy === 1) map.set(id, id);
      else {
        let nid = `${id}-${copy}`;
        while (allIds.has(nid)) nid += 'x';
        allIds.add(nid);
        map.set(id, nid);
      }
    }
    maps.push(map);
    const el = measures[i].cloneNode(true) as Element;
    if (copy > 1) for (const node of [el, ...Array.from(el.getElementsByTagName('*'))]) {
      const id = idOf(node);
      if (id) setId(node, map.get(id) ?? id);
    }
    return el;
  });

  // Runs of measures that still follow each other as written.
  const joined = (k: number) => k + 1 < order.length && order[k + 1] === order[k] + 1;
  const runAfter = (k: number) => {
    let n = 0;
    while (joined(k + n)) n++;
    return n;
  };
  const resolve = (k: number, id: string): string | null => {
    const home = homeOf.get(id);
    if (home === undefined) return null;
    if (order[k] === home) return maps[k].get(id) ?? null;
    for (let j = k; joined(j); j++) if (order[j + 1] === home) return maps[j + 1].get(id) ?? null;
    for (let j = k - 1; j >= 0 && order[j + 1] === order[j] + 1; j--) if (order[j] === home) return maps[j].get(id) ?? null;
    return null;
  };

  const keep = opts.verses?.length ? opts.verses : null;
  let beats = 0;
  clones.forEach((m, k) => {
    // Straight through: no repeats or jumps.
    for (const side of ['left', 'right']) {
      const v = m.getAttribute(side);
      if (v && /^rpt/.test(v)) m.removeAttribute(side);
      if (v === 'end' && k < clones.length - 1) m.removeAttribute(side);
    }
    for (const c of Array.from(m.children)) {
      if (c.localName === 'staff' || c.localName === 'sb' || c.localName === 'pb') {
        if (c.localName !== 'staff') m.removeChild(c);
        continue;
      }
      if (jumpOf(c)) {
        m.removeChild(c);
        continue;
      }
      // References out of the measure: keep them only where the music still continues.
      let ok = true;
      for (const a of REF_ATTRS) {
        const v = c.getAttribute(a);
        if (!v) continue;
        const ids = v.split(/\s+/).filter(Boolean);
        const mapped = ids.map((r) => resolve(k, r.replace(/^#/, '')));
        if (mapped.some((x) => !x)) ok = false;
        else c.setAttribute(a, mapped.map((x) => `#${x}`).join(' '));
      }
      const t2 = c.getAttribute('tstamp2');
      const span = t2 ? /^(\d+)m\+(.+)$/.exec(t2) : null;
      if (span && Number(span[1]) > runAfter(k)) {
        const room = runAfter(k);
        const meter = starts[order[k + room]].meter.split('/');
        c.setAttribute('tstamp2', `${room}m+${Number(meter[0]) + 1}`);
      }
      if (!ok) m.removeChild(c);
    }
    // Ties written as note attributes at a cut.
    for (const n of Array.from(m.getElementsByTagNameNS(MEI_NS, 'note'))) {
      const t = n.getAttribute('tie');
      if (!t) continue;
      let v = t;
      if (!joined(k)) v = v === 'i' ? '' : v === 'm' ? 't' : v;
      if (!(k > 0 && order[k] === order[k - 1] + 1)) v = v === 't' ? '' : v === 'm' ? 'i' : v;
      if (v) n.setAttribute('tie', v);
      else n.removeAttribute('tie');
    }
    // A clef change written at the very end of a measure belongs to the next one.
    if (!joined(k))
      for (const layer of Array.from(m.getElementsByTagNameNS(MEI_NS, 'layer'))) {
        const last = layer.lastElementChild;
        if (last?.localName === 'clef') layer.removeChild(last);
      }
    if (keep)
      for (const v of Array.from(m.getElementsByTagNameNS(MEI_NS, 'verse'))) {
        if (v.getAttribute('type')) continue;
        const at = keep.indexOf(Number(v.getAttribute('n') ?? 1));
        if (at < 0) v.parentNode?.removeChild(v);
        else v.setAttribute('n', String(at + 1));
      }
    m.setAttribute('n', String(k + 1));
    const [count, unit] = starts[order[k]].meter.split('/').map(Number);
    beats += (count || 4) * (4 / (unit || 4));
  });
  clones[clones.length - 1].setAttribute('right', 'end');

  // One plain section; key, meter and clefs written again wherever the cut changes them.
  const first = starts[order[0]];
  setDef(mainDef, first);
  const section = doc.create('section');
  const top = Array.from(score.children).find((c) => c.localName === 'section');
  if (top && idOf(top)) setId(section, idOf(top));
  for (const c of Array.from(score.children)) if (c !== mainDef) score.removeChild(c);
  score.appendChild(section);
  const run = copyState(first);
  let bpm: number | null = null;
  clones.forEach((m, k) => {
    const want = starts[order[k]];
    // Starting somewhere new: bring the tempo along, so a chorus alone is not played at 120.
    const fresh = k === 0 || order[k] !== order[k - 1] + 1;
    if (fresh && want.tempo && bpmOf(want.tempo) !== bpm && !kids(m, 'tempo').some((t) => bpmOf(t))) {
      const t = want.tempo.cloneNode(true) as Element;
      for (const node of [t, ...Array.from(t.getElementsByTagName('*'))]) if (idOf(node)) setId(node, doc.newId('t'));
      for (const a of ['startid', 'tstamp2', 'endid']) t.removeAttribute(a);
      t.setAttribute('tstamp', '1');
      m.appendChild(t);
    }
    if (k > 0 && (want.key !== run.key || want.meter !== run.meter)) {
      const def = doc.create('scoreDef');
      if (want.key !== run.key) def.appendChild(doc.create('keySig', { sig: want.key }));
      if (want.meter !== run.meter) {
        const [count, unit] = want.meter.split('/');
        def.appendChild(doc.create('meterSig', { count, unit }));
      }
      section.appendChild(def);
      run.key = want.key;
      run.meter = want.meter;
    }
    for (const [staffN, clef] of want.clefs) {
      if (run.clefs.get(staffN) === clef) continue;
      const staff = kids(m, 'staff').find((s) => (s.getAttribute('n') ?? '1') === staffN);
      const layer = staff && kids(staff, 'layer')[0];
      const el = layer && clefElement(doc, clef);
      if (layer && el) layer.insertBefore(el, layer.firstChild);
    }
    section.appendChild(m);
    run.clefs = new Map(want.clefs);
    run.tempo = null;
    leave(m, run);
    if (run.tempo) bpm = bpmOf(run.tempo);
  });
  return { mei: doc.toString(), measures: clones.length, beats };
}
