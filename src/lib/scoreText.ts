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
