import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AnnotOverlay } from '../components/annot/AnnotOverlay';
import { AnnotToolbar } from '../components/annot/AnnotToolbar';
import { LayerChips, useAnnotEditing, usePalette, useScoreAnnotations, useVisible } from '../components/annot/LayerChips';
import { Dots, StatusChip } from '../components/Bits';
import { EditScoreSheet } from '../components/EditScoreSheet';
import { ExportSheet } from '../components/ExportSheet';
import {
  IconBack,
  IconDownload,
  IconEdit,
  IconForward,
  IconInfo,
  IconMetronome,
  IconPage,
  IconPages,
  IconPen,
  IconShare,
  IconSidebar,
} from '../components/Icons';
import { MetronomePill } from '../components/metronome/MetronomePill';
import { prefetch, SheetPage, type PageSource } from '../components/viewer/pages';
import { Sheet } from '../components/Sheet';
import { toast } from '../components/Toast';
import { VersionsSection } from '../components/VersionsSection';
import { MusicViewer, type ShowReq, type ViewPlace } from '../components/music/MusicViewer';
import { SongLook } from '../components/theory/SongLook';
import type { CoachReq } from '../lib/theory';
import { OmrSheet, PlayableChip } from '../components/music/Omr';
import { useCategories, useScore } from '../hooks/useLibrary';
import { useLayout } from '../hooks/useLayout';
import { penRecentlyActive, setTools, useTools } from '../lib/annot/tools';
import { db } from '../lib/db';
import { useMetronome } from '../lib/metronome/engine';
import { keyLabel } from '../lib/music';
import { closePdf, openPdf, type PDFDocumentProxy } from '../lib/pdf';
import { addSession, markOpened, updateProgress, updateScore } from '../lib/repo';
import { beforeUpdate } from '../lib/appUpdate';
import { useBusy } from '../lib/busy';
import { collectDone, collectPractice, onFlushRequest } from '../lib/practice/log';
import { scoreMeta } from '../lib/scoreText';
import { setSettings, useSettings } from '../lib/settings';
import { getBlob } from '../lib/sync/sync';
import type { AnnotItem, AnnotLayer, Score } from '../lib/types';
import { PageButton, PageJumpSheet } from '../components/viewer/PageJump';
import { PageTrack, usePageTurn } from '../components/viewer/PageTurn';
import { PaperSkeleton } from '../components/viewer/Skeleton';
import { Roll } from '../components/Roll';
import { HeartButton } from '../components/HeartButton';
import { closeScore } from '../lib/openScore';

const NO_ITEMS: AnnotItem[] = [];
const NO_PAGES = new Map<number, AnnotItem[]>();
const NO_LAYERS: AnnotLayer[] = [];

type Mode = 'single' | 'spread' | 'scroll';

