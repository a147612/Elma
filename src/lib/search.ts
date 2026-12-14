import { toRomaji } from 'wanakana';
import { keyMatches, type KeyFilter } from './music';
import type { PracticeStatus, Progress, Score } from './types';

export type SearchField = 'title' | 'composer' | 'arranger' | 'origin' | 'tags';

export const SEARCH_FIELDS: { id: SearchField; label: string }[] = [
  { id: 'title', label: '曲名・讀音' },
  { id: 'composer', label: '作曲者' },
  { id: 'arranger', label: '編曲者' },
  { id: 'origin', label: '出處' },
  { id: 'tags', label: '標籤' },
];

export type LastPlayed = 'today' | 'week' | 'month' | 'stale' | 'never';
export type PageRange = 'short' | 'mid' | 'long';
export type SortBy = 'recent' | 'title' | 'added' | 'difficulty';

export type Filters = {
  q: string;
  fields: SearchField[];
  difficulty: number[];
  keys: KeyFilter[];
  timeSigs: string[];
  status: PracticeStatus[];
  /** null = any tempo. */
  tempo: [number, number] | null;
  tags: string[];
  lastPlayed: LastPlayed[];
  pages: PageRange[];
  favorite: boolean;
};

export const TEMPO_MIN = 40;
export const TEMPO_MAX = 200;

export function emptyFilters(): Filters {
  return {
    q: '',
    fields: SEARCH_FIELDS.map((f) => f.id),
    difficulty: [],
    keys: [],
    timeSigs: [],
    status: [],
    tempo: null,
    tags: [],
    lastPlayed: [],
    pages: [],
    favorite: false,
  };
}

/** Number of active conditions, for badges. The text query is not counted. */
export function activeCount(f: Filters): number {
  return (
    f.difficulty.length +
    f.keys.length +
    f.timeSigs.length +
    f.status.length +
    (f.tempo ? 1 : 0) +
    f.tags.length +
    f.lastPlayed.length +
    f.pages.length +
    (f.favorite ? 1 : 0)
  );
}

// ---- text matching -------------------------------------------------------------

/** NFKC, lower case, no spaces or punctuation. Full-width ＡＢＣ → abc, ｶﾞ → ガ. */
export function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

const KANA = /[぀-ヿ]/;

/** Forms of a text to search in: as written, and romaji when it has kana. */
export function variants(s: string): string[] {
  const out = [norm(s)];
  if (KANA.test(s)) out.push(norm(toRomaji(s)));
  return out.filter(Boolean);
}

export function textMatches(haystacks: string[], query: string): boolean {
  const qs = variants(query);
  if (!qs.length) return true;
  const hs = haystacks.flatMap(variants);
  return qs.some((q) => hs.some((h) => h.includes(q)));
}

function fieldTexts(s: Score, fields: SearchField[]): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (f === 'title') out.push(s.title, s.reading ?? '');
    else if (f === 'tags') out.push(...s.tags);
    else out.push(s[f] ?? '');
  }
  return out.filter(Boolean);
}

// ---- filters -------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function lastPlayedMatches(lp: LastPlayed, lastOpenedAt: number | undefined, now: number): boolean {
  if (lp === 'never') return !lastOpenedAt;
  if (!lastOpenedAt) return false;
  switch (lp) {
    case 'today':
      return lastOpenedAt >= startOfDay(now);
    case 'week':
      return lastOpenedAt >= now - 7 * DAY;
    case 'month':
      return lastOpenedAt >= now - 30 * DAY;
    case 'stale':
      return lastOpenedAt < now - 30 * DAY;
  }
}

function pagesMatch(r: PageRange, n: number): boolean {
  if (r === 'short') return n <= 2;
  if (r === 'mid') return n >= 3 && n <= 5;
  return n >= 6;
}

export function matches(s: Score, f: Filters, progress: Progress | undefined, now = Date.now()): boolean {
  if (f.q.trim() && !textMatches(fieldTexts(s, f.fields.length ? f.fields : SEARCH_FIELDS.map((x) => x.id)), f.q))
    return false;
  if (f.favorite && !s.favorite) return false;
  if (f.difficulty.length && !(s.difficulty && f.difficulty.includes(s.difficulty))) return false;
  if (f.keys.length) {
    // OR inside a group (大調/小調, accidentals), AND across groups.
    const modes = f.keys.filter((k) => k === 'major' || k === 'minor');
    const acc = f.keys.filter((k) => k !== 'major' && k !== 'minor');
    if (modes.length && !modes.some((k) => keyMatches(s.key, k))) return false;
    if (acc.length && !acc.some((k) => keyMatches(s.key, k))) return false;
  }
  if (f.timeSigs.length && !(s.timeSig && f.timeSigs.includes(s.timeSig))) return false;
  if (f.status.length && !(s.status && f.status.includes(s.status))) return false;
  if (f.tempo) {
    if (!s.tempo || s.tempo < f.tempo[0] || s.tempo > f.tempo[1]) return false;
  }
  if (f.tags.length && !f.tags.every((t) => s.tags.includes(t))) return false;
  if (f.lastPlayed.length && !f.lastPlayed.some((lp) => lastPlayedMatches(lp, progress?.lastOpenedAt, now)))
    return false;
  if (f.pages.length && !f.pages.some((r) => pagesMatch(r, s.pageCount))) return false;
  return true;
}

export function sortScores(list: Score[], by: SortBy, progress: Map<string, Progress>): Score[] {
  const out = [...list];
  const collator = new Intl.Collator(['ja', 'zh-Hant', 'en'], { numeric: true, sensitivity: 'base' });
  switch (by) {
    case 'recent': {
      // Newly imported scores count as just touched, so they show up first.
      const t = (s: Score) => Math.max(progress.get(s.id)?.lastOpenedAt ?? 0, s.createdAt);
      out.sort((a, b) => t(b) - t(a));
      break;
    }
    case 'title':
      out.sort((a, b) => collator.compare(a.reading || a.title, b.reading || b.title));
      break;
    case 'added':
      out.sort((a, b) => b.createdAt - a.createdAt);
      break;
    case 'difficulty':
      out.sort((a, b) => (a.difficulty ?? 99) - (b.difficulty ?? 99) || collator.compare(a.title, b.title));
      break;
  }
  return out;
}

export const SORT_LABEL: Record<SortBy, string> = {
  recent: '依最近練習排序',
  title: '依曲名排序',
  added: '依加入時間排序',
  difficulty: '依難度排序',
};

export const LAST_PLAYED_LABEL: Record<LastPlayed, string> = {
  today: '今天',
  week: '7 天內',
  month: '30 天內',
  stale: '很久沒練',
  never: '還沒打開過',
};

export const PAGES_LABEL: Record<PageRange, string> = {
  short: '1–2 頁',
  mid: '3–5 頁',
  long: '6 頁以上',
};
