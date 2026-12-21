import { useSyncExternalStore } from 'react';
import type { Session as AuthSession, User } from '@supabase/supabase-js';
import { hold, holding } from '../busy';
import { db, getMeta, setMeta, tableFor } from '../db';
import { mergeItems, sameItems } from '../annot/model';
import { onLocalChange, stamp } from '../repo';
import type { Category, FileRef, PageAnnotations, RecordKind, Score, StoredFile, SyncFields } from '../types';
import { BUCKET, cloudConfigured, supabase } from './supabase';

// Local-first sync with Supabase.
//
// Every device keeps the whole library in IndexedDB and works offline. When
// signed in, a sync pass:
//   1. pulls rows changed on the server since the last pass (by
//      server_updated_at, set by a trigger) and applies the ones that are
//      newer than the local copy (last write wins on updated_at);
//   2. uploads files that have not reached Storage yet;
//   3. pushes local records marked dirty (a server trigger ignores a push that
//      is older than what the server already has);
//   4. removes Storage files of deleted scores and covers;
//   5. fetches missing thumbnails and covers so the library looks complete
//      (a cover's original only when 調整範圍 needs it).
// Full PDFs and page images download when a score is first opened, or all at
// once from 設定.

export type SyncState = 'off' | 'signedOut' | 'idle' | 'syncing' | 'offline' | 'error';

export type SyncStatus = {
  state: SyncState;
  email: string | null;
  lastSyncAt: number | null;
  error: string | null;
};

const KINDS: RecordKind[] = ['category', 'score', 'progress', 'session', 'annotation', 'config', 'analysis', 'concept', 'mastery'];

let status: SyncStatus = {
  state: cloudConfigured ? 'signedOut' : 'off',
  email: null,
  lastSyncAt: null,
  error: null,
};
const subs = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  subs.forEach((fn) => fn());
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => status,
    () => status,
  );
}

let user: User | null = null;

/** The signed-in cloud account, if any. */
export function cloudUserId(): string | null {
  return user?.id ?? null;
}

// ---- pure helpers (unit tested) ----------------------------------------------

type Row = {
  user_id: string;
  kind: RecordKind;
  id: string;
  data: Record<string, unknown>;
  updated_at: number;
  deleted: boolean;
  server_updated_at?: string;
};

export function toRow(userId: string, kind: RecordKind, rec: SyncFields & Record<string, unknown>): Row {
  const { id, updatedAt, deleted, dirty: _dirty, ...data } = rec;
  return { user_id: userId, kind, id, data, updated_at: updatedAt, deleted: deleted === 1 };
}

export function fromRow(row: Pick<Row, 'id' | 'data' | 'updated_at' | 'deleted'>): SyncFields & Record<string, unknown> {
  return { ...row.data, id: row.id, updatedAt: Number(row.updated_at), deleted: row.deleted ? 1 : 0, dirty: 0 };
}

/** Apply a remote version only when it is strictly newer than ours. */
export function remoteWins(local: Pick<SyncFields, 'updatedAt'> | undefined, remoteUpdatedAt: number): boolean {
  return !local || Number(remoteUpdatedAt) > local.updatedAt;
}

/**
 * Two versions of a page's annotations: keep every item from both (newest
 * version of each). Returns what to store, or null when the local copy
 * already holds everything. A result that the server lacks stays dirty with
 * a clock past the server's, so the next push carries the union.
 */
export function mergeAnnotations(local: PageAnnotations, remote: PageAnnotations, now: () => number): PageAnnotations | null {
  const items = mergeItems(local.items, remote.items);
  const h = Math.max(local.h ?? 0, remote.h ?? 0) || undefined;
  const hasAllRemote = sameItems(items, remote.items);
  const hasAllLocal = sameItems(items, local.items);
  if (hasAllRemote) {
    // The server copy is complete; take it unless ours is already the same.
    if (hasAllLocal && local.updatedAt >= remote.updatedAt) return null;
    return { ...remote, items: remote.items, h, dirty: 0 };
  }
  return {
    ...remote,
    items,
    h,
    updatedAt: Math.max(now(), remote.updatedAt + 1, local.updatedAt),
    dirty: 1,
  };
}

// ---- scheduling --------------------------------------------------------------

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

export function requestSync(delay = 1500) {
  if (!supabase || !user) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runSync();
  }, delay);
}

export async function syncNow(): Promise<void> {
  await runSync();
}

async function runSync() {
  if (!supabase || !user) return;
  if (running) {
    again = true;
    return;
  }
  if (!navigator.onLine) {
    setStatus({ state: 'offline' });
    return;
  }
  running = true;
  const release = hold('sync');
  setStatus({ state: 'syncing', error: null });
  try {
    await pull();
    await uploadFiles();
    await push();
    await removeDeletedFiles();
    await fetchSmallFiles();
    setStatus({ state: 'idle', lastSyncAt: Date.now() });
    await setMeta('lastSyncAt', Date.now());
  } catch (e) {
    console.error('[sync]', e);
    setStatus({ state: navigator.onLine ? 'error' : 'offline', error: errorText(e) });
  } finally {
    running = false;
    release();
    if (again) {
      again = false;
      requestSync(500);
    }
  }
}

