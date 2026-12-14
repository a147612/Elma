import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import type { Category, Progress, Score, Session } from '../lib/types';

export function useScores(): Score[] | undefined {
  return useLiveQuery(() => db.scores.filter((s) => !s.deleted).toArray(), []);
}

export function useScore(id: string | undefined): Score | null | undefined {
  return useLiveQuery(async () => {
    if (!id) return null;
    const s = await db.scores.get(id);
    return s && !s.deleted ? s : null;
  }, [id]);
}

export function useCategories(): Category[] | undefined {
  return useLiveQuery(
    () =>
      db.categories
        .orderBy('sortOrder')
        .filter((c) => !c.deleted)
        .toArray(),
    [],
  );
}

export function useProgressMap(): Map<string, Progress> | undefined {
  return useLiveQuery(async () => {
    const all = await db.progress.filter((p) => !p.deleted).toArray();
    return new Map(all.map((p) => [p.id, p]));
  }, []);
}

export function useSessions(since: number): Session[] | undefined {
  return useLiveQuery(
    () =>
      db.sessions
        .where('startedAt')
        .aboveOrEqual(since)
        .filter((s) => !s.deleted)
        .toArray(),
    [since],
  );
}
