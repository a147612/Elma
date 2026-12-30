import { drawItems } from './annot/draw';
import { layerOf, PAGE_W, PAPER_PALETTE } from './annot/model';
import { db } from './db';
import { loadImage } from './images';
import { measureBoxes, toPage } from './music/anchor';
import { fingerMarks } from './music/fingerView';
import { A4, layOutForPrint, svgCanvas, svgRoot } from './music/print';
import { openEngine } from './music/verovio';
import { canvasToBlob, closePdf, openPdf, renderPage, type PDFDocumentProxy } from './pdf';
import type { NoteNames } from './settings';
import { getBlob } from './sync/sync';
import type { AnnotItem, AnnotLayer, Score } from './types';

// Export a score as PDF or PNG, with or without its annotations.
//
// PDF scores keep their original vector pages (pdf-lib copies them as they
// are) and annotations go on top as a transparent high-resolution image, so
// printing stays sharp. Image scores become a PDF with one image per page.

export type ExportFormat = 'pdf' | 'png';

export type ExportOptions = {
  format: ExportFormat;
  /** 1-based page numbers, in order. */
  pages: number[];
  /** Annotation layers to include; empty for a clean copy. */
  layers: AnnotLayer[];
  noteNames: NoteNames;
};

export type Progress = (done: number, total: number) => void;

/** Long side of exported PNG pages, px. */
const PNG_LONG_SIDE = 2400;
/** Annotation overlay resolution for PDFs, dots per inch. */
const OVERLAY_DPI = 220;
const A4_WIDTH_PT = 595.28;

export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\n\r\t]+/g, '_').trim().slice(0, 80) || 'score';
}

async function pageAnnotations(scoreId: string, layers: AnnotLayer[]): Promise<Map<number, AnnotItem[]>> {
  const out = new Map<number, AnnotItem[]>();
  if (!layers.length) return out;
  const recs = await db.annotations.where('scoreId').equals(scoreId).toArray();
  for (const r of recs) {
    if (r.deleted) continue;
    const items = r.items.filter((i) => !i.del && layers.includes(layerOf(i)));
    if (items.length) out.set(r.page, items);
  }
  return out;
}

async function fontsReady() {
  try {
    await Promise.all([
      document.fonts.load('600 32px "EB Garamond"'),
      document.fonts.load('italic 400 32px "EB Garamond"'),
    ]);
  } catch {
    /* system fonts are fine */
  }
}

function paint(ctx: CanvasRenderingContext2D, items: AnnotItem[] | undefined, widthPx: number, noteNames: NoteNames) {
  if (!items?.length) return;
  drawItems(ctx, items, {
    scale: widthPx / PAGE_W,
    palette: PAPER_PALETTE,
    noteNames: noteNames === 'off' ? 'ja' : noteNames,
    paper: '#ffffff',
  });
}

