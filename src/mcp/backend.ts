// What the エルマ MCP server needs from the cloud, behind one interface so the
// tools can be tested with an in-memory copy (memBackend.ts) and run against
// Supabase in production (supabaseBackend.ts).
//
// Every call is scoped to one user: the owner of the connection token.

export type Row = {
  kind: string;
  id: string;
  data: Record<string, unknown>;
  /** Client clock (ms). The newest write wins on every device. */
  updated_at: number;
  deleted: boolean;
};

export interface Backend {
  readonly uid: string;
  getRecord(kind: string, id: string): Promise<Row | null>;
  /** Live (not deleted) records of a kind. */
  listRecords(kind: string): Promise<Row[]>;
  /** Insert or replace a record. The server keeps the newer of two writes. */
  putRecord(row: Row): Promise<void>;
  /**
   * Replace a record only if one value in it is still what we read
   * (`path` into data, compared as text). False when it changed meanwhile.
   */
  putRecordIf(row: Row, path: string[], expected: string): Promise<boolean>;

  /** Files live under the user's own folder; paths here are relative to it. */
  readFile(path: string): Promise<Uint8Array | null>;
  writeFile(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  moveFile(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  removeFiles(paths: string[]): Promise<void>;
  listFiles(prefix: string): Promise<{ name: string; size: number }[]>;
  signedUrl(path: string, seconds: number): Promise<string>;
  signedUploadUrl(path: string): Promise<string>;

  /** Outgoing HTTP (GitHub, imports from a link). */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** A record row → the object the app stores (same shape as sync.ts fromRow). */
export function fromRow<T>(row: Row): T {
  return { ...row.data, id: row.id, updatedAt: Number(row.updated_at), deleted: row.deleted ? 1 : 0, dirty: 0 } as T;
}

/** An app object → a record row, with a clock newer than `prev` so the write wins. */
export function toRow(kind: string, rec: Record<string, unknown>, now: number, prev?: Row | null): Row {
  const { id, updatedAt: _u, deleted, dirty: _d, ...data } = rec as Record<string, unknown> & { id: string };
  const updated = Math.max(now, (prev?.updated_at ?? 0) + 1);
  return { kind, id, data, updated_at: updated, deleted: deleted === 1 };
}

export function newId(): string {
  return crypto.randomUUID();
}