function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}

// ---- passes ------------------------------------------------------------------

const PAGE = 500;

async function pull() {
  const sb = supabase!;
  let cursor = (await getMeta<string>('pullCursor')) ?? '1970-01-01T00:00:00Z';
  for (;;) {
    const { data, error } = await sb
      .from('records')
      .select('kind,id,data,updated_at,deleted,server_updated_at')
      .gt('server_updated_at', cursor)
      .order('server_updated_at', { ascending: true })
      .limit(PAGE);
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    for (const row of rows) await applyRemote(row);
    if (rows.length) {
      cursor = rows[rows.length - 1].server_updated_at!;
      await setMeta('pullCursor', cursor);
    }
    if (rows.length < PAGE) break;
  }
}

async function applyRemote(row: Row) {
  if (!KINDS.includes(row.kind)) return; // a kind from a newer app version
  const table = tableFor[row.kind]() as unknown as {
    get(id: string): Promise<(SyncFields & Record<string, unknown>) | undefined>;
    put(r: unknown): Promise<unknown>;
  };
  const local = await table.get(row.id);
  if (row.kind === 'annotation' && local && !local.deleted && !row.deleted) {
    const merged = mergeAnnotations(local as unknown as PageAnnotations, fromRow(row) as unknown as PageAnnotations, stamp);
    if (merged) await table.put(merged);
    return;
  }
  if (!remoteWins(local, row.updated_at)) return;
  const rec = fromRow(row);
  await table.put(rec);
  if (row.kind === 'score' && local) {
    // A playable version replaced elsewhere (an edit on another device, or
    // by Claude): drop the old local copies it no longer uses.
    const before = musicFileIds(local as unknown as Score);
    const now = new Set(musicFileIds(rec as unknown as Score));
    const stale = before.filter((id) => !now.has(id));
    if (stale.length) await db.files.bulkDelete(stale);
  }
  if (row.kind === 'category' && local) {
    // A cover changed or removed elsewhere: drop the local copies of the old one.
    const now = new Set(coverFileIds(rec as unknown as Category));
    const stale = coverFileIds(local as unknown as Category).filter((id) => !now.has(id));
    if (stale.length) await db.files.bulkDelete(stale);
  }
  if (rec.deleted && (row.kind === 'score' || row.kind === 'category')) {
    await db.files.where('ownerId').equals(row.id).delete();
  }
}

async function uploadFiles() {
  const sb = supabase!;
  const pending = await db.files.where('uploaded').equals(0).toArray();
  for (const f of pending) {
    const { error } = await sb.storage
      .from(BUCKET)
      .upload(`${user!.id}/${f.id}`, f.blob, { upsert: true, contentType: f.mime });
    if (error) throw new Error(`上傳檔案失敗：${error.message}`);
    await db.files.update(f.id, { uploaded: 1 });
  }
}

async function push() {
  const sb = supabase!;
  for (const kind of KINDS) {
    const table = tableFor[kind]() as unknown as {
      where(i: string): { equals(v: number): { toArray(): Promise<(SyncFields & Record<string, unknown>)[]> } };
      get(id: string): Promise<SyncFields | undefined>;
      update(id: string, p: Partial<SyncFields>): Promise<number>;
    };
    const dirty = await table.where('dirty').equals(1).toArray();
    for (let i = 0; i < dirty.length; i += 200) {
      const chunk = dirty.slice(i, i + 200);
      const { error } = await sb
        .from('records')
        .upsert(
          chunk.map((r) => toRow(user!.id, kind, r)),
          { onConflict: 'user_id,kind,id' },
        );
      if (error) throw error;
      for (const r of chunk) {
        const cur = await table.get(r.id);
        // Only mark clean if nothing changed while we were pushing.
        if (cur && cur.updatedAt === r.updatedAt) await table.update(r.id, { dirty: 0 });
      }
    }
  }
}

async function removeDeletedFiles() {
  const ids = (await getMeta<string[]>('pendingFileDeletes')) ?? [];
  if (!ids.length) return;
  const { error } = await supabase!.storage.from(BUCKET).remove(ids.map((id) => `${user!.id}/${id}`));
  if (error) throw error;
  await setMeta('pendingFileDeletes', []);
}

async function fetchSmallFiles() {
  const scores = await db.scores.filter((s) => !s.deleted && !!s.thumbId).toArray();
  for (const s of scores) {
    if (!(await db.files.get(s.thumbId!))) {
      await downloadFile({ id: s.thumbId!, role: 'thumb', mime: 'image/jpeg', size: 0 }, s.id).catch(() => {});
    }
  }
  const cats = await db.categories.filter((c) => !c.deleted && !!c.coverId).toArray();
  for (const c of cats) {
    if (!(await db.files.get(c.coverId!))) {
      await downloadFile({ id: c.coverId!, role: 'cover', mime: 'image/jpeg', size: 0 }, c.id).catch(() => {});
    }
  }
}

// ---- files -------------------------------------------------------------------

function coverFileIds(c: Category): string[] {
  return [c.coverId, c.coverSrcId].filter((x): x is string => !!x);
}

