// Google OAuth and the few Drive v3 calls the backup needs, over fetch.
//
// Scope: drive.file only. エルマ sees nothing in Drive except the files and
// folders it made itself, which is all a backup needs and is the one Drive
// scope Google lets a personal app use without a security review.

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
/** Above this a file goes up as a resumable upload. */
const MULTIPART_MAX = 5 * 1024 * 1024;

export type GoogleApp = { clientId: string; clientSecret: string; redirectUri: string };

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Google refused the saved connection (revoked, expired in Testing mode, password change…). */
export class ReconnectError extends Error {
  constructor(msg = 'Google 雲端硬碟的連線失效了，請重新連接。') {
    super(msg);
    this.name = 'ReconnectError';
  }
}

export function authUrl(app: GoogleApp, state: string, loginHint?: string | null): string {
  const p = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    // Always ask, so Google always hands out a refresh token.
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  if (loginHint) p.set('login_hint', loginHint);
  return `${AUTH_URL}?${p}`;
}

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };

async function tokenCall(f: Fetch, body: Record<string, string>): Promise<TokenReply> {
  const res = await f(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  const j = (await res.json().catch(() => ({}))) as TokenReply;
  if (!res.ok || j.error) {
    if (j.error === 'invalid_grant') throw new ReconnectError();
    if (j.error === 'invalid_client' || j.error === 'unauthorized_client') throw new Error('Google 用戶端設定不對（GOOGLE_CLIENT_ID／GOOGLE_CLIENT_SECRET）。');
    throw new Error(`Google 登入失敗：${j.error_description || j.error || res.status}`);
  }
  return j;
}

/** The code Google sent back → a refresh token (and a first access token). */
export async function exchangeCode(f: Fetch, app: GoogleApp, code: string): Promise<{ refresh: string; access: string }> {
  const j = await tokenCall(f, {
    code,
    client_id: app.clientId,
    client_secret: app.clientSecret,
    redirect_uri: app.redirectUri,
    grant_type: 'authorization_code',
  });
  if (!(j.scope ?? '').split(' ').includes(DRIVE_SCOPE)) throw new Error('沒有勾選「存取エルマ建立的雲端硬碟檔案」，請重新連接並勾選。');
  if (!j.refresh_token || !j.access_token) throw new Error('Google 沒有給長期連線，請重新連接。');
  return { refresh: j.refresh_token, access: j.access_token };
}

export async function accessToken(f: Fetch, app: GoogleApp, refresh: string): Promise<string> {
  const j = await tokenCall(f, {
    refresh_token: refresh,
    client_id: app.clientId,
    client_secret: app.clientSecret,
    grant_type: 'refresh_token',
  });
  if (!j.access_token) throw new ReconnectError();
  return j.access_token;
}

export async function revoke(f: Fetch, token: string): Promise<void> {
  await f(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(() => {});
}

// ---- Drive -------------------------------------------------------------------------

export type DriveFile = {
  id: string;
  name: string;
  size?: string;
  createdTime?: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
};

export type About = { email: string | null; usage: number | null; limit: number | null };

/** The Drive calls the backup makes. Tests use an in-memory one. */
export interface Drive {
  about(): Promise<About>;
  /** A file or folder, or null if it is gone or in the trash. */
  get(id: string): Promise<DriveFile | null>;
  /** Files (not trashed) whose appProperties contain these pairs, optionally inside a folder. */
  find(props: Record<string, string>, parent?: string): Promise<DriveFile[]>;
  folder(name: string, props: Record<string, string>, parent?: string): Promise<string>;
  upload(meta: { name: string; mime: string; parent: string; props: Record<string, string>; description?: string }, body: Blob): Promise<{ id: string; size: number }>;
  download(id: string): Promise<Blob>;
  remove(id: string): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

function q(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

const FIELDS = 'id,name,size,createdTime,trashed,appProperties';

export class GoogleDrive implements Drive {
  constructor(
    private f: Fetch,
    private token: string,
  ) {}

  private async call(url: string, init: RequestInit = {}, tries = 3): Promise<Response> {
    for (let i = 0; ; i++) {
      const res = await this.f(url, { ...init, headers: { Authorization: `Bearer ${this.token}`, ...(init.headers as Record<string, string>) } });
      if (res.ok || res.status === 404) return res;
      const retry = res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit|userRateLimit/i.test(await res.clone().text()));
      if (!retry || i >= tries - 1) {
        const text = await res.text().catch(() => '');
        if (res.status === 401) throw new ReconnectError();
        if (res.status === 403 && /storageQuotaExceeded/.test(text)) throw new DriveError(403, 'Google 雲端硬碟的空間滿了。');
        if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(text)) throw new DriveError(403, 'Google Cloud 專案還沒啟用 Google Drive API。');
        throw new DriveError(res.status, `Google 雲端硬碟回應 ${res.status}：${text.slice(0, 200)}`);
      }
      await new Promise((r) => setTimeout(r, 600 * 2 ** i));
    }
  }

  async about(): Promise<About> {
    const res = await this.call(`${API}/about?fields=user(emailAddress),storageQuota(limit,usage)`);
    const j = (await res.json()) as { user?: { emailAddress?: string }; storageQuota?: { limit?: string; usage?: string } };
    return {
      email: j.user?.emailAddress ?? null,
      usage: j.storageQuota?.usage ? Number(j.storageQuota.usage) : null,
      limit: j.storageQuota?.limit ? Number(j.storageQuota.limit) : null,
    };
  }

  async get(id: string): Promise<DriveFile | null> {
    const res = await this.call(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}`);
    if (res.status === 404) return null;
    const j = (await res.json()) as DriveFile;
    return j.trashed ? null : j;
  }

  async find(props: Record<string, string>, parent?: string): Promise<DriveFile[]> {
    const terms = Object.entries(props).map(([k, v]) => `appProperties has { key=${q(k)} and value=${q(v)} }`);
    terms.push('trashed = false');
    if (parent) terms.push(`${q(parent)} in parents`);
    const out: DriveFile[] = [];
    let page = '';
    do {
      const p = new URLSearchParams({ q: terms.join(' and '), fields: `nextPageToken,files(${FIELDS})`, pageSize: '1000', spaces: 'drive' });
      if (page) p.set('pageToken', page);
      const res = await this.call(`${API}/files?${p}`);
      const j = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      out.push(...(j.files ?? []));
      page = j.nextPageToken ?? '';
    } while (page);
    return out;
  }

  async folder(name: string, props: Record<string, string>, parent?: string): Promise<string> {
    const res = await this.call(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name, mimeType: FOLDER, appProperties: props, ...(parent ? { parents: [parent] } : {}) }),
    });
    return ((await res.json()) as { id: string }).id;
  }

  async upload(meta: { name: string; mime: string; parent: string; props: Record<string, string>; description?: string }, body: Blob): Promise<{ id: string; size: number }> {
    const metadata = JSON.stringify({ name: meta.name, mimeType: meta.mime, parents: [meta.parent], appProperties: meta.props, ...(meta.description ? { description: meta.description } : {}) });
    let res: Response;
    if (body.size <= MULTIPART_MAX) {
      const boundary = `elma${crypto.randomUUID().replace(/-/g, '')}`;
      const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${meta.mime}\r\n\r\n`;
      const multipart = new Blob([head, body, `\r\n--${boundary}--\r\n`]);
      res = await this.call(`${UPLOAD}/files?uploadType=multipart&fields=id,size`, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: multipart,
      });
    } else {
      const start = await this.call(`${UPLOAD}/files?uploadType=resumable&fields=id,size`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': meta.mime, 'X-Upload-Content-Length': String(body.size) },
        body: metadata,
      });
      const where = start.headers.get('location');
      if (!where) throw new DriveError(start.status, 'Google 雲端硬碟沒有給上傳位置。');
      res = await this.call(where, { method: 'PUT', headers: { 'Content-Type': meta.mime }, body });
    }
    const j = (await res.json()) as { id: string; size?: string };
    return { id: j.id, size: Number(j.size ?? body.size) };
  }

  async download(id: string): Promise<Blob> {
    const res = await this.call(`${API}/files/${encodeURIComponent(id)}?alt=media`);
    if (res.status === 404) throw new DriveError(404, '雲端硬碟裡找不到這個備份檔（可能被刪掉了）。');
    return res.blob();
  }

  async remove(id: string): Promise<void> {
    await this.call(`${API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}
