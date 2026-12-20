import { closest, hasType, HIDDEN, idOf, MeiDoc, NAME_TYPE, parseKeySig } from '../lib/music/mei';
import { articsOf } from '../lib/music/structure';
import { jumpOf, playOrder } from '../lib/music/unfold';

// The playable score as text Claude can read and point at: one block per
// measure, every note with its xml:id, so edits can name exactly what to
// change. Pitches are what sounds (key signature and accidentals applied).

const ALTER_SIGN: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };

export function pitchName(doc: MeiDoc, note: Element): string {
  const p = (note.getAttribute('pname') ?? 'c').toUpperCase();
  const oct = note.getAttribute('oct') ?? '4';
  const alter = doc.alterOf(note);
  return `${p}${ALTER_SIGN[alter] ?? ''}${oct}${doc.writtenAccid(note) ? '*' : ''}`;
}

/** "Eb5", "F#4", "C4", "Bbb3", "Fx4" → step, octave, alteration. */
export function parsePitch(text: string): { pname: string; oct: number; alter: number } {
  const t = text.trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/𝄪/g, 'x').replace(/𝄫/g, 'bb').replace(/♮/g, '');
  const m = /^([A-Ga-g])(##|#|x|bb|b)?(-?\d)$/.exec(t);
  if (!m) throw new Error(`Pitch "${text}" is not like C4, F#4, Eb5`);
  const acc = m[2] ?? '';
  const alter = acc === '#' ? 1 : acc === '##' || acc === 'x' ? 2 : acc === 'b' ? -1 : acc === 'bb' ? -2 : 0;
  return { pname: m[1].toLowerCase(), oct: Number(m[3]), alter };
}

function durText(el: Element, fallback?: Element | null): string {
  const d = el.getAttribute('dur') ?? fallback?.getAttribute('dur') ?? '?';
  const dots = Number(el.getAttribute('dots') ?? fallback?.getAttribute('dots') ?? 0);
  return d + '.'.repeat(dots);
}

/** Length in quarter notes. */
function quarters(el: Element, scale: number): number {
  if (el.getAttribute('grace')) return 0;
  const d = Number(el.getAttribute('dur'));
  if (!d) return 0;
  const dots = Number(el.getAttribute('dots') ?? 0);
  return (4 / d) * (2 - 1 / 2 ** dots) * scale;
}

function lyricText(doc: MeiDoc, host: Element): string {
  const parts: string[] = [];
  const verses = Array.from(host.children).filter((c) => c.localName === 'verse' && !hasType(c, NAME_TYPE));
  // A chord's lyrics may sit on its first note.
  if (host.localName === 'chord' && !verses.length) {
    for (const n of doc.chordNotes(host)) verses.push(...Array.from(n.children).filter((c) => c.localName === 'verse' && !hasType(c, NAME_TYPE)));
  }
  for (const v of verses) {
    const text = (v.textContent ?? '').replace(/​/g, '').trim();
    if (text) parts.push(`${v.getAttribute('n') ?? '1'}:${text}`);
  }
  return parts.length ? ` 「${parts.join(' ')}」` : '';
}

type Ctx = { doc: MeiDoc; tieStarts: Set<string> };

function noteText(c: Ctx, note: Element): string {
  const tie = c.tieStarts.has(idOf(note)) || ['i', 'm'].includes(note.getAttribute('tie') ?? '') ? '~' : '';
  return `${pitchName(c.doc, note)}${tie}${hasType(note, HIDDEN) ? '(hidden)' : ''}`;
}

/** "·ten", "·stacc·acc" for the articulations on a note or chord. */
function articText(el: Element): string {
  return articsOf(el).map((a) => `·${a}`).join('');
}

