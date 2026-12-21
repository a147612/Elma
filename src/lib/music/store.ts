import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { db } from '../db';
import { createScore, emptyScoreInput, putFile, queueRemoteDelete, updateScore } from '../repo';
import { getBlob } from '../sync/sync';
import type { KeySig, Score, ScoreMusic } from '../types';
import { MeiDoc } from './mei';
import { verovio } from './verovio';
import { musicXmlText } from './musicxml';
export { pickMovement } from './musicxml';

// Reading and writing the playable version of a score.

const MEI_MIME = 'application/x-mei+gzip';

const cache = new Map<string, string>();

/** MEI text of a score's playable version (downloads it if needed). */
export async function readMei(score: Score): Promise<string> {
  const ref = score.music!.file;
  const hit = cache.get(ref.id);
  if (hit) return hit;
  const blob = await getBlob(ref, score.id);
  const buf = new Uint8Array(await blob.arrayBuffer());
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? strFromU8(gunzipSync(buf)) : strFromU8(buf);
  cache.set(ref.id, text);
  return text;
}

function meiBlob(text: string): Blob {
  return new Blob([gzipSync(strToU8(text), { level: 6 })], { type: MEI_MIME });
}

/** How many measures an MEI text has (the MCP server counts the same way). */
export function countMeasures(text: string): number | undefined {
  return text.match(/<measure\b/g)?.length;
}

/** Store an edited score as a new file (files never change in place, so sync stays simple). */
export async function saveMei(scoreId: string, text: string, fixesAdded: number): Promise<string | null> {
  const score = await db.scores.get(scoreId);
  if (!score?.music) return null;
  const old = score.music.file;
  const ref = await putFile(meiBlob(text), 'mei', scoreId, 'score.mei.gz');
  cache.set(ref.id, text);
  // Added or removed measures count too (the library and 看懂這首 use it).
  const measures = countMeasures(text) ?? score.music.measures;
  await updateScore(scoreId, { music: { ...score.music, file: ref, fixes: Math.max(0, score.music.fixes + fixesAdded), measures } });
  if (old.id !== score.music.original.id) {
    await db.files.delete(old.id);
    await queueRemoteDelete([old.id]);
    cache.delete(old.id);
  }
  return ref.id;
}

/**
 * The stored measure count lags behind the file (saves before v0.7.5 / v0.9.2
 * did not update it): put the loaded file's own count there.
 */
export async function healMeasureCount(scoreId: string, fileId: string, measures: number): Promise<void> {
  if (!measures) return;
  const score = await db.scores.get(scoreId);
  const m = score?.music;
  if (!m || m.file.id !== fileId || m.measures === measures) return;
  await updateScore(scoreId, { music: { ...m, measures } });
}

/** MusicXML text or .mxl bytes from a file. */
export async function readMusicXml(blob: Blob): Promise<{ text?: string; zip?: ArrayBuffer }> {
  return { text: musicXmlText(await blob.arrayBuffer()) };
}

export type MusicMeta = { title: string; composer: string; key: KeySig; timeSig: string | null; tempo: number | null; measures: number; notes: number };

export function metaOf(mei: string): MusicMeta {
  const doc = new MeiDoc(mei);
  const meter = doc.firstMeter();
  return {
    title: doc.title(),
    composer: doc.composer(),
    key: doc.firstKey(),
    timeSig: meter ? `${meter.count}/${meter.unit}` : null,
    tempo: doc.firstTempo(),
    measures: doc.measures().length,
    notes: doc.all('note').length,
  };
}

/**
 * Attach a playable version to a score: convert the MusicXML, store both, and
 * fill in key / time / tempo when the score has none yet.
 */
export async function attachMusic(scoreId: string, original: Blob, from: ScoreMusic['from'], name: string): Promise<MusicMeta> {
  const src = await readMusicXml(original);
  const mei = await verovio.convertMusicXml(src.zip ? { zip: src.zip.slice(0) } : src);
  const meta = metaOf(mei);
  if (meta.notes === 0) throw new Error('辨識結果裡沒有音符');
  const score = await db.scores.get(scoreId);
  if (!score) throw new Error('找不到這份琴譜');
  const origRef = await putFile(original, 'musicxml', scoreId, name);
  const meiRef = await putFile(meiBlob(mei), 'mei', scoreId, 'score.mei.gz');
  cache.set(meiRef.id, mei);
  const old = score.music;
  const patch: Partial<Score> = {
    music: { file: meiRef, original: origRef, from, fixes: 0, at: Date.now(), measures: meta.measures },
    omr: null,
  };
  if (!score.key && meta.notes) patch.key = meta.key;
  if (!score.timeSig && meta.timeSig) patch.timeSig = meta.timeSig;
  if (!score.tempo && meta.tempo) patch.tempo = meta.tempo;
  if (!score.composer && meta.composer) patch.composer = meta.composer;
  await updateScore(scoreId, patch);
  if (old) {
    const ids = [old.file.id, old.original.id];
    await db.files.bulkDelete(ids);
    await queueRemoteDelete(ids);
  }
  return meta;
}

/** Go back to the recognised / imported version, dropping every fix. */
export async function resetMusic(score: Score): Promise<string | null> {
  if (!score.music) return null;
  const blob = await getBlob(score.music.original, score.id);
  const src = await readMusicXml(blob);
  const mei = await verovio.convertMusicXml(src);
  await saveMei(score.id, mei, -score.music.fixes);
  return mei;
}

/** A score made straight from a MusicXML file (no pages). */
export async function createFromMusicXml(file: File): Promise<Score> {
  const src = await readMusicXml(file);
  const mei = await verovio.convertMusicXml(src.zip ? { zip: src.zip.slice(0) } : src);
  const meta = metaOf(mei);
  const input = emptyScoreInput(meta.title || file.name.replace(/\.(musicxml|mxl|xml)$/i, ''));
  input.composer = meta.composer;
  input.key = meta.key;
  input.timeSig = meta.timeSig;
  input.tempo = meta.tempo;
  const score = await createScore(input, 'musicxml', [], 0, null);
  const origRef = await putFile(file, 'musicxml', score.id, file.name);
  const meiRef = await putFile(meiBlob(mei), 'mei', score.id, 'score.mei.gz');
  cache.set(meiRef.id, mei);
  await updateScore(score.id, { music: { file: meiRef, original: origRef, from: 'import', fixes: 0, at: Date.now(), measures: meta.measures } });
  return (await db.scores.get(score.id))!;
}

/** Copy a score's playable version onto another score (for 簡單版). */
export async function copyMusic(from: Score, toId: string, transform?: (doc: MeiDoc) => void): Promise<void> {
  if (!from.music) return;
  let mei = await readMei(from);
  if (transform) {
    const doc = new MeiDoc(mei);
    transform(doc);
    mei = doc.toString();
  }
  const origBlob = await getBlob(from.music.original, from.id);
  const origRef = await putFile(origBlob, 'musicxml', toId, from.music.original.name);
  const meiRef = await putFile(meiBlob(mei), 'mei', toId, 'score.mei.gz');
  cache.set(meiRef.id, mei);
  await updateScore(toId, { music: { ...from.music, file: meiRef, original: origRef } });
}

export function isMusicXmlFile(f: File): boolean {
  return /\.(musicxml|mxl)$/i.test(f.name) || f.type === 'application/vnd.recordare.musicxml+xml' || f.type === 'application/vnd.recordare.musicxml' || (/\.xml$/i.test(f.name) && /musicxml|xml/.test(f.type || 'xml'));
}
