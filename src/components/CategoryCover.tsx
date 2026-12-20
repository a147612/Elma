import { useMemo } from 'react';
import { useBlobUrl } from '../hooks/useBlobUrl';
import { bannerPosition } from '../lib/coverCrop';
import type { Category } from '../lib/types';

// Drawn covers (moon over hills) for categories without a picture; colors
// from the approved mockups.
const PALETTES = [
  { bg: '#2E4677', fg: '#E3C27A' },
  { bg: '#CDBB9E', fg: '#6E5236' },
  { bg: '#7F9C7B', fg: '#F4EFE5' },
  { bg: '#D48C68', fg: '#FBF6EC' },
  { bg: '#4A4957', fg: '#CFC8B8' },
  { bg: '#8C6F8E', fg: '#F2E6D8' },
  { bg: '#3E6B70', fg: '#E9D9A8' },
];

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** The cover's main colour, to mark a category's songs where the cover itself is not shown. */
export function coverTone(category: Category): string {
  return PALETTES[Math.abs(category.sortOrder - 1) % PALETTES.length].bg;
}

/** `index` (the category's position) keeps neighbouring categories in different colors. */
export function DrawnCover({ seed, index }: { seed: string; index?: number }) {
  const h = hash(seed);
  const p = PALETTES[(index ?? h) % PALETTES.length];
  const cx = 30 + (h % 110);
  const cy = 24 + ((h >> 3) % 30);
  const r = 10 + ((h >> 5) % 16);
  return (
    <svg viewBox="0 0 160 92" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="160" height="92" fill={p.bg} />
      <circle cx={cx} cy={cy} r={r} fill={p.fg} />
      <path d="M0 68 Q40 58 80 66 T160 62 V92 H0z" fill={p.fg} opacity="0.3" />
      <path d="M0 78 Q50 70 100 77 T160 74" fill="none" stroke={p.fg} strokeWidth="0.8" opacity="0.6" />
    </svg>
  );
}

/** The category's cover. `banner`: a wide banner, showing the band of the cover chosen on 調整封面. */
export function CategoryCover({ category, style, banner }: { category: Category; style?: React.CSSProperties; banner?: boolean }) {
  const ref = useMemo(() => (category.coverId ? { id: category.coverId, role: 'cover' as const, mime: 'image/jpeg', size: 0 } : null), [category.coverId]);
  const url = useBlobUrl(ref, category.id, true);
  return (
    <span className="cover" style={style}>
      {url ? (
        <img src={url} alt="" draggable={false} style={banner ? { objectPosition: bannerPosition(category.bannerY) } : undefined} />
      ) : (
        <DrawnCover seed={category.id} index={category.sortOrder - 1} />
      )}
    </span>
  );
}