function eventText(c: Ctx, el: Element): string | null {
  const id = idOf(el);
  const grace = el.getAttribute('grace') ? 'grace ' : '';
  switch (el.localName) {
    case 'note':
      return `${grace}${noteText(c, el)}/${durText(el)}${articText(el)} (${id})${lyricText(c.doc, el)}`;
    case 'chord': {
      const notes = c.doc.chordNotes(el).sort((a, b) => c.doc.midi(a) - c.doc.midi(b));
      return `${grace}[${notes.map((n) => `${noteText(c, n)} (${idOf(n)})`).join(' ')}]/${durText(el)}${articText(el)} (${id})${lyricText(c.doc, el)}`;
    }
    case 'rest':
      return `r/${durText(el)} (${id})`;
    case 'mRest':
      return `R (whole bar, ${id})`;
    case 'space':
      return `space/${durText(el)}`;
    case 'mSpace':
      return 'space (whole bar)';
    case 'clef':
      return `[clef ${el.getAttribute('shape') ?? ''}${el.getAttribute('line') ?? ''}]`;
    case 'beatRpt':
    case 'mRpt':
      return `[repeat ${el.localName}]`;
    default:
      return null;
  }
}

const CONTAINERS = new Set(['beam', 'tuplet', 'graceGrp', 'fTrem', 'bTrem', 'beamSpan']);

/** Events of a layer in order, with their length in quarters. */
function layerEvents(c: Ctx, layer: Element): { parts: string[]; total: number; hasMRest: boolean } {
  const parts: string[] = [];
  let total = 0;
  let hasMRest = false;
  const walk = (parent: Element, scale: number) => {
    for (const el of Array.from(parent.children)) {
      if (CONTAINERS.has(el.localName)) {
        let s = scale;
        if (el.localName === 'tuplet') {
          const num = Number(el.getAttribute('num') ?? 3);
          const base = Number(el.getAttribute('numbase') ?? 2);
          if (num && base) s = (scale * base) / num;
          parts.push(`${num}:${base}{`);
          walk(el, s);
          parts.push('}');
        } else walk(el, s);
        continue;
      }
      const t = eventText(c, el);
      if (t) parts.push(t);
      if (el.localName === 'mRest' || el.localName === 'mSpace') hasMRest = true;
      else if (['note', 'chord', 'rest', 'space'].includes(el.localName)) total += quarters(el, scale);
    }
  };
  walk(layer, 1);
  return { parts, total, hasMRest };
}

function fmtQ(q: number): string {
  return Number.isInteger(q) ? String(q) : String(Math.round(q * 1000) / 1000);
}

/** Display numbers for measures: @n, or the position when missing. */
export function measureList(doc: MeiDoc): { el: Element; n: string; id: string }[] {
  return doc.measures().map((el, i) => ({ el, n: el.getAttribute('n') ?? String(i + 1), id: idOf(el) }));
}

export function findMeasure(doc: MeiDoc, ref: string | number): Element {
  const key = String(ref).trim();
  const byId = doc.el(key);
  if (byId?.localName === 'measure') return byId;
  const hit = measureList(doc).find((m) => m.n === key);
  if (!hit) throw new Error(`No measure ${key}`);
  return hit.el;
}

function staffLabel(n: number, count: number): string {
  if (count === 2) return n === 1 ? 'RH' : 'LH';
  if (count === 1) return 'S1';
  return `S${n}`;
}

function keyText(fifths: number): string {
  if (!fifths) return '0';
  return `${Math.abs(fifths)}${fifths > 0 ? '♯' : '♭'}`;
}

