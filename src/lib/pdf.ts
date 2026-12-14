import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type { PDFDocumentProxy };

type PdfLib = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let libPromise: Promise<PdfLib> | null = null;

/** pdf.js is large, so it loads only when a PDF is imported or opened. */
export function pdfLib(): Promise<PdfLib> {
  if (!libPromise) {
    libPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
  }
  return libPromise;
}

function assetUrl(path: string) {
  return new URL(`pdfjs/${path}`, document.baseURI).href;
}

export async function openPdf(blob: Blob): Promise<PDFDocumentProxy> {
  const lib = await pdfLib();
  const data = new Uint8Array(await blob.arrayBuffer());
  return lib.getDocument({
    data,
    cMapUrl: assetUrl('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: assetUrl('standard_fonts/'),
    wasmUrl: assetUrl('wasm/'),
    iccUrl: assetUrl('iccs/'),
  }).promise;
}

/** iOS keeps each canvas under ~16.7M pixels; stay well below. */
const MAX_PIXELS = 12_000_000;

/**
 * Render one page to fit inside boxW × boxH CSS pixels (contain), at the
 * screen's pixel density. Returns a canvas sized in device pixels.
 */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNum: number,
  boxW: number,
  boxH: number,
  dpr = Math.min(window.devicePixelRatio || 1, 3),
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  let scale = Math.min(boxW / base.width, boxH / base.height) * dpr;
  if (base.width * base.height * scale * scale > MAX_PIXELS) {
    scale = Math.sqrt(MAX_PIXELS / (base.width * base.height));
  }
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  return canvas;
}

export async function pageAspect(doc: PDFDocumentProxy, pageNum: number): Promise<number> {
  const page = await doc.getPage(pageNum);
  const v = page.getViewport({ scale: 1 });
  return v.width / v.height;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.82): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality),
  );
}

/** First page as a small JPEG for library covers. */
export async function pdfThumbnail(doc: PDFDocumentProxy): Promise<Blob> {
  const canvas = await renderPage(doc, 1, 480, 680, 1);
  // Flatten onto white so transparent PDFs do not turn black in JPEG.
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  return canvasToBlob(out);
}

/** Free the worker and memory held by a document (pdf.js 6 tears down via the loading task). */
export function closePdf(doc: PDFDocumentProxy | null | undefined): void {
  if (doc) void doc.loadingTask.destroy();
}
