import type { Progress, Score } from './types';

export type SmartKey = 'favorite' | 'learning' | 'want' | 'learned' | 'stale';

export const SMART: Record<SmartKey, string> = {
  favorite: '最愛',
  learning: '練習中',
  want: '想練',
  learned: '已會',
  stale: '很久沒練',
};

const STALE_MS = 30 * 24 * 60 * 60 * 1000;

export function inSmart(k: SmartKey, s: Score, p: Progress | undefined, now = Date.now()): boolean {
  switch (k) {
    case 'favorite':
      return !!s.favorite;
    case 'learning':
    case 'want':
    case 'learned':
      return s.status === k;
    case 'stale':
      // Learned pieces not opened for a month: time to revisit.
      return !!p?.lastOpenedAt && now - p.lastOpenedAt > STALE_MS;
  }
}

export function smartCount(k: SmartKey, scores: Score[], progress: Map<string, Progress>): number {
  return scores.filter((s) => inSmart(k, s, progress.get(s.id))).length;
}

export function isSmartKey(v: string | null): v is SmartKey {
  return !!v && v in SMART;
}
