import { CLEAN } from './practice/log';
import { circled, familyOf, HAND_LABEL, runs } from './music/theory';
import type { Analysis, Concept, Hands, Mastery, MasteryStatus, PracticePrefs, Progress, Score, Session, SongBlock } from './types';

// 看懂這首 and 樂理本 in the app: what Luke has marked, where else a 積木
// shows up, which practice step is next, and when to ask about 熟了.

export function statusOf(m: Map<string, Mastery> | undefined, id: string): MasteryStatus {
  return m?.get(id)?.status ?? 'new';
}

/** The block has something to say under 為什麼 (older analyses and 積木 have nothing). */
export function hasWhy(b: Pick<BlockView, 'effect' | 'principle' | 'block'>): boolean {
  const k = b.block;
  return !!(b.effect || b.principle || k.why || k.spots?.length || k.alt);
}

/** The song's own reading (why, spots, 比一比, sections), which the app labels as エルマ's interpretation. */
export function readsWhy(a: Pick<Analysis, 'blocks' | 'sections'>): boolean {
  return a.blocks.some((b) => b.why || b.spots?.length || b.alt || b.effect) || a.sections.some((s) => s.why);
}

/** 第 5 or 19–20: a spot's measures, as on its chip. */
export function spotBars(s: { from: number; to?: number }): string {
  return s.to && s.to !== s.from ? `${s.from}–${s.to}` : `${s.from}`;
}

/** The spots, the one at `bar` (a measure tapped on the score) first. */
export function spotsFrom<T extends { from: number; to?: number }>(spots: T[] | undefined, bar: number | null | undefined): { spot: T; hit: boolean }[] {
  const list = (spots ?? []).map((spot) => ({ spot, hit: bar != null && bar >= spot.from && bar <= (spot.to ?? spot.from) }));
  return [...list.filter((x) => x.hit), ...list.filter((x) => !x.hit)];
}

/** The concepts of a song, once each, in order. */
export function conceptsOf(a: Analysis): string[] {
  return [...new Set(a.blocks.map((b) => b.concept))];
}

/** How many of a song's 積木 Luke has marked 練過 or 熟了. */
export function markedCount(a: Analysis, m: Map<string, Mastery> | undefined): number {
  return conceptsOf(a).filter((id) => statusOf(m, id) !== 'new').length;
}

/** One 積木 of a song, with its words (the song's own, else the 樂理本's) and Luke's status. */
export type BlockView = {
  /** ① ② … in the song. */
  n: number;
  block: SongBlock;
  id: string;
  name: string;
  sig?: string;
  formal?: string;
  what?: string;
  how?: string;
  /** 一句話效果: the song's own, else the 樂理本's. */
  effect?: string;
  /** 原理, from the 樂理本. */
  principle?: string;
  tryKey?: string;
  status: MasteryStatus;
  /** Other songs with it (a neutral fact, not counted as learned). */
  also: string[];
};

export function blockViews(a: Analysis, concepts: Map<string, Concept> | undefined, m: Map<string, Mastery> | undefined, uses: Map<string, Use[]> | undefined, score: Pick<Score, 'id' | 'versionOf'>): BlockView[] {
  return a.blocks.map((block, i) => {
    const c = concepts?.get(block.concept);
    return {
      n: i + 1,
      block,
      id: block.concept,
      name: c?.name ?? block.concept,
      sig: c?.sig,
      formal: c?.formal,
      what: block.what || c?.what,
      how: block.how || c?.how,
      effect: block.effect || c?.effect,
      principle: c?.principle,
      tryKey: c?.tryKey,
      status: statusOf(m, block.concept),
      also: alsoIn(uses?.get(block.concept), score),
    };
  });
}

export type StepState = { done: Set<number>; skipped: Set<number>; now: number | null };

/** What Luke's 練好了 marks are kept against: the steps, not the whole analysis (adding 為什麼 keeps them). */
export function stepsKey(a: Pick<Analysis, 'at' | 'stepsAt'>): number {
  return a.stepsAt ?? a.at;
}

/**
 * Which steps are 練好了, which can be skipped (every 積木 they practise is
 * marked 熟了), and the one to do now.
 */
