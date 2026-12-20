// 調整封面: which 16:9 part of a picture a category's cover shows, and how that
// part sits in each of the shapes the cover appears in (library tile, category
// banner, sidebar thumbnail). Pure maths, shared by the crop screen and its tests.

import { rubber } from './motion';
import type { CoverCrop } from './types';

export const COVER_RATIO = 16 / 9;
/** The cover file shown everywhere. */
export const COVER_W = 960;
export const COVER_H = 540;
/** Originals are kept at most this long on their long side. */
export const ORIGINAL_MAX = 2000;
/** The phone's category banner (350 × 140): the band between the dashed lines. */
export const BANNER_RATIO = 350 / 140;
export const MAX_ZOOM = 5;
/** Zoom stops before the crop gets narrower than this (picture pixels). */
export const MIN_CROP_W = 320;
/** Narrower than this the cover starts to look soft (「再放大會有點糊」). */
export const SOFT_CROP_W = 640;

export type Pic = { w: number; h: number };

/**
 * The crop while it is being adjusted: centre of the 16:9 area in picture pixels,
 * zoom (1 = the largest area that fits, i.e. just fills the frame) and fy, which
 * band of that area the wide banner shows (0 top … 1 bottom).
 */
export type CropView = { cx: number; cy: number; z: number; fy: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Width of the area at zoom 1. */
export const baseW = (p: Pic) => Math.min(p.w, p.h * COVER_RATIO);
export const zMax = (p: Pic) => clamp(baseW(p) / MIN_CROP_W, 1, MAX_ZOOM);
/** Width of the area (picture pixels) at zoom z. */
export const areaW = (p: Pic, z: number) => baseW(p) / Math.max(z, 1e-6);

/** Centred, just filling: what エルマ did before there was a choice. */
export const fitView = (p: Pic, fy = 0.5): CropView => ({ cx: p.w / 2, cy: p.h / 2, z: 1, fy });

/** The nearest allowed view: zoom 1 … max, area inside the picture, fy 0 … 1. */
export function clampView(p: Pic, v: CropView): CropView {
  const z = clamp(v.z, 1, zMax(p));
  const cw = areaW(p, z);
  const ch = cw / COVER_RATIO;
  return {
    z,
    cx: clamp(v.cx, cw / 2, p.w - cw / 2),
    cy: clamp(v.cy, ch / 2, p.h - ch / 2),
    fy: clamp(Number.isFinite(v.fy) ? v.fy : 0.5, 0, 1),
  };
}

/** Zoom to `z` keeping the picture point under (px, py) — screen pixels from the frame's centre — in place. */
export function zoomAbout(p: Pic, v: CropView, frameW: number, px: number, py: number, z: number): CropView {
  const s0 = frameW / areaW(p, v.z);
  const s1 = frameW / areaW(p, z);
  return { ...v, z, cx: v.cx + px / s0 - px / s1, cy: v.cy + py / s0 - py / s1 };
}

/**
 * Past the edges the picture follows the finger less and less (the same rubber
 * band as the end of a score). `raw` is where the finger would put it.
 */
export function rubberView(p: Pic, raw: CropView, frameW: number): CropView {
  const zm = zMax(p);
  // Zoom stretches on a log scale: pinching to half size shows about 0.8×.
  const z = raw.z < 1 ? Math.exp(rubber(Math.log(Math.max(raw.z, 1e-3)), 0.6)) : raw.z > zm ? zm * Math.exp(rubber(Math.log(raw.z / zm), 0.6)) : raw.z;
  const cw = areaW(p, Math.max(z, 1));
  const ch = cw / COVER_RATIO;
  const s = frameW / areaW(p, z); // screen pixels per picture pixel
  const give = frameW / 2; // at most half a frame of blank, however far the finger goes
  const soft = (v: number, lo: number, hi: number) => {
    if (lo > hi) return (lo + hi) / 2;
    if (v < lo) return lo + rubber((v - lo) * s, give) / s;
    if (v > hi) return hi + rubber((v - hi) * s, give) / s;
    return v;
  };
  return { ...raw, z, cx: soft(raw.cx, cw / 2, p.w - cw / 2), cy: soft(raw.cy, ch / 2, p.h - ch / 2) };
}

/** Between two views at `e` (0 … 1): zoom on a log scale so it feels even. */
export function mixView(a: CropView, b: CropView, e: number): CropView {
  return {
    z: a.z * Math.pow(b.z / a.z, e),
    cx: a.cx + (b.cx - a.cx) * e,
    cy: a.cy + (b.cy - a.cy) * e,
    fy: a.fy + (b.fy - a.fy) * e,
  };
}

/** The view as it is stored on the category: fractions of the original's width and height. */
export function viewToCrop(p: Pic, v: CropView): CoverCrop {
  const c = clampView(p, v);
  const cw = areaW(p, c.z);
  const ch = cw / COVER_RATIO;
  const r = (n: number) => Math.round(n * 1e5) / 1e5;
  return { x: r((c.cx - cw / 2) / p.w), y: r((c.cy - ch / 2) / p.h), w: r(cw / p.w) };
}

/** A stored crop back to a view; no crop = centred, just filling. */
export function cropToView(p: Pic, crop: CoverCrop | null | undefined, fy = 0.5): CropView {
  if (!crop || !(crop.w > 0)) return fitView(p, fy);
  const cw = crop.w * p.w;
  const ch = cw / COVER_RATIO;
  return clampView(p, { cx: crop.x * p.w + cw / 2, cy: crop.y * p.h + ch / 2, z: baseW(p) / cw, fy });
}

/** The crop in picture pixels, for drawing the cover. */
export function cropRect(p: Pic, crop: CoverCrop | null | undefined): { sx: number; sy: number; sw: number; sh: number } {
  const v = cropToView(p, crop);
  const sw = areaW(p, v.z);
  const sh = sw / COVER_RATIO;
  return { sx: v.cx - sw / 2, sy: v.cy - sh / 2, sw, sh };
}

export function sameCrop(a: CoverCrop | null | undefined, b: CoverCrop | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4 && Math.abs(a.w - b.w) < 1e-4;
}

/** Zoomed in so far that the cover will look soft. */
export const isSoft = (p: Pic, v: CropView) => v.z > 1.02 && areaW(p, v.z) < SOFT_CROP_W;

/**
 * Size and place of the whole picture inside a box of any shape, so the box
 * shows the crop the way the saved cover will look there (object-fit: cover,
 * object-position 50% fy). Banners use fy; everything else is centred.
 */
export function placeIn(p: Pic, v: CropView, boxW: number, boxH: number, banner: boolean): { w: number; h: number; x: number; y: number } {
  const cw = areaW(p, v.z);
  const ch = cw / COVER_RATIO;
  const bw = Math.max(boxW, boxH * COVER_RATIO);
  const bh = bw / COVER_RATIO;
  const fy = banner ? clamp(v.fy, 0, 1) : 0.5;
  const k = bw / cw;
  return { w: p.w * k, h: p.h * k, x: (boxW - bw) / 2 - (v.cx - cw / 2) * k, y: (boxH - bh) * fy - (v.cy - ch / 2) * k };
}

/** CSS object-position for a banner showing band `bannerY` of the cover. */
export const bannerPosition = (bannerY: number | null | undefined) => `50% ${Math.round(clamp(bannerY ?? 0.5, 0, 1) * 1000) / 10}%`;
