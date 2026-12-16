import type { BackupEntry, Rec } from './plan';

/** What the server keeps per user about their Google 雲端硬碟 backup (table drive_backup). */
export type State = {
  uid: string;
  /** Google refresh token (stored encrypted). Null when not connected. */
  refresh: string | null;
  email: string | null;
  /** 「エルマ 備份」 folder and its 「琴譜檔案」 subfolder on Drive. */
  folder: string | null;
  filesFolder: string | null;
  /** Newest first. */
  backups: BackupEntry[];
  /** A backup in progress: files copied so far. */
  progress: { done: number; total: number } | null;
  quota: { usage: number | null; limit: number | null } | null;
  lastRunAt: number | null;
  lastOkAt: number | null;
  /** How the last finished run ended. */
  lastResult: 'done' | 'unchanged' | 'partial' | null;
  error: string | null;
  /** Google refused the refresh token: the user has to connect again. */
  reconnect: boolean;
  runningUntil: number | null;
  /** A sign-in to Google in progress: SHA-256 of the state sent, its expiry and where to return. */
  oauth: { hash: string; expires: number; back: string } | null;
};

export function emptyState(uid: string): State {
  return {
    uid,
    refresh: null,
    email: null,
    folder: null,
    filesFolder: null,
    backups: [],
    progress: null,
    quota: null,
    lastRunAt: null,
    lastOkAt: null,
    lastResult: null,
    error: null,
    reconnect: false,
    runningUntil: null,
    oauth: null,
  };
}

/** The database and Storage, as the backup uses them. */
export interface Store {
  get(uid: string): Promise<State | null>;
  /** Insert or update (only the fields given). */
  save(uid: string, patch: Partial<State>): Promise<void>;
  /** Users with a saved Google connection. */
  connected(): Promise<string[]>;
  byOauth(hash: string): Promise<State | null>;
  /** Take the per-user lock until `until` (ms) unless someone holds it. */
  lock(uid: string, until: number, now: number): Promise<boolean>;
  unlock(uid: string): Promise<void>;

  /** The user's records; deleted ones only when asked. */
  records(uid: string, withDeleted?: boolean): Promise<Rec[]>;
  /** Newest server-side change to anything that is backed up (ms), 0 if none. */
  newestChange(uid: string): Promise<number>;
  putRecords(uid: string, rows: Rec[]): Promise<void>;

  /** A file from Storage (`elma/<uid>/<id>`), or null if it is not there. */
  getFile(uid: string, id: string): Promise<Blob | null>;
  putFile(uid: string, id: string, blob: Blob, mime: string): Promise<void>;
  fileIds(uid: string): Promise<Set<string>>;
}

/** In-memory store for tests and local runs. */
export class MemStore implements Store {
  states = new Map<string, State>();
  rows = new Map<string, Map<string, Rec & { server: number }>>();
  storage = new Map<string, Map<string, Blob>>();
  clock = 1_000;

  async get(uid: string) {
    const s = this.states.get(uid);
    return s ? structuredClone(s) : null;
  }
  async save(uid: string, patch: Partial<State>) {
    this.states.set(uid, { ...(this.states.get(uid) ?? emptyState(uid)), ...structuredClone(patch), uid });
  }
  async connected() {
    return [...this.states.values()].filter((s) => s.refresh).map((s) => s.uid);
  }
  async byOauth(hash: string) {
    const s = [...this.states.values()].find((x) => x.oauth?.hash === hash);
    return s ? structuredClone(s) : null;
  }
  async lock(uid: string, until: number, now: number) {
    const s = this.states.get(uid);
    if (!s || (s.runningUntil && s.runningUntil > now)) return false;
    s.runningUntil = until;
    return true;
  }
  async unlock(uid: string) {
    const s = this.states.get(uid);
    if (s) s.runningUntil = null;
  }

  private table(uid: string) {
    let t = this.rows.get(uid);
    if (!t) this.rows.set(uid, (t = new Map()));
    return t;
  }
  /** Test helper: what a device sync would write. */
  write(uid: string, r: Rec) {
    const t = this.table(uid);
    const cur = t.get(`${r.kind}:${r.id}`);
    if (cur && r.updated_at < cur.updated_at) return;
    t.set(`${r.kind}:${r.id}`, { ...structuredClone(r), deleted: !!r.deleted, server: ++this.clock });
  }
  async records(uid: string, withDeleted = false) {
    return [...this.table(uid).values()]
      .filter((r) => withDeleted || !r.deleted)
      .map(({ server: _s, ...r }) => structuredClone(r));
  }
  async newestChange(uid: string) {
    let m = 0;
    for (const r of this.table(uid).values()) if (r.kind !== 'config') m = Math.max(m, r.server);
    return m;
  }
  async putRecords(uid: string, rows: Rec[]) {
    for (const r of rows) this.write(uid, r);
  }
  private bucket(uid: string) {
    let b = this.storage.get(uid);
    if (!b) this.storage.set(uid, (b = new Map()));
    return b;
  }
  async getFile(uid: string, id: string) {
    return this.bucket(uid).get(id) ?? null;
  }
  async putFile(uid: string, id: string, blob: Blob, mime: string) {
    this.bucket(uid).set(id, new Blob([blob], { type: mime }));
  }
  async fileIds(uid: string) {
    return new Set(this.bucket(uid).keys());
  }
}
