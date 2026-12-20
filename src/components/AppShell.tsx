import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useSearchParams } from 'react-router';
import { useCategories, useProgressMap, useScores } from '../hooks/useLibrary';
import { useLayout } from '../hooks/useLayout';
import { smartCount, SMART, type SmartKey } from '../lib/smart';
import type { Category } from '../lib/types';
import { CategoryCover } from './CategoryCover';
import { CategorySheet } from './CategorySheet';
import { IconHome, IconJournal, IconLibrary, IconMetronome, IconSettings } from './Icons';
import { useImport } from './ImportSheet';
import { navInProgress, reduced } from '../lib/motion';

const TABS = [
  { to: '/', label: '首頁', icon: IconHome, end: true },
  { to: '/library', label: '譜庫', icon: IconLibrary },
  { to: '/journal', label: '日記', icon: IconJournal },
  { to: '/metronome', label: '節拍器', icon: IconMetronome },
  { to: '/settings', label: '設定', icon: IconSettings },
];

const isTab = (path: string) => TABS.some((t) => t.to === path);

export function AppShell({ children }: { children: ReactNode }) {
  const { layout, landscape } = useLayout();
  const { openImport } = useImport();
  const [dragging, setDragging] = useState(false);

  // Changing tab: the new one fades in, rising a few pixels. Not sideways: the tabs sit
  // side by side, and a slide would suggest they can be swiped.
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const lastPath = useRef(loc.pathname);
  useLayoutEffect(() => {
    const was = lastPath.current;
    lastPath.current = loc.pathname;
    if (was === loc.pathname || navInProgress() || !isTab(was) || !isTab(loc.pathname)) return;
    mainRef.current?.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, translate: '0 7px' }, { opacity: 1, translate: '0 0' }], { duration: 180, easing: 'ease-out' });
  }, [loc.pathname]);

  // Drop PDFs or images anywhere to import them (computer and iPad).
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) openImport({ files });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [openImport]);

  return (
    <div className={`shell shell--${layout}${landscape ? ' is-landscape' : ''}`}>
      {layout === 'wide' && <Sidebar />}
      {layout === 'tablet' && <TopTabs />}
      <main ref={mainRef} className="shell__main">
        {children}
      </main>
      {layout === 'phone' && <TabBar />}
      {dragging && (
        <div className="drop-hint">
          <div>放開就能匯入琴譜</div>
        </div>
      )}
    </div>
  );
}

function TabBar() {
  return (
    <nav className="tabbar" aria-label="主選單">
      {TABS.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end}>
          <Icon size={24} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

function TopTabs() {
  return (
    <nav className="toptabs" aria-label="主選單">
      {TABS.map(({ to, label, end }) => (
        <NavLink key={to} to={to} end={end}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

function Sidebar() {
  const cats = useCategories() ?? [];
  const scores = useScores() ?? [];
  const progress = useProgressMap();
  const [params] = useSearchParams();
  const loc = useLocation();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of scores) for (const c of s.categoryIds) m.set(c, (m.get(c) ?? 0) + 1);
    return m;
  }, [scores]);
  const inLibrary = loc.pathname === '/library';
  const curCat = inLibrary ? params.get('cat') : null;
  const curSmart = inLibrary ? params.get('smart') : null;

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">エルマ</div>
      <nav className="sidebar__nav" aria-label="主選單">
        {TABS.map(({ to, label, end }) => (
          <NavLink key={to} to={to} end={end ?? to === '/library'} aria-current={to === '/library' && inLibrary && !curCat && !curSmart ? 'page' : undefined}>
            {label}
          </NavLink>
        ))}
      </nav>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span className="sidebar__label">分類</span>
        {cats.map((c) => (
          <NavLink key={c.id} to={`/library?cat=${c.id}`} className="sidebar__row" aria-current={curCat === c.id ? 'true' : undefined}>
            <CategoryCover category={c} style={{ width: 30, height: 30, borderRadius: 8, flex: 'none' }} />
            <span className="ellipsis">{c.name}</span>
            <span className="count">{counts.get(c.id) ?? 0}</span>
          </NavLink>
        ))}
        <button className="sidebar__row sidebar__add" onClick={() => setEditing('new')}>
          ＋ 新分類
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="sidebar__label">智慧分類</span>
        {(Object.keys(SMART) as SmartKey[]).map((k) => (
          <NavLink key={k} to={`/library?smart=${k}`} className="sidebar__row" style={{ minHeight: 38 }} aria-current={curSmart === k ? 'true' : undefined}>
            <span>{SMART[k]}</span>
            <span className="count">{progress ? smartCount(k, scores, progress) : ''}</span>
          </NavLink>
        ))}
      </div>
      {editing && <CategorySheet category={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </aside>
  );
}
