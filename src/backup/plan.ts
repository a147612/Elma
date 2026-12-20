// Pure parts of the Google 雲端硬碟 backup: which files a library needs, what
// they are called on Drive, which backups to keep, when a backup is due and
// what a restore writes back. No network, no database; unit tested.

/** A row of `records` as the backup sees it. */
export type Rec = {
  kind: string;
  id: string;
  data: Record<string, unknown>;
  updated_at: number;
  deleted?: boolean;
};

/** A file the library uses, with what to call it on Drive. */
export type FileNeed = { id: string; name: string; mime: string };

/** What the server remembers about one backup (newest first in the list). */
export type BackupEntry = {
  /** Drive file id of the snapshot. */
  id: string;
  /** When it was taken, ms. */
  at: number;
  /** Newest server change it contains (records.server_updated_at, ms). */
  upTo: number;
  scores: number;
  records: number;
  /** Bytes of the snapshot plus every file it uses. */
  bytes: number;
  /** Storage ids of the files it uses; null when only known from Drive (re-read before deleting anything). */
  files: string[] | null;
  /** Files that were not in Storage when it was taken. */
  missing?: number;
};

/** The snapshot file written to Drive. Everything needed to rebuild the library. */
export type Snapshot = {
  elma: 'backup';
  format: 1;
  at: string;
  counts: Record<string, number>;
  records: Rec[];
  /** Storage id → Drive copy. */
  files: Record<string, { drive: string; name: string; mime: string; size: number }>;
};

/** Record kinds that are not backed up: `config` holds tokens (GitHub) and device setup. */
export const SKIP_KINDS = new Set(['config']);

export const TZ = 'Asia/Taipei';

type Ref = { id?: unknown; role?: unknown; mime?: unknown; name?: unknown };

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function extOf(mime: string, role: string, name: string): string {
  if (role === 'mei') return mime.includes('gzip') ? '.mei.gz' : '.mei';
  if (role === 'musicxml') {
    const m = /\.(mxl|musicxml|xml)$/i.exec(name);
    return m ? `.${m[1].toLowerCase()}` : mime.includes('xml') && !mime.includes('compressed') ? '.musicxml' : '.mxl';
  }
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/heic') return '.heic';
  return '';
}

/** Keep names readable in Drive and safe to download on any computer. */
export function cleanName(s: string): string {
  const t = s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (t || '未命名').slice(0, 80);
}

/** Every file the library uses (live scores and categories), each once, with a readable Drive name. */
export function filesOf(records: Rec[]): FileNeed[] {
  const out = new Map<string, FileNeed>();
  const add = (ref: Ref | null | undefined, title: string, label: string, fallbackMime: string) => {
    const id = str(ref?.id);
    if (!id || out.has(id)) return;
    const mime = str(ref?.mime) || fallbackMime;
    const ext = extOf(mime, str(ref?.role), str(ref?.name));
    out.set(id, { id, mime, name: `${cleanName(title)} · ${label}${ext}` });
  };
  for (const r of records) {
    if (r.deleted) continue;
    const d = r.data;
    if (r.kind === 'score') {
      const title = str(d.title) || '未命名';
      const files = Array.isArray(d.files) ? (d.files as Ref[]) : [];
      const pages = files.filter((f) => f?.role === 'page');
      for (const f of files) {
        const label = f?.role === 'pdf' ? '原譜' : f?.role === 'page' ? (pages.length > 1 ? `第 ${pages.indexOf(f) + 1} 頁` : '原譜') : str(f?.role) || '檔案';
        add(f, title, label, 'application/octet-stream');
      }
      const music = d.music as { file?: Ref; original?: Ref } | null | undefined;
      if (music) {
        add(music.file, title, '可播放樂譜', 'application/x-mei+gzip');
        add(music.original, title, music.original?.role === 'mei' ? '剪輯原稿' : '辨識原稿', 'application/vnd.recordare.musicxml');
      }
      if (typeof d.thumbId === 'string' && d.thumbId) add({ id: d.thumbId, role: 'thumb' }, title, '縮圖', 'image/jpeg');
    } else if (r.kind === 'category') {
      if (typeof d.coverId === 'string' && d.coverId) add({ id: d.coverId, role: 'cover' }, `分類 ${str(d.name)}`, '封面', 'image/jpeg');
      if (typeof d.coverSrcId === 'string' && d.coverSrcId) add({ id: d.coverSrcId, role: 'cover' }, `分類 ${str(d.name)}`, '封面原圖', 'image/jpeg');
    }
  }
  return [...out.values()];
}

/** Records that go into a snapshot: live ones, minus settings that hold secrets. */
export function snapshotRecords(records: Rec[]): Rec[] {
  return records
    .filter((r) => !r.deleted && !SKIP_KINDS.has(r.kind))
    .map((r) => ({ kind: r.kind, id: r.id, updated_at: Number(r.updated_at), data: r.data }));
}

export function countKinds(records: Rec[]): Record<string, number> {
  const c: Record<string, number> = {};
  for (const r of records) c[r.kind] = (c[r.kind] ?? 0) + 1;
  return c;
}

// ---- names and dates ------------------------------------------------------------

