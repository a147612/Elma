import { idOf } from '../lib/music/mei';
import type { AnnotItem, BoxItem, FingerItem } from '../lib/types';
import { newId } from './backend';
import type { Library } from './library';
import { findMeasure, measureList, pitchName } from './musicText';

// エルマ 建議: fingering and key points Claude suggests. They are ordinary
// annotation items on the playable score (page 0) with `s: 1`, so they sync
// like any mark; the app shows them in their own layer, and Luke accepts
// (drops `s`) or deletes each one. `by: 'elma'` stays after accepting.

export type SuggestionIn =
  | { type: 'fingering'; note_id: string; finger: string; why?: string }
  | { type: 'key_point'; from_measure: string | number; to_measure?: string | number; label: string; why?: string; staff?: number };

const FINGER_RE = /^[1-5](\s*[-–>~]\s*[1-5])?$/;

export async function addSuggestions(lib: Library, scoreId: string, list: SuggestionIn[]): Promise<string[]> {
  if (!list.length) throw new Error('No suggestions given');
  if (list.length > 300) throw new Error('At most 300 suggestions at a time');
  const { doc } = await lib.loadDoc(scoreId);
  const now = lib.b.now();
  const items: AnnotItem[] = [];
  const lines: string[] = [];
  const order = measureList(doc).map((m) => m.id);
  list.forEach((s, i) => {
    const where = `#${i + 1}`;
    if (s.type === 'fingering') {
      const note = doc.el(String(s.note_id ?? '').replace(/^#/, ''));
      if (!note || note.localName !== 'note') throw new Error(`${where}: note_id must be a note id from read_music`);
      const finger = String(s.finger ?? '').trim();
      if (!FINGER_RE.test(finger)) throw new Error(`${where}: finger is 1–5, or a change like "3-1"`);
      const m = doc.measureOf(note)!;
      const it: FingerItem = { id: newId(), u: now, t: 'finger', x: 0, y: 0, text: finger.replace(/\s+/g, ''), size: 1.8, m: idOf(m), n: idOf(note), s: 1, by: 'elma' };
      if (s.why) it.why = String(s.why).slice(0, 200);
      items.push(it);
      lines.push(`fingering ${it.text} on ${pitchName(doc, note)} m${m.getAttribute('n')} (${it.id})`);
    } else if (s.type === 'key_point') {
      const a = findMeasure(doc, s.from_measure);
      const z = s.to_measure !== undefined && s.to_measure !== null && s.to_measure !== '' ? findMeasure(doc, s.to_measure) : a;
      let ia = order.indexOf(idOf(a));
      let iz = order.indexOf(idOf(z));
      if (iz < ia) [ia, iz] = [iz, ia];
      if (iz - ia > 15) throw new Error(`${where}: a key point covers at most 16 measures`);
      const label = String(s.label ?? '').trim();
      if (!label) throw new Error(`${where}: label is required (short, e.g. 左手八度跳躍)`);
      const it: BoxItem = { id: newId(), u: now, t: 'box', x: 0, y: 0, w: 0, h: 0, label: label.slice(0, 40), m: order[ia], ms: order.slice(ia, iz + 1), s: 1, by: 'elma' };
      if (s.staff === 1 || s.staff === 2) it.st = s.staff;
      if (s.why) it.why = String(s.why).slice(0, 200);
      items.push(it);
      lines.push(`key point "${it.label}" m${doc.el(order[ia])?.getAttribute('n')}–m${doc.el(order[iz])?.getAttribute('n')} (${it.id})`);
    } else {
      throw new Error(`${where}: type must be fingering or key_point`);
    }
  });
  const cur = await lib.annotations(scoreId, 0);
  await lib.saveAnnotations(scoreId, 0, [...(cur.rec?.items ?? []), ...items], cur);
  return lines;
}

export async function listSuggestions(lib: Library, scoreId: string): Promise<string> {
  const { rec } = await lib.annotations(scoreId, 0);
  const mine = (rec?.items ?? []).filter((i) => !i.del && i.by === 'elma');
  if (!mine.length) return 'No エルマ 建議 on this score.';
  let doc: Awaited<ReturnType<Library['loadDoc']>>['doc'] | null = null;
  try {
    doc = (await lib.loadDoc(scoreId)).doc;
  } catch {
    doc = null;
  }
  const mn = (id?: string) => (id && doc?.el(id)?.getAttribute('n')) || '?';
  const fmt = (i: AnnotItem) => {
    const state = i.s ? 'pending' : 'accepted';
    if (i.t === 'finger') {
      const note = i.n && doc?.el(i.n);
      return `${state} · fingering ${i.text} on ${note ? pitchName(doc!, note) : i.n} m${mn(i.m)}${i.why ? ` — ${i.why}` : ''} (${i.id})`;
    }
    if (i.t === 'box') return `${state} · key point "${i.label ?? ''}" m${mn(i.ms?.[0] ?? i.m)}–m${mn(i.ms?.[i.ms.length - 1] ?? i.m)}${i.why ? ` — ${i.why}` : ''} (${i.id})`;
    return `${state} · ${i.t} (${i.id})`;
  };
  const pending = mine.filter((i) => i.s).length;
  return [`${mine.length} エルマ 建議: ${pending} waiting for Luke, ${mine.length - pending} accepted.`, ...mine.map(fmt)].join('\n');
}

/** Take back suggestions that are still pending (accepted ones are Luke's now). */
export async function removeSuggestions(lib: Library, scoreId: string, ids: string[] | null): Promise<number> {
  const cur = await lib.annotations(scoreId, 0);
  const now = lib.b.now();
  let n = 0;
  const items = (cur.rec?.items ?? []).map((i) => {
    if (i.del || !i.s || i.by !== 'elma') return i;
    if (ids && !ids.includes(i.id)) return i;
    n++;
    return { ...i, u: now, del: 1 as const };
  });
  if (n) await lib.saveAnnotations(scoreId, 0, items, cur);
  return n;
}
