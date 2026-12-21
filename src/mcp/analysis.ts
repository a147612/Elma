import { idOf, type MeiDoc } from '../lib/music/mei';
import { GROUP_LABEL, HAND_LABEL, KIND_ORDER, STATUS_LABEL } from '../lib/music/theory';
import type { AltWay, Analysis, BlockHand, BlockSpot, ChordMark, Concept, ConceptGroup, Hands, Mastery, PlayItem, PracticeStep, SectionKind, SongBlock, SongSection } from '../lib/types';
import { fromRow, toRow } from './backend';
import type { Library } from './library';
import { measureList } from './musicText';

// 看懂這首 and 樂理本 from Claude's side: write a song's analysis and the 積木
// (concepts) it uses, read them back, and read the whole 樂理本 with Luke's
// own status per 積木. Luke's status (`mastery` records) is never written here.
//
// Measures come in as read_music numbers and are stored as positions
// (1 = the first measure), which is how the app counts them.
//
// 為什麼用在這裡: a 積木's effect and principle belong to the 樂理本 and are
// written once (the first song that uses it), so one idea has one wording;
// each song adds its own why, spots and 比一比. Limits are a little above the
// lengths the tool description asks for.

type Json = Record<string, unknown>;

export const CONCEPT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GROUPS: ConceptGroup[] = ['harmony', 'left', 'melody', 'rhythm'];
const BLOCK_HANDS: BlockHand[] = ['left', 'right', 'both', 'rhythm'];
const STEP_HANDS: Hands[] = ['both', 'right', 'left'];

