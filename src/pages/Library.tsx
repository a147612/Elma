import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Dots, StatusChip } from '../components/Bits';
import { CategoryCover } from '../components/CategoryCover';
import { CategorySheet } from '../components/CategorySheet';
import { EditScoreSheet } from '../components/EditScoreSheet';
import { FilterPanel } from '../components/FilterPanel';
import { IconBack, IconEdit, IconFilter, IconHeart, IconPlus, IconSearch } from '../components/Icons';
import { useImport } from '../components/ImportSheet';
import { ScoreThumb } from '../components/ScoreThumb';
import { openSongMenu, useHold } from '../components/SongMenu';
import { useCategories, useProgressMap, useScores } from '../hooks/useLibrary';
import { useCategoryTones } from '../hooks/useCategoryTones';
import { useLayout } from '../hooks/useLayout';
import { resetFilters, setFilters, setSort, useFilterState } from '../lib/filterStore';
import { KEY_FILTERS, STATUS_LABEL } from '../lib/music';
import { scoreMeta, versionTag } from '../lib/scoreText';
import {
  LAST_PLAYED_LABEL,
  PAGES_LABEL,
  SORT_LABEL,
  activeCount,
  matches,
  sortScores,
  type Filters,
  type SortBy,
} from '../lib/search';
import { SMART, inSmart, isSmartKey, smartCount, type SmartKey } from '../lib/smart';
import type { Category, Progress, Score } from '../lib/types';
import { navTransition } from '../lib/motion';
import { openScore } from '../lib/openScore';
import { useFlip } from '../hooks/useFlip';

export function Library() {
  const scores = useScores();
  const cats = useCategories();
  const progress = useProgressMap();
  const { filters, sort } = useFilterState();
  const [params, setParams] = useSearchParams();
  const { layout } = useLayout();
  const catId = params.get('cat');
  const smartParam = params.get('smart');
  const smart = isSmartKey(smartParam) ? smartParam : null;
  const category = cats?.find((c) => c.id === catId) ?? null;

  const list = useMemo(() => {
    if (!scores || !progress) return [];
    const now = Date.now();
    const filtered = scores.filter(
      (s) =>
        (!catId || s.categoryIds.includes(catId)) &&
        (!smart || inSmart(smart, s, progress.get(s.id), now)) &&
        matches(s, filters, progress.get(s.id), now),
    );
    return sortScores(filtered, sort, progress);
  }, [scores, progress, filters, sort, catId, smart]);

  if (!scores || !cats || !progress) return null;

  const props: ViewProps = {
    scores,
    cats,
    progress,
    list,
    filters,
    sort,
    category,
    smart,
    setScope: (next: { cat?: string | null; smart?: SmartKey | null; view?: string | null }) => {
      const p = new URLSearchParams();
      if (next.cat) p.set('cat', next.cat);
      if (next.smart) p.set('smart', next.smart);
      if (next.view) p.set('view', next.view);
      setParams(p);
    },
    view: params.get('view'),
  };
  if (layout === 'wide') return <WideLibrary {...props} />;
  if (layout === 'tablet') return <TabletLibrary {...props} />;
  return <PhoneLibrary {...props} />;
}

type ViewProps = {
  scores: Score[];
  cats: Category[];
  progress: Map<string, Progress>;
  list: Score[];
  filters: Filters;
  sort: SortBy;
  category: Category | null;
  smart: SmartKey | null;
  view: string | null;
  setScope: (next: { cat?: string | null; smart?: SmartKey | null; view?: string | null }) => void;
};

// ---- shared pieces ------------------------------------------------------------

function useCatCounts(scores: Score[]) {
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const s of scores) for (const c of s.categoryIds) m.set(c, (m.get(c) ?? 0) + 1);
    return m;
  }, [scores]);
}