export function stepState(a: Analysis, p: Progress | null | undefined, m: Map<string, Mastery> | undefined): StepState {
  const done = new Set(p?.steps?.at === stepsKey(a) ? p.steps.done : []);
  const skipped = new Set<number>();
  a.steps.forEach((s, i) => {
    if (!done.has(i) && s.blocks?.length && s.blocks.every((id) => statusOf(m, id) === 'known')) skipped.add(i);
  });
  const now = a.steps.findIndex((_, i) => !done.has(i) && !skipped.has(i));
  return { done, skipped, now: now < 0 ? null : now };
}

export type Use = { scoreId: string; family: string; title: string; key?: string; block: SongBlock; at: number };

/**
 * Where each concept is used: one entry per song family (a 簡單版 or 剪輯版
 * counts with its original; the original's own analysis is preferred).
 */
export function usesOf(analyses: Analysis[], scores: Score[]): Map<string, Use[]> {
  const byId = new Map(scores.map((s) => [s.id, s]));
  const out = new Map<string, Use[]>();
  const sorted = [...analyses].sort((x, y) => {
    const sx = byId.get(x.id);
    const sy = byId.get(y.id);
    // Originals before versions, then newest first.
    return Number(!!sx?.versionOf) - Number(!!sy?.versionOf) || y.at - x.at;
  });
  for (const a of sorted) {
    const s = byId.get(a.id);
    if (!s) continue;
    const family = familyOf(s);
    const root = byId.get(family) ?? s;
    for (const b of a.blocks) {
      const list = out.get(b.concept) ?? [];
      if (list.some((u) => u.family === family)) continue;
      list.push({ scoreId: s.id, family, title: root.title, key: a.key, block: b, at: a.at });
      out.set(b.concept, list);
    }
  }
  return out;
}

/** Other songs with the same 積木, as a neutral fact: 「Butter-Fly 也有」. */
export function alsoIn(uses: Use[] | undefined, score: Pick<Score, 'id' | 'versionOf'>): string[] {
  const fam = familyOf(score);
  return (uses ?? []).filter((u) => u.family !== fam).map((u) => u.title);
}

export type GrowthRow = { family: string; scoreId: string; title: string; at: number | null; total: number; marked: number };

/** 樂理本 › 每首歌，你已經會的部分: one row per analysed song, then the playable songs still waiting. */
export function growthRows(scores: Score[], analyses: Analysis[], m: Map<string, Mastery> | undefined): GrowthRow[] {
  const byId = new Map(scores.map((s) => [s.id, s]));
  const best = new Map<string, Analysis>();
  for (const a of analyses) {
    const s = byId.get(a.id);
    if (!s) continue;
    const fam = familyOf(s);
    const cur = best.get(fam);
    if (!cur || a.at > cur.at) best.set(fam, a);
  }
  const rows: GrowthRow[] = [...best.entries()]
    .map(([family, a]) => {
      const ids = conceptsOf(a);
      return { family, scoreId: a.id, title: (byId.get(family) ?? byId.get(a.id))!.title, at: a.at, total: ids.length, marked: ids.filter((id) => statusOf(m, id) !== 'new').length };
    })
    .sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
  const waiting = new Map<string, GrowthRow>();
  for (const s of scores) {
    const fam = familyOf(s);
    if (!s.music || best.has(fam) || waiting.has(fam)) continue;
    const root = byId.get(fam) ?? s;
    waiting.set(fam, { family: fam, scoreId: s.id, title: root.title, at: null, total: 0, marked: 0 });
  }
  return [...rows, ...[...waiting.values()].sort((x, y) => x.title.localeCompare(y.title))];
}

/** A playable song no member of whose family has been analysed yet (等 エルマ 分析). */
export function waitingForAnalysis(score: Score, analyses: Analysis[], scores: Score[]): boolean {
  if (!score.music) return false;
  const fam = familyOf(score);
  return !analyses.some((a) => {
    const s = scores.find((x) => x.id === a.id);
    return s && familyOf(s) === fam;
  });
}

// ---- 要標成熟了嗎？ -----------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Days on which 跟彈 had these measures right: an A–B stretch over them
 * played round at least twice with 9 in 10 rounds right, or a run through
 * the piece with a round right and no mistake in them.
 */
