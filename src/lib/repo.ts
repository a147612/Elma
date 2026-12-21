import { diffItems } from './annot/model';
import { db, getMeta, setMeta } from './db';
import type { AnnotItem, AnnotLayer, Category, CoverCrop, FileRef, FileRole, Mastery, MasteryStatus, PageAnnotations, PracticeLog, PracticePrefs, Progress, Score, ScoreMetro, Session, StoredFile } from './types';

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

export async function queueRemoteDelete(ids: string[]) {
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
  const fileIds = [...s.files.map((f) => f.id), ...(s.thumbId ? [s.thumbId] : []), ...(s.music ? [s.music.file.id, s.music.original.id] : [])];
  await db.transaction('rw', [db.scores, db.files, db.progress, db.meta, db.annotations, db.analyses], async () => {
    await db.scores.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    await db.files.bulkDelete(fileIds);
    const p = await db.progress.get(id);
    if (p) await db.progress.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    const an = await db.analyses.get(id);
    if (an) await db.analyses.update(id, { deleted: 1, updatedAt: stamp(), dirty: 1 });
    const pages = await db.annotations.where('scoreId').equals(id).toArray();
    for (const a of pages) await db.annotations.update(a.id, { deleted: 1, items: [], updatedAt: stamp(), dirty: 1 });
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
    : { id: scoreId, lastOpenedAt: now, openCount: 1, updatedAt: now, dirty: 1, deleted: 0 };
  await db.progress.put(next);
  changed();
  return next;
}

/** Change per-score reading state, keeping everything else in the record. */
export async function updateProgress(
  scoreId: string,
  patch: Partial<Pick<Progress, 'hiddenLayers' | 'metro' | 'view' | 'transpose' | 'speed' | 'hands' | 'lyrics' | 'practice' | 'theory' | 'steps' | 'analysisSeen'>>,
): Promise<void> {
  // Read and write in one go: changes made close together (練好了 marks the step and
  // puts the practice settings back) must not undo each other.
  await db.transaction('rw', db.progress, async () => {
    const cur = await db.progress.get(scoreId);
    const now = stamp();
    await db.progress.put({
      ...cur,
      id: scoreId,
      lastOpenedAt: cur?.lastOpenedAt ?? now,
      openCount: cur?.openCount ?? 1,
      ...patch,
      updatedAt: now,
      dirty: 1,
      deleted: 0,
    });
  });
  changed();
}

export async function setHiddenLayers(scoreId: string, hidden: AnnotLayer[]): Promise<void> {
  await updateProgress(scoreId, { hiddenLayers: hidden });
}

export async function setScoreMetro(scoreId: string, metro: ScoreMetro): Promise<void> {
  await updateProgress(scoreId, { metro });
}

/** Change 練習 choices for a score, keeping the others. */
export async function updatePractice(scoreId: string, patch: Partial<PracticePrefs>): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const cur = await db.progress.get(scoreId);
    await updateProgress(scoreId, { practice: { ...cur?.practice, ...patch } });
  });
}

// ---- annotations -------------------------------------------------------------------

export function annotId(scoreId: string, page: number): string {
  return `${scoreId}:${page}`;
}

/** Replace what one page shows. Unchanged items keep their clocks so merges stay exact. */
export async function savePageItems(scoreId: string, page: number, nextLive: AnnotItem[], h?: number): Promise<void> {
  const id = annotId(scoreId, page);
  await db.transaction('rw', db.annotations, async () => {
    const cur = await db.annotations.get(id);
    const now = stamp();
    const items = diffItems(cur && !cur.deleted ? cur.items : [], nextLive, now);
    const rec: PageAnnotations = {
      id,
      scoreId,
      page,
      h: h ?? cur?.h,
      items,
      updatedAt: now,
      deleted: 0,
      dirty: 1,
    };
    await db.annotations.put(rec);
  });
  changed();
}

/** Copy every page's annotations to another score (for a simplified version). */
export async function copyAnnotations(fromScoreId: string, toScoreId: string): Promise<void> {
  const pages = await db.annotations.where('scoreId').equals(fromScoreId).filter((a) => !a.deleted).toArray();
  for (const p of pages) {
    const live = p.items.filter((i) => !i.del).map((i) => ({ ...i, id: newId() }));
    if (live.length) await savePageItems(toScoreId, p.page, live, p.h);
  }
}

// ---- categories --------------------------------------------------------------

/**
 * A cover chosen on 調整封面. `src` is a newly chosen original (left out when the
 * category keeps its own); `cover` is the 960 × 540 picture to show (left out when
 * the crop did not change, e.g. only the banner band moved).
 */
export type CoverPatch = {
  src?: Blob;
  cover?: Blob;
  crop: CoverCrop;
  bannerY: number;
};