export function ScoreView() {
  const { id } = useParams();
  const score = useScore(id);
  const progress = useLiveQuery(async () => (id ? ((await db.progress.get(id)) ?? null) : null), [id]);
  const navigate = useNavigate();
  // Where each view was while this score stays open, so switching 樂譜｜原譜 to compare comes
  // back to the same place. Forgotten on leaving: a score always opens at its start.
  const place = useMemo<ViewPlace>(() => ({}), [id]);
  const { layout } = useLayout();

  // 看懂 (a view of its own on a phone, the side panel's tab on a wide screen); `?look=1` opens it.
  const [params, setParams] = useSearchParams();
  const [look, setLook] = useState(() => params.get('look') === '1');
  // `&block=<concept>` (from the 樂理本's 看這首的說明) opens that 積木's sheet too, once:
  // the view takes it when it first shows, later views start without it.
  const [startBlock, setStartBlock] = useState(() => params.get('block'));
  const shown = score !== undefined && progress !== undefined;
  useEffect(() => {
    if (shown && startBlock) setStartBlock(null);
  }, [shown, startBlock]);
  useEffect(() => {
    if (!params.get('look') && !params.get('block')) return;
    const next = new URLSearchParams(params);
    next.delete('look');
    next.delete('block');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Switching to 原譜 (on a wide screen, where 看懂 is a tab) leaves 看懂.
  const lastView = useRef(progress?.view);
  useEffect(() => {
    if (progress?.view !== lastView.current && progress?.view === 'original') setLook(false);
    lastView.current = progress?.view;
  }, [progress?.view]);
  // 練這一步 lives here, around the views: it carries on when switching to 看懂 and back.
  const [coach, setCoachState] = useState<CoachReq | null>(null);
  const coachRef = useRef(coach);
  coachRef.current = coach;
  const setCoach = useCallback((c: CoachReq | null) => setCoachState(c ? { ...c, snap: c.snap ?? coachRef.current?.snap } : null), []);
  const [show, setShow] = useState<ShowReq | null>(null);
  // Leaving the score in the middle of a step: put its settings back.
  useEffect(
    () => () => {
      const snap = coachRef.current?.snap;
      if (id && snap) void updateProgress(id, { hands: snap.hands, speed: snap.speed, practice: snap.practice });
    },
    [id],
  );

  if (score === undefined || progress === undefined) return <div className="viewer" />;
  if (score === null)
    return (
      <div className="viewer">
        <div className="empty" style={{ marginTop: 80 }}>
          <h2>找不到這份琴譜</h2>
          <p>可能已經刪除了。</p>
          <button className="btn" onClick={() => navigate('/library', { replace: true })}>
            回到譜庫
          </button>
        </div>
      </div>
    );
  // A playable score opens as notation unless the person chose the original pages.
  const hasPages = score.files.length > 0;
  if (score.music && look && layout !== 'wide')
    return (
      <SongLook
        key={score.id}
        score={score}
        progress={progress}
        pages={hasPages}
        startBlock={startBlock}
        onLook={setLook}
        onCoach={(c) => {
          setCoach(c);
          setLook(false);
          if (progress?.view === 'original') void updateProgress(score.id, { view: 'music' });
        }}
        onShow={(bar, concept) => {
          setShow({ key: Date.now(), bar, concept });
          setLook(false);
          if (progress?.view === 'original') void updateProgress(score.id, { view: 'music' });
        }}
      />
    );
  if (score.music && (look || progress?.view !== 'original' || !hasPages))
    return (
      <MusicViewer
        key={score.id}
        score={score}
        progress={progress ?? undefined}
        place={place}
        onOriginal={hasPages ? () => void updateProgress(score.id, { view: 'original' }) : undefined}
        look={look}
        onLook={setLook}
        coach={coach}
        onCoach={setCoach}
        show={show}
        startBlock={startBlock}
      />
    );
  return <Viewer key={score.id} score={score} place={place} onLook={score.music && layout !== 'wide' ? setLook : undefined} />;
}

function useSource(score: Score) {
  const [src, setSrc] = useState<PageSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fileId = score.files[0]?.id;

  useEffect(() => {
    let alive = true;
    let doc: PDFDocumentProxy | null = null;
    setError(null);
    if (score.source === 'pdf') {
      const ref = score.files[0];
      getBlob(ref, score.id)
        .then(openPdf)
        .then((d) => {
          doc = d;
          if (!alive) return closePdf(d);
          setSrc({ kind: 'pdf', doc: d });
          if (d.numPages !== score.pageCount) void updateScore(score.id, { pageCount: d.numPages });
        })
        .catch((e: Error) => alive && setError(e.message || '打不開這份 PDF'));
    } else {
      setSrc({ kind: 'images', files: score.files, ownerId: score.id });
    }
    return () => {
      alive = false;
      closePdf(doc);
    };
    // Re-open only when the underlying file changes, not on metadata edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, score.source, attempt]);

  // Image scores: keep the file list fresh when pages change.
  useEffect(() => {
    if (score.source === 'images') setSrc({ kind: 'images', files: score.files, ownerId: score.id });
  }, [score.files, score.id, score.source]);

  return { src, error, retry: () => setAttempt((a) => a + 1) };
}

/**
 * Practice time for the 日記: counts only while the page is visible. What
 * score following heard (練習) goes into the same sitting.
 */
export function useSessionTracker(scoreId: string, page: number) {
  const startedAt = useRef(Date.now());
  const visibleSince = useRef<number | null>(document.visibilityState === 'visible' ? Date.now() : null);
  const total = useRef(0);
  const pages = useRef(new Set<number>());

  useEffect(() => {
    pages.current.add(page);
  }, [page]);

  useEffect(() => {
    /** `now`: 「結束，寫進日記」 — write even a short sitting if something was practised. */
    const flush = (now = false) => {
      if (visibleSince.current) total.current += (Date.now() - visibleSince.current) / 1000;
      visibleSince.current = now && document.visibilityState === 'visible' ? Date.now() : null;
      const practice = collectPractice(scoreId);
      const done = collectDone(scoreId);
      if (total.current >= 30 || practice || done.length) {
        const saved = addSession(scoreId, startedAt.current, Math.round(total.current), [...pages.current].sort((a, b) => a - b), practice, done);
        total.current = 0;
        pages.current = new Set();
        startedAt.current = Date.now();
        return saved;
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') visibleSince.current = Date.now();
      else flush();
    };
    const onHide = () => flush();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    const off = onFlushRequest(scoreId, () => void flush(true));
    // 現在更新 inside a score: the sitting is written before the reload.
    const offUpdate = beforeUpdate(() => flush());
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      off();
      offUpdate();
      void flush();
    };
  }, [scoreId]);
}

function Viewer({ score, place, onLook }: { score: Score; place: ViewPlace; onLook?: (on: boolean) => void }) {
  const navigate = useNavigate();
  const { layout, landscape, w: winW } = useLayout();
  const settings = useSettings();
  const { src, error, retry } = useSource(score);
  const total = Math.max(1, src?.kind === 'pdf' ? src.doc.numPages : score.pageCount);
  // Opens at page 1 (or, back from the notation of this score, the page it was on before).
  const [page, setPage] = useState(() => place.page ?? 1);
  useEffect(() => {
    place.page = page;
  }, [page, place]);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState(layout === 'wide');
  const [editing, setEditing] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });

  // ---- annotations ----
  const [params, setParams] = useSearchParams();
  const [annotating, setAnnotating] = useState(false);
  useBusy('annotate', annotating);
  const [practiceTab, setPracticeTab] = useState(false);
  const [exporting, setExporting] = useState(false);
  const annPages = useScoreAnnotations(score.id) ?? NO_PAGES;
  const progressRec = useLiveQuery(() => db.progress.get(score.id), [score.id]);
  const hidden = progressRec?.hiddenLayers ?? NO_LAYERS;
  const palette = usePalette();
  const visibleFn = useVisible(hidden, settings.noteNames);
  const tools = useTools();
  const annot = useAnnotEditing(score.id, annPages, hidden);

  // A new 簡單版 opens straight into the correction tape.
  useEffect(() => {
    const tool = params.get('annotate');
    if (!tool) return;
    if (tool === 'cover') setTools({ tool: 'cover' });
    setAnnotating(true);
    setPanel(true);
    setParams({}, { replace: true });
  }, [params, setParams]);

  // ---- metronome ----
  const eng = useMetronome();
  const metroHere = eng.playing && eng.source.kind === 'score' && eng.source.scoreId === score.id;
  const [metroOpen, setMetroOpen] = useState(metroHere);

  const phoneLandscape = layout === 'phone' && landscape;
  const canSpread = landscape && winW >= 900 && total > 1;
  const mode: Mode = phoneLandscape ? 'scroll' : canSpread && settings.spread === 'auto' ? 'spread' : 'single';
  const step = mode === 'spread' ? 2 : 1;

  useEffect(() => {
    void markOpened(score.id);
  }, [score.id]);

  const cur = page;
  // In a spread the left page is always odd: 1–2, 3–4, …
  const left = mode === 'spread' ? cur - ((cur - 1) % 2) : cur;
  useSessionTracker(score.id, cur);

  // Turning pages: the page follows the finger, and taps, keys and pedals slide it.
  const pager = usePageTurn({
    base: left,
    total,
    step,
    onTurn: useCallback((n: number) => setPage(n), []),
    enabled: mode !== 'scroll' && !!src,
    blocked: () => annotating && penRecentlyActive(),
  });
  const go = (delta: 1 | -1) => pager.turn(delta);

  // Keyboard and Bluetooth page-turner pedals (they send arrow / page keys).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A sheet (page jump, 辨識…) handles its own keys; Escape closes it, not the score.
      if (editing || exporting || document.querySelector('.sheet-scrim:not(.is-leaving)') || (e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (annotating && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) annot.redo();
        else undoAndShow();
        return;
      }
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        if (mode === 'scroll') scrollToPage(cur + 1);
        else go(1);
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        if (mode === 'scroll') scrollToPage(cur - 1);
        else go(-1);
      } else if (e.key === 'Escape') {
        if (annotating) setAnnotating(false);
        else closeScore(score.id, navigate);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      setStage((s) => (Math.abs(s.w - w) > 2 || Math.abs(s.h - h) > 2 ? { w, h } : s));
    };
    // Now, not on the next frame: the page opening out of its thumbnail needs a size to land on.
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, panel]);

  // Render the next pages ahead of time.
  useEffect(() => {
    if (src?.kind !== 'pdf' || !stage.w || mode === 'scroll') return;
    const boxW = mode === 'spread' ? (stage.w - 16) / 2 : stage.w;
    // The pages beside this one are drawn already (they slide in with the finger): one more ahead.
    const next = mode === 'spread' ? [left + 4, left + 5] : [cur + 2];
    return prefetch(src.doc, next, boxW, stage.h);
  }, [src, stage, mode, left, cur]);

  // ---- gestures ----
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipe.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    pager.down(e);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    // The page followed the finger: it has turned (or sprung back) by itself.
    if (pager.up(e)) return;
    if (!s || mode === 'scroll') return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    // A palm resting while the pencil writes must not turn the page.
    if (annotating && penRecentlyActive()) return;
    if (annotating) return;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - s.t < 500) {
      const rect = stageRef.current!.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      if (x < 0.3) go(-1);
      else if (x > 0.7) go(1);
      else setChrome((c) => !c);
    }
  };

  // ---- scroll mode (phone on its side) ----
  const scrollToPage = (n: number) => {
    const target = Math.min(Math.max(1, n), total);
    stageRef.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const onScroll = () => {
    const el = stageRef.current;
    // Ignore scroll events until the page being read is in place (after turning the phone on its side).
    if (!el || !scrolledInitially.current) return;
    const mid = el.getBoundingClientRect().top + el.clientHeight / 3;
    let best = cur;
    el.querySelectorAll<HTMLElement>('[data-page]').forEach((p) => {
      const r = p.getBoundingClientRect();
      if (r.top <= mid && r.bottom >= mid) best = Number(p.dataset.page);
    });
    if (best !== cur) setPage(best);
  };
  const [visible, setVisible] = useState<Set<number>>(new Set([cur, cur + 1]));
  useEffect(() => {
    if (mode !== 'scroll') return;
    setVisible((v) => {
      const next = new Set(v);
      for (let n = cur - 1; n <= cur + 2; n++) next.add(n);
      return next.size === v.size ? v : next;
    });
  }, [cur, mode]);
  const scrolledInitially = useRef(false);
  useEffect(() => {
    if (mode === 'scroll' && src && stage.w && !scrolledInitially.current) {
      const el = stageRef.current?.querySelector(`[data-page="${page}"]`);
      if (el) {
        scrolledInitially.current = true;
        el.scrollIntoView({ block: 'start' });
      }
    }
    if (mode !== 'scroll') scrolledInitially.current = false;
  }, [mode, src, page, stage.w]);

  const pageText = mode === 'spread' && left + 1 <= total ? `第 ${left}–${left + 1} / ${total} 頁` : `第 ${cur} / ${total} 頁`;
  const subRest = [score.key && keyLabel(score.key), score.timeSig].filter(Boolean).join(' · ');
  const [jumpOpen, setJumpOpen] = useState(false);

  const toggleFavorite = () => void updateScore(score.id, { favorite: !score.favorite });
  const showPanel = layout === 'wide' && panel && mode !== 'scroll';
  const shownPages = mode === 'spread' ? [left, left + 1].filter((n) => n <= total) : [cur];
  const toolbarInBar = annotating && !showPanel;

  function undoAndShow() {
    const p = annot.undoPage;
    annot.undo();
    if (p && !shownPages.includes(p)) {
      if (mode === 'scroll') scrollToPage(p);
      else setPage(p);
    }
  }

  const startAnnotating = () => {
    setAnnotating(true);
    if (layout === 'wide' && mode !== 'scroll') setPanel(true);
  };

  const overlay = (n: number) => (sz: { w: number; h: number; aspect: number }) => (
    <AnnotOverlay
      page={n}
      aspect={sz.aspect}
      w={sz.w}
      h={sz.h}
      items={annPages.get(n) ?? NO_ITEMS}
      visible={visibleFn}
      palette={palette}
      noteNames={settings.noteNames}
      editing={annotating}
      tools={tools}
      scrollMode={mode === 'scroll'}
      onCommit={annot.commit}
    />
  );

  const pageNav = {
    cur,
    total,
    prev: () => (mode === 'scroll' ? scrollToPage(cur - 1) : go(-1)),
    next: () => (mode === 'scroll' ? scrollToPage(cur + 1) : go(1)),
  };

  const [omrOpen, setOmrOpen] = useState(false);
  const [infoSheet, setInfoSheet] = useState(false);
  const info = useInfo(score);
  const chips = (
    <LayerChips
      scoreId={score.id}
      hidden={hidden}
      pages={annPages}
      palette={palette}
      editing={annotating}
      before={!annotating && <PlayableChip score={score} onOpen={() => setOmrOpen(true)} onLook={onLook} />}
    />
  );

  return (
    <div className={`viewer${layout === 'wide' ? ' viewer--wide' : ''}${chrome ? '' : ' viewer--chromeless'}`}>
      <header className="viewer__head" style={mode === 'scroll' ? { minHeight: 48, paddingTop: 'calc(var(--safe-top) + 2px)' } : undefined}>
        <button className="icon-btn" aria-label="返回" onClick={() => closeScore(score.id, navigate)}>
          <IconBack size={22} />
        </button>
        <div className="viewer__title">
          <h1 className="ellipsis">{score.title}</h1>
          <div className="viewer__sub">
            {layout === 'wide' && scoreMeta(score, ['composer', 'tempo']) && <span className="ellipsis">{scoreMeta(score, ['composer', 'tempo'])} ·</span>}
            {total > 1 ? <PageButton text={pageText} onClick={() => setJumpOpen(true)} /> : <span>{pageText}</span>}
            {subRest && <span className="ellipsis">· {subRest}</span>}
          </div>
        </div>
        {(layout === 'wide' || mode === 'scroll') && chips}
        {jumpOpen && (
          <PageJumpSheet
            total={total}
            current={cur}
            onPick={(n) => (mode === 'scroll' ? scrollToPage(n) : setPage(n))}
            onClose={() => setJumpOpen(false)}
          />
        )}
        <HeartButton on={!!score.favorite} onToggle={toggleFavorite} />
        {canSpread && mode !== 'scroll' && (
          <button
            className="icon-btn"
            aria-label={mode === 'spread' ? '改成單頁' : '改成雙頁'}
            onClick={() => setSettings({ spread: mode === 'spread' ? 'single' : 'auto' })}
          >
            {mode === 'spread' ? <IconPage size={21} /> : <IconPages size={21} />}
          </button>
        )}
        {layout === 'wide' && mode !== 'scroll' ? (
          <button className="icon-btn" aria-label={panel ? '收起資訊面板' : '打開資訊面板'} aria-pressed={panel} onClick={() => setPanel(!panel)}>
            <IconSidebar size={21} />
          </button>
        ) : (
          <button className="icon-btn" aria-label="琴譜資訊" onClick={() => setInfoSheet(true)}>
            <IconInfo size={21} />
          </button>
        )}
      </header>

      {layout !== 'wide' && mode !== 'scroll' && <div className="viewer__chips">{chips}</div>}

      <div className="viewer__body">
        <div
          ref={stageRef}
          className={`viewer__stage${mode === 'scroll' ? ' viewer__stage--scroll' : ''}${annotating ? ' viewer__stage--annotating' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={pager.move}
          onPointerUp={onPointerUp}
          onPointerCancel={pager.cancel}
          onScroll={mode === 'scroll' ? onScroll : undefined}
        >
          {error ? (
            <div className="empty">
              <h2>琴譜還沒準備好</h2>
              <p>{error}</p>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn" onClick={retry}>
                  再試一次
                </button>
                <Link to="/settings" className="btn">
                  雲端同步設定
                </Link>
              </div>
            </div>
          ) : !src || !stage.w ? (
            mode === 'scroll' ? (
              <div className="sub" style={{ fontSize: 14 }}>
                {score.source === 'pdf' ? '打開琴譜中…' : ''}
              </div>
            ) : (
              <PaperSkeleton className="vt-paper" w={stage.w} h={stage.h} spread={mode === 'spread'} label={score.source === 'pdf' ? '打開琴譜中…' : undefined} />
            )
          ) : mode === 'scroll' ? (
            Array.from({ length: total }, (_, i) => i + 1).map((n) => (
              <SheetPage key={n} src={src} n={n} boxW={Math.min(stage.w, 1000)} boxH={stage.h} fitWidth active={visible.has(n)} showNumber overlay={overlay(n)} />
            ))
          ) : (
            <PageTrack
              pager={pager}
              render={(n, pos) =>
                mode === 'spread' ? (
                  <>
                    <SheetPage src={src} n={n} boxW={(stage.w - 16) / 2} boxH={stage.h} overlay={overlay(n)} paperClass={pos === 0 ? 'vt-paper' : undefined} />
                    {n + 1 <= total ? <SheetPage src={src} n={n + 1} boxW={(stage.w - 16) / 2} boxH={stage.h} overlay={overlay(n + 1)} /> : <div style={{ width: (stage.w - 16) / 2 }} />}
                  </>
                ) : (
                  <SheetPage src={src} n={n} boxW={stage.w} boxH={stage.h} overlay={overlay(n)} paperClass={pos === 0 ? 'vt-paper' : undefined} />
                )
              }
            />
          )}
        </div>

        {mode === 'scroll' && !annotating && (
          <nav className="rail" aria-label="翻頁">
            <button className="viewer__barbtn" aria-label="上一頁" onClick={() => scrollToPage(cur - 1)} disabled={cur <= 1}>
              <IconBack size={20} />
            </button>
            <span className="pagenum" aria-live="polite">
              <Roll value={cur} text={String(cur)} />/{total}
            </span>
            <button className="viewer__barbtn" aria-label="下一頁" onClick={() => scrollToPage(cur + 1)} disabled={cur >= total}>
              <IconForward size={20} />
            </button>
            <button className="viewer__barbtn" aria-label="標註" onClick={startAnnotating}>
              <IconPen size={20} />
            </button>
            <button className="viewer__barbtn" aria-label="節拍器" aria-pressed={metroOpen} onClick={() => setMetroOpen(!metroOpen)}>
              <IconMetronome size={20} />
            </button>
          </nav>
        )}

        {metroOpen && (
          <MetronomePill
            score={score}
            onClose={() => setMetroOpen(false)}
            style={mode === 'scroll' ? { right: annotating ? 12 : 84 } : undefined}
          />
        )}

        {showPanel && (
          <InfoPanel
            score={score}
            tab={annotating ? 'annot' : practiceTab ? 'practice' : 'info'}
            onTab={(t) => {
              setAnnotating(t === 'annot');
              setPracticeTab(t === 'practice');
            }}
            onEdit={() => setEditing(true)}
            onExport={() => setExporting(true)}
            annotTools={
              <AnnotToolbar
                variant="panel"
                palette={palette}
                canUndo={annot.canUndo}
                canRedo={annot.canRedo}
                onUndo={undoAndShow}
                onRedo={annot.redo}
                onDone={() => setAnnotating(false)}
              />
            }
          />
        )}
      </div>

      {toolbarInBar && (
        <AnnotToolbar
          variant="bar"
          palette={palette}
          canUndo={annot.canUndo}
          canRedo={annot.canRedo}
          onUndo={undoAndShow}
          onRedo={annot.redo}
          onDone={() => setAnnotating(false)}
          page={pageNav}
        />
      )}

      {mode !== 'scroll' && !toolbarInBar && (
        <div className="viewer__bar" style={showPanel ? { marginRight: 312 } : undefined}>
          <button className="viewer__barbtn" aria-label={mode === 'spread' ? '上兩頁' : '上一頁'} onClick={() => go(-1)} disabled={left <= 1}>
            <IconBack size={20} />
            上一頁
          </button>
          <button className="viewer__barbtn" aria-pressed={annotating} onClick={() => (annotating ? setAnnotating(false) : startAnnotating())}>
            <IconPen size={20} />
            標註
          </button>
          <div className="pageinfo">
            <span aria-live="polite">
              <Roll value={cur} text={mode === 'spread' && left + 1 <= total ? `${left}–${left + 1}` : String(cur)} /> / {total}
            </span>
            {total > 1 && (
              <input
                type="range"
                aria-label="跳到頁"
                min={1}
                max={total}
                value={cur}
                onChange={(e) => setPage(Number(e.target.value))}
                style={{ maxWidth: 360 }}
              />
            )}
          </div>
          <button className="viewer__barbtn" aria-pressed={metroOpen} onClick={() => setMetroOpen(!metroOpen)}>
            <IconMetronome size={20} />
            節拍
          </button>
          <button className="viewer__barbtn" aria-label={mode === 'spread' ? '下兩頁' : '下一頁'} onClick={() => go(1)} disabled={left + step > total}>
            <IconForward size={20} />
            下一頁
          </button>
        </div>
      )}

      {infoSheet && (
        <Sheet title="琴譜資訊" onClose={() => setInfoSheet(false)}>
          <div className="info-sheet">
            <InfoBody
              score={score}
              rows={info.rows}
              onEdit={() => (setInfoSheet(false), setEditing(true))}
              onExport={() => (setInfoSheet(false), setExporting(true))}
              download={info.download}
            />
          </div>
        </Sheet>
      )}
      {editing && <EditScoreSheet score={score} onClose={() => setEditing(false)} />}
      {omrOpen && <OmrSheet score={score} onClose={() => setOmrOpen(false)} />}
      {exporting && <ExportSheet score={score} current={shownPages} pages={annPages} hidden={hidden} onClose={() => setExporting(false)} />}
    </div>
  );
}

/** The facts shown in 琴譜資訊 for a PDF / image score, and its download. */
function useInfo(score: Score): { rows: [string, React.ReactNode][]; download: () => void } {
  const cats = useCategories() ?? [];
  const names = cats.filter((c) => score.categoryIds.includes(c.id)).map((c) => c.name);
  const download = async () => {
    try {
      const ref = score.files[0];
      const blob = await getBlob(ref, score.id);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = score.source === 'pdf' ? ref.name || `${score.title}.pdf` : ref.name || `${score.title}-1.jpg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const rows: [string, React.ReactNode][] = [
    ['作曲者', score.composer],
    ['編曲者', score.arranger],
    ['出處', score.origin],
    ['調性', score.key && keyLabel(score.key)],
    ['拍號', score.timeSig],
    ['速度', score.tempo && `♩ = ${score.tempo}`],
    ['難度', score.difficulty ? <Dots n={score.difficulty} /> : null],
    ['狀態', score.status ? <StatusChip status={score.status} /> : null],
    ['分類', names.join('、')],
    ['標籤', score.tags.join('、')],
    ['頁數', `${score.pageCount} 頁`],
  ];
  return { rows, download: () => void download() };
}

export function InfoPanel({
  score,
  tab,
  onTab,
  onEdit,
  onExport,
  annotTools,
}: {
  score: Score;
  tab: 'info' | 'annot' | 'practice';
  onTab: (t: 'info' | 'annot' | 'practice') => void;
  onEdit: () => void;
  onExport: () => void;
  annotTools: React.ReactNode;
}) {
  const { rows, download } = useInfo(score);
  return (
    <aside className="side-panel" aria-label={tab === 'annot' ? '標註' : '琴譜資訊'}>
      <div className="seg" role="tablist" aria-label="側邊面板">
        <button role="tab" aria-selected={tab === 'info'} onClick={() => onTab('info')}>
          資訊
        </button>
        <button role="tab" aria-selected={tab === 'annot'} onClick={() => onTab('annot')}>
          標註
        </button>
        <button role="tab" aria-selected={tab === 'practice'} onClick={() => onTab('practice')}>
          練習
        </button>
      </div>
      {tab === 'annot' ? (
        annotTools
      ) : tab === 'practice' ? (
        <div className="practice-empty">
          <h3 className="serif">跟彈和練習模式</h3>
          <p>エルマ 要知道譜上每個音，才能聽你彈到哪裡、自動翻頁、記下彈錯的地方。先用「樂譜辨識」把這份譜轉成可播放的樂譜，就能用了。</p>
        </div>
      ) : (
        <InfoBody score={score} rows={rows} onEdit={onEdit} onExport={onExport} download={download} />
      )}
    </aside>
  );
}

export function InfoBody({
  score,
  rows,
  onEdit,
  onExport,
  onOriginal,
  download,
  musicMode,
  extra,
}: {
  score: Score;
  rows: [string, React.ReactNode][];
  onEdit: () => void;
  /** Export as PDF or PNG (with annotations). */
  onExport?: () => void;
  /** Playable mode: back to the original pages. */
  onOriginal?: () => void;
  download: () => void;
  musicMode?: boolean;
  extra?: React.ReactNode;
}) {
  return (
    <>
      <div>
        <h2 className="serif" style={{ margin: 0, fontSize: 20 }}>
          {score.title}
        </h2>
        {score.reading && (
          <p className="sub" style={{ margin: '4px 0 0', fontSize: 13 }}>
            {score.reading}
          </p>
        )}
      </div>
      <dl className="info-list">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {score.notes && (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-wrap' }} className="garamond">
          {score.notes}
        </p>
      )}
      {extra}
      <VersionsSection score={score} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto' }}>
        <button className="btn btn--block" onClick={onEdit}>
          <IconEdit size={18} /> 編輯資訊
        </button>
        {onExport && (
          <button className="btn btn--block" onClick={onExport}>
            <IconShare size={18} /> 匯出 PDF／圖片
          </button>
        )}
        {onOriginal && (
          <button className="btn btn--block" onClick={onOriginal}>
            <IconPage size={18} /> 看原譜（PDF／圖片）
          </button>
        )}
        <button className="btn btn--block" onClick={download}>
          <IconDownload size={18} /> {musicMode ? (score.music?.original.role === 'mei' ? '下載 MEI' : '下載 MusicXML') : '下載原始檔'}
        </button>
      </div>
    </>
  );
}
