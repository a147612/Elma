import { COVER_H, COVER_W, cropRect, ORIGINAL_MAX } from './coverCrop';
import { canvasToBlob } from './pdf';
import type { CoverCrop } from './types';

type Drawable = ImageBitmap | HTMLImageElement;

export async function loadImage(blob: Blob): Promise<Drawable> {
  if ('createImageBitmap' in window) {
    try {
      // Respect EXIF rotation from phone cameras.
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      /* fall through */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function size(d: Drawable) {
  return 'naturalWidth' in d ? { w: d.naturalWidth, h: d.naturalHeight } : { w: d.width, h: d.height };
}

function drawScaled(d: Drawable, maxSide: number): HTMLCanvasElement {
  const { w, h } = size(d);
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(d, 0, 0, c.width, c.height);
  return c;
}

/**
 * Make a phone photo of a page read like a scan: grayscale, then stretch
 * contrast so paper goes white and ink goes black.
 */
function enhance(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d')!;
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const px = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const y = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    px[i] = y;
    hist[y | 0]++;
  }
  const total = px.length / 4;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < total * 0.02; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < total * 0.35; hi--);
  // Paper dominates, so its peak sits high; push everything near it to white.
  hi = Math.max(lo + 30, hi - 8);
  const range = hi - lo;
  for (let i = 0; i < px.length; i += 4) {
    let v = ((px[i] - lo) / range) * 255;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    // Gentle S-curve keeps thin staff lines visible.
    v = 255 * Math.pow(v / 255, 1.25);
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}

/** Store pages at most 2600 px on the long side; plenty for a tablet. */
export async function preparePageImage(blob: Blob, scan: boolean): Promise<Blob> {
  const d = await loadImage(blob);
  const { w, h } = size(d);
  if (!scan && Math.max(w, h) <= 2600 && (blob.type === 'image/jpeg' || blob.type === 'image/png')) {
    return blob;
  }
  const c = drawScaled(d, 2600);
  if (scan) enhance(c);
  return canvasToBlob(c, 'image/jpeg', 0.86);
}

export async function imageThumbnail(blob: Blob): Promise<Blob> {
  const d = await loadImage(blob);
  return canvasToBlob(drawScaled(d, 680), 'image/jpeg', 0.8);
}

/**
 * The original a category cover is cut from: upright (camera rotation applied),
 * at most 2000 px on its long side, JPEG. Kept so the crop can be changed later.
 */
export async function prepareCoverSource(blob: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const d = await loadImage(blob);
  const c = drawScaled(d, ORIGINAL_MAX);
  if ('close' in d) d.close();
  return { blob: await canvasToBlob(c, 'image/jpeg', 0.86), w: c.width, h: c.height };
}

/** Width and height of a stored picture. */
export async function pictureSize(blob: Blob): Promise<{ w: number; h: number }> {
  const d = await loadImage(blob);
  const s = size(d);
  if ('close' in d) d.close();
  return s;
}

/** Category cover: the chosen 16:9 part of the original at 960 × 540 (no crop = centred, just filling). */
export async function renderCover(original: Blob, crop: CoverCrop | null | undefined): Promise<Blob> {
  const d = await loadImage(original);
  const { w, h } = size(d);
  const r = cropRect({ w, h }, crop);
  const c = document.createElement('canvas');
  c.width = COVER_W;
  c.height = COVER_H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(d, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
  if ('close' in d) d.close();
  return canvasToBlob(c, 'image/jpeg', 0.85);
}

export async function imageAspect(blob: Blob): Promise<number> {
  const d = await loadImage(blob);
  const { w, h } = size(d);
  return w / h;
}
