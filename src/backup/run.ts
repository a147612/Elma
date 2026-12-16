import type { Drive, DriveFile } from './google';
import { countKinds, filesOf, restorePlan, restoreSummary, retention, snapshotName, snapshotRecords, type BackupEntry, type RestoreMode, type Snapshot } from './plan';
import type { State, Store } from './store';

// One backup run and one restore, given a Drive and the store.
//
// Drive layout (all made by エルマ, so the drive.file scope can see it):
//   エルマ 備份/                         appProperties elma=root
//     エルマ 備份 2026-12-17 05.30.json   elma=backup (one snapshot of every record)
//     琴譜檔案/                          elma=files
//       Butter-Fly · 原譜.pdf            elma=file, fileId=<Storage id>
// Storage files never change (an edit makes a new id), so each is copied once
// and shared by every snapshot that uses it. Drive is the source of truth:
// each run lists the folders, so files removed by hand there are copied again.

export const ROOT_NAME = 'エルマ 備份';
export const FILES_NAME = '琴譜檔案';

export type Ctx = {
  store: Store;
  drive: Drive;
  now: () => number;
  /** Stop copying files after this (ms) and finish in a later run. */
  deadline: number;
};

export type BackupResult = { result: 'done' | 'unchanged' | 'partial'; state: Partial<State> };

type Folders = { folder: string; filesFolder: string; fresh: boolean };

async function ensureFolders(s: State, drive: Drive): Promise<Folders> {
  let folder = s.folder && (await drive.get(s.folder)) ? s.folder : null;
  let fresh = false;
  if (!folder) {
    // Lost (trashed by hand) or a new connection: reuse an earlier folder if Drive still has one.
    const found = await drive.find({ elma: 'root' });
    folder = found.sort((a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? ''))[0]?.id ?? (await drive.folder(ROOT_NAME, { elma: 'root' }));
    fresh = true;
  }
  let filesFolder = !fresh && s.filesFolder && (await drive.get(s.filesFolder)) ? s.filesFolder : null;
  if (!filesFolder) {
    filesFolder = (await drive.find({ elma: 'files' }, folder))[0]?.id ?? (await drive.folder(FILES_NAME, { elma: 'files' }, folder));
  }
  return { folder, filesFolder, fresh };
}

/** Backups as Drive has them, with what the database remembers about each. */
function knownBackups(onDrive: DriveFile[], remembered: BackupEntry[]): BackupEntry[] {
  const byId = new Map(remembered.map((b) => [b.id, b]));
  return onDrive
    .map((f): BackupEntry => {
      const p = f.appProperties ?? {};
      return (
        byId.get(f.id) ?? {
          id: f.id,
          at: Number(p.at) || Date.parse(f.createdTime ?? '') || 0,
          upTo: Number(p.upTo) || 0,
          scores: Number(p.scores) || 0,
          records: Number(p.records) || 0,
          bytes: Number(f.size) || 0,
          files: null,
        }
      );
    })
    .sort((a, b) => b.at - a.at);
}

export async function readSnapshot(drive: Drive, id: string): Promise<Snapshot> {
  const blob = await drive.download(id);
  let snap: Snapshot;
  try {
    snap = JSON.parse(await blob.text()) as Snapshot;
  } catch {
    throw new Error('這個備份檔壞掉了，讀不出來。');
  }
  if (snap?.elma !== 'backup' || !Array.isArray(snap.records)) throw new Error('這不是エルマ的備份檔。');
  snap.files ??= {};
  return snap;
}

/**
 * Copy what changed to Drive and write a snapshot. Returns 'unchanged' when the
 * newest backup already holds everything, 'partial' when time ran out while
 * copying files (the next run goes on from there).
 */