export function cleanDays(sessions: Session[], scoreId: string, bars: number[]): number[] {
  const set = new Set(bars);
  const days = new Set<number>();
  for (const s of sessions) {
    const l = s.practice;
    if (s.deleted || s.scoreId !== scoreId || !l || !l.rounds) continue;
    let ok = false;
    if (l.loop) {
      const [a, b] = l.loop;
      let over = false;
      for (let n = a; n <= b; n++) if (set.has(n)) over = true;
      ok = over && b - a < 16 && l.rounds >= 2 && l.clean / l.rounds >= CLEAN;
    } else {
      const slips = Object.entries(l.err ?? {}).some(([n, [r, h]]) => set.has(Number(n)) && r + h > 0);
      ok = l.clean >= 1 && !slips;
    }
    if (ok) days.add(startOfDay(s.startedAt));
  }
  return [...days].sort((x, y) => x - y);
}

/**
 * 積木 of this song worth asking about: played right two days running (the
 * later one today or yesterday), not marked 熟了, and not turned down since.
 */
export function nudges(a: Analysis, sessions: Session[], m: Map<string, Mastery> | undefined, now = Date.now()): string[] {
  const out: string[] = [];
  const today = startOfDay(now);
  for (const id of conceptsOf(a)) {
    if (statusOf(m, id) === 'known') continue;
    const bars = a.blocks.filter((b) => b.concept === id).flatMap((b) => b.bars);
    if (!bars.length) continue;
    const days = cleanDays(sessions, a.id, bars);
    let hit: number | null = null;
    for (let i = 1; i < days.length; i++) {
      if (Math.round((days[i] - days[i - 1]) / DAY) === 1 && today - days[i] <= DAY) hit = days[i];
    }
    if (hit === null) continue;
    const off = m?.get(id)?.nudgeOff ?? 0;
    if (off >= hit) continue;
    out.push(id);
  }
  return out;
}

// ---- 練這一步 / 練這一塊 ---------------------------------------------------------------

/** What the score had before a step set it up, put back when the step ends. */
export type CoachSnap = { practice: PracticePrefs; hands: Hands; speed: number };

/** A practice step (or one 積木) the score is set up for, with the strip on top. */
export type CoachReq = {
  key: number;
  kind: 'step' | 'block';
  /** The step (0 = first) of the analysis made at `at`. */
  step?: number;
  at: number;
  concept?: string;
  title: string;
  cue: string;
  /** A–B stretches, in turn; none for a step like 蓋譜回想. */
  parts: { from: number; to: number }[];
  part: number;
  hand: Hands;
  pct: number;
  /** Set once the score has been set up (it survives switching to 看懂 and back). */
  snap?: CoachSnap;
  applied?: boolean;
};

export function stepCoach(a: Analysis, i: number): CoachReq {
  const s = a.steps[i];
  const pct = s.pct ?? 100;
  return {
    key: Date.now(),
    kind: 'step',
    step: i,
    at: stepsKey(a),
    title: `第 ${i + 1} 步 · ${s.title}`,
    cue: s.cue || s.text,
    parts: s.parts ?? [],
    part: 0,
    hand: s.hand ?? 'both',
    pct,
  };
}

/** 練這一塊: the first place the 積木 comes, at most 4 measures, slower, with its hand. */
export function blockCoach(a: Analysis, b: BlockView): CoachReq {
  const [from, to] = runs(b.block.bars)[0] ?? [1, 1];
  const end = Math.min(to, from + 3);
  const hand: Hands = b.block.hand === 'left' || b.block.hand === 'right' ? b.block.hand : 'both';
  const who = b.block.hand === 'rhythm' ? '跟著節拍器' : HAND_LABEL[b.block.hand];
  return {
    key: Date.now(),
    kind: 'block',
    at: a.at,
    concept: b.id,
    title: `積木 ${circled(b.n)} · ${b.name}`,
    cue: `${who} · 第 ${from} 小節起，循環到彈順為止`,
    parts: [{ from, to: end }],
    part: 0,
    hand,
    pct: 70,
  };
}