function activeChips(f: Filters): { key: string; label: string; remove: () => void }[] {
  const out: { key: string; label: string; remove: () => void }[] = [];
  if (f.q.trim()) out.push({ key: 'q', label: `「${f.q.trim()}」`, remove: () => setFilters({ q: '' }) });
  if (f.difficulty.length) {
    const d = [...f.difficulty].sort();
    out.push({ key: 'd', label: `難度 ${d.join('、')}`, remove: () => setFilters({ difficulty: [] }) });
  }
  for (const k of f.keys)
    out.push({ key: `k${k}`, label: KEY_FILTERS.find((x) => x.id === k)!.label, remove: () => setFilters({ keys: f.keys.filter((x) => x !== k) }) });
  for (const t of f.timeSigs) out.push({ key: `t${t}`, label: t, remove: () => setFilters({ timeSigs: f.timeSigs.filter((x) => x !== t) }) });
  for (const s of f.status) out.push({ key: `s${s}`, label: STATUS_LABEL[s], remove: () => setFilters({ status: f.status.filter((x) => x !== s) }) });
  if (f.favorite) out.push({ key: 'fav', label: '最愛', remove: () => setFilters({ favorite: false }) });
  if (f.tempo) out.push({ key: 'tempo', label: `${f.tempo[0]}–${f.tempo[1]} BPM`, remove: () => setFilters({ tempo: null }) });
  for (const t of f.tags) out.push({ key: `g${t}`, label: `#${t}`, remove: () => setFilters({ tags: f.tags.filter((x) => x !== t) }) });
  for (const l of f.lastPlayed)
    out.push({ key: `l${l}`, label: LAST_PLAYED_LABEL[l], remove: () => setFilters({ lastPlayed: f.lastPlayed.filter((x) => x !== l) }) });
  for (const p of f.pages) out.push({ key: `p${p}`, label: PAGES_LABEL[p], remove: () => setFilters({ pages: f.pages.filter((x) => x !== p) }) });
  return out;
}

function ActiveFilters({ filters, sort, count }: { filters: Filters; sort: SortBy; count: number }) {
  const chips = activeChips(filters);
  return (
    <div className="active-filters">
      {chips.length > 0 ? (
        <>
          <span className="sub">目前條件</span>
          {chips.map((c) => (
            <button key={c.key} className="chip chip--small chip--soft" onClick={c.remove} aria-label={`移除條件 ${c.label}`}>
              {c.label} ×
            </button>
          ))}
        </>
      ) : (
        <span className="sub">{count} 首</span>
      )}
      <span style={{ flex: 1 }} />
      <SortSelect sort={sort} />
    </div>
  );
}

function SortSelect({ sort }: { sort: SortBy }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center' }}>
      <span className="sr-only">排序</span>
      <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortBy)}>
        {(Object.keys(SORT_LABEL) as SortBy[]).map((k) => (
          <option key={k} value={k}>
            {SORT_LABEL[k]}
          </option>
        ))}
      </select>
    </label>
  );
}

function pagesText(s: Score): string {
  return s.music && !s.pageCount ? `${s.music.measures ?? ''} 小節` : `${s.pageCount} 頁`;
}

/** 可播放 / 辨識中 next to the title's details. */
function PlayTag({ s }: { s: Score }) {
  if (s.music) return <span className="version-tag version-tag--play">♪ 可播放</span>;
  if (s.omr?.status === 'running') return <span className="version-tag version-tag--busy">辨識中</span>;
  return null;
}

export function SongRow({ s }: { s: Score }) {
  const hold = useHold(() => openSongMenu(s.id));
  const navigate = useNavigate();
  // At this size every first page looks alike: the category's colour on the spine tells them apart.
  const tone = useCategoryTones().get(s.categoryIds[0] ?? '');
  return (
    <Link to={`/score/${s.id}`} className="song-row" data-flip={s.id} {...hold} onClick={(e) => openScore(e, s.id, navigate)}>
      <ScoreThumb score={s} className={tone ? 'thumb--tone' : ''} style={tone ? ({ '--tone': tone } as React.CSSProperties) : undefined} />
      <span className="song-row__main">
        <span className="song-row__title ellipsis">
          {s.title}
          {s.favorite && <IconHeart filled size={13} style={{ color: 'var(--warm)', marginLeft: 6, verticalAlign: -1 }} />}
        </span>
        <span className="song-row__meta ellipsis">
          {s.versionOf && <span className="version-tag">{versionTag(s)}</span>}
          <PlayTag s={s} />
          {scoreMeta(s) || pagesText(s)}
        </span>
      </span>
      <span className="song-row__side">
        <StatusChip status={s.status} />
        <Dots n={s.difficulty} />
      </span>
    </Link>
  );
}

