import { gzipSync, strToU8 } from 'fflate';
import { cutMusic, parseMeasureRanges } from '../lib/music/cut';
import { idOf, MeiDoc } from '../lib/music/mei';
import type { AnnotItem, FileRef, Score } from '../lib/types';
import { newId, toRow } from './backend';
import { Library, MEI_MIME } from './library';
import { measureList } from './musicText';

// 剪輯版 from the server: part of a playable score saved as a new score (a
// TV-size cut, the chorus alone…). Like a 簡單版 it is its own score that
// points back at the original, so the original never changes.

export const MEI_TEXT_MIME = 'application/mei+xml';

export type CutArgs = { measures: string; title?: string; label?: string; verses?: number[]; notes?: string };

export async function makeVersion(lib: Library, scoreId: string, a: CutArgs): Promise<{ score: Score; measures: number; seconds: number | null; bpm: number | null; marks: number }> {
  const b = lib.b;
  const { score, doc } = await lib.loadDoc(scoreId);
  if (typeof a.measures !== 'string' || !a.measures.trim()) throw new Error('measures is required, e.g. "1-53, 108-118"');
  const order = parseMeasureRanges(a.measures, measureList(doc).map((m) => m.n));
  const verses = Array.isArray(a.verses) ? a.verses.map(Number).filter((n) => Number.isInteger(n) && n > 0) : null;
  const cut = cutMusic(doc, order, { verses });
  const label = (a.label ?? '').trim().slice(0, 12) || '剪輯版';
  const title = (a.title ?? '').trim() || `${score.title}（${label}）`;

  // The playable file, and the same notation as the version's starting point:
  // 還原 brings back the cut as it was made, not the recognised original.
  const gz = gzipSync(strToU8(cut.mei), { level: 6 });
  const file: FileRef = { id: newId(), role: 'mei', mime: MEI_MIME, size: gz.length, name: 'score.mei.gz' };
  const plain = strToU8(cut.mei);
  const original: FileRef = { id: newId(), role: 'mei', mime: MEI_TEXT_MIME, size: plain.length, name: `${title}.mei` };
  await b.writeFile(file.id, gz, MEI_MIME);
  await b.writeFile(original.id, plain, MEI_TEXT_MIME);

  const now = b.now();
  const id = newId();
  const copy: Score = {
    id,
    title,
    reading: score.reading ?? '',
    composer: score.composer ?? '',
    arranger: score.arranger ?? '',
    origin: score.origin ?? '',
    difficulty: score.difficulty ?? null,
    key: score.key ?? null,
    timeSig: score.timeSig ?? null,
    tempo: score.tempo ?? null,
    status: null,
    favorite: false,
    tags: score.tags ?? [],
    categoryIds: score.categoryIds ?? [],
    notes: (a.notes ?? '').trim(),
    source: 'musicxml',
    files: [],
    thumbId: null,
    pageCount: 0,
    createdAt: now,
    updatedAt: now,
    deleted: 0,
    dirty: 0,
    music: { file, original, from: 'cut', fixes: 0, at: now, measures: cut.measures },
    versionOf: score.versionOf ?? score.id,
    versionLabel: label,
  };
  await b.putRecord(toRow('score', copy as unknown as Record<string, unknown>, now));

  // Luke's own marks on the measures that came along (the first time each is used).
  const kept = new MeiDoc(cut.mei);
  const keptMeasures = new Set(kept.measures().map(idOf));
  const { rec } = await lib.annotations(score.id, 0);
  const items: AnnotItem[] = (rec?.items ?? [])
    .filter((i) => !i.del && !i.s && i.m && keptMeasures.has(i.m) && (!i.n || kept.el(i.n)) && (!i.ms || i.ms.every((m) => keptMeasures.has(m))))
    .map((i) => ({ ...i, id: newId(), u: now }));
  if (items.length) await lib.saveAnnotations(id, 0, items, { rec: null, row: null });

  const tempo = score.tempo ?? kept.firstTempo();
  return { score: copy, measures: cut.measures, seconds: tempo ? Math.round((cut.beats * 60) / tempo) : null, bpm: tempo, marks: items.length };
}
