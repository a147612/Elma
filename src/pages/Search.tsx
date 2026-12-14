import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { FilterPanel } from '../components/FilterPanel';
import { IconSearch } from '../components/Icons';
import { useProgressMap, useScores } from '../hooks/useLibrary';
import { resetFilters, setFilters, toggleIn, useFilterState } from '../lib/filterStore';
import { SEARCH_FIELDS, matches } from '../lib/search';

/** Phone search and filter screen; tablets and computers filter inside the library. */
export function Search() {
  const scores = useScores() ?? [];
  const progress = useProgressMap();
  const { filters: f } = useFilterState();
  const navigate = useNavigate();
  const count = useMemo(() => scores.filter((s) => matches(s, f, progress?.get(s.id))).length, [scores, f, progress]);
  const done = () => navigate('/library?view=all');

  return (
    <div className="page" style={{ paddingBottom: 110 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 16 }}>
        <label className="searchbar">
          <IconSearch size={18} />
          <span className="sr-only">搜尋琴譜</span>
          <input
            type="search"
            autoFocus
            enterKeyHint="search"
            value={f.q}
            onChange={(e) => setFilters({ q: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && done()}
            placeholder="曲名、讀音 haru、作曲者…"
          />
        </label>
        <button className="link-btn" style={{ fontSize: 15, height: 44 }} onClick={() => navigate(-1)}>
          取消
        </button>
      </div>

      <div className="chips" style={{ alignItems: 'center', fontSize: 12 }}>
        <span className="sub" style={{ marginRight: 2 }}>
          搜尋範圍
        </span>
        {SEARCH_FIELDS.map((x) => (
          <button
            key={x.id}
            className="chip chip--small"
            style={{ height: 28, fontSize: 12 }}
            aria-pressed={f.fields.includes(x.id)}
            onClick={() => setFilters({ fields: toggleIn(f.fields, x.id) })}
          >
            {x.label}
          </button>
        ))}
      </div>

      <div className="section-head">
        <h1 className="section-title" style={{ fontSize: 22 }}>
          篩選條件
        </h1>
        <span className="sub" style={{ fontSize: 13 }}>
          可複選
        </span>
      </div>

      <FilterPanel filters={f} onChange={setFilters} scores={scores} />

      <div className="search-footer">
        <button className="btn" onClick={() => resetFilters()}>
          清除
        </button>
        <button className="btn btn--primary" style={{ flex: 1 }} onClick={done}>
          顯示 {count} 首琴譜
        </button>
      </div>
    </div>
  );
}