function SongCard({ s, onEdit }: { s: Score; onEdit?: (s: Score) => void }) {
  const hold = useHold(() => openSongMenu(s.id));
  const navigate = useNavigate();
  return (
    <Link to={`/score/${s.id}`} className="song-card" data-flip={s.id} {...hold} onClick={(e) => openScore(e, s.id, navigate)}>
      <ScoreThumb score={s} />
      <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <span className="song-card__title ellipsis">{s.title}</span>
        <StatusChip status={s.status} />
      </span>
      <span className="song-card__row">
        <span className="ellipsis">
          {s.versionOf && <span className="version-tag">{versionTag(s)}</span>}
          <PlayTag s={s} />
          {scoreMeta(s, ['composer', 'key']) || pagesText(s)}
        </span>
        <Dots n={s.difficulty} />
      </span>
      {onEdit && (
        <button
          className="song-card__edit"
          aria-label={`編輯「${s.title}」的資訊`}
          onClick={(e) => {
            e.preventDefault();
            onEdit(s);
          }}
        >
          <IconEdit size={18} />
        </button>
      )}
    </Link>
  );
}

/** Rows slide to their new places when the order or the filter changes. */
export function SongList({ list }: { list: Score[] }) {
  const ref = useFlip<HTMLDivElement>(list.map((s) => s.id).join());
  return (
    <div className="song-list" ref={ref}>
      {list.map((s) => (
        <SongRow key={s.id} s={s} />
      ))}
    </div>
  );
}

function SongGrid({ list, onEdit }: { list: Score[]; onEdit: (s: Score) => void }) {
  const ref = useFlip<HTMLDivElement>(list.map((s) => s.id).join());
  return (
    <div className="song-grid" ref={ref}>
      {list.map((s) => (
        <SongCard key={s.id} s={s} onEdit={onEdit} />
      ))}
    </div>
  );
}

function EmptyList({ hasScores, filtered }: { hasScores: boolean; filtered: boolean }) {
  const { openImport } = useImport();
  if (!hasScores)
    return (
      <div className="empty">
        <h2>譜庫還是空的</h2>
        <p>匯入 PDF、圖片，或直接拍照掃描。</p>
        <button className="btn btn--primary" onClick={() => openImport()}>
          <IconPlus size={18} /> 匯入琴譜
        </button>
      </div>
    );
  return (
    <div className="empty">
      <h2>沒有符合的琴譜</h2>
      {filtered && (
        <button className="btn" onClick={() => resetFilters()}>
          清除條件
        </button>
      )}
    </div>
  );
}

// ---- phone -----------------------------------------------------------------------

