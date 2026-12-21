import { describe, expect, it } from 'vitest';
import { barsText, circled, fifthsAfter, runs, staleBy, transposeChord } from './music/theory';
import { blockCoach, blockViews, cleanDays, growthRows, hasWhy, markedCount, nudges, readsWhy, spotBars, spotsFrom, stepCoach, stepState, usesOf } from './theory';
import type { Analysis, Concept, Mastery, Score, Session } from './types';

const sync = { updatedAt: 1, deleted: 0 as const, dirty: 0 as const };

function score(id: string, title: string, extra: Partial<Score> = {}): Score {
  return { id, title, music: { file: { id: 'f' }, original: { id: 'o' }, fixes: 0, measures: 67 }, ...extra } as unknown as Score;
}

const A: Analysis = {
  id: 'alg',
  at: 5000,
  basis: { file: 'f', original: 'o', fixes: 0, measures: 67 },
  key: 'C 大調',
  headline: '67 小節，其實只有 5 種段落',
  stats: [],
  sections: [],
  blocks: [
    { concept: 'home', hand: 'left', bars: [14, 18] },
    { concept: 'six', hand: 'left', bars: [13, 15, 16, 17] },
    { concept: 'motif', hand: 'right', bars: [13] },
  ],
  steps: [
    { title: '左手兩小節', text: '唸 6、3、4、5、1', parts: [{ from: 13, to: 14 }], hand: 'left', pct: 70, ramp: true, blocks: ['six', 'home'] },
    { title: '右手一小節', text: '指法 1-1-1-1-1-2-3-5', parts: [{ from: 13, to: 13 }], hand: 'right', pct: 70, blocks: ['motif'] },
    { title: '蓋譜回想', text: '不看譜彈一次' },
  ],
  chords: [],
  ...sync,
};
const B: Analysis = { ...A, id: 'bf', at: 4000, blocks: [{ concept: 'home', hand: 'left', bars: [45, 46, 47] }], steps: [] };
const concepts = new Map<string, Concept>([
  ['home', { id: 'home', name: '回家三步', sig: '4→5→1', group: 'harmony', what: 'w', how: 'h', createdAt: 1, ...sync }],
  ['six', { id: 'six', name: '從 6 出發', group: 'harmony', what: 'w', how: 'h', createdAt: 2, ...sync }],
  ['motif', { id: 'motif', name: '同音起跑', group: 'melody', what: 'w', how: 'h', createdAt: 3, ...sync }],
]);
const mastered = (s: Record<string, Mastery['status']>) => new Map(Object.entries(s).map(([id, status]) => [id, { id, status, at: 1, ...sync } as Mastery]));

describe('words', () => {
  it('numbers, runs and measure lists', () => {
    expect(circled(1)).toBe('①');
    expect(circled(8)).toBe('⑧');
    expect(runs([17, 13, 14, 15, 15])).toEqual([
      [13, 15],
      [17, 17],
    ]);
    expect(barsText([4, 6, 8, 14, 18, 21])).toBe('第 4、6、8… 共 6 小節');
    expect(barsText([45, 46, 47])).toBe('第 45–47 小節');
  });

  it('chord names follow a transposition, with flats in flat keys', () => {
    expect(transposeChord('Am7', 2, false)).toBe('Bm7');
    expect(transposeChord('C/E', 1, true)).toBe('D♭/F');
    expect(transposeChord('E7/G#', 0, false)).toBe('E7/G♯');
    expect(transposeChord('Bb', -2, true)).toBe('A♭');
    expect(transposeChord('N.C.', 3, false)).toBe('N.C.');
    expect(fifthsAfter(0, 1)).toBe(-5);
    expect(fifthsAfter(-1, 2)).toBe(1);
  });

  it('only big changes to the music make an analysis stale', () => {
    const s = score('x', 'x');
    expect(staleBy(A, s)).toBeNull();
    expect(staleBy(A, { music: { ...s.music!, file: { id: 'g' }, fixes: 4 } as Score['music'] })).toBeNull();
    expect(staleBy(A, { music: { ...s.music!, file: { id: 'g' }, fixes: 12 } as Score['music'] })).toContain('又修了 12 處');
    expect(staleBy(A, { music: { ...s.music!, original: { id: 'new' } } as Score['music'] })).toContain('重新辨識');
  });

  it('a stored measure count that lags behind does not make it stale', () => {
    // すずめ: the stored count was still the recognised 75 while the analysed file had 76.
    const s = score('x', 'x', { music: { file: { id: 'f' }, original: { id: 'o' }, fixes: 0, measures: 66 } } as Partial<Score>);
    expect(staleBy(A, s)).toBeNull();
    expect(staleBy(A, s, 67)).toBeNull();
    // Edited since: the loaded score's own count wins over the stored one.
    const edited = { music: { ...s.music!, file: { id: 'g' } } as Score['music'] };
    expect(staleBy(A, edited, 67)).toBeNull();
    expect(staleBy(A, edited, 68)).toBe('這份分析之後，樂譜從 67 小節變成 68 小節。');
    expect(staleBy(A, edited)).toContain('變成 66 小節');
  });
});

