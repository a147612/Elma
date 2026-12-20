// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { allowedBack, backupDue, backupUser, handle, sha256, type Env } from './server';
import { dayKey, filesOf, isDue, restorePlan, retention, snapshotName, type BackupEntry, type Rec, type Snapshot } from './plan';
import { MemStore } from './store';
import { FakeGoogle } from './testGoogle';
import { seal, unseal } from './seal';

const UID = 'u1';
const APP = 'https://a147612.github.io/Elma/';
const DAY = 86_400_000;

function bytes(n: number, seed = 1): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 0xff;
  return b;
}

function score(id: string, title: string, extra: Record<string, unknown> = {}): Rec {
  return {
    kind: 'score',
    id,
    updated_at: 100,
    data: {
      title,
      tags: [],
      categoryIds: ['c1'],
      source: 'pdf',
      files: [{ id: `${id}-pdf`, role: 'pdf', mime: 'application/pdf', size: 10 }],
      thumbId: `${id}-thumb`,
      pageCount: 1,
      createdAt: 1,
      music: {
        file: { id: `${id}-mei`, role: 'mei', mime: 'application/x-mei+gzip', size: 5 },
        original: { id: `${id}-mxl`, role: 'musicxml', mime: 'application/vnd.recordare.musicxml', size: 5, name: 'x.mxl' },
        from: 'omr',
        fixes: 0,
        at: 1,
      },
      ...extra,
    },
  };
}

type World = { store: MemStore; google: FakeGoogle; env: Env; clock: { t: number }; pending: Promise<unknown>[] };

async function world(opts: { budget?: number } = {}): Promise<World> {
  const store = new MemStore();
  const google = new FakeGoogle();
  const clock = { t: Date.UTC(2026, 11, 16, 12) };
  const pending: Promise<unknown>[] = [];
  const env: Env = {
    store,
    google: { clientId: 'cid', clientSecret: 'secret', redirectUri: 'https://x.supabase.co/functions/v1/elma-backup/oauth' },
    fetch: google.fetch,
    userFor: async (jwt) => (jwt === 'jwt-u1' ? UID : jwt === 'jwt-u2' ? 'u2' : null),
    waitUntil: (p) => void pending.push(p),
    now: () => clock.t,
    get hardStop() {
      return clock.t + 150_000;
    },
    appUrls: [APP],
    budgetMs: opts.budget,
  };
  // A library: two scores, a category with a cover, marks, a diary entry and the GitHub token.
  store.write(UID, score('s1', 'Butter-Fly'));
  store.write(UID, { ...score('s2', '晴る'), data: { ...score('s2', '晴る').data, source: 'images', files: [1, 2].map((i) => ({ id: `s2-p${i}`, role: 'page', mime: 'image/jpeg', size: 9 })) } });
  store.write(UID, { kind: 'category', id: 'c1', updated_at: 100, data: { name: 'ヨルシカ', coverId: 'c1-cover', sortOrder: 1, createdAt: 1 } });
  store.write(UID, { kind: 'annotation', id: 's1:0', updated_at: 100, data: { scoreId: 's1', page: 0, items: [{ id: 'i1', u: 100, t: 'finger', x: 1, y: 2, text: '1', size: 1 }] } });
  store.write(UID, { kind: 'session', id: 'se1', updated_at: 100, data: { scoreId: 's1', startedAt: 1, durationSec: 60, pages: [0] } });
  store.write(UID, { kind: 'config', id: 'github', updated_at: 100, data: { value: { token: 'github_pat_secret' } } });
  const ids = ['s1-pdf', 's1-thumb', 's1-mei', 's1-mxl', 's2-p1', 's2-p2', 's2-thumb', 's2-mei', 's2-mxl', 'c1-cover'];
  ids.forEach((id, i) => store.storage.set(UID, (store.storage.get(UID) ?? new Map()).set(id, new Blob([bytes(100 + i, i)]))));
  return { store, google, env, clock, pending };
}

