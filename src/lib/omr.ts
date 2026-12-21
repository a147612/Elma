import { toast } from '../components/Toast';
import { holding } from './busy';
import { db } from './db';
import { loadImage } from './images';
import { attachMusic, pickMovement } from './music/store';
import { getConfig, newId, setConfig, updateProgress, updateScore } from './repo';
import { getSettings } from './settings';
import { BUCKET, supabase } from './sync/supabase';
import { cloudUserId, getBlob, syncNow } from './sync/sync';
import type { Score } from './types';

// 樂譜辨識 (OMR): turning a PDF or photographed score into playable notation.
//
// The app is a static site, so recognition runs elsewhere: the "OMR" GitHub
// Actions workflow in the app's own repository runs Audiveris. The app
//   1. uploads the PDF to its private cloud folder (omr/<job>.pdf),
//   2. starts the workflow with two short-lived signed links (download the
//      PDF, upload the result), using a GitHub token Luke saves once,
//   3. watches for omr/<job>.json, then stores the MusicXML with the score.
// A score that fails to be recognised simply stays a picture score.

export const OMR_REPO = import.meta.env.VITE_OMR_REPO || 'a147612/Elma';
const WORKFLOW = 'omr.yml';
const GH = 'https://api.github.com';
const TIMEOUT_MS = 35 * 60 * 1000;
const MCP_GRACE_MS = 15 * 60 * 1000;

/** Prefilled page to create a token that can only start this repo's workflows. */
export function tokenUrl(): string {
  const [owner] = OMR_REPO.split('/');
  const p = new URLSearchParams({
    name: 'エルマ 樂譜辨識',
    description: 'Lets エルマ start the OMR workflow (Actions: read and write on this repository only).',
    target_name: owner,
    expires_in: 'none',
    actions: 'write',
  });
  return `https://github.com/settings/personal-access-tokens/new?${p.toString()}`;
}

export async function getToken(): Promise<string | null> {
  const c = await getConfig<{ token?: string }>('github');
  return c?.token || null;
}

export async function saveToken(token: string | null): Promise<void> {
  await setConfig('github', token ? { token: token.trim() } : null);
}

function ghHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

/**
 * Can this token start the workflow? Reading the workflow is not enough (the
 * repository is public), so ask to start it on a branch that does not exist:
 * GitHub checks the permission first (403/404) and only then finds no branch
 * (422). Nothing runs either way.
 */