describe('Luke marks what he has learned', () => {
  it('counts 積木 marked 練過 or 熟了, nothing else', () => {
    expect(markedCount(A, mastered({}))).toBe(0);
    expect(markedCount(A, mastered({ home: 'practised', six: 'new', motif: 'known' }))).toBe(2);
  });

  it('another song with the same 積木 is a fact, not a mark', () => {
    const scores = [score('alg', 'アルジャーノン'), score('bf', 'Butter-Fly'), score('bf-tv', 'Butter-Fly TV 版', { versionOf: 'bf' })];
    const tv: Analysis = { ...B, id: 'bf-tv', at: 6000 };
    const uses = usesOf([A, B, tv], scores);
    // One entry per family: the TV 版 counts with its original.
    expect(uses.get('home')!.map((u) => u.title)).toEqual(['アルジャーノン', 'Butter-Fly']);
    const views = blockViews(A, concepts, mastered({}), uses, scores[0]);
    expect(views.map((v) => [v.n, v.name, v.status, v.also])).toEqual([
      [1, '回家三步', 'new', ['Butter-Fly']],
      [2, '從 6 出發', 'new', []],
      [3, '同音起跑', 'new', []],
    ]);
  });

  it('growth rows: analysed songs, then playable ones still waiting', () => {
    const scores = [score('alg', 'アルジャーノン'), score('bf', 'Butter-Fly'), score('sz', 'すずめ'), { ...score('pdf', 'PDF only'), music: undefined } as Score];
    const rows = growthRows(scores, [A, B], mastered({ home: 'known' }));
    expect(rows.map((r) => [r.title, r.total, r.marked, r.at])).toEqual([
      ['アルジャーノン', 3, 1, 5000],
      ['Butter-Fly', 1, 1, 4000],
      ['すずめ', 0, 0, null],
    ]);
  });
});

describe('建議練法', () => {
  it('steps done, steps to skip, and the one to do now', () => {
    expect(stepState(A, null, mastered({}))).toEqual({ done: new Set(), skipped: new Set(), now: 0 });
    const p = { id: 'alg', steps: { at: 5000, done: [0] } } as never;
    expect(stepState(A, p, mastered({ motif: 'known' })).now).toBe(2);
    // Steps of an older analysis do not count.
    expect(stepState(A, { id: 'alg', steps: { at: 1, done: [0, 1, 2] } } as never, mastered({})).now).toBe(0);
  });

  it('a later save with the same steps (adding 為什麼) keeps what was 練好了', () => {
    const again = { ...A, at: 9000, stepsAt: 5000 };
    expect(stepState(again, { id: 'alg', steps: { at: 5000, done: [0] } } as never, mastered({})).done).toEqual(new Set([0]));
    expect(stepCoach(again, 1).at).toBe(5000);
  });

  it('練這一步 and 練這一塊 set up A–B, hand and tempo', () => {
    const c = stepCoach(A, 0);
    expect(c).toMatchObject({ kind: 'step', step: 0, title: '第 1 步 · 左手兩小節', parts: [{ from: 13, to: 14 }], hand: 'left', pct: 70 });
    expect(stepCoach(A, 2)).toMatchObject({ parts: [], hand: 'both', pct: 100 });
    const views = blockViews(A, concepts, mastered({}), new Map(), score('alg', 'x'));
    expect(blockCoach(A, views[1])).toMatchObject({ kind: 'block', concept: 'six', title: '積木 ② · 從 6 出發', parts: [{ from: 13, to: 13 }], hand: 'left', pct: 70 });
  });
});

