import type { Category, Score } from '../lib/types';

// get_score's answer: the score's info as エルマ shows it, then the notation.

const STATUS: Record<string, string> = { want: '想練 want', learning: '練習中 learning', learned: '已會 learned' };
const MAJOR = ['C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MAJOR_FLAT = ['C', 'F', 'B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭'];
const MINOR = ['A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
const MINOR_FLAT = ['A', 'D', 'G', 'C', 'F', 'B♭', 'E♭', 'A♭'];

export function keyName(k: Score['key']): string {
  if (!k) return '–';
  const i = Math.abs(k.fifths);
  const name = k.mode === 'minor' ? (k.fifths >= 0 ? MINOR : MINOR_FLAT)[i] : (k.fifths >= 0 ? MAJOR : MAJOR_FLAT)[i];
  return `${name} ${k.mode}`;
}

export function scoreSummary(s: Score, cats: Category[], music: string, pending: number, accepted: number): string {
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const f = (label: string, v: unknown) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? null : `${label}: ${Array.isArray(v) ? v.join(', ') : v}`);
  const lines = [
    `“${s.title}” (id ${s.id})`,
    f('reading', s.reading),
    f('composer', s.composer),
    f('arranger', s.arranger),
    f('origin', s.origin),
    f('difficulty', s.difficulty ? `${s.difficulty}/5` : null),
    `key: ${keyName(s.key)} · time: ${s.timeSig ?? '–'} · tempo: ${s.tempo ?? '–'}`,
    f('status', s.status ? STATUS[s.status] : null),
    s.favorite ? 'favorite: yes' : null,
    f('categories', (s.categoryIds ?? []).map((id) => catName.get(id)).filter(Boolean)),
    f('tags', s.tags),
    f('notes', s.notes),
    `source: ${s.source}, ${s.pageCount} page${s.pageCount === 1 ? '' : 's'}${s.versionOf ? ` (${s.versionLabel || '簡單版'} of ${s.versionOf})` : ''}`,
  ];
  if (s.omr?.status === 'running') lines.push(`recognition: running since ${new Date(s.omr.startedAt).toISOString()}`);
  if (s.omr?.status === 'failed') lines.push(`recognition: failed (${s.omr.error ?? ''})`);
  if (s.music) {
    lines.push(`playable: from ${s.music.from === 'omr' ? 'recognition' : s.music.from === 'cut' ? 'a cut of another score' : 'MusicXML import'} on ${new Date(s.music.at).toISOString().slice(0, 10)}, 已修 ${s.music.fixes}`);
    if (music) lines.push(music);
  } else lines.push('playable: no (picture only; recognize_score makes it playable)');
  if (pending || accepted) lines.push(`エルマ 建議: ${pending} waiting, ${accepted} accepted`);
  return lines.filter(Boolean).join('\n');
}
