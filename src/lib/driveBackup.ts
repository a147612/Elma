import { holding } from './busy';
import { cloudUserId, syncNow } from './sync/sync';
import { supabase } from './sync/supabase';
import type { DriveStatus } from '../backup/server';

// Google 雲端硬碟備份, app side. The backups themselves run on the server
// (supabase/functions/elma-backup, code in src/backup): it keeps the Google
// connection, backs up about once a day on its own, and restores into the
// cloud library, which every device then syncs. This file only talks to it.

export type { DriveStatus };
export type DriveBackup = DriveStatus['backups'][number];
export type RestoreMode = 'missing' | 'all';
export type RestoreResult = {
  restored: { scores: number; categories: number; other: number };
  files: number;
  partial?: boolean;
  lost?: number;
};

const BASE = `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''}/functions/v1/elma-backup`;

async function call<T>(path: string, body?: unknown): Promise<T> {
  if (!supabase || !cloudUserId()) throw new Error('要先在「設定 › 雲端同步」登入。');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('要先在「設定 › 雲端同步」登入。');
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(navigator.onLine ? '連不上備份伺服器，等一下再試。' : '目前離線，連上網路後再試。');
  }
  const j = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 404 && !j) throw new Error('備份伺服器還沒部署好。');
  if (!res.ok && !(j && 'busy' in j)) throw new Error(j?.error ?? `備份伺服器回應 ${res.status}`);
  return j as T;
}

export function driveStatus(): Promise<DriveStatus> {
  return call<DriveStatus>('status');
}

/** Off to Google; it sends the browser back to 設定 with ?drive=ok or ?drive=error. */
export async function connectDrive(): Promise<void> {
  const back = `${location.origin}${location.pathname}#/settings`;
  const { url } = await call<{ url: string }>('connect', { back });
  location.assign(url);
}

/** Push this device's changes first, so the backup has them. */
export function backupNow(): Promise<{ started: boolean; running?: boolean }> {
  return holding('backup', async () => {
    await syncNow().catch(() => {});
    return call<{ started: boolean; running?: boolean }>('run', {});
  });
}

export function previewRestore(backup: string, mode: RestoreMode): Promise<RestoreResult> {
  return call('restore', { backup, mode, dry: true });
}

export function restoreBackup(backup: string, mode: RestoreMode): Promise<RestoreResult & { busy?: boolean; error?: string }> {
  return holding('restore', async () => {
    await syncNow().catch(() => {});
    const r = await call<RestoreResult & { busy?: boolean; error?: string }>('restore', { backup, mode });
    if (!r.busy) await syncNow().catch(() => {});
    return r;
  });
}

export function disconnectDrive(): Promise<{ ok: boolean }> {
  return call('disconnect', {});
}

/** One line for the 設定 row. */
export function driveSummary(s: DriveStatus | null, now = Date.now()): { text: string; tone: 'ok' | 'busy' | 'err' | '' } {
  if (!s) return { text: '—', tone: '' };
  if (!s.configured) return { text: '尚未設定', tone: '' };
  if (s.reconnect) return { text: '需要重新連接', tone: 'err' };
  if (!s.connected) return { text: '未連接', tone: '' };
  if (s.running) return { text: s.progress ? `備份中 ${s.progress.done}/${s.progress.total}` : '備份中…', tone: 'busy' };
  if (s.error) return { text: '備份失敗', tone: 'err' };
  if (s.lastResult === 'partial') return { text: '備份到一半，稍後繼續', tone: 'busy' };
  const last = s.backups[0]?.at ?? null;
  if (!last) return { text: '等待第一次備份', tone: 'busy' };
  return { text: `已備份 · ${ago(last, now)}`, tone: 'ok' };
}

function ago(t: number, now: number): string {
  const m = Math.floor((now - t) / 60_000);
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小時前`;
  return `${Math.floor(h / 24)} 天前`;
}