describe('要標成熟了嗎？', () => {
  const now = new Date(2026, 11, 21, 20).getTime();
  const at = (daysAgo: number) => new Date(2026, 11, 21 - daysAgo, 19).getTime();
  const sess = (t: number, practice: Session['practice']): Session => ({ id: String(t), scoreId: 'alg', startedAt: t, durationSec: 300, pages: [1], practice, ...sync }) as Session;
  const loop = (t: number, rounds: number, clean: number, a = 13, b = 14) => sess(t, { rounds, clean, correct: 0, missed: 0, wrong: 0, err: {}, loop: [a, b] } as never);

  it('two days running, 9 in 10 rounds right over its measures', () => {
    const s = [loop(at(1), 5, 5), loop(at(0), 4, 4)];
    expect(cleanDays(s, 'alg', [13, 14])).toHaveLength(2);
    expect(nudges(A, s, mastered({}), now)).toEqual(['home', 'six', 'motif']);
    // Already 熟了: no question.
    expect(nudges(A, s, mastered({ home: 'known', six: 'known', motif: 'known' }), now)).toEqual([]);
  });

  it('not for one day, a gap, a sloppy loop, or after 先不要', () => {
    expect(nudges(A, [loop(at(0), 5, 5)], mastered({}), now)).toEqual([]);
    expect(nudges(A, [loop(at(3), 5, 5), loop(at(0), 5, 5)], mastered({}), now)).toEqual([]);
    expect(nudges(A, [loop(at(1), 5, 3), loop(at(0), 5, 5)], mastered({}), now)).toEqual([]);
    const off = new Map([['home', { id: 'home', status: 'new', at: 0, nudgeOff: now - 1000, ...sync } as Mastery]]);
    expect(nudges(A, [loop(at(1), 5, 5, 14, 14), loop(at(0), 5, 5, 14, 14)], off, now)).toEqual([]);
  });
});

describe('為什麼用在這裡', () => {
  const withWhy: Analysis = {
    ...A,
    sections: [{ label: 'A', kind: 'verse', from: 1, to: 9, text: '主歌。' }],
    blocks: [
      { concept: 'home', hand: 'left', bars: [14, 18], why: '每一句唱完的地方。', spots: [{ from: 4, text: '第一次。' }, { from: 19, to: 20, text: '「恐れないままで」。' }] },
      { concept: 'six', hand: 'left', bars: [13], effect: '在這首反而是回家' },
      { concept: 'motif', hand: 'right', bars: [13] },
    ],
  };
  const withEffect = new Map(concepts);
  withEffect.set('home', { ...concepts.get('home')!, effect: '把一句話收完', principle: '5 想回 1。' });
  withEffect.set('six', { ...concepts.get('six')!, effect: '從有點寂寞的地方開始' });

  it('the effect is the song’s own when it has one, else the 樂理本’s', () => {
    const v = blockViews(withWhy, withEffect, mastered({}), new Map(), score('alg', 'x'));
    expect(v.map((b) => b.effect)).toEqual(['把一句話收完', '在這首反而是回家', undefined]);
    expect(v[0].principle).toBe('5 想回 1。');
    expect(v.map(hasWhy)).toEqual([true, true, false]);
  });

  it('old analyses say nothing, and are not labelled as a reading', () => {
    expect(blockViews(A, concepts, mastered({}), new Map(), score('alg', 'x')).some(hasWhy)).toBe(false);
    expect(readsWhy(A)).toBe(false);
    expect(readsWhy(withWhy)).toBe(true);
    expect(readsWhy({ ...A, sections: [{ label: 'J', kind: 'outro', from: 62, to: 67, text: 'x', why: '最後停在 ラ。' }] })).toBe(true);
  });

  it('opened from a measure on the score, that spot comes first and is marked', () => {
    const spots = withWhy.blocks[0].spots;
    expect(spotsFrom(spots, null).map((x) => [x.spot.from, x.hit])).toEqual([[4, false], [19, false]]);
    expect(spotsFrom(spots, 20).map((x) => [x.spot.from, x.hit])).toEqual([[19, true], [4, false]]);
    expect(spotsFrom(undefined, 3)).toEqual([]);
    expect(spots!.map(spotBars)).toEqual(['4', '19–20']);
  });
});