async function connect(w: World, jwt = 'jwt-u1') {
  const r = await handle(new Request('https://x/functions/v1/elma-backup/connect', { method: 'POST', headers: { Authorization: `Bearer ${jwt}` }, body: JSON.stringify({ back: `${APP}#/settings` }) }), w.env);
  const { url } = (await r.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  const back = await handle(new Request(`https://x/functions/v1/elma-backup/oauth?code=good&state=${state}`), w.env);
  await Promise.all(w.pending.splice(0));
  return { url, back, state };
}

async function status(w: World, jwt = 'jwt-u1') {
  const r = await handle(new Request('https://x/functions/v1/elma-backup/status', { headers: { Authorization: `Bearer ${jwt}` } }), w.env);
  return r.json() as Promise<{ connected: boolean; email: string; backups: { id: string; scores: number }[]; lastResult: string; error: string | null; reconnect: boolean; progress: unknown; quota: unknown }>;
}

function snapshotOf(w: World, id: string): Snapshot {
  return JSON.parse(w.google.text(id)) as Snapshot;
}

describe('connecting Google', () => {
  it('signs in with Google, comes back to the app and makes the first backup', async () => {
    const w = await world();
    const { url, back } = await connect(w);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('redirect_uri')).toBe('https://x.supabase.co/functions/v1/elma-backup/oauth');
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe(`${APP}#/settings?drive=ok`);

    const st = await status(w);
    expect(st.connected).toBe(true);
    expect(st.email).toBe('luke@example.com');
    expect(st.lastResult).toBe('done');
    expect(st.backups).toHaveLength(1);
    expect(st.backups[0].scores).toBe(2);
    expect(st.quota).toBeTruthy();
    // The state is single-use and the token is not in the status.
    expect(JSON.stringify(st)).not.toContain('r1');
    expect((await w.store.get(UID))!.oauth).toBeNull();
  });

  it('refuses expired or unknown states, a cancel and addresses outside the app', async () => {
    const w = await world();
    const bad = await handle(new Request('https://x/functions/v1/elma-backup/oauth?code=good&state=nope'), w.env);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('過期');

    const r = await handle(new Request('https://x/functions/v1/elma-backup/connect', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: JSON.stringify({ back: `${APP}#/settings` }) }), w.env);
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get('state')!;
    const cancel = await handle(new Request(`https://x/functions/v1/elma-backup/oauth?error=access_denied&state=${state}`), w.env);
    expect(cancel.headers.get('location')).toContain('drive=error');
    expect(decodeURIComponent(cancel.headers.get('location')!)).toContain('已取消');

    expect(allowedBack('https://evil.example/#/settings', [APP])).toBeNull();
    expect(allowedBack('https://a147612.github.io.evil.example/', [APP])).toBeNull();
    expect(allowedBack('javascript:alert(1)', [APP])).toBeNull();
    expect(allowedBack('http://localhost:5173/#/settings', [APP])).toBe('http://localhost:5173/#/settings');
    expect(allowedBack(`${APP}#/settings`, [APP])).toBe(`${APP}#/settings`);
  });

  it('asks again when the Drive permission box was left unticked', async () => {
    const w = await world();
    const r = await handle(new Request('https://x/functions/v1/elma-backup/connect', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: JSON.stringify({ back: `${APP}#/settings` }) }), w.env);
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get('state')!;
    const back = await handle(new Request(`https://x/functions/v1/elma-backup/oauth?code=noscope&state=${state}`), w.env);
    expect(decodeURIComponent(back.headers.get('location')!)).toContain('勾選');
    expect((await status(w)).connected).toBe(false);
  });

  it('needs a signed-in user and a configured client', async () => {
    const w = await world();
    expect((await handle(new Request('https://x/functions/v1/elma-backup/status'), w.env)).status).toBe(401);
    w.env.google = null;
    const r = await handle(new Request('https://x/functions/v1/elma-backup/connect', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: '{}' }), w.env);
    expect(r.status).toBe(503);
    const health = await handle(new Request('https://x/functions/v1/elma-backup'), w.env);
    expect(await health.text()).toContain('not configured');
  });
});

