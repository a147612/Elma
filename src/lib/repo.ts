import { db, getMeta, setMeta } from './db';
import type { Category, FileRef, FileRole, Progress, Score, Session, StoredFile } from './types';

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Fallback for very old browsers.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ---- change notifications (the sync engine listens) -------------------------

type Listener = () => void;
const listeners = new Set<Listener>();
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function changed() {
  listeners.forEach((fn) => fn());
}

/** Monotonic-ish clock so two quick edits never share a timestamp. */
let lastStamp = 0;
export function stamp(): number {
  const now = Date.now();
  lastStamp = now > lastStamp ? now : lastStamp + 1;
  return lastStamp;
}

// ---- files -------------------------------------------------------------------

export async function putFile(blob: Blob, role: FileRole, ownerId: string, name?: string): Promise<FileRef> {
  const id = newId();
  const mime = blob.type || 'application/octet-stream';
  const f: StoredFile = { id, role, mime, size: blob.size, blob, uploaded: 0, ownerId };
  await db.files.put(f);
  return { id, role, mime, size: blob.size, name };
}

export async function localBlob(id: string): Promise<Blob | undefined> {
  return (await db.files.get(id))?.blob;
}

async function queueRemoteDelete(ids: string[]) {
  if (!ids.length) return;
  const cur = (await getMeta<string[]>('pendingFileDeletes')) ?? [];
  await setMeta('pendingFileDeletes', [...new Set([...cur, ...ids])]);
}

// ---- scores ------------------------------------------------------------------

export type ScoreInput = Omit<
  Score,
  'id' | 'updatedAt' | 'deleted' | 'dirty' | 'createdAt' | 'files' | 'thumbId' | 'pageCount' | 'source'
>;

export function emptyScoreInput(title = ''): ScoreInput {
  return {
    title,
    reading: '',
    composer: '',
    arranger: '',
    origin: '',
    difficulty: null,
    key: null,
    timeSig: null,
    tempo: null,
    status: null,
    favorite: false,
    tags: [],
    categoryIds: [],
    notes: '',
  };
}

export async function createScore(
  input: ScoreInput,
  source: Score['source'],
  pages: { blob: Blob; name?: string }[],
  pageCount: number,
  thumb: Blob | null,
): Promise<Score> {
  const id = newId();
  const role: FileRole = source === 'pdf' ? 'pdf' : 'page';
  const files: FileRef[] = [];
  for (const p of pages) files.push(await putFile(p.blob, role, id, p.name));
  const thumbRef = thumb ? await putFile(thumb, 'thumb', id) : null;
  const now = stamp();
  const score: Score = {
    ...input,
    id,
    source,
    files,
    thumbId: thumbRef?.id ?? null,
    pageCount,
    createdAt: now,
    updatedAt: now,
    deleted: 0,
    dirty: 1,
  };
  await db.scores.put(score);
  changed();
  return score;
}

export async function updateScore(id: string, patch: Partial<Score>): Promise<void> {
  await db.scores.update(id, { ...patch, updatedAt: stamp(), dirty: 1 });
  changed();
}

export async function deleteScore(id: string): Promise<void> {
  const s = await db.scores.get(id);
  if (!s) return;
  const fileIds = [...s.files.map((f) => f.id), ...(s.thumbId ? [s.thumbId] : [])];
  await db.transaction('rw', [db.scores, db.files, db.progress, db.meta], async () => {
    await db.scores.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    await db.files.bulkDelete(fileIds);
    const p = await db.progress.get(id);
    if (p) await db.progress.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    await queueRemoteDelete(fileIds);
  });
  changed();
}

// ---- progress ----------------------------------------------------------------

export async function markOpened(scoreId: string): Promise<Progress> {
  const now = stamp();
  const cur = await db.progress.get(scoreId);
  const next: Progress = cur
    ? { ...cur, lastOpenedAt: now, openCount: (cur.openCount ?? 0) + 1, updatedAt: now, dirty: 1, deleted: 0 }
    : { id: scoreId, lastPage: 1, lastOpenedAt: now, openCount: 1, updatedAt: now, dirty: 1, deleted: 0 };
  await db.progress.put(next);
  changed();
  return next;
}

export async function savePage(scoreId: string, page: number): Promise<void> {
  const cur = await db.progress.get(scoreId);
  if (cur && cur.lastPage === page) return;
  const now = stamp();
  await db.progress.put({
    id: scoreId,
    lastOpenedAt: cur?.lastOpenedAt ?? now,
    openCount: cur?.openCount ?? 1,
    lastPage: page,
    updatedAt: now,
    dirty: 1,
    deleted: 0,
  });
  changed();
}

// ---- categories --------------------------------------------------------------

export async function createCategory(name: string, cover: Blob | null): Promise<Category> {
  const id = newId();
  const coverRef = cover ? await putFile(cover, 'cover', id) : null;
  const last = await db.categories.orderBy('sortOrder').last();
  const now = stamp();
  const c: Category = {
    id,
    name,
    coverId: coverRef?.id ?? null,
    parentId: null,
    sortOrder: (last?.sortOrder ?? 0) + 1,
    createdAt: now,
    updatedAt: now,
    deleted: 0,
    dirty: 1,
  };
  await db.categories.put(c);
  changed();
  return c;
}

export async function updateCategory(id: string, patch: { name?: string; cover?: Blob | null }): Promise<void> {
  const c = await db.categories.get(id);
  if (!c) return;
  const next: Partial<Category> = { updatedAt: stamp(), dirty: 1 };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.cover !== undefined) {
    if (c.coverId) {
      await db.files.delete(c.coverId);
      await queueRemoteDelete([c.coverId]);
    }
    next.coverId = patch.cover ? (await putFile(patch.cover, 'cover', id)).id : null;
  }
  await db.categories.update(id, next);
  changed();
}

export async function deleteCategory(id: string): Promise<void> {
  const c = await db.categories.get(id);
  if (!c) return;
  await db.transaction('rw', [db.categories, db.scores, db.files, db.meta], async () => {
    await db.categories.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    const scores = await db.scores.where('categoryIds').equals(id).toArray();
    for (const s of scores) {
      await db.scores.update(s.id, {
        categoryIds: s.categoryIds.filter((x) => x !== id),
        updatedAt: stamp(),
        dirty: 1,
      });
    }
    if (c.coverId) {
      await db.files.delete(c.coverId);
      await queueRemoteDelete([c.coverId]);
    }
  });
  changed();
}

export async function reorderCategories(ids: string[]): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    for (let i = 0; i < ids.length; i++) {
      await db.categories.update(ids[i], { sortOrder: i + 1, updatedAt: stamp(), dirty: 1 });
    }
  });
  changed();
}

// ---- sessions ----------------------------------------------------------------

export async function addSession(scoreId: string, startedAt: number, durationSec: number, pages: number[]) {
  const now = stamp();
  const s: Session = {
    id: newId(),
    scoreId,
    startedAt,
    durationSec,
    pages,
    updatedAt: now,
    deleted: 0,
    dirty: 1,
  };
  await db.sessions.put(s);
  changed();
}
