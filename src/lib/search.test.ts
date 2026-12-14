import { describe, expect, it } from 'vitest';
import { emptyFilters, matches, norm, sortScores, textMatches } from './search';
import type { Progress, Score } from './types';

function score(p: Partial<Score>): Score {
  return {
    id: p.id ?? Math.random().toString(36),
    title: 'x',
    tags: [],
    categoryIds: [],
    source: 'pdf',
    files: [],
    pageCount: 3,
    createdAt: 0,
    updatedAt: 0,
    deleted: 0,
    dirty: 0,
    ...p,
  };
}

describe('text search', () => {
  it('normalizes width and case', () => {
    expect(norm('ＡＢＣ Def')).toBe('abcdef');
  });
  it('finds kana titles by romaji', () => {
    expect(textMatches(['はるどろぼう'], 'haru')).toBe(true);
    expect(textMatches(['ハルドロボウ'], 'dorobou')).toBe(true);
    expect(textMatches(['春泥棒', 'はるどろぼう'], '泥棒')).toBe(true);
  });
  it('matches hiragana query against katakana', () => {
    expect(textMatches(['ヨルシカ'], 'よるしか')).toBe(true);
  });
  it('does not match unrelated text', () => {
    expect(textMatches(['月の光'], 'summer')).toBe(false);
  });
});

describe('filters', () => {
  const s = score({
    title: 'ただ君に晴れ',
    composer: 'ヨルシカ',
    difficulty: 3,
    key: { fifths: -3, mode: 'major' },
    timeSig: '4/4',
    tempo: 82,
    status: 'learning',
    tags: ['抒情'],
  });

  it('passes with no conditions', () => {
    expect(matches(s, emptyFilters(), undefined)).toBe(true);
  });
  it('limits search to the chosen fields', () => {
    expect(matches(s, { ...emptyFilters(), q: 'yorushika' }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), q: 'yorushika', fields: ['title'] }, undefined)).toBe(false);
  });
  it('combines key groups with AND and values with OR', () => {
    expect(matches(s, { ...emptyFilters(), keys: ['major', 'flat3'] }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), keys: ['minor', 'flat3'] }, undefined)).toBe(false);
    expect(matches(s, { ...emptyFilters(), keys: ['sharp12', 'flat3'] }, undefined)).toBe(true);
  });
  it('filters by difficulty, time, status, tempo and tags', () => {
    expect(matches(s, { ...emptyFilters(), difficulty: [3, 4] }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), difficulty: [5] }, undefined)).toBe(false);
    expect(matches(s, { ...emptyFilters(), timeSigs: ['3/4'] }, undefined)).toBe(false);
    expect(matches(s, { ...emptyFilters(), status: ['learning'] }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), tempo: [60, 120] }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), tempo: [90, 120] }, undefined)).toBe(false);
    expect(matches(s, { ...emptyFilters(), tags: ['抒情'] }, undefined)).toBe(true);
  });
  it('filters by last practiced', () => {
    const now = Date.now();
    const p = (t: number) => ({ id: s.id, lastOpenedAt: t, lastPage: 1, openCount: 1, updatedAt: 0, deleted: 0, dirty: 0 }) as Progress;
    expect(matches(s, { ...emptyFilters(), lastPlayed: ['never'] }, undefined)).toBe(true);
    expect(matches(s, { ...emptyFilters(), lastPlayed: ['week'] }, p(now - 2 * 864e5))).toBe(true);
    expect(matches(s, { ...emptyFilters(), lastPlayed: ['stale'] }, p(now - 40 * 864e5))).toBe(true);
  });
});

describe('sorting', () => {
  it('puts recently opened or newly added first', () => {
    const a = score({ id: 'a', createdAt: 100 });
    const b = score({ id: 'b', createdAt: 300 });
    const c = score({ id: 'c', createdAt: 50 });
    const progress = new Map<string, Progress>([['c', { id: 'c', lastOpenedAt: 500, lastPage: 1, openCount: 1, updatedAt: 0, deleted: 0, dirty: 0 }]]);
    expect(sortScores([a, b, c], 'recent', progress).map((x) => x.id)).toEqual(['c', 'b', 'a']);
  });
});