export async function runBackup(s: State, ctx: Ctx, opts: { pin?: string } = {}): Promise<BackupResult> {
  const { store, drive } = ctx;
  const uid = s.uid;
  const { folder, filesFolder } = await ensureFolders(s, drive);
  const base: Partial<State> = { folder, filesFolder };

  const onDrive = new Map<string, DriveFile>();
  for (const f of await drive.find({ elma: 'file' }, filesFolder)) {
    const id = f.appProperties?.fileId;
    if (id && !onDrive.has(id)) onDrive.set(id, f);
  }
  let backups = knownBackups(await drive.find({ elma: 'backup' }, folder), s.backups);

  const [records, upTo] = await Promise.all([store.records(uid), store.newestChange(uid)]);
  const needs = filesOf(records);
  const latest = backups[0];
  const complete = needs.every((n) => onDrive.has(n.id));
  if (latest && latest.upTo >= upTo && !latest.missing && complete) {
    return { result: 'unchanged', state: { ...base, backups, progress: null } };
  }

  // 1. Files Drive does not have yet.
  const todo = needs.filter((n) => !onDrive.has(n.id));
  let done = 0;
  let missing = 0;
  for (const n of todo) {
    if (ctx.now() > ctx.deadline) {
      return { result: 'partial', state: { ...base, backups, progress: { done, total: todo.length } } };
    }
    const blob = await store.getFile(uid, n.id);
    if (!blob) {
      // Not uploaded from the device yet; the next backup picks it up.
      missing++;
      continue;
    }
    const up = await drive.upload({ name: n.name, mime: n.mime || blob.type || 'application/octet-stream', parent: filesFolder, props: { elma: 'file', fileId: n.id } }, blob);
    onDrive.set(n.id, { id: up.id, name: n.name, size: String(up.size) });
    done++;
    if (done % 5 === 0) await store.save(uid, { progress: { done, total: todo.length } });
  }

  // 2. The snapshot.
  const at = ctx.now();
  const recs = snapshotRecords(records);
  const files: Snapshot['files'] = {};
  for (const n of needs) {
    const f = onDrive.get(n.id);
    if (f) files[n.id] = { drive: f.id, name: f.name, mime: n.mime, size: Number(f.size) || 0 };
  }
  const counts = countKinds(recs);
  const snap: Snapshot = { elma: 'backup', format: 1, at: new Date(at).toISOString(), counts, records: recs, files };
  const body = new Blob([JSON.stringify(snap)], { type: 'application/json' });
  const scores = recs.filter((r) => r.kind === 'score').length;
  const up = await drive.upload(
    {
      name: snapshotName(at),
      mime: 'application/json',
      parent: folder,
      props: { elma: 'backup', at: String(at), upTo: String(upTo), scores: String(scores), records: String(recs.length) },
      description: `エルマ 的備份：${scores} 份琴譜。在エルマ 設定 › 資料與備份 › Google 雲端硬碟備份 裡還原。`,
    },
    body,
  );
  const entry: BackupEntry = {
    id: up.id,
    at,
    upTo,
    scores,
    records: recs.length,
    bytes: up.size + Object.values(files).reduce((n, f) => n + f.size, 0),
    files: Object.keys(files),
    ...(missing ? { missing } : {}),
  };
  backups = [entry, ...backups.filter((b) => b.id !== entry.id)];

  // 3. Thin out old snapshots, then drop files no kept snapshot uses.
  const [kept, dropped] = retention(backups, at);
  // The backup about to be restored stays, even if its time to go has just come.
  const keep = [...kept, ...dropped.filter((b) => b.id === opts.pin)].sort((a, b) => b.at - a.at);
  for (const b of dropped) if (b.id !== opts.pin) await drive.remove(b.id);
  backups = keep;
  for (const b of keep) {
    if (b.files || ctx.now() > ctx.deadline) continue;
    try {
      b.files = Object.keys((await readSnapshot(drive, b.id)).files);
    } catch {
      // Unreadable: keep every file, to be safe.
    }
  }
  if (keep.every((b) => b.files)) {
    const used = new Set(keep.flatMap((b) => b.files!));
    for (const [id, f] of onDrive) if (!used.has(id)) await drive.remove(f.id);
  }
  return { result: 'done', state: { ...base, backups, progress: null } };
}

export type RestoreResult = {
  restored: { scores: number; categories: number; other: number };
  files: number;
  /** Time ran out while copying files back; running it again goes on. */
  partial?: boolean;
  /** Files the backup did not have (they were not uploaded yet when it was taken). */
  lost?: number;
};

/** Put a backup back into the cloud library; devices pick it up on their next sync. */
export async function runRestore(s: State, ctx: Ctx, backupId: string, mode: RestoreMode, dry = false): Promise<RestoreResult> {
  const { store, drive } = ctx;
  const uid = s.uid;
  if (!s.backups.some((b) => b.id === backupId)) {
    // Only snapshots in our own folder (the list the app shows).
    const f = await drive.get(backupId);
    if (f?.appProperties?.elma !== 'backup') throw new Error('找不到這個備份。');
  }
  const snap = await readSnapshot(drive, backupId);
  const current = new Map((await store.records(uid, true)).map((r) => [`${r.kind}:${r.id}`, r]));
  const rows = restorePlan(snap.records, current, mode, ctx.now());
  const restored = restoreSummary(rows);
  if (dry) return { restored, files: 0 };

  const have = await store.fileIds(uid);
  let copied = 0;
  let lost = 0;
  for (const n of filesOf(rows)) {
    if (have.has(n.id)) continue;
    const f = snap.files[n.id];
    if (!f) {
      lost++;
      continue;
    }
    if (ctx.now() > ctx.deadline) return { restored, files: copied, partial: true };
    const blob = await drive.download(f.drive);
    await store.putFile(uid, n.id, blob, f.mime || blob.type || 'application/octet-stream');
    copied++;
  }
  await store.putRecords(uid, rows);
  return { restored, files: copied, ...(lost ? { lost } : {}) };
}
