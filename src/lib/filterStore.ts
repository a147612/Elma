import { useSyncExternalStore } from 'react';
import { emptyFilters, type Filters, type SortBy } from './search';

// Library filters live outside the page so the phone 搜尋 screen and the
// library share them, and they survive opening a score and coming back.

type State = { filters: Filters; sort: SortBy };

const KEY = 'elma.filters';

function load(): State {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      return { filters: { ...emptyFilters(), ...s.filters }, sort: s.sort ?? 'recent' };
    }
  } catch {
    /* ignore */
  }
  return { filters: emptyFilters(), sort: 'recent' };
}

let state = load();
const subs = new Set<() => void>();

function emit() {
  sessionStorage.setItem(KEY, JSON.stringify(state));
  subs.forEach((fn) => fn());
}

export function setFilters(patch: Partial<Filters>) {
  state = { ...state, filters: { ...state.filters, ...patch } };
  emit();
}

export function resetFilters(keepQuery = false) {
  state = { ...state, filters: { ...emptyFilters(), q: keepQuery ? state.filters.q : '' } };
  emit();
}

export function setSort(sort: SortBy) {
  state = { ...state, sort };
  emit();
}

export function toggleIn<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function useFilterState(): State {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}
