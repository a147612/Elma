import Dexie, { type EntityTable } from 'dexie';
import type { Analysis, Category, Concept, Config, Mastery, PageAnnotations, Progress, RecordKind, Score, Session, StoredFile } from './types';

export type MetaRow = { key: string; value: unknown };

class ElmaDB extends Dexie {
  scores!: EntityTable<Score, 'id'>;
  progress!: EntityTable<Progress, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  sessions!: EntityTable<Session, 'id'>;
  annotations!: EntityTable<PageAnnotations, 'id'>;
  configs!: EntityTable<Config, 'id'>;
  analyses!: EntityTable<Analysis, 'id'>;
  concepts!: EntityTable<Concept, 'id'>;
  mastery!: EntityTable<Mastery, 'id'>;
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
    this.version(3).stores({
      configs: 'id, dirty',
    });
    // 看懂這首 and 樂理本.
    this.version(4).stores({
      analyses: 'id, dirty',
      concepts: 'id, dirty',
      mastery: 'id, dirty',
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
  config: () => db.configs,
  analysis: () => db.analyses,
  concept: () => db.concepts,
  mastery: () => db.mastery,
} satisfies Record<RecordKind, () => unknown>;

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
