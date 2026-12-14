import type { Backend, Row } from './backend';

// An in-memory Backend for tests: records and files in Maps, fetch stubbed.

export class MemBackend implements Backend {
  records = new Map<string, Row>();
  files = new Map<string, { bytes: Uint8Array; type: string }>();
  clock = 1_700_000_000_000;
  fetched: { url: string; init?: RequestInit }[] = [];
  onFetch: (url: string, init?: RequestInit) => Response | Promise<Response> = () => new Response('not found', { status: 404 });

  constructor(readonly uid = 'u1') {}

  private k(kind: string, id: string) {
    return `${kind}/${id}`;
  }
  async getRecord(kind: string, id: string) {
    const r = this.records.get(this.k(kind, id));
    return r ? structuredClone(r) : null;
  }
  async listRecords(kind: string) {
    return [...this.records.values()].filter((r) => r.kind === kind && !r.deleted).map((r) => structuredClone(r));
  }
  async putRecord(row: Row) {
    const cur = this.records.get(this.k(row.kind, row.id));
    if (cur && row.updated_at < cur.updated_at) return; // the server trigger's rule
    this.records.set(this.k(row.kind, row.id), structuredClone(row));
  }
  async putRecordIf(row: Row, path: string[], expected: string) {
    const cur = this.records.get(this.k(row.kind, row.id));
    let v: unknown = cur?.data;
    for (const p of path) v = (v as Record<string, unknown> | undefined)?.[p];
    if (String(v) !== expected) return false;
    await this.putRecord(row);
    return true;
  }
  async readFile(p: string) {
    return this.files.get(p)?.bytes ?? null;
  }
  async writeFile(p: string, bytes: Uint8Array, type: string) {
    this.files.set(p, { bytes, type });
  }
  async moveFile(a: string, b: string) {
    const f = this.files.get(a);
    if (!f) throw new Error('no file');
    this.files.set(b, f);
    this.files.delete(a);
  }
  async copyFile(a: string, b: string) {
    const f = this.files.get(a);
    if (!f) throw new Error('no file');
    this.files.set(b, f);
  }
  async removeFiles(ps: string[]) {
    for (const p of ps) this.files.delete(p);
  }
  async listFiles(prefix: string) {
    const pre = prefix.endsWith('/') ? prefix : `${prefix}/`;
    return [...this.files.entries()].filter(([p]) => p.startsWith(pre) && !p.slice(pre.length).includes('/')).map(([p, f]) => ({ name: p.slice(pre.length), size: f.bytes.length }));
  }
  async signedUrl(p: string) {
    return `https://storage.test/sign/${p}?token=t`;
  }
  async signedUploadUrl(p: string) {
    return `https://storage.test/upload/${p}?token=t`;
  }
  async fetch(url: string, init?: RequestInit) {
    this.fetched.push({ url, init });
    return this.onFetch(url, init);
  }
  now() {
    return (this.clock += 1000);
  }
  async sleep(ms: number) {
    this.clock += ms;
  }
}
