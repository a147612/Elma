import Dexie, { type EntityTable } from 'dexie';
import type { Category, PageAnnotations, Progress, RecordKind, Score, Session, StoredFile } from './types';

export type MetaRow = { key: string; value: unknown };

class ElmaDB extends Dexie {
  scores!: EntityTable<Score, 'id'>;
  progress!: EntityTable<Progress, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  sessions!: EntityTable<Session, 'id'>;
  annotations!: EntityTable<PageAnnotations, 'id'>;
  files!: EntityTable<StoredFile, 'id'>;
  meta!: EntityTable<MetaRow, 'key'>;

  constructor() {
    super('elma');
    this.version(1).stores({
      scores: 'id, updatedAt, deleted, dirty, *categoryIds',
      progress: 'id, lastOpenedAt, dirty',
      categories: 'id, sortOrder, deleted, dirty',
      sessions: 'id, scoreId, startedAt, dirty',
      files: 'id, ownerId, uploaded, role',
      meta: 'key',
    });
    this.version(2).stores({
      annotations: 'id, scoreId, dirty',
    });
  }
}

export const db = new ElmaDB();

export const tableFor = {
  score: () => db.scores,
  progress: () => db.progress,
  category: () => db.categories,
  session: () => db.sessions,
  annotation: () => db.annotations,
} satisfies Record<RecordKind, () => unknown>;

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