const coverFiles = (c: Pick<Category, 'coverId' | 'coverSrcId'>) => [c.coverId, c.coverSrcId].filter((x): x is string => !!x);

export async function createCategory(name: string, cover: (CoverPatch & { src: Blob; cover: Blob }) | null): Promise<Category> {
  const id = newId();
  const srcRef = cover ? await putFile(cover.src, 'cover', id) : null;
  const coverRef = cover ? await putFile(cover.cover, 'cover', id) : null;
  const last = await db.categories.orderBy('sortOrder').last();
  const now = stamp();
  const c: Category = {
    id,
    name,
    coverId: coverRef?.id ?? null,
    coverSrcId: srcRef?.id ?? null,
    coverCrop: cover?.crop ?? null,
    bannerY: cover?.bannerY ?? null,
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

/** `cover`: a new or re-cut cover, or null for the drawn default. */
export async function updateCategory(id: string, patch: { name?: string; cover?: CoverPatch | null }): Promise<void> {
  const c = await db.categories.get(id);
  if (!c) return;
  const next: Partial<Category> = { updatedAt: stamp(), dirty: 1 };
  if (patch.name !== undefined) next.name = patch.name;
  const drop: string[] = [];
  if (patch.cover === null) {
    drop.push(...coverFiles(c));
    Object.assign(next, { coverId: null, coverSrcId: null, coverCrop: null, bannerY: null });
  } else if (patch.cover) {
    const p = patch.cover;
    let srcId = c.coverSrcId ?? null;
    let coverId = c.coverId ?? null;
    if (p.src) {
      if (srcId) drop.push(srcId);
      srcId = (await putFile(p.src, 'cover', id)).id;
    }
    if (p.cover) {
      // A cover from before originals were kept was cut again from itself: it is the original now.
      if (coverId && !srcId) srcId = coverId;
      else if (coverId) drop.push(coverId);
      coverId = (await putFile(p.cover, 'cover', id)).id;
    }
    Object.assign(next, { coverId, coverSrcId: srcId, coverCrop: p.crop, bannerY: p.bannerY });
  }
  if (drop.length) {
    await db.files.bulkDelete(drop);
    await queueRemoteDelete(drop);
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
    const files = coverFiles(c);
    if (files.length) {
      await db.files.bulkDelete(files);
      await queueRemoteDelete(files);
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

export async function addSession(scoreId: string, startedAt: number, durationSec: number, pages: number[], practice?: PracticeLog | null, done?: string[] | null) {
  const now = stamp();
  const s: Session = {
    id: newId(),
    scoreId,
    startedAt,
    durationSec,
    pages,
    ...(practice ? { practice } : {}),
    ...(done?.length ? { done } : {}),
    updatedAt: now,
    deleted: 0,
    dirty: 1,
  };
  await db.sessions.put(s);
  changed();
}

// ---- 看懂這首 and 樂理本 ------------------------------------------------------------------

/** 還沒練 / 練過 / 熟了, for one or more 積木. Only ever called from Luke's own taps. */
export async function setMastery(ids: string[], status: MasteryStatus): Promise<void> {
  await db.transaction('rw', db.mastery, async () => {
    for (const id of ids) {
      const cur = await db.mastery.get(id);
      const now = stamp();
      const next: Mastery = { ...cur, id, status, at: now, updatedAt: now, deleted: 0, dirty: 1 };
      await db.mastery.put(next);
    }
  });
  changed();
}

/** 先不要: do not ask about 熟了 again for the days played so far. */
export async function snoozeNudge(id: string): Promise<void> {
  const cur = await db.mastery.get(id);
  const now = stamp();
  await db.mastery.put({ status: 'new', at: 0, ...cur, id, nudgeOff: now, updatedAt: now, deleted: 0, dirty: 1 });
  changed();
}

/** A step of 建議練法 marked 練好了 (or taken back). Steps belong to the analysis made at `at`. */
export async function markStep(scoreId: string, at: number, index: number, done = true): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const cur = await db.progress.get(scoreId);
    const was = cur?.steps?.at === at ? cur.steps.done : [];
    const list = done ? [...new Set([...was, index])].sort((a, b) => a - b) : was.filter((i) => i !== index);
    await updateProgress(scoreId, { steps: { at, done: list } });
  });
}

// ---- config ------------------------------------------------------------------------

export async function getConfig<T extends Record<string, unknown>>(id: string): Promise<T | null> {
  const c = await db.configs.get(id);
  return c && !c.deleted ? (c.value as T) : null;
}

export async function setConfig(id: string, value: Record<string, unknown> | null): Promise<void> {
  const now = stamp();
  await db.configs.put({ id, value: value ?? {}, updatedAt: now, deleted: value ? 0 : 1, dirty: 1 });
  changed();
}

export { changed as notifyLocalChange };