export async function checkToken(token: string): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch(`${GH}/repos/${OMR_REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { ...ghHeaders(token.trim()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'elma-token-check-no-such-branch', inputs: { job: 'check', src: '-', dst: '-' } }),
    });
    if (r.status === 422 || r.ok) return { ok: true, message: '可以用了。' };
    if (r.status === 401) return { ok: false, message: '這個權杖無效，可能貼錯或已過期。' };
    if (r.status === 403 || r.status === 404)
      return { ok: false, message: `權杖不能啟動 ${OMR_REPO} 的辨識流程。建立時「Repository access」要選這個 repo，「Actions」權限要設成 Read and write。` };
    return { ok: false, message: `GitHub 回應 ${r.status}` };
  } catch {
    return { ok: false, message: '連不到 GitHub，請檢查網路。' };
  }
}

export type OmrReadiness = { cloud: boolean; token: boolean };

export async function readiness(): Promise<OmrReadiness> {
  return { cloud: !!supabase && !!cloudUserId(), token: !!(await getToken()) };
}

/** One PDF of the score: the PDF itself, or the page photos put together. */
async function scorePdf(score: Score): Promise<Blob> {
  if (score.source === 'pdf') return getBlob(score.files[0], score.id);
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  for (const f of score.files) {
    const blob = await getBlob(f, score.id);
    let bytes = new Uint8Array(await blob.arrayBuffer());
    let kind: 'jpg' | 'png' | null = blob.type === 'image/png' ? 'png' : /jpe?g/.test(blob.type) ? 'jpg' : null;
    let w = 0;
    let h = 0;
    if (!kind) {
      // HEIC, WebP…: redraw as JPEG.
      const img = await loadImage(blob);
      w = 'naturalWidth' in img ? img.naturalWidth : img.width;
      h = 'naturalHeight' in img ? img.naturalHeight : img.height;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0);
      const jpg = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('圖片轉換失敗'))), 'image/jpeg', 0.92));
      bytes = new Uint8Array(await jpg.arrayBuffer());
      kind = 'jpg';
    }
    const image = kind === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    // 300 dpi: the resolution Audiveris expects.
    const pw = (image.width * 72) / 300;
    const ph = (image.height * 72) / 300;
    const page = pdf.addPage([pw, ph]);
    page.drawImage(image, { x: 0, y: 0, width: pw, height: ph });
  }
  return new Blob([(await pdf.save()) as BlobPart], { type: 'application/pdf' });
}

/** Start recognising a score. Throws with a message for the person. */
export function startOmr(score: Score): Promise<void> {
  return holding('omr', () => uploadForOmr(score));
}

async function uploadForOmr(score: Score): Promise<void> {
  if (score.source === 'musicxml') return;
  const uid = cloudUserId();
  if (!supabase || !uid) throw new Error('要先在「設定」登入雲端同步，才能辨識。');
  const token = await getToken();
  if (!token) throw new Error('要先在「設定 › 樂譜辨識」存一次 GitHub 權杖。');
  if (!navigator.onLine) throw new Error('目前離線，連上網路後再辨識。');

  const job = newId();
  const base = `${uid}/omr/${job}`;
  const pdf = await scorePdf(score);
  const store = supabase.storage.from(BUCKET);
  const up = await store.upload(`${base}.pdf`, pdf, { contentType: 'application/pdf', upsert: true });
  if (up.error) throw new Error(`上傳樂譜失敗：${up.error.message}`);
  const src = await store.createSignedUrl(`${base}.pdf`, 60 * 60);
  if (src.error || !src.data) throw new Error(`準備辨識失敗：${src.error?.message ?? ''}`);
  const dst = await store.createSignedUploadUrl(`${base}.json`, { upsert: true });
  if (dst.error || !dst.data) throw new Error(`準備辨識失敗：${dst.error?.message ?? ''}`);

  const r = await fetch(`${GH}/repos/${OMR_REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ref: 'main',
      inputs: { job, src: src.data.signedUrl, dst: dst.data.signedUrl, lang: 'eng+jpn' },
      return_run_details: true,
    }),
  });
  if (!r.ok) {
    await store.remove([`${base}.pdf`]);
    if (r.status === 401) throw new Error('GitHub 權杖無效或過期了，請到設定重新存一次。');
    if (r.status === 403 || r.status === 404) throw new Error('GitHub 權杖沒有啟動辨識的權限（需要 Actions: Read and write）。');
    throw new Error(`啟動辨識失敗（GitHub ${r.status}）`);
  }
  let runId: number | null = null;
  if (r.status === 200) {
    try {
      const body = (await r.json()) as { workflow_run_id?: number };
      runId = body.workflow_run_id ?? null;
    } catch {
      /* 204 on older API */
    }
  }
  await updateScore(score.id, { omr: { job, status: 'running', startedAt: Date.now(), runId, error: null } });
  schedulePoll(20_000);
}

/** After an import: start recognition when it is set up and switched on. */
export async function maybeAutoOmr(score: Score): Promise<boolean> {
  if (score.source === 'musicxml' || !getSettings().omrAuto) return false;
  const r = await readiness();
  if (!r.cloud || !r.token || !navigator.onLine) return false;
  try {
    await startOmr(score);
    return true;
  } catch (e) {
    toast(`「${score.title}」沒能開始辨識：${(e as Error).message}`);
    return false;
  }
}

