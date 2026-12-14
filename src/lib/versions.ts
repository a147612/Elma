import { db } from './db';
import { copyAnnotations, createScore, type ScoreInput } from './repo';
import { getBlob } from './sync/sync';
import type { Score } from './types';
import { copyMusic } from './music/store';
import { simplifyAll } from './music/edit';

// 簡單版: a copy of a score to simplify (cover notes, write easier ones)
// without touching the original. The copy gets its own files, so deleting
// either one never breaks the other.

export function versionTitle(title: string): string {
  return `${title}（簡單版）`;
}

/**
 * simplify: on a playable score, hide the chord notes right away (melody on
 * top, bass at the bottom). The copy can still show them again note by note.
 */
export async function createVersion(original: Score, title: string, withAnnotations: boolean, simplify = false): Promise<Score> {
  const pages: { blob: Blob; name?: string }[] = [];
  for (const f of original.files) pages.push({ blob: await getBlob(f, original.id), name: f.name });
  const thumb = original.thumbId ? ((await db.files.get(original.thumbId))?.blob ?? null) : null;
  const input: ScoreInput = {
    title: title.trim() || versionTitle(original.title),
    reading: original.reading,
    composer: original.composer,
    arranger: original.arranger,
    origin: original.origin,
    difficulty: original.difficulty ? Math.max(1, original.difficulty - 1) : null,
    key: original.key,
    timeSig: original.timeSig,
    tempo: original.tempo,
    status: null,
    favorite: false,
    tags: original.tags,
    categoryIds: original.categoryIds,
    notes: '',
    versionOf: original.id,
  };
  const copy = await createScore(input, original.source, pages, original.pageCount, thumb);
  if (original.music) await copyMusic(original, copy.id, simplify ? (doc) => void simplifyAll(doc) : undefined);
  if (withAnnotations) await copyAnnotations(original.id, copy.id);
  return copy;
}
