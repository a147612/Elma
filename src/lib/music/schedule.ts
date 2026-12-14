import type { Hands } from '../types';
import { DYNAMIC_VELOCITY } from './edit';
import { hasType, HIDDEN, idOf, MeiDoc } from './mei';
import type { Timing } from './verovioTypes';

// Turns Verovio's time map into what the piano plays: when each note starts
// and stops, how loud, and where each measure begins. Verovio already plays
// repeats and 1./2. endings in order and follows tempo marks; on top of that
// this applies what the score asks for (see the 譜面記號 mockup):
//   p / mf / pp …    loudness
//   < / >            loudness slides to the next mark
//   rit. / rall.     slows to about 78 % until a tempo (or a new tempo)
//   accel.           speeds up to about 120 %
//   fermata          that note (and everything sounding with it) held twice as long
//   Ped. … *         notes ring on until the pedal comes up
//   staccato         half as long; accent a little louder

export type { Hands };

export type PlayNote = {
  /** Id in the time map (a repeated pass carries a -rend suffix). */
  id: string;
  /** Id of the engraved note, for highlighting. */
  base: string;
  /** Seconds from the start at 100 % speed. */
  on: number;
  /** When the sound stops (the pedal can hold it past the key). */
  off: number;
  /** When the key comes up: for highlighting. */
  up: number;
  pitch: number;
  /** 0–1. */
  vel: number;
  staff: number;
};

export type MeasureMark = { id: string; base: string; t: number; q: number };

export type Schedule = { notes: PlayNote[]; measures: MeasureMark[]; length: number };

type Ctl =
  | { kind: 'dynam'; val: number }
  | { kind: 'hairpin'; form: 'cres' | 'dim'; end: Pos | null }
  | { kind: 'rit' | 'accel' | 'atempo' }
  | { kind: 'fermata' }
  | { kind: 'pedal'; dir: 'down' | 'up' | 'bounce' };

type Pos = { startid?: string; tstamp?: number; measureOffset?: number };

type Control = Ctl & { measure: string; staff: number; at: Pos };

export type Facts = {
  staves: number;
  noteStaff: Record<string, number>;
  /** Beat unit of each measure's meter (4 = quarter). */
  unit: Record<string, number>;
  controls: Control[];
  tieEnds: string[];
  staccato: string[];
  accent: string[];
  hidden: string[];
  /** Tie start note → the note it is tied to. */
  ties: Record<string, string>;
  /** Chord id → its first note, for marks attached to a chord. */
  chordFirst: Record<string, string>;
};

const RIT = /\b(rit|ritard|ritardando|rall|rallentando|allarg|allargando|slentando|calando|smorz)/i;
const ACCEL = /\baccel/i;
const A_TEMPO = /\b(a\s*tempo|tempo\s*(i|primo|1)|in\s*tempo)\b/i;

const RIT_FACTOR = 0.78;
const ACCEL_FACTOR = 1.2;

export const BASE = (id: string) => id.replace(/-rend\d+$/, '');
const SUFFIX = (id: string) => /-rend\d+$/.exec(id)?.[0] ?? '';

