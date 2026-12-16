import { accessToken, authUrl, exchangeCode, GoogleDrive, ReconnectError, revoke, type Fetch, type GoogleApp } from './google';
import { isDue, type RestoreMode } from './plan';
import { runBackup, runRestore, type Ctx } from './run';
import type { State, Store } from './store';

// HTTP side of the backup server (Supabase Edge Function elma-backup).
//
//   GET  /                 health check
//   GET  /status           the signed-in user's backup state      (app, Supabase sign-in)
//   POST /connect {back}   → Google sign-in URL                     (app)
//   GET  /oauth            Google sends the user back here; saves the connection
//   POST /run              back up now                              (app)
//   POST /restore {backup, mode, dry}                               (app)
//   POST /disconnect                                                (app)
//   POST /cron             backs up every user who is due           (pg_cron, every 10 min)

export type Env = {
  store: Store;
  /** Null until GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set. */
  google: GoogleApp | null;
  fetch: Fetch;
  /** The user a Supabase access token belongs to. */
  userFor(jwt: string): Promise<string | null>;
  /** Keep working after the response is sent. */
  waitUntil(p: Promise<unknown>): void;
  now(): number;
  /** The worker is stopped around this time (ms); work must end before. */
  hardStop: number;
  /** Where the app may ask to be sent back to after Google. */
  appUrls: string[];
  /** Longest a run copies files before leaving the rest for the next run. */
  budgetMs?: number;
};

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
}

