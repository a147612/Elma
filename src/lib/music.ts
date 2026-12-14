import type { KeySig, PracticeStatus } from './types';

const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];

export function keyTonic(k: KeySig): string {
  const list = k.mode === 'major' ? MAJOR : MINOR;
  return list[k.fifths + 7] ?? '?';
}

export function keyLabel(k: KeySig | null | undefined): string {
  if (!k) return '';
  return `${keyTonic(k)} ${k.mode === 'major' ? '大調' : '小調'}`;
}

/** Every key, majors then minors, for pickers. Ordered by tonic like a circle of fifths from C. */
export const ALL_KEYS: KeySig[] = (() => {
  const order = [0, 1, 2, 3, 4, 5, 6, 7, -1, -2, -3, -4, -5, -6, -7];
  const out: KeySig[] = [];
  for (const mode of ['major', 'minor'] as const) for (const f of order) out.push({ fifths: f, mode });
  return out;
})();

export function keyId(k: KeySig): string {
  return `${k.mode}:${k.fifths}`;
}

export function parseKeyId(id: string): KeySig | null {
  const [mode, f] = id.split(':');
  if ((mode !== 'major' && mode !== 'minor') || f === undefined) return null;
  const fifths = Number(f);
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) return null;
  return { mode, fifths };
}

export function accidentalsLabel(k: KeySig): string {
  if (k.fifths === 0) return '無升降';
  return `${Math.abs(k.fifths)} 個 ${k.fifths > 0 ? '♯' : '♭'}`;
}

export type KeyFilter = 'major' | 'minor' | 'none' | 'sharp12' | 'sharp3' | 'flat12' | 'flat3';

export const KEY_FILTERS: { id: KeyFilter; label: string; group: 'mode' | 'acc' }[] = [
  { id: 'major', label: '大調', group: 'mode' },
  { id: 'minor', label: '小調', group: 'mode' },
  { id: 'none', label: '無升降', group: 'acc' },
  { id: 'sharp12', label: '1–2 個 ♯', group: 'acc' },
  { id: 'sharp3', label: '3 個以上 ♯', group: 'acc' },
  { id: 'flat12', label: '1–2 個 ♭', group: 'acc' },
  { id: 'flat3', label: '3 個以上 ♭', group: 'acc' },
];

export function keyMatches(k: KeySig | null | undefined, f: KeyFilter): boolean {
  if (!k) return false;
  switch (f) {
    case 'major':
    case 'minor':
      return k.mode === f;
    case 'none':
      return k.fifths === 0;
    case 'sharp12':
      return k.fifths >= 1 && k.fifths <= 2;
    case 'sharp3':
      return k.fifths >= 3;
    case 'flat12':
      return k.fifths <= -1 && k.fifths >= -2;
    case 'flat3':
      return k.fifths <= -3;
  }
}

export const COMMON_TIME_SIGS = ['2/4', '3/4', '4/4', '6/8', '9/8', '12/8'];
export const MORE_TIME_SIGS = ['2/2', '3/8', '5/4', '6/4', '7/8'];

export const STATUS_LABEL: Record<PracticeStatus, string> = {
  want: '想練',
  learning: '練習中',
  learned: '已會',
};

export const STATUS_ORDER: PracticeStatus[] = ['want', 'learning', 'learned'];

export function difficultyDots(n: number | null | undefined): string {
  if (!n) return '';
  const c = Math.max(0, Math.min(5, Math.round(n)));
  return '●'.repeat(c) + '○'.repeat(5 - c);
}
