import type { Analysis, BlockHand, ConceptGroup, MasteryStatus, Score, SectionKind } from '../types';

// 看懂這首 and 樂理本: words and small pure helpers shared by the app and the
// エルマ MCP server (which writes analyses). No DOM, no database.

export const STATUS_LABEL: Record<MasteryStatus, string> = { new: '還沒練', practised: '練過', known: '熟了' };
export const STATUSES: MasteryStatus[] = ['new', 'practised', 'known'];

export const HAND_LABEL: Record<BlockHand, string> = { left: '左手', right: '右手', both: '雙手', rhythm: '節奏' };
export const HAND_ORDER: BlockHand[] = ['left', 'right', 'both', 'rhythm'];

export const GROUP_LABEL: Record<ConceptGroup, string> = { harmony: '和弦與低音', left: '左手', melody: '旋律', rhythm: '節奏' };
export const GROUP_ORDER: ConceptGroup[] = ['harmony', 'left', 'melody', 'rhythm'];

export const KIND_LABEL: Record<SectionKind, string> = {
  intro: '前奏',
  verse: '主歌',
  link: '過門',
  chorus: '副歌',
  bridge: '橋段',
  interlude: '間奏',
  outro: '尾奏',
};
export const KIND_ORDER: SectionKind[] = ['intro', 'verse', 'link', 'chorus', 'bridge', 'interlude', 'outro'];

/** ① … ⑳ for a 積木's number in a song. */
export function circled(n: number): string {
  return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : `(${n})`;
}

/** Runs of measures next to each other: [13, 14, 15, 17] → [[13, 15], [17, 17]]. */
export function runs(bars: number[]): [number, number][] {
  const s = [...new Set(bars)].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const b of s) {
    const last = out[out.length - 1];
    if (last && b === last[1] + 1) last[1] = b;
    else out.push([b, b]);
  }
  return out;
}

/** 第 13 小節 / 第 13–14 小節. */
export function rangeText(from: number, to: number): string {
  return from === to ? `第 ${from} 小節` : `第 ${from}–${to} 小節`;
}

/** 第 14、18、26… 共 15 小節 (at most `max` places, then the count). */
export function barsText(bars: number[], max = 3): string {
  const r = runs(bars);
  const total = new Set(bars).size;
  const parts = r.slice(0, max).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  if (r.length <= max) return `第 ${parts.join('、')} 小節`;
  return `第 ${parts.join('、')}… 共 ${total} 小節`;
}

/** 「15 小節」 or the analysis' own words (幾乎每小節). */
export function countText(block: { bars: number[]; count?: string }): string {
  return block.count?.trim() || `${new Set(block.bars).size} 小節`;
}

/** Score families: a 簡單版 / 剪輯版 counts with the score it came from. */
export function familyOf(s: Pick<Score, 'id' | 'versionOf'>): string {
  return s.versionOf || s.id;
}

/**
 * The music has changed a lot since the analysis: recognised again, measures
 * added or taken away, or many notes fixed. Small fixes do not count.
 * `measures`: the loaded score's own count, when known. The stored count can
 * lag behind (older saves did not update it), so it only counts once the file
 * has changed since the analysis.
 */
export function staleBy(a: Pick<Analysis, 'basis'>, s: Pick<Score, 'music'>, measures?: number): string | null {
  const m = s.music;
  if (!m) return null;
  if (m.original.id !== a.basis.original) return '這份分析之後，樂譜重新辨識過了。';
  // Still the very file that was analysed: nothing can have changed.
  if (m.file.id === a.basis.file) return null;
  const now = measures || m.measures;
  if (now && a.basis.measures && now !== a.basis.measures) return `這份分析之後，樂譜從 ${a.basis.measures} 小節變成 ${now} 小節。`;
  const more = m.fixes - a.basis.fixes;
  if (more >= 10) return `這份分析之後，樂譜又修了 ${more} 處。`;
  return null;
}

// ---- chord names after transposing -------------------------------------------------

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

function pcOf(letter: string, acc: string): number {
  const i = LETTERS.indexOf(letter);
  let pc = PC[i];
  if (acc === '#' || acc === '♯') pc += 1;
  if (acc === 'b' || acc === '♭') pc -= 1;
  return (pc + 12) % 12;
}

/** A chord name moved by `semis` semitones (Am7 +2 → Bm7), spelled with flats or sharps. Unknown names stay. */
export function transposeChord(name: string, semis: number, flats: boolean): string {
  const tidy = name.replace(/#/g, '♯').replace(/(?<=^[A-G]|\/[A-G])b/g, '♭');
  if (!semis) return tidy;
  const m = /^([A-G])([♯♭]?)(.*?)(?:\/([A-G])([♯♭]?))?$/.exec(tidy);
  if (!m) return tidy;
  const names = flats ? FLAT_NAMES : SHARP_NAMES;
  const move = (l: string, a: string) => names[(pcOf(l, a) + semis + 120) % 12];
  return `${move(m[1], m[2])}${m[3]}${m[4] ? `/${move(m[4], m[5])}` : ''}`;
}

/** Key signature (fifths) after transposing, −6 … +6: tells whether to spell with flats. */
export function fifthsAfter(fifths: number, semis: number): number {
  let f = (((fifths + semis * 7) % 12) + 12) % 12;
  if (f > 6) f -= 12;
  return f;
}
