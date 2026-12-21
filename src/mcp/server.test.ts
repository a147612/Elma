// @vitest-environment node
// The MCP server end to end against an in-memory cloud: protocol, auth, and
// every tool the way Claude calls them.
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { gunzipSync, gzipSync, strFromU8, strToU8, zipSync } from 'fflate';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import './dom';
import { makeHandlers } from '../lib/music/verovioCore';
import { MeiDoc, idOf } from '../lib/music/mei';
import type { Analysis, PageAnnotations, Score } from '../lib/types';
import { fromRow } from './backend';
import { MemBackend } from './memBackend';
import { handle, tokenOf, type Env } from './server';
import { parseKey, pdfPageCount } from './importer';
import xml from '../lib/music/__fixtures__/test.musicxml?raw';

let mei = '';
beforeAll(async () => {
  const tk = new VerovioToolkit(await createVerovioModule());
  mei = makeHandlers(() => tk).convert({ text: xml });
}, 60_000);

const TOKEN = 'elma_abcdefghijklmnopqrstuvwxyz012345';
let b: MemBackend;
let env: Env;

function seed() {
  b = new MemBackend('u1');
  env = { userFor: async (t) => (t === TOKEN ? 'u1' : null), backendFor: () => b };
  const gz = gzipSync(strToU8(mei));
  b.files.set('mei1', { bytes: gz, type: 'application/x-mei+gzip' });
  b.files.set('orig1', { bytes: strToU8(xml), type: 'application/vnd.recordare.musicxml' });
  b.files.set('pdf1', { bytes: strToU8('%PDF-1.4 /Type /Pages /Count 2'), type: 'application/pdf' });
  const score: Partial<Score> = {
    title: '夜明けの手紙',
    tags: [],
    categoryIds: ['c1'],
    source: 'pdf',
    files: [{ id: 'pdf1', role: 'pdf', mime: 'application/pdf', size: 10 }],
    pageCount: 2,
    createdAt: 1,
    music: { file: { id: 'mei1', role: 'mei', mime: 'application/x-mei+gzip', size: gz.length }, original: { id: 'orig1', role: 'musicxml', mime: 'x', size: 1 }, from: 'omr', fixes: 2, at: 1, measures: 8 },
  };
  b.records.set('score/s1', { kind: 'score', id: 's1', data: score as Record<string, unknown>, updated_at: 10, deleted: false });
  b.records.set('category/c1', { kind: 'category', id: 'c1', data: { name: 'ヨルシカ', sortOrder: 1, createdAt: 1 }, updated_at: 1, deleted: false });
  b.records.set('config/github', { kind: 'config', id: 'github', data: { value: { token: 'ghp_x' } }, updated_at: 1, deleted: false });
}

let seq = 0;
async function rpc(method: string, params?: Record<string, unknown>, url = `https://x.supabase.co/elma-mcp/${TOKEN}`) {
  const res = await handle(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) }), env);
  return { status: res.status, body: res.status === 202 ? null : ((await res.json()) as { result?: Record<string, unknown>; error?: { message: string } }) };
}

async function call(name: string, args: Record<string, unknown>) {
  const r = await rpc('tools/call', { name, arguments: args });
  const result = r.body!.result as { content: { text: string }[]; isError: boolean };
  return { text: result.content[0].text, isError: result.isError };
}

function score(id = 's1'): Score {
  return fromRow<Score>(b.records.get(`score/${id}`)!);
}

function storedMei(): MeiDoc {
  const s = score();
  return new MeiDoc(strFromU8(gunzipSync(b.files.get(s.music!.file.id)!.bytes)));
}

beforeEach(seed);

