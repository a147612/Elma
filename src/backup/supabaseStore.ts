import type { SupabaseClient } from '@supabase/supabase-js';
import type { Rec } from './plan';
import { seal, unseal } from './seal';
import { SKIP_KINDS } from './plan';
import type { State, Store } from './store';

// The store on Supabase, used with the project's service key inside the
// Edge Function. Table drive_backup (0003_drive_backup.sql) has no policies:
// the app never reads it directly, only through the function.

const BUCKET = 'elma';

type DbRow = {
  user_id: string;
  refresh_token: string | null;
  email: string | null;
  folder_id: string | null;
  files_folder_id: string | null;
  backups: State['backups'] | null;
  progress: State['progress'];
  quota: State['quota'];
  last_run_at: string | null;
  last_ok_at: string | null;
  last_result: State['lastResult'];
  last_error: string | null;
  reconnect: boolean | null;
  running_until: string | null;
  oauth_state: string | null;
  oauth_expires: string | null;
  oauth_back: string | null;
};

const ms = (t: string | null): number | null => (t ? Date.parse(t) : null);
const iso = (t: number | null | undefined): string | null => (t ? new Date(t).toISOString() : null);

export class SupabaseStore implements Store {
  constructor(
    private sb: SupabaseClient,
    /** Encrypts the refresh token (the Google client secret). */
    private secret: string,
  ) {}

  private async toState(r: DbRow): Promise<State> {
    const refresh = r.refresh_token ? await unseal(r.refresh_token, this.secret) : null;
    return {
      uid: r.user_id,
      refresh,
      email: r.email,
      folder: r.folder_id,
      filesFolder: r.files_folder_id,
      backups: r.backups ?? [],
      progress: r.progress,
      quota: r.quota,
      lastRunAt: ms(r.last_run_at),
      lastOkAt: ms(r.last_ok_at),
      lastResult: r.last_result,
      error: r.last_error,
      // A token sealed with an older client secret cannot be used: connect again.
      reconnect: !!r.reconnect || (!!r.refresh_token && !refresh),
      runningUntil: ms(r.running_until),
      oauth: r.oauth_state ? { hash: r.oauth_state, expires: ms(r.oauth_expires) ?? 0, back: r.oauth_back ?? '' } : null,
    };
  }

  private async toRow(p: Partial<State>): Promise<Partial<DbRow>> {
    const r: Partial<DbRow> = {};
    if ('refresh' in p) r.refresh_token = p.refresh ? await seal(p.refresh, this.secret) : null;
    if ('email' in p) r.email = p.email ?? null;
    if ('folder' in p) r.folder_id = p.folder ?? null;
    if ('filesFolder' in p) r.files_folder_id = p.filesFolder ?? null;
    if ('backups' in p) r.backups = p.backups ?? [];
    if ('progress' in p) r.progress = p.progress ?? null;
    if ('quota' in p) r.quota = p.quota ?? null;
    if ('lastRunAt' in p) r.last_run_at = iso(p.lastRunAt);
    if ('lastOkAt' in p) r.last_ok_at = iso(p.lastOkAt);
    if ('lastResult' in p) r.last_result = p.lastResult ?? null;
    if ('error' in p) r.last_error = p.error ? p.error.slice(0, 500) : null;
    if ('reconnect' in p) r.reconnect = !!p.reconnect;
    if ('runningUntil' in p) r.running_until = iso(p.runningUntil);
    if ('oauth' in p) {
      r.oauth_state = p.oauth?.hash ?? null;
      r.oauth_expires = iso(p.oauth?.expires);
      r.oauth_back = p.oauth?.back ?? null;
    }
    return r;
  }

  async get(uid: string): Promise<State | null> {
    const { data, error } = await this.sb.from('drive_backup').select('*').eq('user_id', uid).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? this.toState(data as DbRow) : null;
  }

  async save(uid: string, patch: Partial<State>): Promise<void> {
    const row = { user_id: uid, ...(await this.toRow(patch)), updated_at: new Date().toISOString() };
    const { error } = await this.sb.from('drive_backup').upsert(row, { onConflict: 'user_id' });
    if (error) throw new Error(error.message);
  }

  async connected(): Promise<string[]> {
    const { data, error } = await this.sb.from('drive_backup').select('user_id').not('refresh_token', 'is', null);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => r.user_id as string);
  }

  async byOauth(hash: string): Promise<State | null> {
    const { data, error } = await this.sb.from('drive_backup').select('*').eq('oauth_state', hash).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? this.toState(data as DbRow) : null;
  }

  async lock(uid: string, until: number, now: number): Promise<boolean> {
    // Free (never taken) or expired; each update is atomic on its own.
    const take = () => this.sb.from('drive_backup').update({ running_until: iso(until) }).eq('user_id', uid);
    for (const q of [() => take().is('running_until', null), () => take().lt('running_until', iso(now)!)]) {
      const { data, error } = await q().select('user_id');
      if (error) throw new Error(error.message);
      if ((data ?? []).length > 0) return true;
    }
    return false;
  }

  async unlock(uid: string): Promise<void> {
    const { error } = await this.sb.from('drive_backup').update({ running_until: null }).eq('user_id', uid);
    if (error) throw new Error(error.message);
  }

  async records(uid: string, withDeleted = false): Promise<Rec[]> {
    const out: Rec[] = [];
    for (let from = 0; ; from += 1000) {
      let q = this.sb.from('records').select('kind,id,data,updated_at,deleted').eq('user_id', uid);
      if (!withDeleted) q = q.eq('deleted', false);
      const { data, error } = await q.order('kind').order('id').range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as Rec[]).map((r) => ({ ...r, updated_at: Number(r.updated_at) })));
      if ((data?.length ?? 0) < 1000) break;
    }
    return out;
  }

  async newestChange(uid: string): Promise<number> {
    const { data, error } = await this.sb
      .from('records')
      .select('server_updated_at')
      .eq('user_id', uid)
      .not('kind', 'in', `(${[...SKIP_KINDS].join(',')})`)
      .order('server_updated_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? Date.parse(data[0].server_updated_at as string) : 0;
  }

  async putRecords(uid: string, rows: Rec[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200).map((r) => ({ user_id: uid, kind: r.kind, id: r.id, data: r.data, updated_at: r.updated_at, deleted: !!r.deleted }));
      const { error } = await this.sb.from('records').upsert(chunk, { onConflict: 'user_id,kind,id' });
      if (error) throw new Error(error.message);
    }
  }

  private path(uid: string, id: string): string {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error(`bad file id ${id}`);
    return `${uid}/${id}`;
  }

  async getFile(uid: string, id: string): Promise<Blob | null> {
    const { data, error } = await this.sb.storage.from(BUCKET).download(this.path(uid, id));
    if (error) {
      const status = (error as { status?: number; statusCode?: string }).status ?? Number((error as { statusCode?: string }).statusCode);
      if (status === 404 || status === 400 || /not.?found/i.test(error.message)) return null;
      throw new Error(`Storage: ${error.message}`);
    }
    return data;
  }

  async putFile(uid: string, id: string, blob: Blob, mime: string): Promise<void> {
    const { error } = await this.sb.storage.from(BUCKET).upload(this.path(uid, id), blob, { upsert: true, contentType: mime });
    if (error) throw new Error(`Storage: ${error.message}`);
  }

  async fileIds(uid: string): Promise<Set<string>> {
    const out = new Set<string>();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await this.sb.storage.from(BUCKET).list(uid, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(`Storage: ${error.message}`);
      for (const f of data ?? []) if (f.id) out.add(f.name);
      if ((data?.length ?? 0) < 1000) break;
    }
    return out;
  }
}