describe('backing up', () => {
  it('copies every file once under a readable name and writes a snapshot without secrets', async () => {
    const w = await world();
    await connect(w);
    const root = w.google.byProp('elma', 'root');
    expect(root.map((f) => f.name)).toEqual(['エルマ 備份']);
    const files = w.google.byProp('elma', 'file');
    expect(files).toHaveLength(10);
    const names = files.map((f) => f.name).sort();
    expect(names).toContain('Butter-Fly · 原譜.pdf');
    expect(names).toContain('Butter-Fly · 可播放樂譜.mei.gz');
    expect(names).toContain('Butter-Fly · 辨識原稿.mxl');
    expect(names).toContain('晴る · 第 2 頁.jpg');
    expect(names).toContain('分類 ヨルシカ · 封面.jpg');
    // Bytes arrive intact (binary through multipart).
    const pdf = files.find((f) => f.name === 'Butter-Fly · 原譜.pdf')!;
    expect(Array.from(pdf.bytes)).toEqual(Array.from(bytes(100, 0)));

    const [snapFile] = w.google.byProp('elma', 'backup');
    expect(snapFile.name).toBe(snapshotName(w.clock.t));
    expect(snapFile.name).toBe('エルマ 備份 2026-12-16 20.00.json');
    const snap = snapshotOf(w, snapFile.id);
    expect(snap.counts).toEqual({ score: 2, category: 1, annotation: 1, session: 1 });
    expect(JSON.stringify(snap)).not.toContain('github_pat_secret');
    expect(Object.keys(snap.files)).toHaveLength(10);
  });

  it('does nothing when nothing changed, and only copies new files when something did', async () => {
    const w = await world();
    await connect(w);
    const uploads = w.google.uploads;
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('unchanged');
    expect(w.google.uploads).toBe(uploads);

    // A new score with one new PDF.
    w.store.write(UID, { ...score('s3', 'ただ君に晴れ'), data: { ...score('s3', 'ただ君に晴れ').data, music: null, thumbId: null } });
    w.store.storage.get(UID)!.set('s3-pdf', new Blob([bytes(50)]));
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('done');
    expect(w.google.uploads).toBe(uploads + 2); // the PDF and the snapshot
    const st = await status(w);
    expect(st.backups).toHaveLength(2);
    expect(st.backups[0].scores).toBe(3);
  });

  it('copies a large file with a resumable upload', async () => {
    const w = await world();
    w.store.storage.get(UID)!.set('s1-pdf', new Blob([bytes(6 * 1024 * 1024)]));
    await connect(w);
    const pdf = w.google.byProp('elma', 'file').find((f) => f.name.endsWith('原譜.pdf') && f.name.startsWith('Butter'))!;
    expect(pdf.bytes.length).toBe(6 * 1024 * 1024);
  });

  it('stops at the time limit and carries on in the next run', async () => {
    const w = await world({ budget: 40_000 });
    // Each Storage read takes 15 s of the clock.
    const get = w.store.getFile.bind(w.store);
    w.store.getFile = async (uid, id) => {
      w.clock.t += 15_000;
      return get(uid, id);
    };
    await connect(w);
    let st = await status(w);
    expect(st.lastResult).toBe('partial');
    expect(st.progress).toEqual({ done: 3, total: 10 });
    expect(st.backups).toHaveLength(0);
    expect(isDue({ connected: true, runningUntil: null, lastRunAt: w.clock.t, partial: true, failed: false, reconnect: false }, w.clock.t + 5 * 60_000)).toBe(true);
    for (let i = 0; i < 5 && st.lastResult === 'partial'; i++) {
      w.clock.t += 5 * 60_000;
      await backupDue(w.env);
      st = await status(w);
    }
    expect(st.lastResult).toBe('done');
    expect(st.backups).toHaveLength(1);
    expect(w.google.byProp('elma', 'file')).toHaveLength(10);
  });

  it('copies files again that were deleted by hand in Drive, and rebuilds lost folders', async () => {
    const w = await world();
    await connect(w);
    const f = w.google.byProp('elma', 'file')[0];
    w.google.files.delete(f.id);
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('done');
    expect(w.google.byProp('elma', 'file')).toHaveLength(10);

    // The whole folder thrown away: a new one, with everything.
    for (const x of [...w.google.files.values()]) x.trashed = true;
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('done');
    expect(w.google.byProp('elma', 'root')).toHaveLength(1);
    expect(w.google.byProp('elma', 'file')).toHaveLength(10);
    expect((await status(w)).backups).toHaveLength(1);
  });

  it('thins out old backups and drops files nothing uses any more', async () => {
    const w = await world();
    await connect(w);
    // s2 deleted; its files stay while a kept backup uses them.
    w.store.write(UID, { ...score('s2', '晴る'), updated_at: 200, deleted: true });
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('done');
    expect(w.google.byProp('elma', 'file')).toHaveLength(10);

    // 40 days of daily edits later the first backup is no longer kept (same month) …
    for (let d = 0; d < 40; d++) {
      w.clock.t += DAY;
      w.store.write(UID, { kind: 'session', id: `d${d}`, updated_at: 300 + d, data: { scoreId: 's1', startedAt: d, durationSec: 1, pages: [] } });
      await backupUser(w.env, UID);
    }
    const st = await status(w);
    expect(st.backups.length).toBeLessThanOrEqual(31 + 3);
    expect(w.google.byProp('elma', 'backup')).toHaveLength(st.backups.length);
    // … and s2's five files went with it.
    expect(w.google.byProp('elma', 'file')).toHaveLength(5);
  });

  it('saves a dead connection so the app can ask to reconnect, and stops trying', async () => {
    const w = await world();
    await connect(w);
    w.google.refresh.clear();
    w.store.write(UID, { kind: 'session', id: 'x', updated_at: 500, data: {} });
    w.clock.t += DAY;
    expect(await backupUser(w.env, UID)).toBe('failed');
    const st = await status(w);
    expect(st.reconnect).toBe(true);
    expect(st.error).toContain('重新連接');
    expect(await backupDue(w.env)).toEqual({ [UID]: 'not due' });
  });

  it('backs up only users who are due, once a day', async () => {
    const w = await world();
    await connect(w);
    w.store.write(UID, { kind: 'session', id: 'x', updated_at: 500, data: {} });
    w.clock.t += 2 * 60 * 60_000;
    expect(await backupDue(w.env)).toEqual({ [UID]: 'not due' });
    w.clock.t += 20 * 60 * 60_000;
    expect(await backupDue(w.env)).toEqual({ [UID]: 'done' });
    const cron = await handle(new Request('https://x/functions/v1/elma-backup/cron', { method: 'POST', body: '{}' }), w.env);
    expect(cron.status).toBe(202);
    await Promise.all(w.pending.splice(0));
  });

  it('runs on request, once at a time', async () => {
    const w = await world();
    await connect(w);
    w.store.write(UID, { kind: 'session', id: 'x', updated_at: 500, data: {} });
    const run = () => handle(new Request('https://x/functions/v1/elma-backup/run', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: '{}' }), w.env);
    expect(await (await run()).json()).toEqual({ started: true });
    await Promise.all(w.pending.splice(0));
    expect((await status(w)).backups).toHaveLength(2);
    await w.store.lock(UID, w.clock.t + 60_000, w.clock.t);
    expect(await (await run()).json()).toEqual({ started: false, running: true });
  });

  it('disconnects without touching the backups', async () => {
    const w = await world();
    await connect(w);
    const r = await handle(new Request('https://x/functions/v1/elma-backup/disconnect', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: '{}' }), w.env);
    expect(r.status).toBe(200);
    expect(w.google.revoked).toEqual(['r1']);
    const st = await status(w);
    expect(st.connected).toBe(false);
    expect(st.backups).toHaveLength(1);
    expect(w.google.byProp('elma', 'backup')).toHaveLength(1);
  });

  it('finds the earlier backups after reconnecting (new database, same Drive)', async () => {
    const w = await world();
    await connect(w);
    const first = (await status(w)).backups[0].id;
    // The server lost its row (e.g. a new Supabase project); Drive still has everything.
    w.store.states.clear();
    w.store.write(UID, { kind: 'session', id: 'y', updated_at: 600, data: {} });
    w.clock.t += DAY;
    await connect(w);
    const st = await status(w);
    expect(st.backups.map((b) => b.id)).toContain(first);
    expect(w.google.byProp('elma', 'root')).toHaveLength(1);
    expect(w.google.byProp('elma', 'file')).toHaveLength(10);
  });
});