function parsePos(el: Element): Pos {
  const startid = el.getAttribute('startid')?.replace(/^#/, '');
  const ts = el.getAttribute('tstamp');
  return { startid: startid || undefined, tstamp: ts ? Number(ts) : undefined };
}

function parseEnd(el: Element): Pos | null {
  const endid = el.getAttribute('endid')?.replace(/^#/, '');
  if (endid) return { startid: endid };
  const t2 = el.getAttribute('tstamp2');
  if (!t2) return null;
  const m = /^(\d+)m\+([\d.]+)$/.exec(t2);
  if (m) return { measureOffset: Number(m[1]), tstamp: Number(m[2]) };
  return { measureOffset: 0, tstamp: Number(t2) };
}

/** Read what playback needs from the score as engraved. */
export function factsOf(doc: MeiDoc): Facts {
  const noteStaff: Record<string, number> = {};
  const unit: Record<string, number> = {};
  const controls: Control[] = [];
  const staccato: string[] = [];
  const accent: string[] = [];
  const hidden: string[] = [];
  for (const m of doc.measures()) {
    const mid = idOf(m);
    unit[mid] = doc.meterAt(m).unit;
    for (const staff of Array.from(m.children).filter((c) => c.localName === 'staff')) {
      const n = Number(staff.getAttribute('n') ?? 1);
      for (const note of doc.all('note', staff)) {
        const id = idOf(note);
        noteStaff[id] = n;
        if (hasType(note, HIDDEN)) hidden.push(id);
        const ev = doc.eventOf(note);
        const artic = [note, ev].flatMap((e) => [
          e.getAttribute('artic') ?? '',
          ...Array.from(e.children)
            .filter((c) => c.localName === 'artic')
            .map((c) => c.getAttribute('artic') ?? ''),
        ]);
        const a = artic.join(' ');
        if (/\bstacc|\bstacciss|\bspicc/.test(a)) staccato.push(id);
        if (/\bacc\b|\bmarc\b/.test(a)) accent.push(id);
      }
    }
    for (const c of Array.from(m.children)) {
      const staff = Number((c.getAttribute('staff') ?? '1').split(/\s+/)[0]) || 1;
      const base = { measure: mid, staff, at: parsePos(c) };
      const text = c.textContent ?? '';
      switch (c.localName) {
        case 'dynam': {
          const key = text.trim().toLowerCase();
          const val = Number(c.getAttribute('val')) || DYNAMIC_VELOCITY[key] || 0;
          if (val) controls.push({ ...base, kind: 'dynam', val });
          break;
        }
        case 'hairpin':
          controls.push({ ...base, kind: 'hairpin', form: c.getAttribute('form') === 'dim' ? 'dim' : 'cres', end: parseEnd(c) });
          break;
        case 'dir':
        case 'tempo':
          if (RIT.test(text)) controls.push({ ...base, kind: 'rit' });
          else if (ACCEL.test(text)) controls.push({ ...base, kind: 'accel' });
          else if (c.localName === 'tempo' || A_TEMPO.test(text)) controls.push({ ...base, kind: 'atempo' });
          break;
        case 'fermata':
          controls.push({ ...base, kind: 'fermata' });
          break;
        case 'pedal': {
          const dir = c.getAttribute('dir');
          controls.push({ ...base, kind: 'pedal', dir: dir === 'up' ? 'up' : dir === 'bounce' ? 'bounce' : 'down' });
          break;
        }
      }
    }
  }
  for (const n of doc.all('note')) {
    // Fermata written on the note itself.
    if (n.getAttribute('fermata')) {
      const m = doc.measureOf(n);
      if (m) controls.push({ measure: idOf(m), staff: doc.staffOf(n), at: { startid: idOf(n) }, kind: 'fermata' });
    }
  }
  const ties: Record<string, string> = {};
  for (const t of doc.all('tie')) {
    const a = t.getAttribute('startid')?.replace(/^#/, '');
    const b = t.getAttribute('endid')?.replace(/^#/, '');
    if (a && b) ties[a] = b;
  }
  const chordFirst: Record<string, string> = {};
  for (const ch of doc.all('chord')) {
    const first = doc.chordNotes(ch)[0];
    if (first) chordFirst[idOf(ch)] = idOf(first);
  }
  return { staves: doc.staffCount(), noteStaff, unit, controls, tieEnds: [...doc.tieEnds()], staccato, accent, hidden, chordFirst, ties };
}

function handOf(staff: number, staves: number): 'right' | 'left' {
  return staves >= 2 && staff === staves ? 'left' : 'right';
}

/** Build the play list. Times are seconds at 100 % speed. */
export function buildSchedule(timing: Timing, facts: Facts, hands: Hands = 'both'): Schedule {
  const map = [...timing.map].sort((a, b) => a.qstamp - b.qstamp);
  if (!map.length) return { notes: [], measures: [], length: 0 };

  // ---- where each note starts and stops, in quarter notes ----
  const onQ = new Map<string, number>();
  const offQ = new Map<string, number>();
  const passMeasures: { id: string; q: number }[] = [];
  for (const e of map) {
    if (e.measureOn) passMeasures.push({ id: e.measureOn, q: e.qstamp });
    for (const id of e.on ?? []) if (!onQ.has(id)) onQ.set(id, e.qstamp);
    for (const id of e.off ?? []) offQ.set(id, e.qstamp);
  }
  const endQ = map[map.length - 1].qstamp;

  const measureEnd = (i: number) => (i + 1 < passMeasures.length ? passMeasures[i + 1].q : endQ);
  const passIndexAt = (q: number) => {
    let lo = 0;
    let hi = passMeasures.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (passMeasures[mid].q <= q + 1e-9) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  // Position of a control in one pass through its measure.
  const posQ = (pos: Pos, passIdx: number, measureBase: string): number | null => {
    const pass = passMeasures[passIdx];
    const suffix = SUFFIX(pass.id);
    if (pos.startid) {
      const q = onQ.get(pos.startid + suffix) ?? onQ.get(pos.startid);
      if (q !== undefined) return q;
      // A chord id: use its first note.
      return null;
    }
    const idx = passIdx + (pos.measureOffset ?? 0);
    const target = passMeasures[Math.min(idx, passMeasures.length - 1)];
    const u = facts.unit[BASE(target.id)] ?? facts.unit[measureBase] ?? 4;
    const beat = pos.tstamp ?? 1;
    const q = target.q + (beat - 1) * (4 / u);
    return Math.min(q, idx < passMeasures.length ? measureEnd(idx) : endQ);
  };

  // A mark on a chord starts with the chord's first note.
  const chordFirst = new Map(Object.entries(facts.chordFirst ?? {}));

  type Placed = Control & { q: number; q2?: number };
  const placed: Placed[] = [];
  passMeasures.forEach((pm, i) => {
    const base = BASE(pm.id);
    for (const c of facts.controls) {
      if (c.measure !== base) continue;
      let q = posQ(c.at, i, base);
      if (q === null && c.at.startid) {
        const first = chordFirst.get(c.at.startid);
        if (first) q = onQ.get(first + SUFFIX(pm.id)) ?? null;
      }
      if (q === null) q = pm.q;
      let q2: number | undefined;
      if (c.kind === 'hairpin') q2 = c.end ? (posQ(c.end, i, base) ?? measureEnd(i)) : measureEnd(i);
      placed.push({ ...c, q, q2 });
    }
  });
  placed.sort((a, b) => a.q - b.q);

  // ---- tempo: Verovio's tempo marks, then rit. / accel. / fermata on top ----
  type Region = { q0: number; q1: number; from: number; to: number };
  const regions: Region[] = [];
  const tempoish = placed.filter((p) => p.kind === 'rit' || p.kind === 'accel' || p.kind === 'atempo');
  for (const p of tempoish) {
    if (p.kind === 'atempo') continue;
    const next = tempoish.find((x) => x.q > p.q + 1e-6);
    const pi = passIndexAt(p.q);
    // Without a following mark: to the end if that is close, else two bars.
    const far = measureEnd(Math.min(pi + 1, passMeasures.length - 1));
    const limit = measureEnd(Math.min(pi + 7, passMeasures.length - 1));
    const q1 = next ? Math.min(next.q, limit) : limit >= endQ - 1e-6 ? endQ : far;
    regions.push({ q0: p.q, q1: Math.max(q1, p.q + 0.5), from: 1, to: p.kind === 'rit' ? RIT_FACTOR : ACCEL_FACTOR });
  }
  const fermatas: { q0: number; q1: number }[] = [];
  for (const p of placed) {
    if (p.kind !== 'fermata') continue;
    const id = p.at.startid;
    const suffix = SUFFIX(passMeasures[passIndexAt(p.q)].id);
    let q1: number | undefined;
    if (id) q1 = offQ.get(id + suffix) ?? offQ.get(id);
    if (q1 === undefined) {
      // Anything starting there: the longest note.
      let best = p.q + 1;
      for (const [nid, q] of onQ) if (Math.abs(q - p.q) < 1e-6) best = Math.max(best, offQ.get(nid) ?? best);
      q1 = best;
    }
    if (q1 > p.q) fermatas.push({ q0: p.q, q1 });
  }

  // Factor on the speed at q (1 = as written).
  const speedAt = (q: number) => {
    let f = 1;
    for (const r of regions) {
      if (q >= r.q0 && q < r.q1) f *= r.from + ((r.to - r.from) * (q - r.q0)) / (r.q1 - r.q0);
    }
    for (const fm of fermatas) if (q >= fm.q0 && q < fm.q1) f *= 0.5;
    return f;
  };

  // Breakpoints: every time-map row, region edges, and fine steps inside regions.
  const qs = new Set<number>(map.map((e) => e.qstamp));
  for (const r of regions) for (let q = r.q0; q <= r.q1; q += 0.25) qs.add(Math.round(q * 1000) / 1000);
  for (const fm of fermatas) {
    qs.add(fm.q0);
    qs.add(fm.q1);
  }
  const Q = [...qs].filter((q) => q >= 0 && q <= endQ).sort((a, b) => a - b);
  // Base milliseconds per quarter between time-map rows.
  const baseMs = (q: number) => {
    let lo = 0;
    let hi = map.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (map[mid].qstamp <= q + 1e-9) lo = mid;
      else hi = mid - 1;
    }
    const a = map[lo];
    const b = map[Math.min(lo + 1, map.length - 1)];
    if (b.qstamp > a.qstamp) return (b.tstamp - a.tstamp) / (b.qstamp - a.qstamp);
    const tempo = a.tempo ?? 120;
    return 60000 / tempo;
  };
  const T: number[] = [0];
  for (let i = 1; i < Q.length; i++) {
    const mid = (Q[i - 1] + Q[i]) / 2;
    T.push(T[i - 1] + ((Q[i] - Q[i - 1]) * baseMs(mid)) / speedAt(mid));
  }
  const timeAt = (q: number) => {
    if (q <= Q[0]) return 0;
    if (q >= Q[Q.length - 1]) return T[T.length - 1] + (q - Q[Q.length - 1]) * baseMs(q);
    let lo = 0;
    let hi = Q.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (Q[mid] <= q) lo = mid;
      else hi = mid;
    }
    return T[lo] + ((T[hi] - T[lo]) * (q - Q[lo])) / (Q[hi] - Q[lo]);
  };

  // ---- loudness ----
  const dyn = placed.filter((p) => p.kind === 'dynam') as (Placed & { kind: 'dynam'; val: number })[];
  const hairpins = placed.filter((p) => p.kind === 'hairpin') as (Placed & { kind: 'hairpin'; form: 'cres' | 'dim' })[];
  const levelBefore = (q: number) => {
    let v = 72;
    for (const d of dyn) if (d.q <= q + 1e-6) v = d.val;
    return v;
  };
  const levelAt = (q: number) => {
    let v = levelBefore(q);
    for (const h of hairpins) {
      const q2 = h.q2 ?? h.q + 4;
      if (q <= h.q || q2 <= h.q) continue;
      const start = levelBefore(h.q);
      const nextMark = dyn.find((d) => d.q >= q2 - 1 && d.q <= q2 + 1);
      const target = nextMark ? nextMark.val : Math.max(20, Math.min(120, start + (h.form === 'cres' ? 16 : -16)));
      if (q >= q2) {
        // After the hairpin and before a new mark, stay where it arrived.
        if (!dyn.some((d) => d.q > h.q && d.q <= q + 1e-6)) v = target;
        continue;
      }
      v = start + ((target - start) * (q - h.q)) / (q2 - h.q);
    }
    return v;
  };

  // ---- pedal ----
  const pedals = placed.filter((p) => p.kind === 'pedal') as (Placed & { kind: 'pedal'; dir: 'down' | 'up' | 'bounce' })[];
  const sustain: { q0: number; q1: number }[] = [];
  let down: number | null = null;
  for (const p of pedals) {
    if (p.dir === 'down' || p.dir === 'bounce') {
      if (down !== null && p.dir === 'bounce') sustain.push({ q0: down, q1: p.q });
      if (down === null || p.dir === 'bounce') down = p.q;
    } else if (down !== null) {
      sustain.push({ q0: down, q1: p.q });
      down = null;
    }
  }
  if (down !== null) sustain.push({ q0: down, q1: endQ });

  // ---- notes ----
  const tieEnds = new Set(facts.tieEnds);
  const hidden = new Set(facts.hidden);
  const stacc = new Set(facts.staccato);
  const acc = new Set(facts.accent);
  const notes: PlayNote[] = [];
  for (const [id, q0] of onQ) {
    const base = BASE(id);
    if (tieEnds.has(base) || hidden.has(base)) continue;
    const info = timing.notes[id];
    if (!info) continue;
    const staff = facts.noteStaff[base] ?? 1;
    if (hands !== 'both' && handOf(staff, facts.staves) !== hands) continue;
    let q1 = offQ.get(id) ?? q0 + 1;
    // Tied notes sound once, until the end of the last tied note.
    const suffix = SUFFIX(id);
    let tied = facts.ties?.[base];
    for (let guard = 0; tied && guard < 32; guard++) {
      q1 = offQ.get(tied + suffix) ?? offQ.get(tied) ?? q1;
      tied = facts.ties[tied];
    }
    if (stacc.has(base)) q1 = q0 + (q1 - q0) * 0.5;
    const up = timeAt(q1);
    let off = up;
    for (const s of sustain) if (q1 > s.q0 && q1 < s.q1) off = Math.max(off, timeAt(s.q1));
    let vel = levelAt(q0);
    if (acc.has(base)) vel += 12;
    notes.push({ id, base, on: timeAt(q0) / 1000, off: off / 1000, up: up / 1000, pitch: info.pitch, vel: Math.max(0.08, Math.min(1, vel / 127)), staff });
  }
  notes.sort((a, b) => a.on - b.on || a.pitch - b.pitch);
  const measures = passMeasures.map((pm) => ({ id: pm.id, base: BASE(pm.id), q: pm.q, t: timeAt(pm.q) / 1000 }));
  const length = Math.max(timeAt(endQ) / 1000, ...notes.map((n) => n.off));
  return { notes, measures, length };
}

/** Index of the measure playing at `t` seconds (100 % speed). */
export function measureAt(s: Schedule, t: number): number {
  let lo = 0;
  let hi = s.measures.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s.measures[mid].t <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export { handOf };
