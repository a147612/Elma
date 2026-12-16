// A small stand-in for Google's OAuth and Drive v3 HTTP API, for tests: it
// answers the exact requests GoogleDrive makes (multipart and resumable
// uploads, appProperties queries, alt=media downloads).

type FakeFile = {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  description?: string;
  bytes: Uint8Array;
  createdTime: string;
  trashed: boolean;
};

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const unlatin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export class FakeGoogle {
  files = new Map<string, FakeFile>();
  /** refresh token → access token; a missing one is invalid_grant. */
  refresh = new Map<string, string>([['r1', 'a1']]);
  codes = new Map<string, { refresh: string; access: string; scope: string }>([
    ['good', { refresh: 'r1', access: 'a1', scope: 'https://www.googleapis.com/auth/drive.file' }],
    ['noscope', { refresh: 'r2', access: 'a2', scope: 'openid' }],
  ]);
  email = 'luke@example.com';
  uploads = 0;
  revoked: string[] = [];
  private n = 0;
  private sessions = new Map<string, Omit<FakeFile, 'bytes' | 'createdTime' | 'trashed' | 'id'>>();
  private clock = Date.UTC(2026, 11, 1);

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (b: unknown, status = 200, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json', ...headers } });

    if (url.host === 'oauth2.googleapis.com') {
      if (url.pathname === '/revoke') {
        this.revoked.push(url.searchParams.get('token') ?? '');
        return new Response('', { status: 200 });
      }
      const form = new URLSearchParams(String(init.body));
      if (form.get('client_secret') !== 'secret') return json({ error: 'invalid_client' }, 401);
      if (form.get('grant_type') === 'authorization_code') {
        const c = this.codes.get(form.get('code') ?? '');
        if (!c) return json({ error: 'invalid_grant' }, 400);
        return json({ access_token: c.access, refresh_token: c.refresh, expires_in: 3599, scope: c.scope, token_type: 'Bearer' });
      }
      const a = this.refresh.get(form.get('refresh_token') ?? '');
      return a ? json({ access_token: a, expires_in: 3599, scope: 'https://www.googleapis.com/auth/drive.file' }) : json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
    }

    const auth = new Headers(init.headers).get('authorization');
    if (![...this.refresh.values(), 'a1', 'a2'].some((a) => auth === `Bearer ${a}`)) return json({ error: { code: 401 } }, 401);

    const view = (f: FakeFile) => ({ id: f.id, name: f.name, size: String(f.bytes.length), createdTime: f.createdTime, trashed: f.trashed, appProperties: f.appProperties });
    const path = url.pathname;

    if (path === '/drive/v3/about') return json({ user: { emailAddress: this.email }, storageQuota: { limit: '16106127360', usage: String(this.used()) } });

    if (path === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const props = [...q.matchAll(/appProperties has \{ key='([^']*)' and value='([^']*)' \}/g)].map((m) => [m[1], m[2]]);
      const parent = /'([^']*)' in parents/.exec(q)?.[1];
      const list = [...this.files.values()].filter(
        (f) => !f.trashed && props.every(([k, v]) => f.appProperties[k] === v) && (!parent || f.parents.includes(parent)),
      );
      return json({ files: list.map(view) });
    }
    if (path === '/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(String(init.body));
      const f = this.add({ ...meta, bytes: new Uint8Array() });
      return json({ id: f.id });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (one) {
      const f = this.files.get(decodeURIComponent(one[1]));
      if (method === 'DELETE') {
        if (!f) return json({ error: { code: 404 } }, 404);
        this.files.delete(f.id);
        return new Response(null, { status: 204 });
      }
      if (!f) return json({ error: { code: 404 } }, 404);
      if (url.searchParams.get('alt') === 'media') return new Response(f.bytes.slice(), { status: 200, headers: { 'Content-Type': f.mimeType } });
      return json(view(f));
    }

    if (path === '/upload/drive/v3/files') {
      const type = url.searchParams.get('uploadType');
      if (type === 'multipart' && method === 'POST') {
        const ct = new Headers(init.headers).get('content-type') ?? '';
        const boundary = /boundary=(\S+)/.exec(ct)![1];
        const raw = latin1(new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer()));
        const parts = raw.split(`--${boundary}`).slice(1, -1);
        const body = (p: string) => p.slice(p.indexOf('\r\n\r\n') + 4, -2);
        const meta = JSON.parse(new TextDecoder().decode(unlatin1(body(parts[0]))));
        const f = this.add({ ...meta, bytes: unlatin1(body(parts[1])) });
        this.uploads++;
        return json({ id: f.id, size: String(f.bytes.length) });
      }
      if (type === 'resumable' && method === 'POST') {
        const meta = JSON.parse(String(init.body));
        const sid = `s${++this.n}`;
        this.sessions.set(sid, { name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, description: meta.description });
        return new Response(null, { status: 200, headers: { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${sid}` } });
      }
      if (type === 'resumable' && method === 'PUT') {
        const meta = this.sessions.get(url.searchParams.get('upload_id') ?? '');
        if (!meta) return json({ error: { code: 404 } }, 404);
        const bytes = new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
        const f = this.add({ ...meta, bytes });
        this.uploads++;
        return json({ id: f.id, size: String(bytes.length) });
      }
    }
    return json({ error: { code: 400, message: `fake: ${method} ${path}` } }, 400);
  };

  private add(m: { name: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string>; description?: string; bytes: Uint8Array }): FakeFile {
    const f: FakeFile = {
      id: `g${++this.n}`,
      name: m.name,
      mimeType: m.mimeType ?? 'application/octet-stream',
      parents: m.parents ?? ['root'],
      appProperties: m.appProperties ?? {},
      description: m.description,
      bytes: m.bytes,
      createdTime: new Date((this.clock += 1000)).toISOString(),
      trashed: false,
    };
    this.files.set(f.id, f);
    return f;
  }

  used(): number {
    let n = 0;
    for (const f of this.files.values()) n += f.bytes.length;
    return n;
  }

  byProp(k: string, v: string): FakeFile[] {
    return [...this.files.values()].filter((f) => f.appProperties[k] === v && !f.trashed);
  }

  text(id: string): string {
    return new TextDecoder().decode(this.files.get(id)!.bytes);
  }
}
