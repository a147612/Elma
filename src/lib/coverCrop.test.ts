import { describe, expect, it } from 'vitest';
import {
  areaW,
  bannerPosition,
  clampView,
  cropRect,
  cropToView,
  fitView,
  isSoft,
  mixView,
  placeIn,
  rubberView,
  sameCrop,
  viewToCrop,
  zMax,
  zoomAbout,
  type CropView,
} from './coverCrop';

const square = { w: 2000, h: 2000 };
const tall = { w: 1125, h: 2000 };
const wide = { w: 2000, h: 600 };
const legacy = { w: 960, h: 540 };

describe('cover crop', () => {
  it('starts centred and just filling, like the automatic crop before', () => {
    const v = fitView(square);
    expect(v).toEqual({ cx: 1000, cy: 1000, z: 1, fy: 0.5 });
    expect(cropRect(square, viewToCrop(square, v))).toEqual({ sx: 0, sy: 437.5, sw: 2000, sh: 1125 });
    // A very wide picture: the full height, cut at the sides.
    const r = cropRect(wide, null);
    expect(r.sh).toBeCloseTo(600);
    expect(r.sx).toBeCloseTo((2000 - 600 * (16 / 9)) / 2);
  });

  it('zooms up to 5×, or until the crop is 320 px wide', () => {
    expect(zMax(square)).toBe(5);
    expect(zMax(legacy)).toBe(3);
    expect(zMax({ w: 300, h: 200 })).toBe(1);
  });

  it('never leaves the frame blank', () => {
    const v = clampView(square, { cx: -500, cy: 5000, z: 0.4, fy: 2 });
    expect(v.z).toBe(1);
    expect(v.cx).toBe(1000);
    expect(v.cy).toBe(2000 - 1125 / 2);
    expect(v.fy).toBe(1);
    const z3 = clampView(square, { cx: 0, cy: 0, z: 3, fy: 0.5 });
    expect(z3.cx).toBeCloseTo(areaW(square, 3) / 2);
  });

  it('keeps the point under the fingers in place while zooming', () => {
    const v = fitView(square);
    const frameW = 350;
    const z = zoomAbout(square, v, frameW, 100, -40, 2);
    // Picture point under (100, -40) before and after.
    const at = (w: CropView) => ({ x: w.cx + 100 / (frameW / areaW(square, w.z)), y: w.cy - 40 / (frameW / areaW(square, w.z)) });
    expect(at(z).x).toBeCloseTo(at(v).x);
    expect(at(z).y).toBeCloseTo(at(v).y);
  });

  it('gives a little past the edges, less the further it goes', () => {
    const frameW = 350;
    const v = fitView(square);
    const s = frameW / areaW(square, 1);
    const top = 1125 / 2; // the crop at the very top of the picture
    const a = rubberView(square, { ...v, cy: top - 40 / s }, frameW); // dragged 40 px further
    const b = rubberView(square, { ...v, cy: top - 400 / s }, frameW);
    const pa = (top - a.cy) * s;
    const pb = (top - b.cy) * s;
    expect(pa).toBeGreaterThan(0);
    expect(pa).toBeLessThan(40);
    expect(pb).toBeLessThan(400 * 0.55);
    expect(pb - pa).toBeLessThan(360);
    // Pinching smaller than fitting shows a bit smaller, then comes back.
    const small = rubberView(square, { ...v, z: 0.5 }, frameW);
    expect(small.z).toBeGreaterThan(0.5);
    expect(small.z).toBeLessThan(1);
    expect(clampView(square, small).z).toBe(1);
    // Inside the limits it follows exactly.
    const inside = { cx: 1000, cy: 900, z: 1.5, fy: 0.5 };
    expect(rubberView(square, inside, frameW)).toEqual(inside);
  });

  it('round-trips through what is stored on the category', () => {
    for (const p of [square, tall, wide, legacy]) {
      const v = clampView(p, { cx: p.w * 0.4, cy: p.h * 0.6, z: Math.min(2.3, zMax(p)), fy: 0.2 });
      const crop = viewToCrop(p, v);
      expect(crop.x).toBeGreaterThanOrEqual(0);
      expect(crop.y).toBeGreaterThanOrEqual(0);
      expect(crop.x + crop.w).toBeLessThanOrEqual(1.00001);
      const back = cropToView(p, crop, 0.2);
      expect(back.z).toBeCloseTo(v.z, 3);
      expect(back.cx).toBeCloseTo(v.cx, 0);
      expect(back.cy).toBeCloseTo(v.cy, 0);
      expect(sameCrop(viewToCrop(p, back), crop)).toBe(true);
    }
    expect(cropToView(square, null, 0.3)).toEqual(fitView(square, 0.3));
  });

  it('is the same crop at any picture size (originals are scaled down)', () => {
    const big = { w: 4000, h: 3000 };
    const small = { w: 2000, h: 1500 };
    const crop = viewToCrop(big, { cx: 1500, cy: 1200, z: 2, fy: 0.5 });
    const r = cropRect(small, crop);
    const R = cropRect(big, crop);
    expect(R.sx / 2).toBeCloseTo(r.sx);
    expect(R.sw / 2).toBeCloseTo(r.sw);
  });

  it('warns when zoomed in so far the cover looks soft', () => {
    expect(isSoft(square, fitView(square))).toBe(false);
    expect(isSoft(square, { ...fitView(square), z: 3 })).toBe(false); // 667 px wide
    expect(isSoft(square, { ...fitView(square), z: 3.2 })).toBe(true); // 625 px wide
    expect(isSoft(legacy, { ...fitView(legacy), z: 1.6 })).toBe(true);
  });

  it('places the picture in each shape the way object-fit: cover would', () => {
    const v = fitView(legacy);
    // A 16:9 box shows exactly the cover.
    expect(placeIn(legacy, v, 160, 90, false)).toEqual({ w: 160, h: 90, x: 0, y: 0 });
    // The phone banner: full width, the band chosen by fy.
    const top = placeIn(legacy, { ...v, fy: 0 }, 350, 140, true);
    const bottom = placeIn(legacy, { ...v, fy: 1 }, 350, 140, true);
    expect(top.y).toBeCloseTo(0);
    expect(bottom.y).toBeCloseTo(140 - (350 * 9) / 16);
    // Tiles ignore fy.
    expect(placeIn(legacy, { ...v, fy: 0 }, 350, 140, false).y).toBeCloseTo((140 - (350 * 9) / 16) / 2);
    expect(bannerPosition(0.25)).toBe('50% 25%');
    expect(bannerPosition(null)).toBe('50% 50%');
  });

  it('moves between two views evenly', () => {
    const a = { cx: 0, cy: 0, z: 1, fy: 0 };
    const b = { cx: 100, cy: 50, z: 4, fy: 1 };
    expect(mixView(a, b, 0.5)).toEqual({ cx: 50, cy: 25, z: 2, fy: 0.5 });
  });
});
