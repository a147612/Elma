import { gunzipSync, strFromU8 } from 'fflate';
import { MeiDoc } from '../lib/music/mei';
import type { FileRef, Score } from '../lib/types';
import type { Backend } from './backend';
import { newId } from './backend';
import { Library, MEI_MIME } from './library';

// 樂譜辨識 started by Claude. Same GitHub Actions workflow the app uses
// (.github/workflows/omr.yml), with `extra: mei`: the runner also converts
// the result to MEI with the app's own Verovio code, so the server can attach
// it without running Verovio here. The job is marked `by: 'mcp'` so the app
// leaves it alone (unless it is still unfinished after a while).

export const OMR_REPO = 'a147612/Elma';
const GH = 'https://api.github.com';
const MXL_MIME = 'application/vnd.recordare.musicxml';

type Result = {
  v: number;
  ok: boolean;
  mxl?: string[];
  error?: string;
  textless?: boolean;
  /** From `extra: mei`: the chosen movement, its MEI (gzip, base64), and facts. */
  pick?: number;
  mei?: string;
  meiError?: string;
  pages?: number;
};

function ghHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'elma-mcp' };
}

function b64(b64text: string): Uint8Array {
  const bin = atob(b64text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function githubToken(b: Backend): Promise<string | null> {
  const row = await b.getRecord('config', 'github');
  const value = row && !row.deleted ? (row.data.value as { token?: string } | undefined) : undefined;
  return value?.token || null;
}

/** Start recognising a score (again). */
export async function startRecognition(lib: Library, scoreId: string): Promise<string> {
  const b = lib.b;
  const { score } = await lib.score(scoreId);
  if (score.source === 'musicxml') throw new Error('This score came from MusicXML; there is nothing to recognise.');
  if (score.omr?.status === 'running') throw new Error('Recognition is already running for this score. Use check_recognition.');
  const token = await githubToken(b);
  if (!token) throw new Error('No GitHub token saved. In エルマ: 設定 › 樂譜辨識 › GitHub 權杖 (one-time setup).');
  const job = newId();
  const base = `omr/${job}`;
  let src: string;
  if (score.source === 'pdf') {
    await b.copyFile(score.files[0].id, `${base}.pdf`);
    src = await b.signedUrl(`${base}.pdf`, 3600);
  } else {
    // Page photos: the runner puts them into one PDF (300 dpi).
    const urls: string[] = [];
    for (const f of score.files) urls.push(await b.signedUrl(f.id, 3600));
    src = urls.join('\n');
  }
  const dst = await b.signedUploadUrl(`${base}.json`);
  const r = await b.fetch(`${GH}/repos/${OMR_REPO}/actions/workflows/omr.yml/dispatches`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { job, src, dst, lang: 'eng+jpn', extra: 'mei' }, return_run_details: true }),
  });
  if (!r.ok) {
    await b.removeFiles([`${base}.pdf`]).catch(() => {});
    if (r.status === 401) throw new Error('The saved GitHub token is invalid or expired. Save a new one in エルマ: 設定 › 樂譜辨識.');
    if (r.status === 403 || r.status === 404) throw new Error('The GitHub token cannot start recognition (needs Actions: Read and write on a147612/Elma).');
    throw new Error(`Starting recognition failed (GitHub ${r.status}).`);
  }
  let runId: number | null = null;
  if (r.status === 200) {
    try {
      runId = ((await r.json()) as { workflow_run_id?: number }).workflow_run_id ?? null;
    } catch {
      /* 204 */
    }
  }
  await lib.patchScore(scoreId, { omr: { job, status: 'running', startedAt: b.now(), runId, error: null, by: 'mcp' } });
  return job;
}

async function runState(b: Backend, runId: number): Promise<'running' | 'failed' | 'done'> {
  const token = await githubToken(b);
  if (!token) return 'running';
  try {
    const r = await b.fetch(`${GH}/repos/${OMR_REPO}/actions/runs/${runId}`, { headers: ghHeaders(token) });
    if (!r.ok) return 'running';
    const run = (await r.json()) as { status: string; conclusion: string | null };
    if (run.status !== 'completed') return 'running';
    return run.conclusion === 'success' ? 'done' : 'failed';
  } catch {
    return 'running';
  }
}

export type RecognitionState =
  | { state: 'none' }
  | { state: 'running'; seconds: number }
  | { state: 'failed'; error: string }
  | { state: 'done'; measures: number; textless: boolean; filled: string[] };

/**
 * Look at a recognition job; attach the result when it is there.
 * `waitMs`: keep looking this long while it runs.
 */