describe('restoring', () => {
  async function restore(w: World, backup: string, mode: 'missing' | 'all', dry = false) {
    const r = await handle(
      new Request('https://x/functions/v1/elma-backup/restore', { method: 'POST', headers: { Authorization: 'Bearer jwt-u1' }, body: JSON.stringify({ backup, mode, dry }) }),
      w.env,
    );
    return { status: r.status, body: (await r.json()) as { restored: { scores: number; categories: number; other: number }; files: number; error?: string } };
  }

  it('brings back a deleted score with its files and marks', async () => {
    const w = await world();
    await connect(w);
    const backup = (await status(w)).backups[0].id;
    // Deleted on the phone: tombstones, and its files removed from Storage.
    w.clock.t += DAY;
    w.store.write(UID, { ...score('s1', 'Butter-Fly'), updated_at: 900, deleted: true });
    w.store.write(UID, { kind: 'annotation', id: 's1:0', updated_at: 900, deleted: true, data: {} });
    for (const id of ['s1-pdf', 's1-thumb', 's1-mei', 's1-mxl']) w.store.storage.get(UID)!.delete(id);

    const dry = await restore(w, backup, 'missing', true);
    expect(dry.body.restored).toEqual({ scores: 1, categories: 0, other: 1 });
    expect((await w.store.records(UID)).some((r) => r.id === 's1')).toBe(false);

    const r = await restore(w, backup, 'missing');
    expect(r.status).toBe(200);
    expect(r.body.files).toBe(4);
    const s1 = (await w.store.records(UID)).find((x) => x.id === 's1')!;
    expect(s1.deleted).toBe(false);
    expect(s1.updated_at).toBeGreaterThan(900);
    expect(Array.from(new Uint8Array(await (await w.store.getFile(UID, 's1-pdf'))!.arrayBuffer()))).toEqual(Array.from(bytes(100, 0)));
    // The state before the restore was backed up first.
    expect((await status(w)).backups).toHaveLength(2);
  });

  it('puts changed records back, keeping what was made after the backup', async () => {
    const w = await world();
    await connect(w);
    const backup = (await status(w)).backups[0].id;
    w.clock.t += DAY;
    w.store.write(UID, { ...score('s1', 'Butter-Fly（改壞了）'), updated_at: 900 });
    w.store.write(UID, { kind: 'annotation', id: 's1:0', updated_at: 900, data: { scoreId: 's1', page: 0, items: [{ id: 'i1', u: 900, del: 1 }, { id: 'i2', u: 900, t: 'finger' }] } });
    w.store.write(UID, { kind: 'session', id: 'new', updated_at: 900, data: {} });

    expect((await restore(w, backup, 'missing', true)).body.restored.scores).toBe(0);
    const r = await restore(w, backup, 'all');
    expect(r.body.restored).toEqual({ scores: 1, categories: 0, other: 1 });
    const recs = await w.store.records(UID);
    expect(recs.find((x) => x.id === 's1')!.data.title).toBe('Butter-Fly');
    const items = recs.find((x) => x.id === 's1:0')!.data.items as { id: string; del?: number }[];
    expect(items.map((i) => [i.id, !!i.del]).sort()).toEqual([['i1', false], ['i2', false]]);
    expect(recs.some((x) => x.id === 'new')).toBe(true);
  });

  it('restores a backup from earlier the same day (the backup made before it does not push it out)', async () => {
    const w = await world();
    await connect(w);
    const backup = (await status(w)).backups[0].id;
    w.clock.t += 60_000;
    w.store.write(UID, { ...score('s2', '晴る'), updated_at: 900, deleted: true });
    const r = await restore(w, backup, 'missing');
    expect(r.status).toBe(200);
    expect(r.body.restored.scores).toBe(1);
    expect((await status(w)).backups.map((b) => b.id)).toContain(backup);
  });

  it('keeps the backup being restored even when the backup made just before would thin it out', async () => {
    const w = await world();
    await connect(w);
    w.clock.t += 60 * 60_000;
    w.store.write(UID, { kind: 'session', id: 'x', updated_at: 500, data: {} });
    await backupUser(w.env, UID);
    const [, older] = (await status(w)).backups;
    // Three days later the older of that day's two backups is due to go.
    w.clock.t += 3 * DAY;
    w.store.write(UID, { ...score('s2', '晴る'), updated_at: 900, deleted: true });
    const r = await restore(w, older.id, 'missing');
    expect(r.status).toBe(200);
    expect(r.body.restored.scores).toBe(1);
  });

  it('refuses files that are not エルマ backups', async () => {
    const w = await world();
    await connect(w);
    const file = w.google.byProp('elma', 'file')[0];
    const r = await restore(w, file.id, 'missing', true);
    expect(r.status).toBe(502);
    expect(r.body.error).toContain('找不到');
  });
});