function controlText(c: Ctx, el: Element, events: Map<string, string>): string | null {
  const tag = el.localName;
  if (tag === 'tie') return null; // shown as ~ on the note
  const id = idOf(el);
  const text = (el.textContent ?? '').replace(/​/g, '').replace(/\s+/g, ' ').trim();
  const start = (el.getAttribute('startid') ?? '').replace(/^#/, '');
  const end = (el.getAttribute('endid') ?? '').replace(/^#/, '');
  const at = start ? `@${events.get(start) ?? start}` : el.getAttribute('tstamp') ? `@beat ${el.getAttribute('tstamp')}` : '';
  const staff = el.getAttribute('staff');
  const st = staff ? ` ${staffLabel(Number(staff.split(' ')[0]), c.doc.staffCount())}` : '';
  const jump = jumpOf(el);
  if (jump) return `jump ${jump}${text ? ` "${text}"` : ''} (${id})`;
  switch (tag) {
    case 'harm':
      return `chord "${text}" ${at} (${id})`;
    case 'slur':
    case 'phrase':
      return `${tag} ${start || '?'}→${end || el.getAttribute('tstamp2') || '?'} (${id})`;
    case 'hairpin':
      return `${el.getAttribute('form') === 'dim' ? 'dim. >' : 'cresc. <'}${st} ${at} (${id})`;
    case 'pedal':
      return `pedal ${el.getAttribute('dir') ?? 'down'} ${at} (${id})`;
    case 'tempo': {
      const bpm = el.getAttribute('midi.bpm') ?? el.getAttribute('mm');
      return `tempo "${text}"${bpm ? ` ♩=${bpm}` : ''} ${at} (${id})`;
    }
    case 'fing':
      return `fingering "${text}" ${at} (${id})`;
    default:
      return `${tag}${text ? ` "${text}"` : ''}${st} ${at} (${id})`.replace(/\s+\(/, ' (');
  }
}

/** Text for measures `from`…`to` (inclusive, by position in the list). */
export function measuresText(doc: MeiDoc, fromIdx: number, toIdx: number): string {
  const tieStarts = new Set<string>();
  for (const t of doc.all('tie')) {
    const s = (t.getAttribute('startid') ?? '').replace(/^#/, '');
    if (s) tieStarts.add(s);
  }
  const c: Ctx = { doc, tieStarts };
  const staves = doc.staffCount();
  const list = measureList(doc);
  const out: string[] = [];
  for (let i = fromIdx; i <= toIdx && i < list.length; i++) {
    const { el: m, n, id } = list[i];
    const meter = doc.meterAt(m);
    const want = (meter.count * 4) / meter.unit;
    const head: string[] = [`m${n} (${id})`, `${meter.count}/${meter.unit}`];
    const prev = list[i - 1]?.el;
    if (!prev || doc.meterAt(prev).count !== meter.count || doc.meterAt(prev).unit !== meter.unit) head.push('[meter]');
    // Key per staff (a staff read without its key signature shows up here).
    const staffKey = (meas: Element, sn: number) => {
      const st = Array.from(meas.children).find((x) => x.localName === 'staff' && Number(x.getAttribute('n') ?? 1) === sn);
      return doc.keyAt(st ?? meas);
    };
    const keys = Array.from({ length: staves }, (_, j) => staffKey(m, j + 1));
    const prevKeys = prev ? Array.from({ length: staves }, (_, j) => staffKey(prev, j + 1)) : null;
    if (!prevKeys || keys.some((k, j) => k !== prevKeys[j])) {
      if (keys.every((k) => k === keys[0])) head.push(`key ${keyText(keys[0])}`);
      else keys.forEach((k, j) => head.push(`key ${staffLabel(j + 1, staves)} ${keyText(k)}`));
    }
    // Clef changes written in a definition just before this measure.
    for (let e = m.previousElementSibling; e && e.localName !== 'measure'; e = e.previousElementSibling) {
      if (e.localName !== 'scoreDef' && e.localName !== 'staffDef') continue;
      for (const sd of e.localName === 'staffDef' ? [e] : Array.from(e.getElementsByTagName('*')).filter((x) => x.localName === 'staffDef')) {
        const c = Array.from(sd.children).find((x) => x.localName === 'clef');
        const shape = sd.getAttribute('clef.shape') ?? c?.getAttribute('shape');
        const line = sd.getAttribute('clef.line') ?? c?.getAttribute('line') ?? '';
        if (shape) head.push(`clef ${staffLabel(Number(sd.getAttribute('n') ?? 1), staves)} ${shape}${line}`);
      }
    }
    const ending = closest(m, 'ending');
    if (ending) head.push(`ending ${ending.getAttribute('n') ?? ending.getAttribute('label') ?? ''}`);
    const left = m.getAttribute('left');
    const right = m.getAttribute('right');
    if (left === 'rptstart' || left === 'rptboth' || right === 'rptboth') head.push('|: repeat start');
    if (right === 'rptend' || right === 'rptboth') head.push(':| repeat end');
    if (right === 'dbl') head.push('‖ double bar at end');
    if (right === 'end') head.push('final bar');
    if (right === 'dashed' || right === 'dotted') head.push(`${right} bar at end`);
    // Verovio marks every bar whose notes do not fill the meter metcon="false";
    // only a short first bar is a real pickup, elsewhere it is a misread rhythm.
    const pickup = i === 0 && m.getAttribute('metcon') === 'false';
    if (pickup) head.push('pickup');
    out.push(head.join(' · '));

    const events = new Map<string, string>();
    for (const st of Array.from(m.children).filter((x) => x.localName === 'staff')) {
      const sn = Number(st.getAttribute('n') ?? 1);
      for (const ly of Array.from(st.children).filter((x) => x.localName === 'layer')) {
        const ln = ly.getAttribute('n') ?? '1';
        const ev = layerEvents(c, ly);
        const beats = ev.hasMRest ? '' : Math.abs(ev.total - want) > 1e-6 && !pickup ? ` ⚠ ${fmtQ(ev.total)} of ${fmtQ(want)} beats` : '';
        out.push(`  ${staffLabel(sn, staves)} v${ln}${beats}: ${ev.parts.join(' · ') || '(empty)'}`);
        for (const x of Array.from(ly.getElementsByTagName('*'))) {
          const xid = idOf(x);
          if (!xid) continue;
          if (x.localName === 'note') events.set(xid, pitchName(doc, x));
          else if (x.localName === 'chord') events.set(xid, `chord ${xid}`);
          else if (x.localName === 'rest') events.set(xid, `rest ${xid}`);
        }
      }
    }
    const marks = Array.from(m.children)
      .filter((x) => !['staff', 'sb', 'pb'].includes(x.localName))
      .map((x) => controlText(c, x, events))
      .filter(Boolean);
    if (marks.length) out.push(`  marks: ${marks.join(' · ')}`);
  }
  return out.join('\n');
}

/** One-paragraph overview of the playable score. */
export function musicSummary(doc: MeiDoc): string {
  const list = measureList(doc);
  const staves = doc.staffCount();
  const key = doc.firstKey();
  const meter = doc.firstMeter();
  const verses = new Set(doc.all('verse').filter((v) => !hasType(v, NAME_TYPE)).map((v) => v.getAttribute('n') ?? '1'));
  const repeats = list.filter(({ el }) => /rpt/.test(el.getAttribute('left') ?? '') || /rpt/.test(el.getAttribute('right') ?? '')).map((x) => x.n);
  const jumps: string[] = [];
  for (const { el, n } of list) for (const ch of Array.from(el.children)) {
    const j = jumpOf(ch);
    if (j) jumps.push(`${j}@m${n}`);
  }
  const endings = doc.all('ending').map((e) => {
    const ms = doc.all('measure', e).map((x) => x.getAttribute('n'));
    return `${e.getAttribute('n') ?? '?'}: m${ms[0]}–${ms[ms.length - 1]}`;
  });
  let order = '';
  try {
    const idx = playOrder(doc);
    const runs: string[] = [];
    let start = -1;
    let prev = -2;
    for (const i of idx) {
      if (i !== prev + 1) {
        if (start >= 0) runs.push(start === prev ? list[start].n : `${list[start].n}–${list[prev].n}`);
        start = i;
      }
      prev = i;
    }
    if (start >= 0) runs.push(start === prev ? list[start].n : `${list[start].n}–${list[prev].n}`);
    order = runs.join(', ');
  } catch {
    order = '';
  }
  const lines = [
    `${list.length} measures (m${list[0]?.n ?? '?'}–m${list[list.length - 1]?.n ?? '?'}), ${staves} staves${staves === 2 ? ' (RH = staff 1, LH = staff 2)' : ''}`,
    `key ${keyText(key.fifths)} ${key.mode}, meter ${meter ? `${meter.count}/${meter.unit}` : '?'}, tempo ${doc.firstTempo() ?? '?'}`,
    `${doc.all('note').length} notes, ${doc.all('harm').length} chord names, lyric verses: ${[...verses].sort().join(', ') || 'none'}`,
    `repeat barlines at m${repeats.join(', m') || ' –'}; endings ${endings.join('; ') || '–'}; jumps ${jumps.join(', ') || '–'}`,
  ];
  if (order) lines.push(`play order (measure numbers): ${order}`);
  return lines.join('\n');
}

export function keySigFifths(sig: string | null | undefined): number {
  return parseKeySig(sig);
}
