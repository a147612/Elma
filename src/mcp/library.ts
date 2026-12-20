import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { MeiDoc } from '../lib/music/mei';
import type { AnnotItem, Category, FileRef, PageAnnotations, Progress, Score } from '../lib/types';
import { fromRow, newId, toRow, type Backend, type Row } from './backend';

// Reading and writing エルマ's own records from the server side, in the same
// shapes the app syncs (see src/lib/sync/sync.ts and src/lib/repo.ts).

export const MEI_MIME = 'application/x-mei+gzip';

export class Library {
  constructor(readonly b: Backend) {}

  async score(id: string): Promise<{ score: Score; row: Row }> {
    const row = await this.b.getRecord('score', id);
    if (!row || row.deleted) throw new Error(`No score with id ${id}. Use list_scores to find it.`);
    return { score: fromRow<Score>(row), row };
  }

  async scores(): Promise<Score[]> {
    return (await this.b.listRecords('score')).map((r) => fromRow<Score>(r));
  }

  async categories(): Promise<Category[]> {
    return (await this.b.listRecords('category')).map((r) => fromRow<Category>(r)).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async saveScore(score: Score, prev: Row | null): Promise<Score> {
    const row = toRow('score', score as unknown as Record<string, unknown>, this.b.now(), prev);
    await this.b.putRecord(row);
    return { ...score, updatedAt: row.updated_at };
  }

  /** Patch a score's fields, re-reading it first so nothing else is lost. */
  async patchScore(id: string, patch: Partial<Score>): Promise<Score> {
    const { score, row } = await this.score(id);
    return this.saveScore({ ...score, ...patch }, row);
  }

  /** Category ids for names; missing categories are created. */
  async categoryIds(names: string[]): Promise<{ ids: string[]; created: string[] }> {
    const cats = await this.categories();
    const ids: string[] = [];
    const created: string[] = [];
    let order = cats.reduce((m, c) => Math.max(m, c.sortOrder), 0);
    for (const raw of names) {
      const name = raw.trim();
      if (!name) continue;
      const hit = cats.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
      if (hit) {
        ids.push(hit.id);
        continue;
      }
      const now = this.b.now();
      const cat: Category = { id: newId(), name, coverId: null, parentId: null, sortOrder: ++order, createdAt: now, updatedAt: now, deleted: 0, dirty: 0 };
      await this.b.putRecord(toRow('category', cat as unknown as Record<string, unknown>, now));
      cats.push(cat);
      ids.push(cat.id);
      created.push(name);
    }
    return { ids: [...new Set(ids)], created };
  }

  // ---- playable score files ----------------------------------------------------

  async readMei(score: Score): Promise<string> {
    if (!score.music) throw new Error('This score is not playable yet (no recognised notation). Use recognize_score first.');
    const bytes = await this.b.readFile(score.music.file.id);
    if (!bytes) throw new Error('The playable score file is missing in the cloud. Open the score once in エルマ on a device that has it, so it syncs.');
    return bytes[0] === 0x1f && bytes[1] === 0x8b ? strFromU8(gunzipSync(bytes)) : strFromU8(bytes);
  }

  async loadDoc(scoreId: string): Promise<{ score: Score; row: Row; doc: MeiDoc }> {
    const { score, row } = await this.score(scoreId);
    const doc = new MeiDoc(await this.readMei(score));
    return { score, row, doc };
  }

  /** Store an edited score as a new file and point the score at it (files never change in place). */
  async saveMei(score: Score, row: Row, text: string, fixesAdded: number): Promise<Score> {
    const music = score.music!;
    const gz = gzipSync(strToU8(text), { level: 6 });
    const ref: FileRef = { id: newId(), role: 'mei', mime: MEI_MIME, size: gz.length, name: 'score.mei.gz' };
    await this.b.writeFile(ref.id, gz, MEI_MIME);
    // Added measures count too (the library shows it).
    const measures = text.match(/<measure\b/g)?.length ?? music.measures;
    const next: Score = { ...score, music: { ...music, file: ref, fixes: Math.max(0, music.fixes + fixesAdded), measures } };
    const nextRow = toRow('score', next as unknown as Record<string, unknown>, this.b.now(), row);
    const ok = await this.b.putRecordIf(nextRow, ['music', 'file', 'id'], music.file.id);
    if (!ok) {
      await this.b.removeFiles([ref.id]);
      throw new Error('The score changed while editing (maybe in the app). Read it again and redo the edits.');
    }
    if (music.file.id !== music.original.id) await this.b.removeFiles([music.file.id]);
    return { ...next, updatedAt: nextRow.updated_at };
  }

  // ---- annotations (エルマ 建議 live here) ----------------------------------------

  async annotations(scoreId: string, page = 0): Promise<{ rec: PageAnnotations | null; row: Row | null }> {
    const row = await this.b.getRecord('annotation', `${scoreId}:${page}`);
    if (!row || row.deleted) return { rec: null, row };
    return { rec: fromRow<PageAnnotations>(row), row };
  }

  async saveAnnotations(scoreId: string, page: number, items: AnnotItem[], prev: { rec: PageAnnotations | null; row: Row | null }) {
    const rec: PageAnnotations = {
      ...(prev.rec ?? {}),
      id: `${scoreId}:${page}`,
      scoreId,
      page,
      items,
      updatedAt: 0,
      deleted: 0,
      dirty: 0,
    };
    await this.b.putRecord(toRow('annotation', rec as unknown as Record<string, unknown>, this.b.now(), prev.row));
  }

  async patchProgress(scoreId: string, patch: Partial<Progress>) {
    const row = await this.b.getRecord('progress', scoreId);
    const now = this.b.now();
    const cur = row && !row.deleted ? fromRow<Progress>(row) : null;
    const next: Progress = {
      lastPage: 1,
      lastOpenedAt: now,
      openCount: 0,
      ...cur,
      ...patch,
      id: scoreId,
      updatedAt: 0,
      deleted: 0,
      dirty: 0,
    };
    await this.b.putRecord(toRow('progress', next as unknown as Record<string, unknown>, now, row));
  }
}