function text(v: unknown, what: string, max: number, required = true): string | undefined {
  if (v === undefined || v === null || v === '') {
    if (required) throw new Error(`${what} is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw new Error(`${what} must be text`);
  const t = v.trim();
  if (!t && required) throw new Error(`${what} is required`);
  if (t.length > max) throw new Error(`${what} is too long (at most ${max} characters)`);
  return t || undefined;
}

function list(v: unknown, what: string, min: number, max: number): unknown[] {
  if (v === undefined || v === null) {
    if (min > 0) throw new Error(`${what} is required`);
    return [];
  }
  if (!Array.isArray(v)) throw new Error(`${what} must be a list`);
  if (v.length < min) throw new Error(`${what} needs at least ${min}`);
  if (v.length > max) throw new Error(`${what}: at most ${max}`);
  return v;
}

function num(v: unknown, what: string, lo: number, hi: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what} must be a number from ${lo} to ${hi}`);
  return n;
}

/** Normalised chord text for matching a printed chord: B♭/F = Bb/F = B♭ / F. */
function chordKey(s: string): string {
  return s.replace(/\s+/g, '').replace(/#/g, '♯').replace(/(?<=^[A-G]|\/[A-G])b/g, '♭').replace(/maj/gi, 'M').toLowerCase();
}

type Measures = { pos: (ref: unknown, what: string) => number; num: (pos: number) => string; el: (pos: number) => Element };

function measuresOf(doc: MeiDoc): Measures {
  const ms = measureList(doc);
  const byN = new Map<string, number>();
  ms.forEach((m, i) => {
    if (!byN.has(m.n)) byN.set(m.n, i + 1);
  });
  return {
    pos(ref, what) {
      const key = String(ref ?? '').trim();
      const p = byN.get(key);
      if (!p) throw new Error(`${what}: no measure ${key || '(empty)'} (measures run ${ms[0]?.n}–${ms[ms.length - 1]?.n})`);
      return p;
    },
    num: (p) => ms[p - 1]?.n ?? String(p),
    el: (p) => ms[p - 1].el,
  };
}

export const LIMITS = { effect: 20, principle: 140, why: 140, spot: 70, sectionWhy: 100, altText: 80, altLabel: 10, altNote: 30 };

/** 聽聽看 / 比一比: [midi, beats] (0 = rest) or [bass midi, beats, [chord midis]]. */
function playIn(v: unknown, what: string): PlayItem[] {
  return list(v, what, 1, 64).map((x, j) => {
    if (!Array.isArray(x) || x.length < 2) throw new Error(`${what}[${j}] must be [midi, beats] or [bass midi, beats, [chord midis]]`);
    const midi = Number(x[0]);
    if (midi !== 0 && !(midi >= 21 && midi <= 108)) throw new Error(`${what}[${j}][0] must be a MIDI note 21–108, or 0 for a rest`);
    const beats = num(x[1], `${what}[${j}][1]`, 0.0625, 8);
    if (x[2] === undefined || x[2] === null) return [midi, beats] as PlayItem;
    if (!Array.isArray(x[2]) || x[2].length < 1 || x[2].length > 6) throw new Error(`${what}[${j}][2] must be the chord's MIDI notes (1–6 of them)`);
    if (midi === 0) throw new Error(`${what}[${j}]: a chord needs a bass note (not 0)`);
    return [midi, beats, x[2].map((c, k) => num(c, `${what}[${j}][2][${k}]`, 21, 108))] as PlayItem;
  });
}

function spotsIn(v: unknown, what: string, m: Measures): BlockSpot[] {
  return list(v, what, 0, 3).map((x, j) => {
    const q = (x ?? {}) as Json;
    const from = m.pos(q.from, `${what}[${j}].from`);
    const to = q.to !== undefined && q.to !== null && q.to !== '' ? m.pos(q.to, `${what}[${j}].to`) : from;
    if (to < from) throw new Error(`${what}[${j}]: to is before from`);
    const out: BlockSpot = { from, text: text(q.text, `${what}[${j}].text`, LIMITS.spot)! };
    if (to !== from) out.to = to;
    return out;
  });
}

function altWayIn(v: unknown, what: string): AltWay {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what} is required: {label, note, play}`);
  const q = v as Json;
  const out: AltWay = { label: text(q.label, `${what}.label`, LIMITS.altLabel)!, play: playIn(q.play, `${what}.play`) };
  const note = text(q.note, `${what}.note`, LIMITS.altNote, false);
  if (note) out.note = note;
  return out;
}

function conceptIn(c: Json, i: number, now: number, prev: Concept | undefined, kept: string[]): Concept {
  const where = `concepts[${i}]`;
  const id = text(c.id, `${where}.id`, 40)!;
  if (!CONCEPT_ID.test(id)) throw new Error(`${where}.id must be lowercase letters, digits and dashes, e.g. cadence-4-5-1`);
  const group = (c.group ?? prev?.group) as ConceptGroup;
  if (!GROUPS.includes(group)) throw new Error(`${where}.group must be one of ${GROUPS.join(', ')}`);
  const pick = (k: string, label: string, max: number) => (c[k] !== undefined ? text(c[k], `${where}.${label}`, max, false) : undefined);
  const name = c.name !== undefined ? text(c.name, `${where}.name`, 16)! : prev?.name;
  const what = c.what !== undefined ? text(c.what, `${where}.what`, 400)! : prev?.what;
  const how = c.how !== undefined ? text(c.how, `${where}.how`, 400)! : prev?.how;
  if (!name || !what || !how) throw new Error(`${where}: a new 積木 needs name, what and how`);
  const next: Concept = {
    ...(prev ?? { createdAt: now }),
    id,
    name,
    group,
    what,
    how,
    updatedAt: 0,
    deleted: 0,
    dirty: 0,
  } as Concept;
  const sig = pick('sig', 'sig', 40);
  const formal = pick('formal', 'formal', 120);
  const tryKey = pick('try', 'try', 200);
  if (c.sig !== undefined) next.sig = sig;
  if (c.formal !== undefined) next.formal = formal;
  if (c.try !== undefined) next.tryKey = tryKey;
  // Written once: the first wording stays, so the 積木 reads the same in every song.
  for (const [k, max] of [['effect', LIMITS.effect], ['principle', LIMITS.principle]] as const) {
    const v = pick(k, k, max);
    if (!v) continue;
    if (prev?.[k] && prev[k] !== v) kept.push(`${name} ${k}`);
    else next[k] = v;
  }
  return next;
}

function blockIn(b: Json, i: number, m: Measures, known: Set<string>): SongBlock {
  const where = `blocks[${i}]`;
  const concept = text(b.concept, `${where}.concept`, 40)!;
  if (!known.has(concept)) throw new Error(`${where}.concept "${concept}" is not in the 樂理本: add it to concepts (get_theory_book lists the ones there)`);
  const hand = b.hand as BlockHand;
  if (!BLOCK_HANDS.includes(hand)) throw new Error(`${where}.hand must be one of ${BLOCK_HANDS.join(', ')}`);
  const bars = [...new Set(list(b.bars, `${where}.bars`, 1, 400).map((x, k) => m.pos(x, `${where}.bars[${k}]`)))].sort((x, y) => x - y);
  const out: SongBlock = { concept, hand, bars };
  const count = text(b.count, `${where}.count`, 16, false);
  if (count) out.count = count;
  const chords = text(b.chords, `${where}.chords`, 60, false);
  if (chords) out.chords = chords;
  if (b.keys) {
    const k = b.keys as Json;
    const lo = num(k.lo, `${where}.keys.lo`, 21, 108);
    const hi = num(k.hi, `${where}.keys.hi`, 21, 108);
    if (hi - lo < 4 || hi - lo > 36) throw new Error(`${where}.keys: hi − lo must be 4–36 semitones`);
    const marks = list(k.marks, `${where}.keys.marks`, 1, 16).map((x, j) => {
      if (!Array.isArray(x) || x.length < 1) throw new Error(`${where}.keys.marks[${j}] must be [midi, label]`);
      const midi = num(x[0], `${where}.keys.marks[${j}][0]`, lo, hi);
      return [midi, String(x[1] ?? '').slice(0, 3)] as [number, string];
    });
    out.keys = { lo, hi, marks };
  }
  if (b.play) out.play = playIn(b.play, `${where}.play`);
  if (b.bpm !== undefined && b.bpm !== null) out.bpm = num(b.bpm, `${where}.bpm`, 30, 240);
  if (b.rhythm) {
    const cells = String(b.rhythm).replace(/\s+/g, '');
    if (!/^[x.\-]{16}$/.test(cells)) throw new Error(`${where}.rhythm must be 16 sixteenths: x struck, - held, . rest`);
    out.rhythm = cells;
    out.rhythmBar = b.rhythm_bar !== undefined ? m.pos(b.rhythm_bar, `${where}.rhythm_bar`) : bars[0];
  }
  const what = text(b.what, `${where}.what`, 400, false);
  const how = text(b.how, `${where}.how`, 400, false);
  const also = text(b.also, `${where}.also`, 300, false);
  if (what) out.what = what;
  if (how) out.how = how;
  if (also) out.also = also;
  const effect = text(b.effect, `${where}.effect`, LIMITS.effect, false);
  const why = text(b.why, `${where}.why`, LIMITS.why, false);
  if (effect) out.effect = effect;
  if (why) out.why = why;
  const spots = spotsIn(b.spots, `${where}.spots`, m);
  if (spots.length) out.spots = spots;
  if (b.alt) {
    const q = b.alt as Json;
    out.alt = { a: altWayIn(q.a, `${where}.alt.a`), b: altWayIn(q.b, `${where}.alt.b`), text: text(q.text, `${where}.alt.text`, LIMITS.altText)! };
    if (q.hypothetical) out.alt.hypothetical = true;
    if (q.bpm !== undefined && q.bpm !== null) out.alt.bpm = num(q.bpm, `${where}.alt.bpm`, 30, 240);
  }
  return out;
}

function sectionIn(s: Json, i: number, m: Measures): SongSection {
  const where = `sections[${i}]`;
  const kind = s.kind as SectionKind;
  if (!KIND_ORDER.includes(kind)) throw new Error(`${where}.kind must be one of ${KIND_ORDER.join(', ')}`);
  const from = m.pos(s.from, `${where}.from`);
  const to = s.to !== undefined ? m.pos(s.to, `${where}.to`) : from;
  if (to < from) throw new Error(`${where}: to is before from`);
  const out: SongSection = { label: text(s.label, `${where}.label`, 8)!, kind, from, to, text: text(s.text, `${where}.text`, 300)! };
  if (s.len !== undefined && s.len !== null) out.len = num(s.len, `${where}.len`, 1, 999);
  const w = text(s.where, `${where}.where`, 40, false);
  if (w) out.where = w;
  const why = text(s.why, `${where}.why`, LIMITS.sectionWhy, false);
  if (why) out.why = why;
  return out;
}

function stepIn(s: Json, i: number, m: Measures, ids: Set<string>): PracticeStep {
  const where = `steps[${i}]`;
  const out: PracticeStep = { title: text(s.title, `${where}.title`, 20)!, text: text(s.text, `${where}.text`, 300)! };
  const parts = list(s.parts, `${where}.parts`, 0, 4).map((p, j) => {
    const q = p as Json;
    const from = m.pos(q.from, `${where}.parts[${j}].from`);
    const to = q.to !== undefined ? m.pos(q.to, `${where}.parts[${j}].to`) : from;
    if (to < from) throw new Error(`${where}.parts[${j}]: to is before from`);
    return { from, to };
  });
  if (parts.length) out.parts = parts;
  if (s.hand !== undefined) {
    if (!STEP_HANDS.includes(s.hand as Hands)) throw new Error(`${where}.hand must be both, right or left`);
    out.hand = s.hand as Hands;
  }
  if (s.pct !== undefined && s.pct !== null) out.pct = Math.round(num(s.pct, `${where}.pct`, 30, 100) / 5) * 5;
  if (s.ramp) out.ramp = true;
  const blocks = list(s.blocks, `${where}.blocks`, 0, 16).map(String);
  for (const b of blocks) if (!ids.has(b)) throw new Error(`${where}.blocks: "${b}" is not one of this song's 積木`);
  if (blocks.length) out.blocks = blocks;
  const tags = list(s.tags, `${where}.tags`, 0, 4).map((t, j) => text(t, `${where}.tags[${j}]`, 16)!);
  if (tags.length) out.tags = tags;
  const cue = text(s.cue, `${where}.cue`, 60, false);
  if (cue) out.cue = cue;
  return out;
}

function chordIn(doc: MeiDoc, c: Json, i: number, m: Measures, ids: Set<string>, used: Set<string>): ChordMark {
  const where = `chords[${i}]`;
  const bar = m.pos(c.measure, `${where}.measure`);
  const measure = m.el(bar);
  const name = text(c.name, `${where}.name`, 16)!;
  const deg = text(c.degree, `${where}.degree`, 4)!;
  if (!/^[♯♭#b]?[1-7]$/.test(deg)) throw new Error(`${where}.degree must be 1–7, with ♯ or ♭ in front when borrowed (♯5, ♭7)`);
  const out: ChordMark = { bar, name, deg: deg.replace('#', '♯').replace(/^b/, '♭') };
  if (c.note_id) {
    const id = String(c.note_id).replace(/^#/, '');
    const note = doc.el(id);
    if (!note || (note.localName !== 'note' && note.localName !== 'chord')) throw new Error(`${where}.note_id ${id} is not a note (use the ids read_music shows)`);
    if (doc.measureOf(note) !== measure) throw new Error(`${where}.note_id ${id} is not in measure ${c.measure}`);
    out.note = id;
  } else if (c.beat !== undefined && c.beat !== null) out.beat = num(c.beat, `${where}.beat`, 1, 16);
  if (c.printed) {
    const harm = doc.all('harm', measure).find((h) => !used.has(idOf(h)) && chordKey(h.textContent ?? '') === chordKey(name));
    if (harm) {
      out.printed = true;
      out.harm = idOf(harm);
      used.add(out.harm);
    }
  }
  if (c.block !== undefined && c.block !== null && c.block !== '') {
    const b = String(c.block);
    if (!ids.has(b)) throw new Error(`${where}.block "${b}" is not one of this song's 積木`);
    out.block = b;
  }
  return out;
}

/**
 * The same JSON, whatever the order of each object's keys: a record read back
 * from Postgres jsonb has its keys reordered (shortest first), so comparing
 * JSON.stringify of a stored record with a freshly built one never matches.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  const sorted = (_k: string, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Json).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) : v;
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

export type SaveResult = { title: string; blocks: number; steps: number; chords: number; created: string[]; updated: string[]; kept: string[]; notPrinted: number; withWhy: number; stepsKept: boolean };

export async function saveAnalysis(lib: Library, scoreId: string, a: Json): Promise<SaveResult> {
  const { score, doc } = await lib.loadDoc(scoreId);
  const m = measuresOf(doc);
  const now = lib.b.now();

  // The 積木 the song uses: new ones and changes to ones already in the 樂理本.
  const existing = new Map((await lib.b.listRecords('concept')).map((r) => [r.id, fromRow<Concept>(r)]));
  const kept: string[] = [];
  const concepts = list(a.concepts, 'concepts', 0, 30).map((c, i) => conceptIn(c as Json, i, now, existing.get(String((c as Json).id ?? '')), kept));
  const known = new Set([...existing.keys(), ...concepts.map((c) => c.id)]);

  const blocks = list(a.blocks, 'blocks', 1, 16).map((b, i) => blockIn(b as Json, i, m, known));
  const ids = new Set(blocks.map((b) => b.concept));
  const used = new Set<string>();
  const chords = list(a.chords, 'chords', 0, 800).map((c, i) => chordIn(doc, c as Json, i, m, ids, used));
  const stats = list(a.stats, 'stats', 0, 2).map((s, i) => {
    const q = s as Json;
    const out: Analysis['stats'][number] = { value: text(String(q.value ?? ''), `stats[${i}].value`, 6)!, label: text(q.label, `stats[${i}].label`, 12)! };
    const unit = text(q.unit, `stats[${i}].unit`, 3, false);
    if (unit) out.unit = unit;
    return out;
  });
  const rec: Analysis = {
    id: scoreId,
    at: now,
    basis: { file: score.music!.file.id, original: score.music!.original.id, fixes: score.music!.fixes, measures: doc.measures().length },
    headline: text(a.headline, 'headline', 40)!,
    stats,
    sections: list(a.sections, 'sections', 1, 40).map((s, i) => sectionIn(s as Json, i, m)),
    blocks,
    steps: list(a.steps, 'steps', 1, 7).map((s, i) => stepIn(s as Json, i, m, ids)),
    chords,
    updatedAt: 0,
    deleted: 0,
    dirty: 0,
  };
  const key = text(a.key, 'key', 12, false);
  if (key) rec.key = key;
  if (doc.all('syl').some((s) => (s.textContent ?? '').trim())) rec.lyrics = true;
  const note = text(a.note, 'note', 200, false);
  if (note) rec.note = note;

  // Concepts first: the app never shows a song whose 積木 it cannot find.
  const created: string[] = [];
  const updated: string[] = [];
  for (const c of concepts) {
    const prev = await lib.b.getRecord('concept', c.id);
    await lib.b.putRecord(toRow('concept', c as unknown as Json, now, prev));
    (prev && !prev.deleted ? updated : created).push(c.name);
  }
  const prev = await lib.b.getRecord('analysis', scoreId);
  // The same steps as before: Luke's 練好了 marks stay with them.
  const old = prev && !prev.deleted ? fromRow<Analysis>(prev) : null;
  const stepsKept = !!old && sameJson(old.steps, rec.steps);
  if (old && stepsKept) rec.stepsAt = old.stepsAt ?? old.at;
  await lib.b.putRecord(toRow('analysis', rec as unknown as Json, now, prev));
  const notPrinted = list(a.chords, 'chords', 0, 800).filter((c, i) => (c as Json).printed && !chords[i].printed).length;
  return { title: score.title, blocks: blocks.length, steps: rec.steps.length, chords: chords.length, created, updated, kept, notPrinted, withWhy: blocks.filter((b) => b.why).length, stepsKept };
}

/** The stored analysis in save_analysis' own shape (read_music measure numbers), to revise and save again. */
export async function analysisJson(lib: Library, scoreId: string): Promise<string> {
  const { score } = await lib.score(scoreId);
  const row = await lib.b.getRecord('analysis', scoreId);
  if (!row || row.deleted) return `“${score.title}” has no analysis yet. Write one with save_analysis.`;
  const a = fromRow<Analysis>(row);
  let n = (p: number): string | number => p;
  try {
    const { doc } = await lib.loadDoc(scoreId);
    const m = measuresOf(doc);
    n = (p) => {
      const s = m.num(p);
      return /^\d+$/.test(s) ? Number(s) : s;
    };
  } catch {
    /* numbers as stored */
  }
  const out = {
    score_id: scoreId,
    analysed_at: new Date(a.at).toISOString(),
    key: a.key,
    headline: a.headline,
    stats: a.stats,
    note: a.note,
    sections: a.sections.map((s) => ({ ...s, from: n(s.from), to: n(s.to) })),
    blocks: a.blocks.map(({ rhythmBar, bars, spots, ...b }) => ({
      ...b,
      bars: bars.map(n),
      ...(rhythmBar ? { rhythm_bar: n(rhythmBar) } : {}),
      ...(spots?.length ? { spots: spots.map((p) => ({ from: n(p.from), ...(p.to ? { to: n(p.to) } : {}), text: p.text })) } : {}),
    })),
    steps: a.steps.map((s) => ({ ...s, ...(s.parts ? { parts: s.parts.map((p) => ({ from: n(p.from), to: n(p.to) })) } : {}) })),
    chords: a.chords.map(({ bar, deg, note, harm: _h, ...c }) => ({ measure: n(bar), ...(note ? { note_id: note } : {}), degree: deg, ...c })),
  };
  return JSON.stringify(out, null, 1);
}

/** The 樂理本: every 積木, Luke's own status, and the songs that use it. */
export async function theoryBook(lib: Library): Promise<string> {
  const [concepts, mastery, analyses, scores] = await Promise.all([
    lib.b.listRecords('concept').then((r) => r.map((x) => fromRow<Concept>(x))),
    lib.b.listRecords('mastery').then((r) => new Map(r.map((x) => [x.id, fromRow<Mastery>(x)]))),
    lib.b.listRecords('analysis').then((r) => r.map((x) => fromRow<Analysis>(x))),
    lib.scores(),
  ]);
  const title = new Map(scores.map((s) => [s.id, s.title]));
  const uses = new Map<string, string[]>();
  for (const a of analyses) {
    const t = title.get(a.id);
    if (!t) continue;
    for (const b of a.blocks) {
      const l = uses.get(b.concept) ?? [];
      const what = `${t} (${b.bars.length} bars, ${HAND_LABEL[b.hand]}${b.why ? '' : ', no why yet'})`;
      if (!l.includes(what)) l.push(what);
      uses.set(b.concept, l);
    }
  }
  if (!concepts.length) return 'The 樂理本 is empty: no song has been analysed yet. Concepts you add with save_analysis start it.';
  const st = (id: string) => mastery.get(id)?.status ?? 'new';
  const count = (k: string) => concepts.filter((c) => st(c.id) === k).length;
  const lines = [
    `${concepts.length} 積木 in Luke's 樂理本 (${analyses.length} songs analysed). Luke marked ${count('practised')} 練過 and ${count('known')} 熟了; only he changes these.`,
    'Reuse these ids for the same idea in a new song (same move in another key = same 積木). Explain 還沒練 ones fully; for 練過 / 熟了 ones just say where else he has seen them.',
    'effect and principle are written once per 積木 and shared by every song: reuse them as they are. Where one is missing, add it in concepts[] when you save (it is kept from then on).',
  ];
  for (const g of GROUPS) {
    const list = concepts.filter((c) => c.group === g).sort((x, y) => x.createdAt - y.createdAt);
    if (!list.length) continue;
    lines.push(`\n${g} (${GROUP_LABEL[g]}):`);
    for (const c of list) {
      const s = st(c.id);
      lines.push(`- ${c.id} · ${c.name}${c.sig ? ` ${c.sig}` : ''}${c.formal ? ` · ${c.formal}` : ''} · Luke: ${s} (${STATUS_LABEL[s]}) · in: ${(uses.get(c.id) ?? []).join('; ') || 'no song now'}`);
      lines.push(`  effect: ${c.effect ?? '(none yet)'}`);
      lines.push(`  principle: ${c.principle ?? '(none yet)'}`);
    }
  }
  return lines.join('\n');
}

/** When a score was analysed, for list_scores / get_score. */
export async function analysedAt(lib: Library): Promise<Map<string, Analysis>> {
  return new Map((await lib.b.listRecords('analysis')).map((r) => [r.id, fromRow<Analysis>(r)]));
}
