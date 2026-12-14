import { useMemo } from 'react';
import { COMMON_TIME_SIGS, KEY_FILTERS, STATUS_LABEL, STATUS_ORDER } from '../lib/music';
import { toggleIn } from '../lib/filterStore';
import {
  LAST_PLAYED_LABEL,
  PAGES_LABEL,
  TEMPO_MAX,
  TEMPO_MIN,
  type Filters,
  type LastPlayed,
  type PageRange,
} from '../lib/search';
import type { Score } from '../lib/types';

type Props = {
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  scores: Score[];
  small?: boolean;
  showMore?: boolean;
};

export function FilterPanel({ filters: f, onChange, scores, small, showMore = true }: Props) {
  const chip = `chip${small ? ' chip--small' : ''}`;
  const timeSigs = useMemo(() => {
    const used = new Set(scores.map((s) => s.timeSig).filter(Boolean) as string[]);
    return [...new Set([...COMMON_TIME_SIGS, ...used])];
  }, [scores]);
  const tags = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of scores) for (const t of s.tags) count.set(t, (count.get(t) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [scores]);

  return (
    <div className="filters">
      <Group label="難度（自己設定）">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className={chip} aria-pressed={f.difficulty.includes(n)} onClick={() => onChange({ difficulty: toggleIn(f.difficulty, n) })}>
            {n}
          </button>
        ))}
      </Group>
      <Group label="調性">
        {KEY_FILTERS.map((k) => (
          <button key={k.id} className={chip} aria-pressed={f.keys.includes(k.id)} onClick={() => onChange({ keys: toggleIn(f.keys, k.id) })}>
            {k.label}
          </button>
        ))}
      </Group>
      <Group label="拍號">
        {timeSigs.map((t) => (
          <button key={t} className={chip} aria-pressed={f.timeSigs.includes(t)} onClick={() => onChange({ timeSigs: toggleIn(f.timeSigs, t) })}>
            {t}
          </button>
        ))}
      </Group>
      <Group label="練習狀態">
        {STATUS_ORDER.map((s) => (
          <button key={s} className={chip} aria-pressed={f.status.includes(s)} onClick={() => onChange({ status: toggleIn(f.status, s) })}>
            {STATUS_LABEL[s]}
          </button>
        ))}
        <button className={chip} aria-pressed={f.favorite} onClick={() => onChange({ favorite: !f.favorite })}>
          最愛
        </button>
      </Group>
      <TempoRange value={f.tempo} onChange={(tempo) => onChange({ tempo })} />
      {showMore && (
        <>
          <Group label="最後練習">
            {(Object.keys(LAST_PLAYED_LABEL) as LastPlayed[]).map((k) => (
              <button key={k} className={chip} aria-pressed={f.lastPlayed.includes(k)} onClick={() => onChange({ lastPlayed: toggleIn(f.lastPlayed, k) })}>
                {LAST_PLAYED_LABEL[k]}
              </button>
            ))}
          </Group>
          <Group label="頁數">
            {(Object.keys(PAGES_LABEL) as PageRange[]).map((k) => (
              <button key={k} className={chip} aria-pressed={f.pages.includes(k)} onClick={() => onChange({ pages: toggleIn(f.pages, k) })}>
                {PAGES_LABEL[k]}
              </button>
            ))}
          </Group>
          {tags.length > 0 && (
            <Group label="標籤">
              {tags.slice(0, 30).map((t) => (
                <button key={t} className={chip} aria-pressed={f.tags.includes(t)} onClick={() => onChange({ tags: toggleIn(f.tags, t) })}>
                  {t}
                </button>
              ))}
            </Group>
          )}
        </>
      )}
    </div>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="filter-group">
      <h3>{label}</h3>
      <div className="chips">{children}</div>
    </section>
  );
}

function TempoRange({ value, onChange }: { value: [number, number] | null; onChange: (v: [number, number] | null) => void }) {
  const [lo, hi] = value ?? [TEMPO_MIN, TEMPO_MAX];
  const pct = (v: number) => ((v - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN)) * 100;
  const set = (a: number, b: number) => {
    const next: [number, number] = [Math.min(a, b), Math.max(a, b)];
    onChange(next[0] === TEMPO_MIN && next[1] === TEMPO_MAX ? null : next);
  };
  return (
    <section className="filter-group">
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <h3>速度範圍</h3>
        <span className="garamond" style={{ fontSize: 14, fontStyle: 'italic' }}>
          {value ? `${lo} – ${hi} BPM` : '不限'}
        </span>
      </div>
      <div className="range">
        <div className="range__track" />
        <div className="range__fill" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input type="range" aria-label="最低速度" min={TEMPO_MIN} max={TEMPO_MAX} step={2} value={lo} onChange={(e) => set(Number(e.target.value), hi)} />
        <input type="range" aria-label="最高速度" min={TEMPO_MIN} max={TEMPO_MAX} step={2} value={hi} onChange={(e) => set(lo, Number(e.target.value))} />
      </div>
    </section>
  );
}