function fail(message: string, status = 400): Response {
  return json({ error: message }, status);
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Only back to the app itself (no open redirect). */
export function allowedBack(back: unknown, appUrls: string[]): string | null {
  if (typeof back !== 'string' || back.length > 500) return null;
  let u: URL;
  try {
    u = new URL(back);
  } catch {
    return null;
  }
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (!local && u.protocol !== 'https:') return null;
  if (!local && !appUrls.some((p) => back.startsWith(p))) return null;
  return back;
}

function withParams(back: string, params: Record<string, string>): string {
  // The app routes on the hash (#/settings), so the result goes after it.
  const q = new URLSearchParams(params).toString();
  return back + (back.split('#').pop()!.includes('?') ? '&' : '?') + q;
}

function redirect(to: string): Response {
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
}

function route(req: Request): string {
  const parts = new URL(req.url).pathname.split('/').filter(Boolean);
  const i = parts.indexOf('elma-backup');
  return (i >= 0 ? parts.slice(i + 1) : parts.slice(-1)).join('/');
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function publicStatus(s: State | null, env: Env) {
  const now = env.now();
  return {
    configured: !!env.google,
    connected: !!s?.refresh,
    email: s?.email ?? null,
    reconnect: !!s?.reconnect,
    running: !!(s?.runningUntil && s.runningUntil > now),
    progress: s?.progress ?? null,
    lastRunAt: s?.lastRunAt ?? null,
    lastOkAt: s?.lastOkAt ?? null,
    lastResult: s?.lastResult ?? null,
    error: s?.error ?? null,
    quota: s?.quota ?? null,
    folderUrl: s?.folder ? `https://drive.google.com/drive/folders/${s.folder}` : null,
    backups: (s?.backups ?? []).map((b) => ({ id: b.id, at: b.at, scores: b.scores, records: b.records, bytes: b.bytes, missing: b.missing ?? 0 })),
  };
}

export type DriveStatus = ReturnType<typeof publicStatus>;

/** Drive for a user, with a fresh access token. A dead connection is saved as such. */
async function driveFor(env: Env, s: State): Promise<GoogleDrive> {
  if (!env.google) throw new Error('伺服器還沒設定 Google 用戶端。');
  if (!s.refresh) throw new ReconnectError('還沒連接 Google 雲端硬碟。');
  try {
    return new GoogleDrive(env.fetch, await accessToken(env.fetch, env.google, s.refresh));
  } catch (e) {
    if (e instanceof ReconnectError) await env.store.save(s.uid, { reconnect: true, error: e.message });
    throw e;
  }
}

function deadline(env: Env, start: number): number {
  return Math.min(start + (env.budgetMs ?? 100_000), env.hardStop - 25_000);
}

/** One backup for one user, holding the lock. Errors are saved for the app to show. */
export async function backupUser(env: Env, uid: string, start = env.now(), pin?: string): Promise<string> {
  const stop = deadline(env, start);
  if (stop - env.now() < 10_000) return 'no time';
  if (!(await env.store.lock(uid, stop + 20_000, env.now()))) return 'busy';
  try {
    const s = await env.store.get(uid);
    if (!s?.refresh) return 'not connected';
    await env.store.save(uid, { lastRunAt: env.now() });
    try {
      const drive = await driveFor(env, s);
      const ctx: Ctx = { store: env.store, drive, now: env.now, deadline: stop };
      const r = await runBackup(s, ctx, { pin });
      const quota = await drive.about().catch(() => null);
      await env.store.save(uid, {
        ...r.state,
        lastResult: r.result,
        error: null,
        reconnect: false,
        ...(r.result !== 'partial' ? { lastOkAt: env.now() } : {}),
        ...(quota ? { quota: { usage: quota.usage, limit: quota.limit } } : {}),
      });
      return r.result;
    } catch (e) {
      console.error('[elma-backup]', uid, e);
      await env.store.save(uid, { error: errText(e), lastResult: null, progress: null, ...(e instanceof ReconnectError ? { reconnect: true } : {}) });
      return 'failed';
    }
  } finally {
    await env.store.unlock(uid);
  }
}

/** Every connected user whose backup is due (called by the schedule). */
export async function backupDue(env: Env): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const start = env.now();
  for (const uid of await env.store.connected()) {
    const s = await env.store.get(uid);
    if (!s) continue;
    const due = isDue(
      {
        connected: !!s.refresh,
        runningUntil: s.runningUntil,
        lastRunAt: s.lastRunAt,
        partial: s.lastResult === 'partial',
        failed: !!s.error,
        reconnect: s.reconnect,
      },
      env.now(),
    );
    out[uid] = due ? await backupUser(env, uid, start) : 'not due';
  }
  return out;
}

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const j = await req.json();
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function oauthReturn(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') ?? '';
  const s = state ? await env.store.byOauth(await sha256(state)) : null;
  if (!s?.oauth || s.oauth.expires < env.now()) {
    return new Response('這個連結過期了。請回到エルマ，在 設定 › 資料與備份 › Google 雲端硬碟備份 再按一次「連接」。\n', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  const back = s.oauth.back;
  await env.store.save(s.uid, { oauth: null });
  const err = url.searchParams.get('error');
  if (err) return redirect(withParams(back, { drive: 'error', msg: err === 'access_denied' ? '已取消連接。' : `Google：${err}` }));
  try {
    if (!env.google) throw new Error('伺服器還沒設定 Google 用戶端。');
    const tok = await exchangeCode(env.fetch, env.google, url.searchParams.get('code') ?? '');
    const about = await new GoogleDrive(env.fetch, tok.access).about();
    const sameAccount = !!about.email && about.email === s.email;
    await env.store.save(s.uid, {
      refresh: tok.refresh,
      email: about.email,
      reconnect: false,
      error: null,
      quota: { usage: about.usage, limit: about.limit },
      // Another Google account: its Drive has none of the old folders.
      ...(sameAccount ? {} : { folder: null, filesFolder: null, backups: [], lastResult: null, lastOkAt: null }),
    });
    // The first backup starts right away.
    env.waitUntil(backupUser(env, s.uid));
    return redirect(withParams(back, { drive: 'ok' }));
  } catch (e) {
    console.error('[elma-backup] oauth', e);
    return redirect(withParams(back, { drive: 'error', msg: errText(e) }));
  }
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const start = env.now();
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const r = route(req);

  if (req.method === 'GET' && r === '') {
    const lines = [
      'エルマ 備份 server (Google 雲端硬碟).',
      `Google client: ${env.google ? 'configured' : 'not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)'}`,
      ...(env.google ? [`Redirect URI: ${env.google.redirectUri}`] : []),
    ];
    return new Response(lines.join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
  }
  if (req.method === 'GET' && r === 'oauth') return oauthReturn(req, env);
  if (req.method === 'POST' && r === 'cron') {
    env.waitUntil(backupDue(env).catch((e) => console.error('[elma-backup] cron', e)));
    return json({ ok: true }, 202);
  }

  // Everything else is the app, signed in to エルマ's cloud.
  const jwt = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]?.trim();
  const uid = jwt ? await env.userFor(jwt) : null;
  if (!uid) return fail('請先登入エルマ的雲端同步。', 401);

  if (req.method === 'GET' && r === 'status') return json(publicStatus(await env.store.get(uid), env));
  if (req.method !== 'POST') return fail('Not found', 404);
  const b = await body(req);

  switch (r) {
    case 'connect': {
      if (!env.google) return fail('伺服器還沒設定 Google 用戶端（GOOGLE_CLIENT_ID／GOOGLE_CLIENT_SECRET）。', 503);
      const back = allowedBack(b.back, env.appUrls);
      if (!back) return fail('back: not an エルマ address');
      const state = randomToken();
      const cur = await env.store.get(uid);
      await env.store.save(uid, { oauth: { hash: await sha256(state), expires: env.now() + 20 * 60_000, back } });
      return json({ url: authUrl(env.google, state, cur?.email) });
    }
    case 'run': {
      const s = await env.store.get(uid);
      if (!s?.refresh) return fail('還沒連接 Google 雲端硬碟。', 409);
      if (s.runningUntil && s.runningUntil > env.now()) return json({ started: false, running: true });
      env.waitUntil(backupUser(env, uid, start));
      return json({ started: true });
    }
    case 'restore': {
      const id = typeof b.backup === 'string' ? b.backup : '';
      const mode: RestoreMode = b.mode === 'all' ? 'all' : 'missing';
      const dry = b.dry === true;
      const s = await env.store.get(uid);
      if (!s?.refresh) return fail('還沒連接 Google 雲端硬碟。', 409);
      if (!id) return fail('backup: missing');
      try {
        if (dry) {
          const drive = await driveFor(env, s);
          return json(await runRestore(s, { store: env.store, drive, now: env.now, deadline: deadline(env, start) }, id, mode, true));
        }
        // First back up how things are now, so the restore can be undone.
        const before = await backupUser(env, uid, start, id);
        if (before === 'busy' || before === 'partial' || before === 'no time') return json({ busy: true, error: '正在備份現在的狀態，等一下再按一次還原。' }, 409);
        if (before === 'failed') {
          const after = await env.store.get(uid);
          return fail(`還原前的備份失敗：${after?.error ?? ''}`, 502);
        }
        const stop = deadline(env, start);
        if (!(await env.store.lock(uid, stop + 20_000, env.now()))) return json({ busy: true, error: '正在備份，等一下再按一次還原。' }, 409);
        try {
          const fresh = (await env.store.get(uid))!;
          const drive = await driveFor(env, fresh);
          return json(await runRestore(fresh, { store: env.store, drive, now: env.now, deadline: stop }, id, mode));
        } finally {
          await env.store.unlock(uid);
        }
      } catch (e) {
        console.error('[elma-backup] restore', e);
        return fail(errText(e), e instanceof ReconnectError ? 409 : 502);
      }
    }
    case 'disconnect': {
      const s = await env.store.get(uid);
      if (s?.refresh) await revoke(env.fetch, s.refresh);
      // Folders and the list of backups stay, so connecting the same account again carries on.
      await env.store.save(uid, { refresh: null, reconnect: false, error: null, progress: null, oauth: null });
      return json({ ok: true });
    }
    default:
      return fail('Not found', 404);
  }
}