function PhoneLibrary(p: ViewProps) {
  const { openImport } = useImport();
  const navigate = useNavigate();
  const counts = useCatCounts(p.scores);
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const scoped = p.category || p.smart;
  const filtered = activeCount(p.filters) > 0 || !!p.filters.q.trim();
  const seg = p.view === 'all' || filtered ? 'all' : 'cat';

  if (scoped) {
    return (
      <div className="page">
        <div className="page-head" style={{ marginLeft: -12 }}>
          <button className="icon-btn" aria-label="返回譜庫" onClick={() => navTransition('pop', () => navigate('/library'))}>
            <IconBack size={22} />
          </button>
          <h1 className="page-title ellipsis" style={{ flex: 1, fontSize: 26 }}>
            {p.category?.name ?? SMART[p.smart!]}
          </h1>
          <button className="icon-btn icon-btn--filled" aria-label="匯入琴譜" onClick={() => openImport({ categoryId: p.category?.id })}>
            <IconPlus size={20} />
          </button>
        </div>
        {p.category && (
          <div className="banner">
            <CategoryCover category={p.category} banner />
            <div className="banner__actions">
              <button className="banner__btn" onClick={() => setEditing(p.category)}>
                編輯分類
              </button>
            </div>
          </div>
        )}
        <ActiveFilters filters={p.filters} sort={p.sort} count={p.list.length} />
        {p.list.length ? <SongList list={p.list} /> : <EmptyList hasScores={p.scores.length > 0} filtered={filtered} />}
        {editing && <CategorySheet category={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      </div>
    );
  }
  // One level in (a category, a smart list, search): it slides in from the right.
  const push = (next: { cat?: string; smart?: SmartKey }) => navTransition('push', () => p.setScope(next));

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">譜庫</h1>
        <button className="icon-btn icon-btn--filled" aria-label="匯入琴譜" onClick={() => openImport()}>
          <IconPlus size={20} />
        </button>
      </div>

      <Link
        to="/search"
        className="searchbar"
        onClick={(e) => {
          e.preventDefault();
          navTransition('push', () => navigate('/search'));
        }}
      >
        <IconSearch size={18} />
        <span style={{ flex: 1, color: p.filters.q ? 'var(--ink)' : undefined }} className="ellipsis">
          {p.filters.q || '搜尋曲名、作曲者、調性…'}
        </span>
        <IconFilter size={20} />
      </Link>

      <div className="seg" role="tablist" aria-label="檢視方式">
        <button role="tab" aria-selected={seg === 'cat'} onClick={() => (filtered ? resetFilters() : null, p.setScope({}))}>
          分類
        </button>
        <button role="tab" aria-selected={seg === 'all'} onClick={() => p.setScope({ view: 'all' })}>
          全部曲目
        </button>
      </div>

      {seg === 'cat' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="smart-chips">
            {(['favorite', 'learning', 'want'] as SmartKey[]).map((k) => (
              <button key={k} className="chip chip--small" onClick={() => push({ smart: k })}>
                {k === 'favorite' && <IconHeart filled size={14} style={{ color: 'var(--warm)' }} />}
                {SMART[k]} {smartCount(k, p.scores, p.progress)}
              </button>
            ))}
          </div>
          <div className="cat-grid">
            {p.cats.map((c) => (
              <button key={c.id} className="cat-tile" onClick={() => push({ cat: c.id })}>
                <CategoryCover category={c} />
                <span className="cat-tile__meta">
                  <span className="cat-tile__name ellipsis">{c.name}</span>
                  <span className="sub" style={{ fontSize: 12 }}>
                    {counts.get(c.id) ?? 0} 首
                  </span>
                </span>
              </button>
            ))}
            <button className="cat-add" onClick={() => setEditing('new')}>
              <IconPlus size={20} />
              新分類
            </button>
          </div>
          {p.scores.length === 0 && <EmptyList hasScores={false} filtered={false} />}
        </div>
      ) : (
        <>
          <ActiveFilters filters={p.filters} sort={p.sort} count={p.list.length} />
          {p.list.length ? <SongList list={p.list} /> : <EmptyList hasScores={p.scores.length > 0} filtered={filtered} />}
        </>
      )}
      {editing && <CategorySheet category={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---- tablet ----------------------------------------------------------------------

function TabletLibrary(p: ViewProps) {
  const { openImport } = useImport();
  const counts = useCatCounts(p.scores);
  const [filterOpen, setFilterOpen] = useState(false);
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [editScore, setEditScore] = useState<Score | null>(null);
  const n = activeCount(p.filters);
  const filtered = n > 0 || !!p.filters.q.trim();

  return (
    <div className="page">
      <div className="page-head" style={{ position: 'relative' }}>
        <h1 className="page-title" style={{ fontSize: 32 }}>
          譜庫
        </h1>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className={`btn${filterOpen || n ? ' btn--primary' : ''}`} aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
            <IconFilter size={18} />
            篩選{n ? ` ${n}` : ''}
          </button>
          <button className="btn btn--primary" onClick={() => openImport({ categoryId: p.category?.id })}>
            匯入 PDF／圖片
          </button>
        </div>
        {filterOpen && (
          <div className="popover" role="dialog" aria-label="篩選">
            <div className="section-head" style={{ marginBottom: 12 }}>
              <h2 className="section-title" style={{ fontSize: 18 }}>
                篩選
              </h2>
              <button className="link-btn" onClick={() => resetFilters(true)}>
                清除
              </button>
            </div>
            <FilterPanel filters={p.filters} onChange={setFilters} scores={p.scores} small />
          </div>
        )}
      </div>

      <label className="searchbar" style={{ flex: 'none' }}>
        <IconSearch size={18} />
        <span className="sr-only">搜尋琴譜</span>
        <input type="search" value={p.filters.q} onChange={(e) => setFilters({ q: e.target.value })} placeholder="搜尋曲名、讀音、作曲者、標籤…" />
      </label>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="section-head">
          <h2 className="section-title" style={{ fontSize: 20 }}>
            分類
          </h2>
          <span className="sub" style={{ fontSize: 13 }}>
            點一下篩選，再點一下取消
          </span>
        </div>
        <div className="cat-strip">
          {p.cats.map((c) => (
            <button key={c.id} className="cat-tile" aria-pressed={p.category?.id === c.id} onClick={() => p.setScope({ cat: p.category?.id === c.id ? null : c.id })}>
              <CategoryCover category={c} />
              <span className="cat-tile__meta">
                <span className="cat-tile__name ellipsis">{c.name}</span>
                <span className="sub" style={{ fontSize: 12 }}>
                  {counts.get(c.id) ?? 0}
                </span>
              </span>
            </button>
          ))}
          <button className="cat-add" style={{ width: 142, flex: 'none', height: 96 }} onClick={() => setEditing('new')}>
            <IconPlus size={20} />
            新分類
          </button>
        </div>
        <div className="smart-chips">
          {(Object.keys(SMART) as SmartKey[]).map((k) => (
            <button key={k} className="chip chip--small" aria-pressed={p.smart === k} onClick={() => p.setScope({ smart: p.smart === k ? null : k })}>
              {SMART[k]} {smartCount(k, p.scores, p.progress)}
            </button>
          ))}
        </div>
      </section>

      <div className="section-head">
        <h2 className="section-title" style={{ fontSize: 20 }}>
          {p.category ? p.category.name : p.smart ? SMART[p.smart] : '全部琴譜'}
          {p.category && (
            <button className="link-btn" style={{ marginLeft: 10, fontFamily: 'var(--font-sans)', fontWeight: 400 }} onClick={() => setEditing(p.category)}>
              編輯分類
            </button>
          )}
        </h2>
        <SortSelect sort={p.sort} />
      </div>
      {filtered && <ActiveFilters filters={p.filters} sort={p.sort} count={p.list.length} />}
      {p.list.length ? (
        <SongGrid list={p.list} onEdit={setEditScore} />
      ) : (
        <EmptyList hasScores={p.scores.length > 0} filtered={filtered} />
      )}
      {editing && <CategorySheet category={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {editScore && <EditScoreSheet score={editScore} onClose={() => setEditScore(null)} />}
    </div>
  );
}

// ---- wide (iPad landscape, computer) ---------------------------------------------------

function WideLibrary(p: ViewProps) {
  const { openImport } = useImport();
  const counts = useCatCounts(p.scores);
  const [editing, setEditing] = useState<Category | null>(null);
  const [editScore, setEditScore] = useState<Score | null>(null);
  const filtered = activeCount(p.filters) > 0 || !!p.filters.q.trim();
  const scopeName = p.category?.name ?? (p.smart ? SMART[p.smart] : '全部琴譜');

  return (
    <div className="lib-wide">
      <div className="lib-wide__main">
        {p.category ? (
          <div className="banner">
            <CategoryCover category={p.category} banner />
            <div className="banner__text">
              <span className="banner__name">{p.category.name}</span>
              <span style={{ fontSize: 13, opacity: 0.9 }}>{counts.get(p.category.id) ?? 0} 首</span>
            </div>
            <div className="banner__actions">
              <button className="banner__btn" onClick={() => setEditing(p.category)}>
                編輯分類・更換封面
              </button>
            </div>
          </div>
        ) : (
          <div className="page-head">
            <h1 className="page-title">{scopeName}</h1>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10 }}>
          <label className="searchbar">
            <IconSearch size={18} />
            <span className="sr-only">搜尋琴譜</span>
            <input
              type="search"
              value={p.filters.q}
              onChange={(e) => setFilters({ q: e.target.value })}
              placeholder={`在「${scopeName}」裡搜尋曲名、讀音、作曲者…`}
            />
          </label>
          <button className="btn btn--primary" onClick={() => openImport({ categoryId: p.category?.id })}>
            匯入 PDF／圖片
          </button>
        </div>

        <ActiveFilters filters={p.filters} sort={p.sort} count={p.list.length} />

        {p.list.length ? (
          <SongGrid list={p.list} onEdit={setEditScore} />
        ) : (
          <EmptyList hasScores={p.scores.length > 0} filtered={filtered} />
        )}
        {p.scores.length > 0 && (
          <p className="sub" style={{ fontSize: 12, textAlign: 'center', marginTop: 12 }}>
            也可以直接把 PDF 或圖片拖進這個視窗。
          </p>
        )}
      </div>
      <aside className="lib-wide__filters" aria-label="篩選">
        <div className="section-head" style={{ marginBottom: 14 }}>
          <h2 className="section-title" style={{ fontSize: 20 }}>
            篩選
          </h2>
          <button className="link-btn" onClick={() => resetFilters(true)}>
            清除
          </button>
        </div>
        <FilterPanel filters={p.filters} onChange={setFilters} scores={p.scores} small />
      </aside>
      {editing && <CategorySheet category={editing} onClose={() => setEditing(null)} />}
      {editScore && <EditScoreSheet score={editScore} onClose={() => setEditScore(null)} />}
    </div>
  );
}