export async function checkRecognition(lib: Library, scoreId: string, waitMs = 0): Promise<RecognitionState> {
  const b = lib.b;
  const deadline = b.now() + waitMs;
  for (;;) {
    const { score } = await lib.score(scoreId);
    const omr = score.omr;
    if (!omr) return score.music ? { state: 'done', measures: score.music.measures ?? 0, textless: false, filled: [] } : { state: 'none' };
    if (omr.status === 'failed') return { state: 'failed', error: omr.error || 'Recognition failed' };
    const bytes = await b.readFile(`omr/${omr.job}.json`);
    if (bytes) return finish(lib, score, JSON.parse(strFromU8(bytes)) as Result);
    const seconds = Math.round((b.now() - omr.startedAt) / 1000);
    if (omr.runId && seconds > 60 && (await runState(b, omr.runId)) === 'failed') {
      // The workflow tells the app when it fails; this covers a crash before that.
      await b.sleep(3000);
      const again = await b.readFile(`omr/${omr.job}.json`);
      if (again) return finish(lib, score, JSON.parse(strFromU8(again)) as Result);
      await lib.patchScore(scoreId, { omr: { ...omr, status: 'failed', error: '辨識程式出錯了' } });
      return { state: 'failed', error: 'The recognition workflow failed.' };
    }
    if (b.now() + 5000 > deadline) return { state: 'running', seconds };
    await b.sleep(5000);
  }
}

async function finish(lib: Library, score: Score, res: Result): Promise<RecognitionState> {
  const b = lib.b;
  const job = score.omr!.job;
  const cleanup = () => b.removeFiles([`omr/${job}.pdf`, `omr/${job}.json`]).catch(() => {});
  if (!res.ok || !res.mxl?.length) {
    await lib.patchScore(score.id, { omr: { ...score.omr!, status: 'failed', error: res.error || '沒有辨識出樂譜' } });
    await cleanup();
    return { state: 'failed', error: res.error || 'Nothing was recognised.' };
  }
  if (!res.mei) {
    // The runner could not convert it: let the app attach it the usual way.
    await lib.patchScore(score.id, { omr: { ...score.omr!, by: null } });
    return { state: 'failed', error: `Recognised, but the server could not convert it (${res.meiError ?? 'no MEI'}). Open the score in エルマ once; the app will attach the result, then try again.` };
  }
  const mxl = b64(res.mxl[res.pick ?? 0] ?? res.mxl[0]);
  const meiGz = b64(res.mei);
  const meiText = strFromU8(gunzipSync(meiGz));
  const doc = new MeiDoc(meiText);
  const measures = doc.measures().length;
  if (!doc.all('note').length) {
    await lib.patchScore(score.id, { omr: { ...score.omr!, status: 'failed', error: '辨識結果裡沒有音符' } });
    await cleanup();
    return { state: 'failed', error: 'The result has no notes.' };
  }
  const origRef: FileRef = { id: newId(), role: 'musicxml', mime: MXL_MIME, size: mxl.length, name: `${score.title || 'score'}.mxl` };
  const meiRef: FileRef = { id: newId(), role: 'mei', mime: MEI_MIME, size: meiGz.length, name: 'score.mei.gz' };
  await b.writeFile(origRef.id, mxl, MXL_MIME);
  await b.writeFile(meiRef.id, meiGz, MEI_MIME);

  const { score: fresh, row } = await lib.score(score.id);
  const old = fresh.music;
  const patch: Partial<Score> = { music: { file: meiRef, original: origRef, from: 'omr', fixes: 0, at: b.now(), measures }, omr: null };
  const filled: string[] = [];
  const key = doc.firstKey();
  const meter = doc.firstMeter();
  const tempo = doc.firstTempo();
  const composer = doc.composer();
  if (!fresh.key) {
    patch.key = key;
    filled.push('key');
  }
  if (!fresh.timeSig && meter) {
    patch.timeSig = `${meter.count}/${meter.unit}`;
    filled.push('time signature');
  }
  if (!fresh.tempo && tempo) {
    patch.tempo = tempo;
    filled.push('tempo');
  }
  if (!fresh.composer && composer) {
    patch.composer = composer;
    filled.push('composer');
  }
  if (res.pages && fresh.source === 'pdf' && res.pages !== fresh.pageCount) patch.pageCount = res.pages;
  await lib.saveScore({ ...fresh, ...patch }, row);
  await lib.patchProgress(score.id, { view: 'music' });
  if (old) await b.removeFiles([old.file.id, old.original.id].filter((id) => id !== meiRef.id && id !== origRef.id));
  await cleanup();
  return { state: 'done', measures, textless: !!res.textless, filled };
}