function free(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

/** A page with annotations as a canvas (white paper). */
async function rasterPage(
  score: Score,
  n: number,
  doc: PDFDocumentProxy | null,
  items: AnnotItem[] | undefined,
  noteNames: NoteNames,
): Promise<HTMLCanvasElement> {
  let src: HTMLCanvasElement | ImageBitmap | HTMLImageElement;
  let w: number;
  let h: number;
  if (doc) {
    src = await renderPage(doc, n, PNG_LONG_SIDE, PNG_LONG_SIDE, 1);
    w = src.width;
    h = src.height;
  } else {
    src = await loadImage(await getBlob(score.files[n - 1], score.id));
    const nw = 'naturalWidth' in src ? src.naturalWidth : src.width;
    const nh = 'naturalHeight' in src ? src.naturalHeight : src.height;
    const s = Math.min(1, PNG_LONG_SIDE / Math.max(nw, nh));
    w = Math.round(nw * s);
    h = Math.round(nh * s);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  if (src instanceof HTMLCanvasElement) free(src);
  else if ('close' in src) src.close();
  paint(ctx, items, w, noteNames);
  return c;
}

/** Just the annotations, transparent, sized for a page of `wPt` × `hPt` points. */
function overlayPng(items: AnnotItem[], wPt: number, hPt: number, noteNames: NoteNames): Promise<Blob> {
  let scale = OVERLAY_DPI / 72;
  const MAX = 12_000_000;
  if (wPt * hPt * scale * scale > MAX) scale = Math.sqrt(MAX / (wPt * hPt));
  const c = document.createElement('canvas');
  c.width = Math.round(wPt * scale);
  c.height = Math.round(hPt * scale);
  const ctx = c.getContext('2d')!;
  paint(ctx, items, c.width, noteNames);
  return canvasToBlob(c, 'image/png').finally(() => free(c));
}

export async function exportScore(score: Score, o: ExportOptions, onProgress: Progress): Promise<File[]> {
  await fontsReady();
  const notes = await pageAnnotations(score.id, o.layers);
  const base = safeFileName(score.title);
  const total = o.pages.length;
  onProgress(0, total);

  if (o.format === 'png') {
    let doc: PDFDocumentProxy | null = null;
    try {
      if (score.source === 'pdf') doc = await openPdf(await getBlob(score.files[0], score.id));
      const files: File[] = [];
      for (const [i, n] of o.pages.entries()) {
        const c = await rasterPage(score, n, doc, notes.get(n), o.noteNames);
        const blob = await canvasToBlob(c, 'image/png');
        free(c);
        const name = total === 1 && score.pageCount === 1 ? `${base}.png` : `${base}-${String(n).padStart(2, '0')}.png`;
        files.push(new File([blob], name, { type: 'image/png' }));
        onProgress(i + 1, total);
      }
      return files;
    } finally {
      closePdf(doc);
    }
  }

  const { PDFDocument } = await import('pdf-lib');
  const all = o.pages.length === score.pageCount && o.pages.every((n, i) => n === i + 1);

  if (score.source === 'pdf') {
    const original = await getBlob(score.files[0], score.id);
    // Nothing to add: the original file is the best copy.
    if (all && !o.pages.some((n) => notes.has(n))) {
      onProgress(total, total);
      return [new File([original], `${base}.pdf`, { type: 'application/pdf' })];
    }
    let src: Awaited<ReturnType<typeof PDFDocument.load>> | null = null;
    try {
      src = await PDFDocument.load(new Uint8Array(await original.arrayBuffer()), { ignoreEncryption: true });
    } catch (e) {
      console.warn('[export] pdf-lib could not read the PDF; using images', e);
    }
    if (src) {
      const out = await PDFDocument.create();
      const copied = await out.copyPages(
        src,
        o.pages.map((n) => n - 1),
      );
      let doc: PDFDocumentProxy | null = null;
      try {
        for (const [i, page] of copied.entries()) {
          const n = o.pages[i];
          const items = notes.get(n);
          const rotated = page.getRotation().angle % 360 !== 0;
          if (items && rotated) {
            // Rotated pages: flatten to an image so annotations land where they were drawn.
            doc ??= await openPdf(original);
            const c = await rasterPage(score, n, doc, items, o.noteNames);
            const jpg = await out.embedJpg(new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', 0.9)).arrayBuffer()));
            free(c);
            const w = A4_WIDTH_PT;
            const h = (w * jpg.height) / jpg.width;
            out.addPage([w, h]).drawImage(jpg, { x: 0, y: 0, width: w, height: h });
          } else {
            out.addPage(page);
            if (items) {
              const box = page.getCropBox();
              const png = await out.embedPng(new Uint8Array(await (await overlayPng(items, box.width, box.height, o.noteNames)).arrayBuffer()));
              page.drawImage(png, { x: box.x, y: box.y, width: box.width, height: box.height });
            }
          }
          onProgress(i + 1, total);
        }
      } finally {
        closePdf(doc);
      }
      const bytes = await out.save();
      return [new File([bytes as BlobPart], `${base}.pdf`, { type: 'application/pdf' })];
    }
  }

  // Image scores (or a PDF pdf-lib cannot read): one image per page.
  const out = await PDFDocument.create();
  let doc: PDFDocumentProxy | null = null;
  try {
    if (score.source === 'pdf') doc = await openPdf(await getBlob(score.files[0], score.id));
    for (const [i, n] of o.pages.entries()) {
      const items = notes.get(n);
      const ref = score.files[n - 1];
      let img;
      if (!doc && !items && (ref.mime === 'image/jpeg' || ref.mime === 'image/png')) {
        // Untouched page: embed the original image as is.
        const bytes = new Uint8Array(await (await getBlob(ref, score.id)).arrayBuffer());
        img = ref.mime === 'image/png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      } else {
        const c = await rasterPage(score, n, doc, items, o.noteNames);
        img = await out.embedJpg(new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', 0.9)).arrayBuffer()));
        free(c);
      }
      const w = A4_WIDTH_PT;
      const h = (w * img.height) / img.width;
      out.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
      onProgress(i + 1, total);
    }
  } finally {
    closePdf(doc);
  }
  const bytes = await out.save();
  return [new File([bytes as BlobPart], `${base}.pdf`, { type: 'application/pdf' })];
}

// ---- playable scores ---------------------------------------------------------------------

export type MusicExportOptions = {
  format: ExportFormat;
  /** Annotation layers to include; empty for a clean copy. */
  layers: AnnotLayer[];
  /** Note names under the notes ('off' for none). */
  names: NoteNames;
  lyrics: boolean;
  transpose: number;
  /** Key after transposing, for the title block. */
  keyName?: string;
};

/** Print resolution of engraved pages in a PDF, dots per inch. */
const MUSIC_DPI = 300;
const MM_PER_INCH = 25.4;

/**
 * A playable score laid out again on A4 paper (its own page breaks, title
 * and page numbers), with names, lyrics and transposition as chosen.
 * Annotations follow their measures onto the new pages.
 */
export async function exportMusic(score: Score, mei: string, o: MusicExportOptions, onProgress: Progress): Promise<File[]> {
  const items = (await pageAnnotations(score.id, o.layers)).get(0) ?? [];
  const base = safeFileName(score.title);
  const eng = openEngine();
  try {
    onProgress(0, 0);
    const total = await layOutForPrint(eng, mei, score, { lyrics: o.lyrics, names: o.names, transpose: o.transpose, fingers: fingerMarks(items, []) }, o.keyName);
    onProgress(0, total);
    const pdf = o.format === 'pdf' ? await (await import('pdf-lib')).PDFDocument.create() : null;
    pdf?.setTitle(score.title);
    const files: File[] = [];
    for (let n = 1; n <= total; n++) {
      const svg = await eng.page(n);
      const widthPx = pdf ? (A4.w / MM_PER_INCH) * MUSIC_DPI : PNG_LONG_SIDE * (A4.w / A4.h);
      const c = await svgCanvas(svg, widthPx);
      if (items.length) {
        const { boxes } = measureBoxes(svgRoot(svg));
        paint(c.getContext('2d')!, toPage(items, boxes), c.width, o.names);
      }
      const blob = await canvasToBlob(c, 'image/png');
      free(c);
      if (pdf) {
        const png = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer()));
        const w = A4_WIDTH_PT;
        const h = (w * png.height) / png.width;
        pdf.addPage([w, h]).drawImage(png, { x: 0, y: 0, width: w, height: h });
      } else {
        files.push(new File([blob], total === 1 ? `${base}.png` : `${base}-${String(n).padStart(2, '0')}.png`, { type: 'image/png' }));
      }
      onProgress(n, total);
    }
    if (pdf) return [new File([(await pdf.save()) as BlobPart], `${base}.pdf`, { type: 'application/pdf' })];
    return files;
  } finally {
    eng.close();
  }
}

// ---- handing files to the user ----------------------------------------------------------

export function canShareFiles(files: File[]): boolean {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files });
  } catch {
    return false;
  }
}

/** Phones and tablets: the share sheet (save to Files / Photos, AirDrop…). */
export function prefersShare(): boolean {
  return matchMedia('(pointer: coarse)').matches;
}

export async function shareFiles(files: File[], title: string): Promise<boolean> {
  try {
    await navigator.share({ files, title });
    return true;
  } catch (e) {
    if ((e as Error).name === 'AbortError') return true;
    return false;
  }
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Several PNGs download as one zip. */
export async function downloadFiles(files: File[], zipName: string) {
  if (files.length === 1) return downloadBlob(files[0], files[0].name);
  const { zipSync } = await import('fflate');
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const f of files) entries[f.name] = [new Uint8Array(await f.arrayBuffer()), { level: 0 }];
  const zip = zipSync(entries);
  downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `${safeFileName(zipName)}.zip`);
}