describe('protocol', () => {
  it('needs a valid token', async () => {
    const r = await rpc('initialize', {}, 'https://x.supabase.co/elma-mcp/elma_wrongwrongwrongwrongwrong');
    expect(r.status).toBe(401);
    const r2 = await rpc('initialize', {}, 'https://x.supabase.co/elma-mcp');
    expect(r2.status).toBe(401);
  });

  it('finds the token in the path or the header', () => {
    expect(tokenOf(new Request(`https://x/functions/v1/elma-mcp/${TOKEN}`))).toBe(TOKEN);
    expect(tokenOf(new Request(`https://x/elma-mcp/${TOKEN}/`))).toBe(TOKEN);
    expect(tokenOf(new Request('https://x/elma-mcp', { headers: { authorization: `Bearer ${TOKEN}` } }))).toBe(TOKEN);
  });

  it('initializes and lists tools', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(init.body!.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'elma' } });
    const n = await rpc('notifications/initialized');
    expect(n.status).toBe(202);
    const list = await rpc('tools/list');
    const names = (list.body!.result!.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['list_scores', 'get_score', 'read_music', 'edit_music', 'recognize_score', 'check_recognition', 'import_score', 'suggest']));
    const bad = await rpc('nope/nope');
    expect(bad.body!.error!.message).toMatch(/not found/);
  });
});

