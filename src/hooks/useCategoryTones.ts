import { liveQuery } from 'dexie';
import { useSyncExternalStore } from 'react';
import { coverTone } from '../components/CategoryCover';
import { db } from '../lib/db';

// One query for the whole app: every row in a list asks which colour its category has.
let tones = new Map<string, string>();
const subs = new Set<() => void>();
let started = false;

function start() {
  if (started) return;
  started = true;
  liveQuery(() => db.categories.filter((c) => !c.deleted).toArray()).subscribe({
    next: (cats) => {
      tones = new Map(cats.map((c) => [c.id, coverTone(c)]));
      subs.forEach((fn) => fn());
    },
    error: () => {},
  });
}

/** Category id → the colour of its cover, for the spine on small thumbnails. */
export function useCategoryTones(): Map<string, string> {
  return useSyncExternalStore(
    (fn) => {
      start();
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => tones,
  );
}
