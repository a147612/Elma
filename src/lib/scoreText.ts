import { keyLabel } from './music';
import type { Score } from './types';

/** ヨルシカ · E♭ 大調 · 4/4 */
export function scoreMeta(s: Score, parts: ('composer' | 'key' | 'time' | 'tempo' | 'pages')[] = ['composer', 'key', 'time']): string {
  const out: string[] = [];
  for (const p of parts) {
    if (p === 'composer' && s.composer) out.push(s.composer);
    if (p === 'key' && s.key) out.push(keyLabel(s.key));
    if (p === 'time' && s.timeSig) out.push(s.timeSig);
    if (p === 'tempo' && s.tempo) out.push(`♩ = ${s.tempo}`);
    if (p === 'pages') out.push(`${s.pageCount} 頁`);
  }
  return out.join(' · ');
}

/** The tag a copy of a score shows: its own (TV 版, 剪輯版) or 簡單版. */
export function versionTag(s: Score): string {
  return s.versionLabel?.trim() || '簡單版';
}

/** Where a playable score's notation came from, in the words the app uses. */
export function musicFrom(s: Score): { what: string; base: string; reset: string } {
  switch (s.music?.from) {
    case 'omr':
      return { what: '辨識', base: '原譜（辨識結果）', reset: '辨識結果' };
    case 'cut':
      return { what: '剪輯', base: `${versionTag(s)}（剪下時）`, reset: '剪下時' };
    default:
      return { what: '匯入', base: '匯入的樂譜', reset: '匯入時' };
  }
}
