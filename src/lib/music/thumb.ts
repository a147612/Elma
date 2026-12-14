import { db } from '../db';
import { canvasToBlob } from '../pdf';
import { putFile, updateScore } from '../repo';
import type { Score } from '../types';
import { layOutForPrint, svgCanvas } from './print';
import { readMei } from './store';
import { openEngine, type Engine } from './verovio';

// Scores imported straight from MusicXML have no pages to take a picture of,
// so their library thumbnail is the first engraved A4 page. Made once, in the
// background, with an engine of its own; it then syncs like any thumbnail.

const THUMB_W = 480;
const tried = new Set<string>();
const queue: string[] = [];
let running = false;

export function needsMusicThumb(score: Score): boolean {
  return !score.thumbId && !!score.music && score.source === 'musicxml' && !score.deleted;
}

/** Queue a thumbnail for a score that has none (once per score per session). */
export function ensureMusicThumb(score: Score) {
  if (!needsMusicThumb(score) || tried.has(score.id)) return;
  tried.add(score.id);
  queue.push(score.id);
  void drain();
}

async function drain() {
  if (running) return;
  running = true;
  let eng: Engine | null = null;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      const score = await db.scores.get(id);
      if (!score || !needsMusicThumb(score)) continue;
      try {
        eng ??= openEngine();
        const blob = await musicThumbnail(eng, score);
        const fresh = await db.scores.get(id);
        if (!fresh || !needsMusicThumb(fresh)) continue;
        const ref = await putFile(blob, 'thumb', id);
        await updateScore(id, { thumbId: ref.id });
      } catch (e) {
        console.warn('[thumb]', id, e);
      }
    }
  } finally {
    eng?.close();
    running = false;
  }
}

/** First A4 page, plain (no names), as a small JPEG like the PDF thumbnails. */
export async function musicThumbnail(eng: Engine, score: Score): Promise<Blob> {
  const mei = await readMei(score);
  await layOutForPrint(eng, mei, score, { lyrics: true, names: 'off', transpose: 0 });
  const c = await svgCanvas(await eng.page(1), THUMB_W);
  try {
    return await canvasToBlob(c, 'image/jpeg', 0.82);
  } finally {
    c.width = 0;
    c.height = 0;
  }
}
