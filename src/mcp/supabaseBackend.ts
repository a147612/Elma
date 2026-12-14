import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Backend, Row } from './backend';
import type { Env } from './server';
import { tokenHash } from './server';

// The server's view of Supabase. It runs as an Edge Function with the
// project's own service key (Supabase injects it; nobody types it anywhere),
// and every query below is pinned to the token owner's user id and folder.

const BUCKET = 'elma';

export function supabaseEnv(url: string, serviceKey: string): Env {
  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const cache = new Map<string, { uid: string | null; at: number }>();
  return {
    async userFor(token) {
      const hash = await tokenHash(token);
      const hit = cache.get(hash);
      if (hit && Date.now() - hit.at < 60_000) return hit.uid;
      const { data, error } = await sb.from('mcp_tokens').select('id,user_id,last_used_at').eq('token_hash', hash).maybeSingle();
      if (error) throw new Error(`token lookup failed: ${error.message}`);
      const uid = (data?.user_id as string | undefined) ?? null;
      cache.set(hash, { uid, at: Date.now() });
      if (data && (!data.last_used_at || Date.now() - Date.parse(data.last_used_at as string) > 10 * 60_000)) {
        await sb.from('mcp_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', data.id);
      }
      return uid;
    },
    backendFor(uid) {
      return new SupabaseBackend(sb, uid);
    },
  };
}

export class SupabaseBackend implements Backend {
  constructor(
    private sb: SupabaseClient,
    readonly uid: string,
  ) {}

  private path(p: string): string {
    if (p.includes('..') || p.startsWith('/')) throw new Error('bad path');
    return `${this.uid}/${p}`;
  }

  async getRecord(kind: string, id: string): Promise<Row | null> {
    const { data, error } = await this.sb.from('records').select('kind,id,data,updated_at,deleted').eq('user_id', this.uid).eq('kind', kind).eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? ({ ...data, updated_at: Number(data.updated_at) } as Row) : null;
  }

  async listRecords(kind: string): Promise<Row[]> {
    const out: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.sb
        .from('records')
        .select('kind,id,data,updated_at,deleted')
        .eq('user_id', this.uid)
        .eq('kind', kind)
        .eq('deleted', false)
        .order('id')
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...(data as Row[]).map((r) => ({ ...r, updated_at: Number(r.updated_at) })));
      if ((data?.length ?? 0) < 1000) break;
    }
    return out;
  }

  async putRecord(row: Row): Promise<void> {
    const { error } = await this.sb.from('records').upsert({ user_id: this.uid, ...row }, { onConflict: 'user_id,kind,id' });
    if (error) throw new Error(error.message);
  }

  async putRecordIf(row: Row, path: string[], expected: string): Promise<boolean> {
    const col = path.length > 1 ? `data->${path.slice(0, -1).join('->')}->>${path[path.length - 1]}` : `data->>${path[0]}`;
    const { data, error } = await this.sb
      .from('records')
      .update({ data: row.data, updated_at: row.updated_at, deleted: row.deleted })
      .eq('user_id', this.uid)
      .eq('kind', row.kind)
      .eq('id', row.id)
      .eq(col, expected)
      .select('id');
    if (error) throw new Error(error.message);
    return (data?.length ?? 0) > 0;
  }

  async readFile(p: string): Promise<Uint8Array | null> {
    const { data, error } = await this.sb.storage.from(BUCKET).download(this.path(p));
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  }

  async writeFile(p: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { error } = await this.sb.storage.from(BUCKET).upload(this.path(p), bytes, { contentType, upsert: true });
    if (error) throw new Error(`upload failed: ${error.message}`);
  }

  async moveFile(from: string, to: string): Promise<void> {
    const { error } = await this.sb.storage.from(BUCKET).move(this.path(from), this.path(to));
    if (error) throw new Error(`move failed: ${error.message}`);
  }

  async copyFile(from: string, to: string): Promise<void> {
    const { error } = await this.sb.storage.from(BUCKET).copy(this.path(from), this.path(to));
    if (error) throw new Error(`copy failed: ${error.message}`);
  }

  async removeFiles(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const { error } = await this.sb.storage.from(BUCKET).remove(paths.map((p) => this.path(p)));
    if (error) throw new Error(error.message);
  }

  async listFiles(prefix: string): Promise<{ name: string; size: number }[]> {
    const { data, error } = await this.sb.storage.from(BUCKET).list(this.path(prefix), { limit: 100 });
    if (error) throw new Error(error.message);
    return (data ?? []).filter((f) => f.id).map((f) => ({ name: f.name, size: Number((f.metadata as { size?: number } | null)?.size ?? 0) }));
  }

  async signedUrl(p: string, seconds: number): Promise<string> {
    const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrl(this.path(p), seconds);
    if (error || !data) throw new Error(`link failed: ${error?.message}`);
    return data.signedUrl;
  }

  async signedUploadUrl(p: string): Promise<string> {
    const { data, error } = await this.sb.storage.from(BUCKET).createSignedUploadUrl(this.path(p), { upsert: true });
    if (error || !data) throw new Error(`upload link failed: ${error?.message}`);
    return data.signedUrl;
  }

  fetch(url: string, init?: RequestInit): Promise<Response> {
    return fetch(url, init);
  }

  now(): number {
    return Date.now();
  }

  sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}