describe('pure helpers', () => {
  it('names files after the score and role', () => {
    const need = filesOf([score('a', 'A/B: "x"')]);
    expect(need.map((n) => n.name)).toEqual(['A B x · 原譜.pdf', 'A B x · 可播放樂譜.mei.gz', 'A B x · 辨識原稿.mxl', 'A B x · 縮圖.jpg']);
    expect(filesOf([{ ...score('a', 'A'), deleted: true }])).toEqual([]);
  });

  it('backs up a category cover and the original it was cut from', () => {
    const cat = (data: Record<string, unknown>): Rec => ({ kind: 'category', id: 'c', updated_at: 1, deleted: false, data: { name: 'ヨルシカ', sortOrder: 1, ...data } });
    expect(filesOf([cat({ coverId: 'cv', coverSrcId: 'src', coverCrop: { x: 0.1, y: 0, w: 0.5 }, bannerY: 0.3 })]).map((n) => [n.id, n.name])).toEqual([
      ['cv', '分類 ヨルシカ · 封面.jpg'],
      ['src', '分類 ヨルシカ · 封面原圖.jpg'],
    ]);
    // Covers from before originals were kept.
    expect(filesOf([cat({ coverId: 'cv' })]).map((n) => n.id)).toEqual(['cv']);
  });

  it('keeps one backup a day for 30 days, then one a month', () => {
    const now = Date.UTC(2026, 11, 16, 12);
    const list: BackupEntry[] = [];
    for (let i = 0; i < 120; i++) for (const h of [0, 6]) list.push({ id: `${i}-${h}`, at: now - i * DAY - h * 3600_000, upTo: 0, scores: 0, records: 0, bytes: 0, files: [] });
    const [keep, drop] = retention(list, now);
    expect(keep.length + drop.length).toBe(240);
    expect(keep[0].id).toBe('0-0');
    // Everything from the last 3 days, then one a day.
    expect(keep.filter((b) => now - b.at <= 3 * DAY)).toHaveLength(7);
    const recent = keep.filter((b) => now - b.at > 3 * DAY && now - b.at <= 30 * DAY);
    expect(new Set(recent.map((b) => dayKey(b.at))).size).toBe(recent.length);
    expect(recent.length).toBeGreaterThanOrEqual(26);
    const old = keep.filter((b) => now - b.at > 30 * DAY);
    expect(new Set(old.map((b) => dayKey(b.at).slice(0, 7))).size).toBe(old.length);
    expect(old.length).toBeLessThanOrEqual(4);
    // A lone old backup is never dropped.
    expect(retention([{ ...list[200] }], now)[0]).toHaveLength(1);
  });

  it('restores past the newest clock so devices take it', () => {
    const backup: Rec[] = [{ kind: 'score', id: 'a', updated_at: 1, data: { title: 'x' } }];
    const cur = new Map<string, Rec>([['score:a', { kind: 'score', id: 'a', updated_at: 5000, data: { title: 'y' }, deleted: true }]]);
    const rows = restorePlan(backup, cur, 'missing', 1000);
    expect(rows[0].updated_at).toBe(5001);
    expect(rows[0].deleted).toBe(false);
  });

  it('seals the refresh token', async () => {
    const s = await seal('r1', 'secret');
    expect(s).not.toContain('r1');
    expect(await unseal(s, 'secret')).toBe('r1');
    expect(await unseal(s, 'other')).toBeNull();
    expect(await sha256('a')).toHaveLength(64);
  });
});