describe('reading', () => {
  it('lists and describes scores', async () => {
    const l = await call('list_scores', {});
    expect(l.text).toContain('夜明けの手紙');
    expect(l.text).toContain('ヨルシカ');
    const g = await call('get_score', { score_id: 's1' });
    expect(g.text).toContain('8 measures');
    expect(g.text).toContain('已修 2');
    const none = await call('get_score', { score_id: 'nope' });
    expect(none.isError).toBe(true);
  });

  it('reads measures with ids', async () => {
    const r = await call('read_music', { score_id: 's1', from_measure: 1, to_measure: 2 });
    expect(r.text).toMatch(/^m1 \(/);
    expect(r.text).toContain('「1:よ 2:あ」');
    expect(r.text).toContain('next: from_measure 3');
  });
});

describe('editing', () => {
  it('saves edits as a new file and counts them', async () => {
    const doc = storedMei();
    const note = idOf(doc.all('note')[0]);
    const r = await call('edit_music', { score_id: 's1', edits: [{ op: 'pitch', id: note, pitch: 'Eb5' }, { op: 'lyric', id: note, verse: 1, text: 'ゆ' }] });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('已修 4');
    const s = score();
    expect(s.music!.file.id).not.toBe('mei1');
    expect(b.files.has('mei1')).toBe(false);
    expect(b.files.has('orig1')).toBe(true);
    const after = storedMei();
    const n = after.el(note)!;
    expect(n.getAttribute('pname')).toBe('e');
    expect(after.alterOf(n)).toBe(-1);
  });

  it('saves nothing when one edit fails', async () => {
    const r = await call('edit_music', { score_id: 's1', edits: [{ op: 'lyric', id: idOf(storedMei().all('note')[0]), verse: 1, text: 'x' }, { op: 'pitch', id: 'nope', pitch: 'C4' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Edit 2/);
    expect(score().music!.file.id).toBe('mei1');
  });

  it('refuses to overwrite a score that changed meanwhile', async () => {
    const orig = b.putRecordIf.bind(b);
    b.putRecordIf = async (row, path, expected) => {
      const cur = b.records.get('score/s1')!;
      (cur.data.music as { file: { id: string } }).file.id = 'other';
      return orig(row, path, expected);
    };
    const r = await call('edit_music', { score_id: 's1', edits: [{ op: 'lyric', id: idOf(storedMei().all('note')[0]), verse: 1, text: 'x' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/changed/);
  });

  it('removes an extra voice', async () => {
    const doc = storedMei();
    const m = doc.measures()[0];
    const staff = doc.all('staff', m)[0];
    const extra = doc.doc.createElementNS('http://www.music-encoding.org/ns/mei', 'layer');
    extra.setAttribute('n', '2');
    extra.setAttribute('xml:id', 'L2');
    const note = doc.doc.createElementNS('http://www.music-encoding.org/ns/mei', 'note');
    for (const [k, v] of Object.entries({ 'xml:id': 'xn', pname: 'f', oct: '4', dur: '4' })) note.setAttribute(k, v);
    extra.appendChild(note);
    staff.appendChild(extra);
    b.files.set('mei1', { bytes: gzipSync(strToU8(doc.toString())), type: 'x' });
    const before = await call('read_music', { score_id: 's1', from_measure: 1, to_measure: 1 });
    expect(before.text).toContain('RH v2');
    const r = await call('edit_music', { score_id: 's1', edits: [{ op: 'remove_voice', measure: 1, staff: 1, voice: 2 }] });
    expect(r.isError).toBe(false);
    const after = await call('read_music', { score_id: 's1', from_measure: 1, to_measure: 1 });
    expect(after.text).not.toContain('RH v2');
  });

  it('adds D.S. / Coda jumps', async () => {
    const r = await call('edit_music', { score_id: 's1', edits: [{ op: 'jump', measure: 2, kind: 'segno', on: true }, { op: 'jump', measure: 7, kind: 'ds', on: true }] });
    expect(r.isError).toBe(false);
    const g = await call('get_score', { score_id: 's1' });
    expect(g.text).toMatch(/jumps segno@m2, ds@m7/);
  });
});

describe('info', () => {
  it('updates fields and creates categories', async () => {
    const r = await call('update_score', { score_id: 's1', composer: 'n-buna', difficulty: 3, key: 'Eb major', categories: ['ヨルシカ', '練習曲'], reading: 'よあけのてがみ' });
    expect(r.isError).toBe(false);
    const s = score();
    expect(s.composer).toBe('n-buna');
    expect(s.key).toEqual({ fifths: -3, mode: 'major' });
    expect(s.categoryIds).toHaveLength(2);
    expect(r.text).toContain('練習曲');
    expect((await call('update_score', { score_id: 's1', difficulty: 9 })).isError).toBe(true);
  });

  it('parses keys', () => {
    expect(parseKey('C minor')).toEqual({ fifths: -3, mode: 'minor' });
    expect(parseKey('F#m')).toEqual({ fifths: 3, mode: 'minor' });
    expect(parseKey('D♭')).toEqual({ fifths: -5, mode: 'major' });
    expect(parseKey('A major')).toEqual({ fifths: 3, mode: 'major' });
    expect(() => parseKey('H')).toThrow();
  });

  it('counts PDF pages', () => {
    expect(pdfPageCount(strToU8('%PDF /Type /Pages /Kids [1 0 R] /Count 6 >>'))).toBe(6);
    expect(pdfPageCount(strToU8('%PDF /Type /Page /Type /Page'))).toBe(2);
  });
});

describe('エルマ 建議', () => {
  it('adds, lists and withdraws suggestions', async () => {
    const doc = storedMei();
    const note = idOf(doc.all('note')[0]);
    const r = await call('suggest', {
      score_id: 's1',
      suggestions: [
        { type: 'fingering', note_id: note, finger: '3', why: '接下來往上走' },
        { type: 'key_point', from_measure: 5, to_measure: 6, label: 'rit. 慢慢收', why: '這裡放慢' },
      ],
    });
    expect(r.isError).toBe(false);
    const rec = fromRow<PageAnnotations>(b.records.get('annotation/s1:0')!);
    expect(rec.items).toHaveLength(2);
    expect(rec.items[0]).toMatchObject({ t: 'finger', n: note, s: 1, by: 'elma', text: '3' });
    expect(rec.items[1]).toMatchObject({ t: 'box', label: 'rit. 慢慢收', s: 1 });
    expect((rec.items[1] as { ms: string[] }).ms).toHaveLength(2);
    // Luke accepts the fingering in the app: `s` goes away.
    rec.items[0] = { ...rec.items[0], s: undefined };
    delete (rec.items[0] as { s?: 1 }).s;
    b.records.get('annotation/s1:0')!.data.items = rec.items;
    const l = await call('list_suggestions', { score_id: 's1' });
    expect(l.text).toContain('1 waiting for Luke, 1 accepted');
    const rm = await call('remove_suggestions', { score_id: 's1' });
    expect(rm.text).toContain('Withdrew 1');
    const items = fromRow<PageAnnotations>(b.records.get('annotation/s1:0')!).items;
    expect(items.filter((i) => !i.del)).toHaveLength(1);
    const bad = await call('suggest', { score_id: 's1', suggestions: [{ type: 'fingering', note_id: note, finger: '7' }] });
    expect(bad.isError).toBe(true);
  });
});

describe('cut versions', () => {
  it('saves some measures as a new score and leaves the original alone', async () => {
    const doc = storedMei();
    const ms = doc.measures().map(idOf);
    const note = idOf(doc.all('note', doc.measures()[4])[0]);
    const mine = { id: 'a1', u: 1, t: 'finger', x: 1, y: 1, text: '2', size: 1.8, m: ms[4], n: note };
    const gone = { id: 'a2', u: 1, t: 'text', x: 1, y: 1, text: 'x', color: 'ink', size: 2, m: ms[2] };
    const pending = { id: 'a3', u: 1, t: 'finger', x: 0, y: 0, text: '3', size: 1.8, m: ms[4], n: note, s: 1, by: 'elma' };
    b.records.set('annotation/s1:0', { kind: 'annotation', id: 's1:0', data: { scoreId: 's1', page: 0, items: [mine, gone, pending] }, updated_at: 5, deleted: false });
    const before = score().music!.file.id;

    const r = await call('make_version', { score_id: 's1', measures: '1-2, 4-8', label: 'TV 版', verses: [1], notes: '前奏＋1 番' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/7 measures, numbered 1–7\. About 0:22 at ♩=76/);
    const id = /id (\S+),/.exec(r.text)![1];
    const copy = score(id);
    expect(copy).toMatchObject({ title: '夜明けの手紙（TV 版）', versionOf: 's1', versionLabel: 'TV 版', source: 'musicxml', pageCount: 0, notes: '前奏＋1 番', categoryIds: ['c1'] });
    expect(copy.music).toMatchObject({ from: 'cut', fixes: 0, measures: 7 });
    const cut = new MeiDoc(strFromU8(gunzipSync(b.files.get(copy.music!.file.id)!.bytes)));
    expect(cut.measures().map((m) => m.getAttribute('n'))).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(cut.toString()).not.toMatch(/rptstart|rptend|<ending/);
    expect(cut.all('verse').every((v) => v.getAttribute('n') === '1')).toBe(true);
    // 還原 goes back to the cut, as plain MEI text the app can read.
    expect(strFromU8(b.files.get(copy.music!.original.id)!.bytes)).toBe(cut.toString());
    // Luke's mark on a kept measure came along; the pending suggestion did not.
    const items = fromRow<PageAnnotations>(b.records.get(`annotation/${id}:0`)!).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ t: 'finger', m: ms[4], n: note, text: '2' });
    expect(items[0].id).not.toBe('a1');
    // The original is as it was.
    expect(score().music!.file.id).toBe(before);
    expect(storedMei().measures()).toHaveLength(8);

    const info = await call('get_score', { score_id: id });
    expect(info.text).toContain('(TV 版 of s1)');
    expect(info.text).toContain('a cut of another score');
    const list = await call('list_scores', {});
    expect(list.text).toContain('[TV 版, musicxml');
    const read = await call('read_music', { score_id: id, from_measure: 3, to_measure: 3 });
    expect(read.text).toMatch(/^m3 /);
  });

  it('explains a measure list it cannot read', async () => {
    const r = await call('make_version', { score_id: 's1', measures: '1-20' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No measure 20/);
  });
});

describe('import and recognition', () => {
  it('imports an uploaded PDF and recognises it', async () => {
    const prep = await call('prepare_upload', { files: [{ name: 'Butter-Fly 初級.pdf' }] });
    const upload = /upload id: (\S+)/.exec(prep.text)![1];
    const path = /: https:\/\/storage\.test\/upload\/(\S+)\?/.exec(prep.text)![1];
    b.files.set(path, { bytes: strToU8('%PDF-1.7 /Type /Pages /Count 6'), type: 'application/pdf' });
    b.onFetch = (url) => (url.includes('/dispatches') ? new Response(JSON.stringify({ workflow_run_id: 77 }), { status: 200 }) : new Response('{}', { status: 404 }));
    const r = await call('import_score', { upload, title: 'Butter-Fly 初級', composer: '千綿偉功', difficulty: 2, categories: ['アニメ'] });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Recognition started');
    const id = /id ([0-9a-f-]{36})/.exec(r.text)![1];
    const s = score(id);
    expect(s).toMatchObject({ title: 'Butter-Fly 初級', source: 'pdf', pageCount: 6, difficulty: 2 });
    expect(s.omr).toMatchObject({ status: 'running', runId: 77, by: 'mcp' });
    expect(b.files.has(path)).toBe(false);
    expect(b.files.has(s.files[0].id)).toBe(true);
    const dispatch = b.fetched.find((f) => f.url.includes('dispatches'))!;
    const body = JSON.parse(String(dispatch.init!.body));
    expect(body.inputs).toMatchObject({ extra: 'mei', lang: 'eng+jpn' });
    expect(body.inputs.src).toContain(`omr/${s.omr!.job}.pdf`);
    expect(b.files.has(`omr/${s.omr!.job}.pdf`)).toBe(true);

    // Not done yet.
    const wait = await call('check_recognition', { score_id: id, wait_seconds: 0 });
    expect(wait.text).toMatch(/Still recognising/);

    // The runner uploads its result.
    const mxl = zipSync({ 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="s.xml"/></rootfiles></container>'), 's.xml': strToU8(xml) });
    const b64 = (u: Uint8Array) => btoa(Array.from(u, (c) => String.fromCharCode(c)).join(''));
    const result = { v: 1, ok: true, mxl: [b64(mxl)], pick: 0, mei: b64(gzipSync(strToU8(mei))), pages: 6 };
    b.files.set(`omr/${s.omr!.job}.json`, { bytes: strToU8(JSON.stringify(result)), type: 'application/json' });
    const done = await call('check_recognition', { score_id: id, wait_seconds: 10 });
    expect(done.text).toMatch(/Recognised: 8 measures/);
    const after = score(id);
    expect(after.omr).toBeNull();
    expect(after.music).toMatchObject({ from: 'omr', fixes: 0, measures: 8 });
    expect(after.tempo).toBe(76);
    expect(after.key).toEqual({ fifths: 0, mode: 'major' });
    expect(b.files.has(after.music!.file.id)).toBe(true);
    expect(b.files.has(`omr/${s.omr!.job}.json`)).toBe(false);
    expect(fromRow<{ view: string }>(b.records.get(`progress/${id}`)!).view).toBe('music');
  });

  it('re-recognises an existing score and reports a failure', async () => {
    b.onFetch = () => new Response(null, { status: 204 });
    const r = await call('recognize_score', { score_id: 's1' });
    expect(r.text).toContain('2 fixes will be replaced');
    const job = score().omr!.job;
    expect((await call('recognize_score', { score_id: 's1' })).isError).toBe(true);
    b.files.set(`omr/${job}.json`, { bytes: strToU8(JSON.stringify({ v: 1, ok: false, error: '沒有辨識出樂譜' })), type: 'x' });
    const c = await call('check_recognition', { score_id: 's1' });
    expect(c.text).toMatch(/failed/);
    expect(score().omr).toMatchObject({ status: 'failed' });
    expect(score().music!.file.id).toBe('mei1');
  });

  it('needs the GitHub token for recognition', async () => {
    b.records.delete('config/github');
    const r = await call('recognize_score', { score_id: 's1' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/GitHub token/);
  });
});

describe('看懂這首 and 樂理本', () => {
  const concept = { id: 'cadence-4-5-1', name: '回家三步', sig: '4→5→1', formal: 'IV–V–I', group: 'harmony', what: '4 到 5 再回 1。', how: '記數字 4、5、1。' };
  function analysis(extra: Record<string, unknown> = {}) {
    const doc = storedMei();
    const m1 = doc.measures()[0];
    const lh = doc.all('note', m1).find((n) => doc.staffOf(n) === 2)!;
    return {
      score_id: 's1',
      headline: '8 小節，其實只有 2 種段落',
      stats: [{ value: '2', unit: '種', label: '左手的走法' }],
      key: 'C 大調',
      sections: [
        { label: 'A', kind: 'verse', from: 1, to: 4, text: '主歌。' },
        { label: 'B', kind: 'chorus', from: 5, to: 8, text: '副歌。' },
      ],
      concepts: [concept],
      blocks: [{ concept: 'cadence-4-5-1', hand: 'left', bars: [2, 4, 8], chords: 'F → G → C', keys: { lo: 48, hi: 64, marks: [[53, '4'], [55, '5'], [60, '1']] }, play: [[53, 1], [55, 1], [60, 2]] }],
      steps: [{ title: '左手兩小節', text: '邊彈邊唸 4、5、1。', parts: [{ from: 1, to: 2 }], hand: 'left', pct: 72, ramp: true, blocks: ['cadence-4-5-1'] }],
      chords: [{ measure: 1, note_id: idOf(lh), name: 'C', degree: '1', block: 'cadence-4-5-1' }, { measure: 2, beat: 3, name: 'G', degree: '5' }],
      ...extra,
    };
  }

  it('starts empty and lists the new tools', async () => {
    expect((await call('get_theory_book', {})).text).toMatch(/empty/);
    const r = await rpc('tools/list');
    const names = (r.body!.result!.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_theory_book', 'get_analysis', 'save_analysis']));
    expect((await call('list_scores', {})).text).toContain('not analysed');
  });

  it('saves an analysis and its 積木, and reads them back', async () => {
    const r = await call('save_analysis', analysis());
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain('New in the 樂理本: 回家三步');
    const a = fromRow<{ at: number; basis: { file: string; measures: number }; blocks: { bars: number[] }[]; steps: { pct: number; parts: unknown[] }[]; chords: { note?: string; beat?: number }[] }>(b.records.get('analysis/s1')!);
    expect(a.basis).toMatchObject({ file: 'mei1', measures: 8 });
    expect(a.blocks[0].bars).toEqual([2, 4, 8]);
    expect(a.steps[0]).toMatchObject({ pct: 70, parts: [{ from: 1, to: 2 }] });
    expect(a.chords[0].note).toBeTruthy();
    expect(a.chords[1].beat).toBe(3);
    expect(b.records.get('concept/cadence-4-5-1')!.data).toMatchObject({ name: '回家三步', group: 'harmony' });
    // Luke's own status is never written.
    expect([...b.records.keys()].some((k) => k.startsWith('mastery/'))).toBe(false);
    expect((await call('list_scores', {})).text).toMatch(/analysed \d{4}-\d\d-\d\d/);
    expect((await call('get_score', { score_id: 's1' })).text).toContain('1 積木, 1 steps');
    const json = JSON.parse((await call('get_analysis', { score_id: 's1' })).text);
    expect(json.blocks[0].bars).toEqual([2, 4, 8]);
    expect(json.chords[1]).toMatchObject({ measure: 2, degree: '5', beat: 3 });
  });

  it('shows Luke’s status in the 樂理本 and keeps it when a song is analysed again', async () => {
    await call('save_analysis', analysis());
    b.records.set('mastery/cadence-4-5-1', { kind: 'mastery', id: 'cadence-4-5-1', data: { status: 'practised', at: 5 }, updated_at: 5, deleted: false });
    const book = (await call('get_theory_book', {})).text;
    expect(book).toContain('cadence-4-5-1 · 回家三步 4→5→1');
    expect(book).toContain('Luke: practised (練過)');
    expect(book).toContain('夜明けの手紙 (3 bars, 左手, no why yet)');
    expect(book).toContain('effect: (none yet)');
    // Re-analysed without repeating the concept: it is still known, its words stay, the status stays.
    const again = await call('save_analysis', analysis({ concepts: [{ id: 'cadence-4-5-1', how: '手不用動。' }] }));
    expect(again.text).toContain('Updated: 回家三步');
    expect(b.records.get('concept/cadence-4-5-1')!.data).toMatchObject({ name: '回家三步', what: '4 到 5 再回 1。', how: '手不用動。' });
    expect(b.records.get('mastery/cadence-4-5-1')!.data).toMatchObject({ status: 'practised' });
  });

  // 為什麼用在這裡
  const why = {
    concepts: [{ ...concept, effect: '把一句話收完', principle: '5 的和弦裡有 シ，離 ド 只差半音，會很想回 1。' }],
    sections: [
      { label: 'A', kind: 'verse', from: 1, to: 4, text: '主歌。', why: '每一句都收在 1，像一句一句講。' },
      { label: 'B', kind: 'chorus', from: 5, to: 8, text: '副歌。' },
    ],
    blocks: [
      {
        concept: 'cadence-4-5-1',
        hand: 'left',
        bars: [2, 4, 8],
        play: [[53, 1, [65, 69, 72]], [55, 1], [48, 2, [64, 67, 72]]],
        why: '主歌每一句唱完的地方都是它。',
        effect: '在這首是句號',
        spots: [{ from: 2, text: '第一次。' }, { from: 6, to: 7, text: '這裡沒有用它，改停在 6。' }],
        alt: {
          a: { label: '回 1', note: '第 2 小節 · F G C', play: [[53, 1, [65, 69, 72]], [55, 1, [67, 71, 74]], [48, 2.5, [64, 67, 72]]] },
          b: { label: '去 6', note: '如果換成 F G Am', play: [[53, 1, [65, 69, 72]], [55, 1, [67, 71, 74]], [57, 2.5, [64, 69, 72]]] },
          text: '只差最後一步。',
          hypothetical: true,
        },
      },
    ],
  };

  it('saves why a song uses each 積木, and reads it back', async () => {
    const r = await call('save_analysis', analysis(why));
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toMatch(/no why yet/);
    const a = fromRow<Analysis>(b.records.get('analysis/s1')!);
    const blk = a.blocks[0];
    expect(blk).toMatchObject({ why: '主歌每一句唱完的地方都是它。', effect: '在這首是句號', spots: [{ from: 2, text: '第一次。' }, { from: 6, to: 7 }] });
    expect(blk.spots![0].to).toBeUndefined();
    expect(blk.play![0]).toEqual([53, 1, [65, 69, 72]]);
    expect(blk.play![1]).toEqual([55, 1]);
    expect(blk.alt).toMatchObject({ a: { label: '回 1', note: '第 2 小節 · F G C' }, b: { label: '去 6' }, text: '只差最後一步。', hypothetical: true });
    expect(blk.alt!.b.play[2]).toEqual([57, 2.5, [64, 69, 72]]);
    expect(a.sections[0].why).toBe('每一句都收在 1，像一句一句講。');
    expect(a.sections[1].why).toBeUndefined();
    expect(b.records.get('concept/cadence-4-5-1')!.data).toMatchObject({ effect: '把一句話收完', principle: expect.stringContaining('シ') });
    const json = JSON.parse((await call('get_analysis', { score_id: 's1' })).text);
    expect(json.blocks[0].spots).toEqual([{ from: 2, text: '第一次。' }, { from: 6, to: 7, text: '這裡沒有用它，改停在 6。' }]);
    expect(json.blocks[0].alt.hypothetical).toBe(true);
    expect(json.sections[0].why).toBeTruthy();
    const book = (await call('get_theory_book', {})).text;
    expect(book).toContain('effect: 把一句話收完');
    expect(book).toContain('principle: 5 的和弦裡有 シ');
    expect(book).toContain('夜明けの手紙 (3 bars, 左手)');
    expect((await call('list_scores', {})).text).not.toContain('no 為什麼 yet');
  });

  it('marks analyses without a why', async () => {
    await call('save_analysis', analysis());
    expect((await call('list_scores', {})).text).toContain('(no 為什麼 yet)');
    expect((await call('get_score', { score_id: 's1' })).text).toContain('no 為什麼 yet');
    expect((await call('save_analysis', analysis())).text).toContain('1 of 1 積木 have no why yet');
  });

  it('writes a 積木’s effect and principle once', async () => {
    await call('save_analysis', analysis(why));
    const again = await call('save_analysis', analysis({ ...why, concepts: [{ id: 'cadence-4-5-1', effect: '換一個說法', principle: '另一種原理', how: '手不用動。' }] }));
    expect(again.isError).toBeFalsy();
    expect(again.text).toMatch(/Kept the 樂理本's existing wording.*回家三步 effect.*回家三步 principle/);
    expect(b.records.get('concept/cadence-4-5-1')!.data).toMatchObject({ effect: '把一句話收完', how: '手不用動。' });
    // One that has none yet takes it.
    const stairs = { blocks: [{ concept: 'stairs', hand: 'left', bars: [1] }], steps: [{ title: '左手', text: '走樓梯。' }], chords: [] };
    expect((await call('save_analysis', analysis({ ...stairs, concepts: [{ ...concept, id: 'stairs', name: '走樓梯' }] }))).isError).toBeFalsy();
    expect((await call('save_analysis', analysis({ ...stairs, concepts: [{ id: 'stairs', effect: '一步一步推高' }] }))).isError).toBeFalsy();
    expect(b.records.get('concept/stairs')!.data).toMatchObject({ effect: '一步一步推高' });
  });

  it('keeps Luke’s 練好了 marks when the steps stay the same', async () => {
    await call('save_analysis', analysis());
    const first = fromRow<Analysis>(b.records.get('analysis/s1')!);
    const r = await call('save_analysis', analysis(why));
    expect(r.text).toContain('Luke keeps his 練好了 marks');
    const second = fromRow<Analysis>(b.records.get('analysis/s1')!);
    expect(second.at).toBeGreaterThan(first.at);
    expect(second.stepsAt).toBe(first.at);
    await call('save_analysis', analysis({ steps: [{ title: '換一步', text: '新的練法。' }] }));
    expect(fromRow<Analysis>(b.records.get('analysis/s1')!).stepsAt).toBeUndefined();
  });

  it('keeps the 練好了 marks when the stored steps come back with their keys reordered (jsonb)', async () => {
    const steps = [{ title: '左手', text: '唸 4、5、1。', parts: [{ from: 1, to: 2 }], hand: 'left', pct: 70, ramp: true, blocks: ['cadence-4-5-1'], tags: ['不看譜'], cue: '唸：4、5、1' }];
    await call('save_analysis', analysis({ steps }));
    // Postgres jsonb keeps object keys shortest first, then by bytes.
    const jsonb = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(jsonb)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)).map(([k, x]) => [k, jsonb(x)]))
          : v;
    const row = b.records.get('analysis/s1')!;
    row.data = jsonb(row.data) as typeof row.data;
    expect(Object.keys((row.data.steps as Record<string, unknown>[])[0])[0]).toBe('cue');
    const first = fromRow<Analysis>(row);
    const r = await call('save_analysis', analysis({ ...why, steps }));
    expect(r.text).toContain('Luke keeps his 練好了 marks');
    expect(fromRow<Analysis>(b.records.get('analysis/s1')!).stepsAt).toBe(first.at);
  });

  it('says what is wrong instead of saving half an analysis', async () => {
    const bad = async (extra: Record<string, unknown>, re: RegExp) => {
      const r = await call('save_analysis', analysis(extra));
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(re);
    };
    await bad({ concepts: [] }, /not in the 樂理本/);
    await bad({ concepts: [{ ...concept, id: 'Cadence 451' }] }, /lowercase/);
    await bad({ blocks: [{ concept: 'cadence-4-5-1', hand: 'left', bars: [99] }] }, /no measure 99/);
    await bad({ chords: [{ measure: 2, note_id: idOf(storedMei().all('note', storedMei().measures()[0])[0]), name: 'C', degree: '1' }] }, /not in measure 2/);
    await bad({ chords: [{ measure: 2, name: 'C', degree: 'V' }] }, /degree/);
    await bad({ steps: [{ title: 'x', text: 'y', blocks: ['nope'] }] }, /not one of this song/);
    await bad({ sections: [{ label: 'A', kind: 'pre-chorus', from: 1, text: 'x' }] }, /kind/);
    const blk = why.blocks[0];
    await bad({ ...why, blocks: [{ ...blk, spots: [{ from: 1, text: 'a' }, { from: 2, text: 'b' }, { from: 3, text: 'c' }, { from: 4, text: 'd' }] }] }, /spots: at most 3/);
    await bad({ ...why, blocks: [{ ...blk, spots: [{ from: 99, text: 'a' }] }] }, /spots\[0\]\.from: no measure 99/);
    await bad({ ...why, blocks: [{ ...blk, alt: { a: blk.alt.a, text: 'x' } }] }, /alt\.b is required/);
    await bad({ ...why, blocks: [{ ...blk, play: [[0, 1, [60, 64]]] }] }, /chord needs a bass note/);
    await bad({ ...why, blocks: [{ ...blk, play: [[48, 1, 60]] }] }, /chord's MIDI notes/);
    await bad({ ...why, blocks: [{ ...blk, why: 'あ'.repeat(141) }] }, /why is too long/);
    await bad({ ...why, concepts: [{ ...concept, effect: 'あ'.repeat(21) }] }, /effect is too long/);
    expect(b.records.has('analysis/s1')).toBe(false);
    expect(b.records.has('concept/cadence-4-5-1')).toBe(false);
  });
});