function parts(ms: number): Record<string, string> {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}

/** 2026-12-17 (Taipei). */
export function dayKey(ms: number): string {
  const p = parts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "エルマ 備份 2026-12-17 05.30.json" (Taipei time). */
export function snapshotName(ms: number): string {
  const p = parts(ms);
  return `エルマ 備份 ${p.year}-${p.month}-${p.day} ${p.hour}.${p.minute}.json`;
}

// ---- retention ------------------------------------------------------------------

export const ALL_DAYS = 3;
export const ALL_MAX = 30;
export const DAILY_DAYS = 30;
export const MONTHLY_MONTHS = 24;
const DAY = 24 * 60 * 60 * 1000;

/**
 * Which backups to keep: every backup of the last 3 days (so a backup made
 * just before a restore never pushes out the one being restored), the newest
 * of each day for 30 days, then the newest of each month for two years. The
 * newest backup is always kept. Returns [keep, drop], both newest first.
 */
export function retention(list: BackupEntry[], now: number): [BackupEntry[], BackupEntry[]] {
  const sorted = [...list].sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const keep: BackupEntry[] = [];
  const drop: BackupEntry[] = [];
  let months = 0;
  sorted.forEach((b, i) => {
    const age = now - b.at;
    const key = age <= DAILY_DAYS * DAY ? `d${dayKey(b.at)}` : `m${dayKey(b.at).slice(0, 7)}`;
    let ok: boolean;
    if (i === 0) ok = true;
    else if (age <= ALL_DAYS * DAY && i < ALL_MAX) ok = true;
    else if (seen.has(key)) ok = false;
    else if (age <= DAILY_DAYS * DAY) ok = true;
    else ok = months++ < MONTHLY_MONTHS;
    if (ok) {
      seen.add(key);
      keep.push(b);
    } else {
      drop.push(b);
    }
  });
  return [keep, drop];
}

// ---- scheduling -----------------------------------------------------------------

export type RunState = {
  connected: boolean;
  /** A backup is running (lock held). */
  runningUntil: number | null;
  lastRunAt: number | null;
  /** The last run stopped half way (time limit) and should go on. */
  partial: boolean;
  failed: boolean;
  /** Google said the connection is gone; nothing to do until reconnected. */
  reconnect: boolean;
};

const HOUR = 60 * 60 * 1000;

/** Whether the hourly check should start a backup for this user now. */
export function isDue(s: RunState, now: number): boolean {
  if (!s.connected || s.reconnect) return false;
  if (s.runningUntil && s.runningUntil > now) return false;
  if (!s.lastRunAt) return true;
  const since = now - s.lastRunAt;
  if (s.partial) return since >= 4 * 60 * 1000;
  if (s.failed) return since >= 3 * HOUR;
  return since >= 20 * HOUR;
}

// ---- restore --------------------------------------------------------------------

export type RestoreMode = 'missing' | 'all';

type Item = { id: string; u: number; del?: 1 };

function bumpItems(items: unknown, at: number): Item[] {
  return Array.isArray(items) ? (items as Item[]).map((i) => ({ ...i, u: at })) : [];
}

function mergeItems(a: Item[], b: Item[]): Item[] {
  const m = new Map<string, Item>();
  for (const i of [...a, ...b]) {
    const cur = m.get(i.id);
    if (!cur || i.u > cur.u || (i.u === cur.u && !i.del && cur.del)) m.set(i.id, i);
  }
  return [...m.values()];
}

function sameData(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The rows a restore writes. 'missing' brings back what was deleted (or is
 * gone) since the backup; 'all' also puts every changed record back to how it
 * was. Records made after the backup stay either way. Restored rows get a
 * clock past both now and the current row, so every device takes them.
 * Annotations keep marks made after the backup: their items are merged, with
 * the backup's items winning.
 */
export function restorePlan(backup: Rec[], current: Map<string, Rec>, mode: RestoreMode, now: number): Rec[] {
  const out: Rec[] = [];
  let tick = 0;
  for (const r of backup) {
    if (SKIP_KINDS.has(r.kind)) continue;
    const cur = current.get(`${r.kind}:${r.id}`);
    const gone = !cur || cur.deleted;
    if (!gone && (mode === 'missing' || sameData(cur.data, r.data))) continue;
    const at = Math.max(now, (cur ? Number(cur.updated_at) : 0) + 1) + tick++;
    let data = r.data;
    if (r.kind === 'annotation' && Array.isArray(r.data.items)) {
      const mine = bumpItems(r.data.items, at);
      const items = !gone && Array.isArray(cur.data.items) ? mergeItems(cur.data.items as Item[], mine) : mine;
      data = { ...r.data, items };
    }
    out.push({ kind: r.kind, id: r.id, data, updated_at: at, deleted: false });
  }
  return out;
}

/** What a restore would bring back, for the confirmation in the app. */
export function restoreSummary(rows: Rec[]): { scores: number; categories: number; other: number } {
  let scores = 0;
  let categories = 0;
  for (const r of rows) {
    if (r.kind === 'score') scores++;
    else if (r.kind === 'category') categories++;
  }
  return { scores, categories, other: rows.length - scores - categories };
}