function musicFileIds(s: Score): string[] {
  return s.music ? [s.music.file.id, s.music.original.id] : [];
}

const inflight = new Map<string, Promise<Blob>>();

export async function downloadFile(ref: FileRef, ownerId: string): Promise<Blob> {
  if (!supabase || !user) throw new Error('尚未登入雲端，這份檔案只在另一台裝置上。');
  const existing = inflight.get(ref.id);
  if (existing) return existing;
  const p = (async () => {
    const { data, error } = await supabase!.storage.from(BUCKET).download(`${user!.id}/${ref.id}`);
    if (error || !data) throw new Error(`下載失敗：${error?.message ?? '找不到檔案'}`);
    const blob = data.type ? data : new Blob([data], { type: ref.mime });
    const f: StoredFile = {
      id: ref.id,
      role: ref.role,
      mime: blob.type || ref.mime,
      size: blob.size,
      blob,
      uploaded: 1,
      ownerId,
    };
    await db.files.put(f);
    return blob;
  })();
  inflight.set(ref.id, p);
  try {
    return await p;
  } finally {
    inflight.delete(ref.id);
  }
}

/** Local blob, or fetch it from the cloud. */
export async function getBlob(ref: FileRef, ownerId: string): Promise<Blob> {
  const local = await db.files.get(ref.id);
  if (local) return local.blob;
  return downloadFile(ref, ownerId);
}

/** Every file a score needs to open offline: pages or PDF, and its playable version. */
export function scoreFiles(s: Score): FileRef[] {
  return [...s.files, ...(s.music ? [s.music.file, s.music.original] : [])];
}

export async function missingFiles(): Promise<{ ref: FileRef; ownerId: string }[]> {
  const scores = await db.scores.filter((s) => !s.deleted).toArray();
  const out: { ref: FileRef; ownerId: string }[] = [];
  for (const s of scores) {
    for (const f of scoreFiles(s)) if (!(await db.files.get(f.id))) out.push({ ref: f, ownerId: s.id });
  }
  return out;
}

export function downloadAll(onProgress: (done: number, total: number) => void) {
  return holding('download', async () => {
    const list = await missingFiles();
    let done = 0;
    onProgress(0, list.length);
    for (const { ref, ownerId } of list) {
      await downloadFile(ref, ownerId);
      onProgress(++done, list.length);
    }
  });
}

// ---- auth --------------------------------------------------------------------

async function onSignedIn(u: User) {
  const prev = await getMeta<string>('syncUser');
  if (prev && prev !== u.id) {
    // Another account: start fresh so nothing leaks between accounts.
    await setMeta('pullCursor', null);
    for (const kind of KINDS) {
      const t = tableFor[kind]() as unknown as { toCollection(): { modify(p: object): Promise<number> } };
      await t.toCollection().modify({ dirty: 1 });
    }
    await db.files.toCollection().modify({ uploaded: 0 });
  }
  await setMeta('syncUser', u.id);
  // A newer app version that knows more record kinds re-reads everything once
  // (rows of kinds it skipped before would otherwise stay behind the cursor).
  const kindsKey = KINDS.join(',');
  if ((await getMeta<string>('syncKinds')) !== kindsKey) {
    await setMeta('pullCursor', null);
    await setMeta('syncKinds', kindsKey);
  }
  user = u;
  setStatus({
    state: 'idle',
    email: u.email ?? null,
    lastSyncAt: (await getMeta<number>('lastSyncAt')) ?? null,
  });
  requestSync(0);
}

function applySession(s: AuthSession | null) {
  if (s?.user) {
    if (user?.id !== s.user.id) void onSignedIn(s.user);
  } else {
    user = null;
    setStatus({ state: 'signedOut', email: null, error: null });
  }
}

export function initSync() {
  if (!supabase) return;
  supabase.auth.getSession().then(({ data }) => applySession(data.session));
  supabase.auth.onAuthStateChange((_e, s) => applySession(s));
  onLocalChange(() => requestSync(2500));
  window.addEventListener('online', () => requestSync(0));
  window.addEventListener('offline', () => setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') requestSync(0);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') requestSync(0);
  }, 90_000);
}

export async function signIn(email: string, password: string) {
  const { error } = await supabase!.auth.signInWithPassword({ email, password });
  if (error) throw new Error(authError(error.message));
}

export async function signUp(email: string, password: string): Promise<'signedIn' | 'confirm'> {
  const { data, error } = await supabase!.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw new Error(authError(error.message));
  return data.session ? 'signedIn' : 'confirm';
}

export async function signOut() {
  await supabase!.auth.signOut();
}

function authError(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return '信箱或密碼不對。';
  if (/email not confirmed/i.test(msg)) return '還沒完成信箱確認，請先點信裡的確認連結。';
  if (/already registered/i.test(msg)) return '這個信箱已經註冊過，直接登入就好。';
  if (/signups not allowed/i.test(msg)) return '這個雲端已關閉註冊，請用現有帳號登入。';
  if (/password should be at least/i.test(msg)) return '密碼至少要 6 個字元。';
  return msg;
}