export async function cancelOmr(score: Score): Promise<void> {
  await updateScore(score.id, { omr: null });
  const uid = cloudUserId();
  if (supabase && uid && score.omr) await supabase.storage.from(BUCKET).remove([`${uid}/omr/${score.omr.job}.pdf`, `${uid}/omr/${score.omr.job}.json`]);
}

// ---- watching jobs ----------------------------------------------------------------

type Result = { v: number; ok: boolean; mxl?: string[]; names?: string[]; error?: string; secs?: number; textless?: boolean };

const working = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function schedulePoll(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void poll(), ms);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function runFailed(runId: number): Promise<boolean> {
  const token = await getToken();
  if (!token) return false;
  try {
    const r = await fetch(`${GH}/repos/${OMR_REPO}/actions/runs/${runId}`, { headers: ghHeaders(token) });
    if (!r.ok) return false;
    const run = (await r.json()) as { status: string; conclusion: string | null; updated_at: string };
    return run.status === 'completed' && run.conclusion !== 'success' && Date.now() - Date.parse(run.updated_at) > 60_000;
  } catch {
    return false;
  }
}

async function finish(score: Score, res: Result) {
  const uid = cloudUserId()!;
  const store = supabase!.storage.from(BUCKET);
  const job = score.omr!.job;
  if (res.ok && res.mxl?.length) {
    const bytes = pickMovement(res.mxl.map(b64ToBytes));
    const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.recordare.musicxml' });
    try {
      const meta = await attachMusic(score.id, blob, 'omr', `${score.title || 'score'}.mxl`);
      await updateProgress(score.id, { view: 'music' });
      toast(`「${score.title}」辨識完成：${meta.measures} 小節，可以播放了。${res.textless ? '（歌詞和文字這次沒辨識到）' : ''}`);
    } catch (e) {
      await updateScore(score.id, { omr: { ...score.omr!, status: 'failed', error: (e as Error).message } });
    }
  } else {
    await updateScore(score.id, { omr: { ...score.omr!, status: 'failed', error: res.error || '沒有辨識出樂譜' } });
  }
  await store.remove([`${base(uid, job)}.pdf`, `${base(uid, job)}.json`]);
}

const base = (uid: string, job: string) => `${uid}/omr/${job}`;

async function poll() {
  timer = null;
  const uid = cloudUserId();
  if (!supabase || !uid) return;
  // Jobs Claude started (エルマ MCP) are attached by the server; step in only
  // if one is still unfinished long after it should have been.
  const running = await db.scores.filter((s) => !s.deleted && s.omr?.status === 'running' && !(s.omr.by === 'mcp' && Date.now() - s.omr.startedAt < MCP_GRACE_MS)).toArray();
  if (!running.length) return;
  for (const score of running) {
    const job = score.omr!.job;
    if (working.has(job)) continue;
    working.add(job);
    try {
      const { data } = await supabase.storage.from(BUCKET).download(`${base(uid, job)}.json`);
      if (data) {
        const res = JSON.parse(await data.text()) as Result;
        await finish(score, res);
        continue;
      }
      const age = Date.now() - score.omr!.startedAt;
      const failedRun = score.omr!.runId ? await runFailed(score.omr!.runId) : false;
      if (failedRun || age > TIMEOUT_MS) {
        // Another device may have finished it: look at the cloud first.
        await syncNow().catch(() => {});
        const fresh = await db.scores.get(score.id);
        if (fresh?.omr?.job === job && fresh.omr.status === 'running') {
          await updateScore(score.id, { omr: { ...fresh.omr, status: 'failed', error: failedRun ? '辨識程式出錯了' : '辨識太久沒有回應' } });
        }
      }
    } catch (e) {
      console.warn('[omr]', e);
    } finally {
      working.delete(job);
    }
  }
  if (document.visibilityState === 'visible') schedulePoll(12_000);
}

export function initOmr() {
  const kick = () => schedulePoll(1500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') kick();
  });
  window.addEventListener('online', kick);
  setTimeout(kick, 4000);
}

/** Look again now (after starting a job, or when a score opens). */
export function pollSoon() {
  schedulePoll(800);
}
