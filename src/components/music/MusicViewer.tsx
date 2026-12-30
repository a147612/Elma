import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { LayerChips, usePalette, useScoreAnnotations, useVisible } from '../annot/LayerChips';
import { AnnotOverlay } from '../annot/AnnotOverlay';
import { AnnotToolbar } from '../annot/AnnotToolbar';
import { EditScoreSheet } from '../EditScoreSheet';
import { ExportSheet } from '../ExportSheet';
import {
  IconBack,
  IconEdit,
  IconForward,
  IconClose,
  IconInfo,
  IconLoop,
  IconMetronome,
  IconMic,
  IconPage,
  IconPages,
  IconPen,
  IconSidebar,
} from '../Icons';
import { MetronomePill } from '../metronome/MetronomePill';
import { toast } from '../Toast';
import { useLayout } from '../../hooks/useLayout';
import { setSettings, useSettings } from '../../lib/settings';
import { penRecentlyActive, useTools } from '../../lib/annot/tools';
import { db } from '../../lib/db';
import { mergePage, toPage, type MeasureBox } from '../../lib/music/anchor';
import type { EditResult } from '../../lib/music/edit';
import { idOf, MeiDoc, restore } from '../../lib/music/mei';
import { player, position, usePlayer } from '../../lib/music/player';
import { measureAt } from '../../lib/music/schedule';
import { measureOfTime, nearestPass, passTimes, startTime, timeNear } from '../../lib/music/cue';
import { healMeasureCount, readMei, resetMusic, saveMei } from '../../lib/music/store';
import { warmUp } from '../../lib/music/verovio';
import { keyLabel } from '../../lib/music';
import { markOpened, savePageItems, updatePractice, updateProgress, updateScore } from '../../lib/repo';
import { beforeUpdate } from '../../lib/appUpdate';
import { useBusy } from '../../lib/busy';
import type { AnnotItem, Hands, PracticePrefs, Progress, Score } from '../../lib/types';
import { loopTimes } from '../../lib/follow/events';
import type { Follower, FollowUpdate } from '../../lib/follow/follower';
import { CLEAN, requestFlush } from '../../lib/practice/log';
import { metronome } from '../../lib/metronome/engine';
import { clampBpm } from '../../lib/metronome/meter';
import { useMetro } from '../metronome/useMetro';
import { LoopLayer } from './LoopLayer';
import { CueLayer } from './CueLayer';
import { MeasureMenu } from './MeasureMenu';
import { PracticePanel, SLOW_START } from './PracticePanel';
import { useFollow } from './useFollow';
import { useFlow, type FlowKind } from './useFlow';
import { FlowBack, FlowPeekCard } from './FlowParts';
import { nextPage, rollSpread, systemsOf } from '../../lib/follow/flow';
import { EditPanel, type Apply } from './EditPanel';
import { MARKS, MusicPage, PICKABLE } from './MusicPage';
import { useEngraving, type MusicLayout } from './useEngraving';
import { CreateVersionSheet } from '../VersionsSection';
import { Sheet } from '../Sheet';
import { OmrSheet, OmrStatusChip, ViewSwitch } from './Omr';
import { InfoBody, useSessionTracker } from '../../pages/ScoreView';
import { PageButton, PageJumpSheet } from '../viewer/PageJump';
import { musicFrom, scoreMeta } from '../../lib/scoreText';
import { getBlob } from '../../lib/sync/sync';
import { resolveSuggestions, SuggestLayer, SuggestPop, SuggestSummary } from './Suggestions';
import { PageTrack, usePageTurn } from '../viewer/PageTurn';
import { PaperSkeleton } from '../viewer/Skeleton';
import { HeartButton } from '../HeartButton';
import { Roll } from '../Roll';
import { usePopMotion } from '../usePopMotion';
import { closeScore } from '../../lib/openScore';
import { reduced } from '../../lib/motion';
import { useSongTheory } from '../../hooks/useTheory';
import { circled, fifthsAfter, rangeText } from '../../lib/music/theory';
import { theoryMarks } from '../../lib/music/theoryView';
import { chordGroup, fingerMarks, type FingerMarks } from '../../lib/music/fingerView';
import { shownName } from '../../lib/music/view';
import { blockCoach, stepCoach, type CoachReq } from '../../lib/theory';
import { markStep } from '../../lib/repo';
import { noteDone } from '../../lib/practice/log';
import { TheoryLayer } from '../theory/TheoryLayer';
import { AnalysisView } from '../theory/AnalysisView';
import { BlockSheet } from '../theory/BlockSheet';
import { Coach } from '../theory/Coach';
import { SectionMap } from '../theory/Parts';

const NO_ITEMS: AnnotItem[] = [];
const NO_PAGES = new Map<number, AnnotItem[]>();

type Mode = 'single' | 'spread' | 'lines' | 'scroll';
type PanelTab = 'info' | 'annot' | 'edit' | 'practice' | 'look';

/** 在譜上看 from 看懂: go to a measure, with a 積木 picked (or none). */
export type ShowReq = { key: number; bar: number; concept: string | null };

const NO_PREFS: PracticePrefs = {};
/** A rect just behind a measure's notes, sized to the measure. */
function washRect(g: SVGGraphicsElement, cls: string): SVGRectElement | null {
  if (typeof g.getBBox !== 'function') return null;
  const box = g.getBBox();
  if (!box.width || !box.height) return null;
  const pad = 60; // engraving units: about half a staff space
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('class', cls);
  r.setAttribute('x', String(box.x - pad / 2));
  r.setAttribute('y', String(box.y - pad));
  r.setAttribute('width', String(box.width + pad));
  r.setAttribute('height', String(box.height + pad * 2));
  r.setAttribute('rx', '90');
  g.insertBefore(r, g.firstChild);
  return r;
}

/** A faint wash behind the measure being played or followed, so the eye finds its place again.
 * Moving on, the old one fades out (0.28 s) and leads the eye forward. */
function markMeasure(id: string | null, trail = true) {
  const old = document.querySelector('rect.measure-now');
  const g = id ? (document.getElementById(id) as unknown as SVGGraphicsElement | null) : null;
  if (old && old.parentNode === g) return;
  if (old) {
    if (trail && g && !reduced()) {
      old.setAttribute('class', 'measure-was');
      old.addEventListener('animationend', () => old.remove(), { once: true });
      setTimeout(() => old.remove(), 600);
    } else old.remove();
  }
  if (!g) return;
  washRect(g, 'measure-now');
}

/** Holding a measure: its wash comes up over half a second, then the bubble opens. */
function chargeMeasure(id: string | null) {
  document.querySelectorAll('rect.measure-charge').forEach((r) => r.remove());
  const g = id ? (document.getElementById(id) as unknown as SVGGraphicsElement | null) : null;
  if (g) washRect(g, 'measure-charge');
}

const HINT_KEY = 'elma.hint.cue';
/** Once: tell how to start somewhere else than the top of the page. */
function cueHint(seen = false) {
  try {
    if (localStorage.getItem(HINT_KEY)) return;
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    return;
  }
  if (seen) return;
  const mouse = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
  toast(mouse ? '小提示：在小節上按右鍵，可以從那一小節開始播。' : '小提示：長按任一小節，可以從那一小節開始播。');
}

/** The first measure drawn on an engraved page. */
const FIRST_MEASURE = /<g\s+id="([^"]+)"\s+class="measure\b/;
/** After the last note of the piece: let it ring out before going back to measure 1. */
const END_PAUSE_MS = 700;

const MAJOR_PC = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_PC = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

/** Key name after moving `semi` semitones, e.g. E♭ + 2 → F. */
export function transposedKey(score: Score, semi: number): string {
  const k = score.key;
  if (!k) return semi ? (semi > 0 ? `+${semi}` : `${semi}`) : '原調';
  const majorPc = (((k.fifths * 7) % 12) + 12) % 12;
  const pc = (((k.mode === 'minor' ? majorPc + 9 : majorPc) + semi) % 12 + 12) % 12;
  return k.mode === 'minor' ? `${MINOR_PC[pc]}m` : MAJOR_PC[pc];
}

const MARK_INFO: Record<string, [string, string]> = {
  repeat: ['反覆記號與 1.、2. 結尾', '播放照實際順序走：反覆的段落彈兩次，第二次跳過 1. 接 2.，翻頁也跟著走。'],
  dynam: ['力度', '播放的音量會跟著變：pp 很小聲、p 小聲、mf 中等、f 大聲、ff 很大聲。'],
  hairpin: ['漸強 ＜、漸弱 ＞', '播放時音量會在這一段慢慢變大或變小，一直到下一個力度記號。'],
  rit: ['漸慢 rit.', '播放在這一段慢慢放慢到約原速的八成，遇到 a tempo 再回到原速。'],
  atempo: ['回原速 a tempo', '播放回到原本的速度。'],
  tempo: ['速度記號', '播放照這個速度。下方「速度」可以整首調快或調慢。'],
  dir: ['文字記號', '只是給彈的人看的說明，播放不受影響。'],
  fermata: ['延長記號', '播放時這個音（和同時響的音）拉長約兩倍。'],
  pedal: ['踏板 Ped. 與放開 ✱', '播放時從 Ped. 開始延音，到 ✱ 放開。'],
  jump: ['跳記號（Segno、D.S.、D.C.、Coda、Fine）', '播放照記號跳：D.S. 回到 Segno，D.C. 回到開頭；跳回去之後遇到 To Coda 會跳到 Coda，遇到 Fine 就結束。跳回去的那一次不再反覆，結尾直接走最後一個。'],
  lyrics: ['歌詞', '上方「歌詞」可以開關。辨識出的日文歌詞常常要手動修正：編輯音符 › 歌詞。'],
  name: ['音名', '照目前的調（含移調）自動標出。上方「音名」可以換成 Do Re、C D E 或關閉。'],
};

function markKind(el: Element): string | null {
  const c = el.classList;
  const text = el.textContent ?? '';
  if (c.contains('dynam')) return 'dynam';
  if (c.contains('hairpin')) return 'hairpin';
  if (c.contains('fermata')) return 'fermata';
  if (c.contains('pedal')) return 'pedal';
  if (c.contains('ending')) return 'repeat';
  if (c.contains('repeatMark')) return 'jump';
  if (c.contains('dir') && /^\s*(to\s*coda|d\.?\s*[sc]\.?(\s|$|al)|dal\s*segno|da\s*capo|fine\s*$|coda\s*$)/i.test(text.replace(/\u200b/g, ''))) return 'jump';
  if (c.contains('verse')) return c.contains('elma-name') ? 'name' : 'lyrics';
  if (c.contains('dir') || c.contains('tempo')) {
    if (/rit|rall|allarg/i.test(text)) return 'rit';
    if (/a\s*tempo|tempo\s*(i|primo)/i.test(text)) return 'atempo';
    return c.contains('tempo') ? 'tempo' : 'dir';
  }
  return null;
}

/** Where each view of a score was while it stays open (switching 樂譜｜原譜); not kept after leaving. */
export type ViewPlace = { page?: number; measure?: string | null };

export function MusicViewer({
  score,
  progress,
  place,
  onOriginal,
  look,
  onLook,
  coach = null,
  onCoach,
  show,
  startBlock,
}: {
  score: Score;
  progress: Progress | undefined;
  place?: ViewPlace;
  onOriginal?: () => void;
  /** 看懂 is open (wide: the side panel's tab). */
  look?: boolean;
  onLook?: (on: boolean) => void;
  /** A practice step set up on the score (練這一步), kept by the page around the views. */
  coach?: CoachReq | null;
  onCoach?: (c: CoachReq | null) => void;
  show?: ShowReq | null;
  /** Open with this 積木's sheet (from the 樂理本's 看這首的說明). */
  startBlock?: string | null;
}) {
  const navigate = useNavigate();
  const { layout, landscape, w: winW } = useLayout();
  const settings = useSettings();
  const pl = usePlayer();
  const tools = useTools();
  const palette = usePalette();

  const transpose = progress?.transpose ?? 0;
  const hands: Hands = progress?.hands ?? 'both';
  const lyrics = progress?.lyrics ?? true;
  const speed = progress?.speed ?? 100;

  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState(layout === 'wide');
  const [tab, setTab] = useState<PanelTab>(look && layout === 'wide' ? 'look' : 'info');
  const [annotating, setAnnotating] = useState(false);
  const [editing, setEditing] = useState(false);
  useBusy('annotate', annotating);
  useBusy('edit', editing);
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoSheet, setInfoSheet] = useState(false);
  const [omrOpen, setOmrOpen] = useState(false);
  const [metroOpen, setMetroOpen] = useState(false);
  const [pop, setPop] = useState<null | 'tempo' | 'transpose' | 'pen'>(null);
  /** The button a popover opened from: it grows out of it, and shrinks back into it. */
  const popFrom = useRef<DOMRect | null>(null);
  const openPop = (k: 'tempo' | 'transpose' | 'pen', e: React.MouseEvent) => {
    popFrom.current = e.currentTarget.getBoundingClientRect();
    setPop(pop === k ? null : k);
  };
  const [mark, setMark] = useState<{ kind: string; x: number; y: number } | null>(null);
  const [bigLine, setBigLine] = useState(false);
  const [simplifying, setSimplifying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [cueMenu, setCueMenu] = useState<{ id: string; num: number; x: number; y: number; pass: number } | null>(null);
  const prefs = progress?.practice ?? NO_PREFS;

  useEffect(() => {
    warmUp();
    void markOpened(score.id);
    player.setPct(speed / 100);
    return () => {
      if (player.state.scoreId === score.id) player.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [score.id]);

  // ---- the score document (and edits) ----
  const [doc, setDoc] = useState<MeiDoc | null>(null);
  const [rev, setRev] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ownFiles = useRef(new Set<string>());
  const fileId = score.music?.file.id;
  useEffect(() => {
    if (!fileId || ownFiles.current.has(fileId)) return;
    let alive = true;
    readMei(score)
      .then((t) => {
        if (!alive) return;
        const d = new MeiDoc(t);
        setDoc(d);
        void healMeasureCount(score.id, fileId, d.measures().length);
        setRev((r) => r + 1);
        undoStack.current = [];
        redoStack.current = [];
      })
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  const undoStack = useRef<EditResult[]>([]);
  const redoStack = useRef<EditResult[]>([]);
  const pendingFixes = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (!doc || pendingFixes.current === 0) return;
    const n = pendingFixes.current;
    pendingFixes.current = 0;
    const id = await saveMei(score.id, doc.toString(), n);
    if (id) ownFiles.current.add(id);
  }, [doc, score.id]);
  const dirty = useRef(false);
  const scheduleSave = () => {
    dirty.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush(), 1200);
  };
  useEffect(() => () => void flush(), [flush]);
  // 現在更新: note edits still waiting for their save go in first.
  useEffect(() => beforeUpdate(flush), [flush]);

  const apply: Apply = (_label, fn) => {
    if (!doc) return;
    try {
      const r = fn(doc);
      undoStack.current.push(r);
      redoStack.current = [];
      pendingFixes.current += 1;
      setRev((x) => x + 1);
      if (r.select !== undefined) setSelected(r.select ?? null);
      scheduleSave();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const undoEdit = () => {
    const r = undoStack.current.pop();
    if (!r || !doc) return;
    restore(doc, r.before);
    redoStack.current.push(r);
    pendingFixes.current -= 1;
    setRev((x) => x + 1);
    scheduleSave();
    toast(`已復原：${r.label}`);
  };
  const redoEdit = () => {
    const r = redoStack.current.pop();
    if (!r || !doc) return;
    restore(doc, r.after);
    undoStack.current.push(r);
    pendingFixes.current += 1;
    setRev((x) => x + 1);
    scheduleSave();
  };

  // ---- layout ----
  const phoneLandscape = layout === 'phone' && landscape;
  const stageRef = useRef<HTMLDivElement>(null);
  /** The stage's content box; `vh` is how tall it shows (line by line, the padding under the last line is not room). */
  const [stage, setStage] = useState({ w: 0, h: 0, vh: 0 });
  const canSpread = landscape && winW >= 900 && !editing;
  const mode: Mode = phoneLandscape ? 'lines' : editing && layout === 'phone' ? 'scroll' : canSpread && settings.spread === 'auto' ? 'spread' : 'single';
  const showPanel = layout === 'wide' && panel && mode !== 'lines';

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const vh = el.clientHeight - parseFloat(cs.paddingTop);
      setStage((s) => (Math.abs(s.w - w) > 2 || Math.abs(s.h - h) > 2 || Math.abs(s.vh - vh) > 2 ? { w, h, vh } : s));
    };
    // Now, not on the next frame: engraving can start, and the page opening out of
    // its thumbnail has a size to land on.
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, showPanel]);

  const musicLayout: MusicLayout | null = !stage.w
    ? null
    : mode === 'lines'
      ? { kind: 'lines', w: Math.min(stage.w, 1100), perLine: bigLine ? 3 : 4, big: bigLine }
      : mode === 'scroll'
        ? { kind: 'pages', w: stage.w, h: 60000 }
        : mode === 'spread'
          ? { kind: 'pages', w: (stage.w - 16) / 2, h: stage.h }
          : { kind: 'pages', w: Math.min(stage.w, stage.h * 0.9), h: stage.h };
  // The staff size follows the page width: a narrow page (a phone, or one half
  // of a two-page spread) gets smaller notes, so a line still holds a few measures.
  const staffPx = mode === 'lines' ? (bigLine ? 10.5 : 7) : musicLayout ? Math.round(Math.min(9.4, Math.max(6.4, 5.2 + musicLayout.w / 260)) * 10) / 10 : 6.6;

  // ---- 看懂這首: the 樂理 layer ----
  const theory = useSongTheory(score);
  const analysis = theory?.analysis ?? null;
  /** The 積木 picked (marked on the score, the others step back). */
  const [sel, setSel] = useState<string | null>(startBlock ?? null);
  const [blockSheet, setBlockSheet] = useState<string | null>(startBlock ?? null);
  /** The measure a 積木 was tapped in on the score: its sheet shows that spot first. */
  const [tapped, setTapped] = useState<{ id: string; bar: number } | null>(null);
  const lookTab = showPanel && tab === 'look';
  const theoryOn = !!analysis && !editing && !annotating && (!!progress?.theory || !!coach || !!sel);
  const marks = useMemo(() => (theoryOn && analysis ? theoryMarks(analysis) : null), [theoryOn, analysis]);
  const flats = fifthsAfter(score.key?.fifths ?? 0, transpose) < 0;

  // ---- annotations, anchored to measures ----
  const annPages = useScoreAnnotations(score.id);
  const annAll = annPages?.get(0) ?? NO_ITEMS;
  const hidden = progress?.hiddenLayers ?? [];
  // Fingering on notes takes room on the page; hiding its layer gives the room
  // back. While marking or editing the page keeps still: what changed is laid
  // out when that ends.
  const fingersNow = useMemo(() => fingerMarks(annAll, progress?.hiddenLayers ?? []), [annAll, progress?.hiddenLayers]);
  const fingersKept = useRef<FingerMarks | null>(fingersNow);
  if (!annotating && !editing && fingersKept.current?.key !== fingersNow?.key) fingersKept.current = fingersNow;
  const fingers = fingersKept.current;

  const eng = useEngraving({
    scoreId: score.id,
    doc,
    rev,
    transpose: editing ? 0 : transpose,
    names: settings.noteNames,
    lyrics,
    showHidden: editing,
    hands,
    layout: musicLayout,
    staffPx,
    theory: marks,
    fingers,
  });
  const total = Math.max(1, eng.pages);

  // ---- 跟彈 and 練習 ----
  const measureNums = useMemo(() => {
    const m = new Map<string, number>();
    doc?.measures().forEach((el, i) => m.set(idOf(el), i + 1));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, rev]);
  const numberOf = useCallback((id: string) => measureNums.get(id) ?? 0, [measureNums]);
  const loop = prefs.a != null && prefs.b != null ? { from: Math.min(prefs.a, prefs.b), to: Math.max(prefs.a, prefs.b) } : null;
  const loopKey = loop ? `${loop.from}-${loop.to}` : '';
  const stableLoop = useMemo(() => loop, [loopKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const metro = useMetro('score', score);
  const onFollow = useRef<(u: FollowUpdate, f: Follower) => void>(() => {});
  const follow = useFollow({
    scoreId: score.id,
    schedule: eng.fullSchedule,
    staves: eng.facts?.staves ?? 2,
    numberOf,
    loop: stableLoop,
    listen: prefs.listen ?? 'both',
    pct: prefs.slow ? (prefs.pct ?? SLOW_START) : null,
    onUpdate: (u, f) => onFollow.current(u, f),
  });
  const following = follow.info.status === 'on';
  /** 跟彈 is on (or asking for the microphone): the score moves with the player. */
  const followOn = follow.info.status === 'on' || follow.info.status === 'starting';
  // One page at a time while following: no page turns, the pages are one strip that flows up.
  const strip = mode === 'single' && followOn && !editing;
  const spreadFollow = mode === 'spread' && followOn;

  // ---- page ----
  const [page, setPage] = useState(1);
  const left = mode === 'spread' ? page - ((page - 1) % 2) : page;
  useSessionTracker(score.id, page);
  /** Two pages while following: the one played stays, the other side already shows what comes next. */
  const [roll, setRoll] = useState<[number, number] | null>(null);
  const rollNow = spreadFollow ? roll : null;
  const pair: [number, number] = rollNow ?? [left, left + 1];
  const shown = mode === 'spread' ? pair.filter((n) => n <= total) : mode === 'single' ? [page] : [];
  const step = mode === 'spread' ? 2 : 1;
  /** A turn 跟彈 asked for (not the reader's). */
  const autoTurn = useRef<number | null>(null);
  /** Two pages while following: the page being played, and the line on it (`page:line`). */
  const [played, setPlayed] = useState<{ page: number; line: string } | null>(null);
  const playedRef = useRef(played);
  playedRef.current = played;
  /**
   * The reader turned the pages while following on two pages: the line played then. They are left
   * alone while the page played is shown, and until a new line starts when it is not.
   */
  const [spreadHold, setSpreadHold] = useState<string | null>(null);
  const spreadHoldRef = useRef(spreadHold);
  spreadHoldRef.current = spreadHold;
  // Turning pages: the page follows the finger; taps, keys, pedals and playback slide it.
  const pager = usePageTurn({
    base: left,
    total,
    step,
    onTurn: (n) => {
      if (autoTurn.current === n) autoTurn.current = null;
      else if (spreadFollow) {
        setSpreadHold(playedRef.current?.line ?? '');
        setRoll(null);
      }
      setPage(n);
    },
    enabled: (mode === 'single' && !strip) || mode === 'spread',
    draggable: !editing,
    blocked: () => annotating && penRecentlyActive(),
  });
  useEffect(() => {
    if (spreadFollow) return;
    setRoll(null);
    setSpreadHold(null);
    setPlayed(null);
    autoTurn.current = null;
  }, [spreadFollow]);
  /** Back or forward a page: in the strip, a page's height (by hand, so エルマ lets it be). */
  const go = (delta: 1 | -1) => {
    if (!strip) return pager.turn(delta);
    const el = stageRef.current;
    if (!el) return;
    flow.byHand();
    el.scrollBy({ top: delta * Math.max(120, el.clientHeight - 80), behavior: reduced() ? 'auto' : 'smooth' });
  };
  useEffect(() => {
    if (page > total && eng.status === 'ready') setPage(total);
  }, [page, total, eng.status]);

  /** Where we are, as a measure, for the layout it was read in. */
  const anchor = useRef<string | null>(null);
  /** The layout the anchor was last shown in, and on which page (-1: reading line by line). */
  const settled = useRef<{ key: string; mode: string; page: number; line?: number; moving?: boolean } | null>(null);
  const relayouts = useRef(0);
  // Pages to draw.
  const [visibleLines, setVisibleLines] = useState<Set<number>>(new Set([1, 2, 3]));
  const flowKind: FlowKind = strip ? 'strip' : mode === 'lines' && followOn ? 'lines' : null;
  const flow = useFlow({
    stageRef,
    kind: flowKind,
    center: bigLine,
    onPage: setPage,
    // A far jump's line, or a line heard before it was drawn.
    need: (m) =>
      void eng.pageOfMeasure(m).then((n) => {
        if (n > 0) setVisibleLines((v) => (v.has(n) && v.has(n + 1) ? v : new Set([...v, n - 1, n, n + 1])));
      }),
  });
  useEffect(() => {
    if (eng.status !== 'ready') return;
    if (strip) eng.ensure([page - 1, page, page + 1, page + 2, ...visibleLines]);
    else if (mode === 'lines' || mode === 'scroll') eng.ensure([...visibleLines]);
    // The pages on either side slide in with the finger: have them ready.
    else eng.ensure([...shown, ...shown.map((n) => n + step), ...shown.map((n) => n - step), ...pager.slots.flatMap((sl) => [sl.n, sl.n + 1])]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eng.status, eng.layoutKey, eng.pages, page, mode, strip, visibleLines, eng.ensure, pager.slots]);

  const onScroll = () => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const next = new Set<number>();
    let top: HTMLElement | null = null;
    el.querySelectorAll<HTMLElement>('[data-page]').forEach((p) => {
      const b = p.getBoundingClientRect();
      if (!top && b.bottom > r.top + 40) top = p;
      if (b.bottom > r.top - r.height && b.top < r.bottom + r.height) next.add(Number(p.dataset.page));
    });
    setVisibleLines((v) => (next.size && [...next].some((n) => !v.has(n)) ? new Set([...v, ...next]) : v));
    // The line being read is where to come back to when the phone is turned upright again.
    const line = top as HTMLElement | null;
    const at = settled.current;
    if (!line || !at || at.page !== -1 || at.key !== eng.layoutKey || eng.status !== 'ready') return;
    // Still on screen (the last lines cannot scroll up to the top): keep it.
    const held = anchor.current ? el.querySelector(`[id="${anchor.current}"]`)?.closest('[data-page]')?.getBoundingClientRect() : null;
    if (held && held.bottom > r.top + 40 && held.top < r.bottom - 40) return;
    const first = line.querySelector('g.measure')?.id;
    if (first) anchor.current = first;
    else at.line = Number(line.dataset.page); // not engraved yet: read once it arrives (below)
  };
  useEffect(() => {
    if (mode === 'lines' || mode === 'scroll') onScroll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, eng.pages, eng.layoutKey]);

  // Back from the original pages of this score: the measure it was on before switching.
  const returnTo = useRef(place?.measure ?? null);
  useEffect(() => {
    const id = returnTo.current;
    if (!id || eng.status !== 'ready' || !doc) return;
    returnTo.current = null;
    void eng.pageOfMeasure(id).then((n) => n > 1 && reveal(n));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eng.status, doc]);
  useEffect(
    () => () => {
      if (place && anchor.current) place.measure = anchor.current;
    },
    [place],
  );

  /** Show page (or line) `n`. In the 跟彈 strip, `hand`: the reader asked for it, so エルマ lets it be. */
  function reveal(n: number, smooth = false, hand = true) {
    if (strip) {
      setVisibleLines((v) => (v.has(n) ? v : new Set([...v, n - 1, n, n + 1])));
      requestAnimationFrame(() => {
        const el = stageRef.current?.querySelector(`[data-page="${n}"]`);
        if (el) flow.showPage(el, smooth, hand);
      });
      if (hand) setPage(n);
    } else if (mode === 'lines' || mode === 'scroll') {
      setVisibleLines((v) => new Set([...v, n - 1, n, n + 1, n + 2]));
      requestAnimationFrame(() =>
        stageRef.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: mode === 'lines' && !bigLine ? 'start' : 'center' }),
      );
    } else setPage(n);
  }

  // Keep the place when the pages are laid out again (rotating, opening the annotation bar,
  // changing note names): stay on the measure, not on the page number. The anchor only moves
  // when the reader turns the page or scrolls, so going there and back lands where it started.
  useEffect(() => {
    const was = settled.current;
    if (!was || !anchor.current || eng.status !== 'ready' || was.key === eng.layoutKey) return;
    const key = eng.layoutKey;
    const run = ++relayouts.current;
    const lines = mode === 'lines' || mode === 'scroll';
    void eng.pageOfMeasure(anchor.current).then((n) => {
      if (run !== relayouts.current) return;
      if (n < 1) {
        settled.current = null; // that measure is gone: start again from what is shown
        return;
      }
      settled.current = { key, mode, page: lines ? -1 : mode === 'spread' ? n - ((n - 1) % 2) : n, moving: !lines };
      if (!lines || n > 1) reveal(n, false, false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eng.layoutKey, eng.status]);
  useEffect(() => {
    if (eng.status !== 'ready') return;
    const lines = mode === 'lines' || mode === 'scroll';
    const at = settled.current;
    if (!at) {
      if (lines) settled.current = { key: eng.layoutKey, mode, page: -1 };
      else if (eng.fresh(left)) {
        const id = FIRST_MEASURE.exec(eng.svg(left) ?? '')?.[1];
        if (id) {
          anchor.current = id;
          settled.current = { key: eng.layoutKey, mode, page: left };
        }
      }
      return;
    }
    // Being laid out again (one page ↔ two pages ↔ lines changes first): the effect above moves us.
    if (at.key !== eng.layoutKey || at.mode !== mode) return;
    if (at.page === -1) {
      if (lines && at.line && eng.fresh(at.line)) {
        const id = FIRST_MEASURE.exec(eng.svg(at.line) ?? '')?.[1];
        if (id) anchor.current = id;
        at.line = undefined;
      }
      return;
    }
    if (lines) return;
    if (at.moving) {
      // Until the page we moved to is the one shown, a different page is not the reader turning it.
      if (at.page === left) at.moving = false;
      return;
    }
    if (at.page === left || !eng.fresh(left)) return;
    const id = FIRST_MEASURE.exec(eng.svg(left) ?? '')?.[1]; // the reader turned the page
    if (id) {
      anchor.current = id;
      at.page = left;
    }
  });

  // ---- playback: highlight what sounds and follow it ----
  const playing = pl.status === 'playing' && pl.scoreId === score.id;
  const followRef = useRef<string | null>(null);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let lit: Element[] = [];
    let lastM = -1;
    const loop = () => {
      const s = player.schedule;
      if (s) {
        const t = position();
        const notes = s.notes;
        let lo = 0;
        let hi = notes.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (notes[mid].on <= t) lo = mid + 1;
          else hi = mid;
        }
        const now = new Set<string>();
        for (let i = lo - 1; i >= 0 && notes[i].on > t - 12; i--) if (notes[i].up > t) now.add(notes[i].base);
        const keep: Element[] = [];
        for (const el of lit) {
          if (now.has(el.id)) {
            keep.push(el);
            now.delete(el.id);
          } else el.classList.remove('is-playing');
        }
        for (const id of now) {
          const el = document.getElementById(id);
          if (el) {
            el.classList.add('is-playing');
            keep.push(el);
          }
        }
        lit = keep;
        const mi = measureAt(s, t);
        markMeasure(mi >= 0 ? s.measures[mi].base : null); // every frame: the page may have been redrawn
        if (mi !== lastM && mi >= 0) {
          lastM = mi;
          const base = s.measures[mi].base;
          followRef.current = base;
          void eng.pageOfMeasure(base).then((n) => {
            if (n <= 0 || followRef.current !== base) return;
            if (strip) flow.heard(base);
            else if (mode === 'lines' || mode === 'scroll') {
              const el = stageRef.current?.querySelector(`[data-page="${n}"]`);
              stageRef.current?.querySelectorAll('.music-page.is-current').forEach((x) => x !== el && x.classList.remove('is-current'));
              el?.classList.add('is-current');
              reveal(n, true);
            } else pager.turnTo(n);
          });
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lit.forEach((el) => el.classList.remove('is-playing'));
      markMeasure(null);
      stageRef.current?.querySelectorAll('.music-page.is-current').forEach((x) => x.classList.remove('is-current'));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, mode, strip, eng.layoutKey]);

  // ---- 跟彈: move the score with the player ----
  const turnTarget = useRef<string | null>(null);
  onFollow.current = (u, f) => {
    if (u.round) {
      const r = u.round;
      let msg = `第 ${r.n} 輪${r.complete ? '' : '（重來）'} · 正確 ${Math.round(r.accuracy * 100)}%`;
      if (r.complete && prefs.slow && r.accuracy >= CLEAN) {
        const cur = prefs.pct ?? SLOW_START;
        if (cur < 100) {
          const next = Math.min(100, cur + 5);
          void updatePractice(score.id, { pct: next });
          if (metro.active) metro.setPct(next);
          msg += ` · 速度 ${next}%`;
        } else msg += ' · 原速彈對了！';
      }
      toast(msg);
    }
    if (u.pos < 0 || !u.heard) return;
    const e = f.events[u.pos];
    const target = e.m;
    turnTarget.current = target;
    // The strip (one page) and one line at a time: a line at a time, as it is played.
    if (flowKind) {
      flow.heard(target, { steps: f.events, pos: u.pos, wrap: !!loop, numberOf });
      return;
    }
    void (async () => {
      const n = await eng.pageOfMeasure(target);
      if (n <= 0 || turnTarget.current !== target) return;
      if (mode !== 'spread') {
        pager.turnTo(n);
        return;
      }
      // Two pages: the page played never moves; from its second line on, the other side shows what comes next.
      const line = systemsOf(eng.svg(n) ?? '').findIndex((ms) => ms.includes(target));
      const key = `${n}:${line}`;
      if (playedRef.current?.line !== key) setPlayed({ page: n, line: key });
      const onShow = pairRef.current.includes(n);
      const held = spreadHoldRef.current;
      if (held !== null) {
        // Turned by hand: not while the page played is there, nor before a new line starts.
        if (onShow || held === key) return;
        setSpreadHold(null);
      }
      if (!onShow) {
        setRoll(null);
        autoTurn.current = n;
        pager.turnTo(n);
        return;
      }
      if (pageRef.current !== n) setPage(n);
      if (line < 1) return;
      const nx = await nextPage(f.events, u.pos, n, eng.pageOfMeasure, !!loop);
      if (turnTarget.current !== target) return;
      const r = rollSpread(pairRef.current, n, line, nx, total);
      if (r) setRoll(r);
    })();
  };
  const pairRef = useRef(pair);
  pairRef.current = pair;
  const pageRef = useRef(page);
  pageRef.current = page;

  // The strip appears with the page that was on screen exactly where it was: nothing moves
  // when 跟彈 starts; the pages after it wait below. Stopping turns pages again, on the page played.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!strip || !el) return;
    const p = el.querySelector<HTMLElement>(`[data-page="${pageRef.current}"]`);
    if (p) el.scrollTop = Math.max(0, p.offsetTop - (el.clientHeight - p.offsetHeight) / 2);
  }, [strip]);
  // Two pages while following: the page that changes comes in softly; the other one does not move.
  const lastPair = useRef<number[]>([]);
  useLayoutEffect(() => {
    const was = lastPair.current;
    lastPair.current = rollNow ?? [];
    if (!rollNow || !was.length || reduced()) return;
    for (const k of rollNow) {
      if (was.includes(k)) continue;
      stageRef.current?.querySelector(`.turn__slot--cur [data-page="${k}"]`)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'ease-out' });
    }
  }, [rollNow?.[0], rollNow?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the follower is: the notes just heard light up.
  useEffect(() => {
    if (!following) return;
    const f = follow.follower();
    const e = f && f.pos >= 0 ? f.events[f.pos] : null;
    if (!e) return;
    const els = e.notes.map((id) => document.getElementById(id)).filter((x): x is HTMLElement => !!x);
    els.forEach((el) => el.classList.add('is-heard'));
    markMeasure(e.m);
    return () => els.forEach((el) => el.classList.remove('is-heard'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, follow.info.pos, follow.info.tick, eng.layoutKey, page]);
  useEffect(() => {
    if (following) return;
    if (!playing) markMeasure(null);
    stageRef.current?.querySelectorAll('.music-page.is-current').forEach((x) => x.classList.remove('is-current'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following]);

  /** First measure on screen, as a measure number. */
  const firstShownNum = () => {
    const id = firstMeasureShown();
    return id ? numberOf(id) || null : null;
  };

  const toggleFollow = () => {
    if (following || follow.info.status === 'starting') {
      follow.stop();
      return;
    }
    if (editing) stopEditing();
    void follow.start(loop ? null : firstShownNum()).then(() => {
      /* errors show in the chip */
    });
  };

  const openPractice = () => {
    if (layout === 'wide' && mode !== 'lines') {
      if (editing) stopEditing();
      setAnnotating(false);
      setPanel(true);
      setTab('practice');
    } else setPracticeOpen(true);
  };

  const openLook = () => {
    if (editing) stopEditing();
    setAnnotating(false);
    setPanel(true);
    setTab('look');
  };

  const setLoop = (a: number | null, b: number | null) => {
    void updatePractice(score.id, { a, b });
    if (a !== null) jumpToMeasure(a);
  };

  const startPractice = () => {
    setPracticeOpen(false);
    if (player.state.status === 'playing') player.pause();
    if (prefs.slow) {
      const pct = prefs.pct ?? SLOW_START;
      if (!metro.active) {
        metronome.start({ ...metro.cfg, bpm: clampBpm((metro.tempo * pct) / 100) }, { kind: 'score', scoreId: score.id, title: score.title });
        setMetroOpen(true);
      }
      metro.setPct(pct);
    }
    const startNum = loop ? loop.from : (firstShownNum() ?? 1);
    jumpToMeasure(startNum);
    if (following) follow.moveToMeasure(startNum);
    else void follow.start(loop ? null : startNum);
  };

  const finishPractice = () => {
    follow.stop();
    if (metro.active) metronome.stop();
    setPracticeOpen(false);
    requestFlush(score.id);
    toast('已寫進日記');
  };

  /** Start time of a measure: the time through it nearest to where playback is (the first, before anything played). */
  const timeOfMeasure = (base: string): number | null => timeNear(eng.schedule, base, player.state.scoreId === score.id ? position() : null);

  const firstMeasureShown = (): string | null => {
    if (mode === 'lines' || mode === 'scroll' || strip) {
      const el = stageRef.current;
      if (!el) return null;
      const top = el.getBoundingClientRect().top;
      let best: string | null = null;
      el.querySelectorAll<SVGGElement>('g.measure').forEach((g) => {
        if (best) return;
        if (g.getBoundingClientRect().bottom > top + 10) best = g.id;
      });
      return best;
    }
    const svg = eng.svg(left);
    return (svg && /<g\s+id="([^"]+)"\s+class="measure\b/.exec(svg)?.[1]) || null;
  };

  /** Is this measure on screen now (on a page shown, or scrolled into view)? */
  const onScreen = (base: string): boolean => {
    const stage = stageRef.current;
    const el = stage?.querySelector(`[id="${CSS.escape(base)}"]`);
    if (!stage || !el) return false;
    const r = el.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    return r.bottom > s.top + 8 && r.top < s.bottom - 8 && r.right > s.left && r.left < s.right;
  };

  const loopNow = () => (loop && eng.schedule ? loopTimes(eng.schedule, numberOf, loop.from, loop.to) : null);

  // Played through to the end: once the last chord has rung out and the measure wash has
  // faded, go back to the first measure, where ▶ starts next. Not if the reader has turned
  // the page (or scrolled, rotated, pressed ▶, held a measure) in the meantime.
  const ended = useRef<{ mode: string; left: number; top: number } | null>(null);
  const endTimer = useRef(0);
  const playedThrough = useRef(() => {});
  playedThrough.current = () => {
    ended.current = { mode: strip ? 'strip' : mode, left, top: stageRef.current?.scrollTop ?? 0 };
    clearTimeout(endTimer.current);
    endTimer.current = window.setTimeout(() => backToStart.current(), END_PAUSE_MS);
  };
  const backToStart = useRef(() => {});
  backToStart.current = () => {
    const was = ended.current;
    ended.current = null;
    if (!was || was.mode !== (strip ? 'strip' : mode) || player.state.status !== 'idle') return;
    if (mode === 'lines' || mode === 'scroll' || strip) {
      const el = stageRef.current;
      if (el && Math.abs(el.scrollTop - was.top) < 4) el.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
    } else if (left === was.left) pager.turnTo(1);
  };
  useEffect(() => () => clearTimeout(endTimer.current), []);

  /** Play from `t`; inside the A–B stretch it goes on round and round, otherwise to the end and back to measure 1. */
  const playFrom = (t: number) => {
    const lt = loopNow();
    if (lt && t >= lt.from - 1e-3 && t < lt.until) {
      const again = () => void player.play(score.id, lt.from, { until: lt.until, onEnd: again }).catch(() => {});
      player.play(score.id, t, { until: lt.until, onEnd: again }).catch((e: Error) => toast(e.message));
    } else player.play(score.id, t, { onEnd: () => playedThrough.current() }).catch((e: Error) => toast(e.message));
  };

  const togglePlay = () => {
    if (pl.status === 'loading') return player.pause();
    if (playing) return player.pause();
    const paused = pl.scoreId === score.id && pl.status === 'paused' ? pl.at : null;
    // Where it was paused (or the measure picked by holding it) if still on screen; else the
    // start of the A–B stretch; else what is on screen.
    let from = startTime(eng.schedule, {
      paused,
      onScreen,
      firstShown: firstMeasureShown(),
      atTop: (mode === 'single' || mode === 'spread') && left <= 1,
      loop: loopNow(),
    });
    if (selected && doc?.el(selected) && paused === null) {
      const m = doc.measureOf(doc.el(selected)!);
      const t = m ? timeOfMeasure(idOf(m)) : null;
      if (t !== null) from = t;
    }
    playFrom(from);
    cueHint();
  };

  // ---- hold a measure: play or follow from there ----
  /** The finger that opened the measure bubble is still down, or only just lifted. */
  const holdLift = useRef({ down: false, at: 0 });
  const justOpened = () => holdLift.current.down || performance.now() - holdLift.current.at < 400;
  const openCueMenu = (id: string, x: number, y: number) => {
    const num = numberOf(id);
    if (!num) return;
    const mine = player.state.scoreId === score.id;
    const passes = passTimes(eng.schedule, id);
    const pass = Math.max(0, nearestPass(passes, mine ? position() : null));
    setCueMenu({ id, num, x, y, pass });
    // ▶ starts here from now on (the flag moves), even if the bubble is just closed.
    if (!playing && !following && passes.length) player.seek(passes[pass]);
    cueHint(true);
  };
  const cuePasses = cueMenu ? passTimes(eng.schedule, cueMenu.id) : [];
  const pickPass = (i: number) => {
    if (!cueMenu) return;
    setCueMenu({ ...cueMenu, pass: i });
    if (!playing && !following && cuePasses[i] !== undefined) player.seek(cuePasses[i]);
  };
  const cuePlay = () => {
    if (!cueMenu) return;
    const t = cuePasses[cueMenu.pass];
    setCueMenu(null);
    if (t === undefined) return;
    if (following) follow.stop();
    if (playing) player.seek(t);
    else playFrom(t);
  };
  const cueFollow = () => {
    if (!cueMenu) return;
    const num = cueMenu.num;
    setCueMenu(null);
    if (player.state.status === 'playing') player.pause();
    if (editing) stopEditing();
    if (following) {
      follow.moveToMeasure(num);
      return;
    }
    void follow.start(num).then(() => {
      if (loop) follow.moveToMeasure(num); // with A–B the follower starts at A
    });
  };
  /** 跳到第 N 小節 (from the page sheet): show it, and start there. */
  const jumpAndCue = (k: number) => {
    jumpToMeasure(k);
    const m = doc?.measures()[k - 1];
    if (!m) return;
    const t = timeOfMeasure(idOf(m));
    if (following) follow.moveToMeasure(k);
    else if (t !== null) player.seek(t);
  };

  // ---- annotations, anchored to measures (the items themselves: above) ----
  const visibleFn = useVisible(hidden, settings.noteNames);
  const boxes = useRef(new Map<number, MeasureBox[]>());
  const [boxRev, setBoxRev] = useState(0);
  const onBoxes = useCallback((n: number, b: MeasureBox[]) => {
    boxes.current.set(n, b);
    setBoxRev((r) => r + 1);
  }, []);
  // Pages drawn, or laid out again: the line played goes back in its place.
  useEffect(() => {
    if (flowKind) flow.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowKind, eng.layoutKey, boxRev]);

  // Paused (or a measure picked): a flag where ▶ starts, and the same wash as while playing.
  const cueBase = !playing && !following && !editing && !annotating && pl.scoreId === score.id && pl.status === 'paused' ? measureOfTime(eng.schedule, pl.at) : null;
  useEffect(() => {
    if (!cueBase) return;
    markMeasure(cueBase);
    return () => markMeasure(null);
  }, [cueBase, page, eng.layoutKey, boxRev]);
  const annUndo = useRef<{ before: AnnotItem[]; after: AnnotItem[] }[]>([]);
  const annRedo = useRef<{ before: AnnotItem[]; after: AnnotItem[] }[]>([]);
  const [, bump] = useState(0);
  const commitAnnot = (n: number, next: AnnotItem[]) => {
    const b = boxes.current.get(n);
    if (!b) return;
    // エルマ 建議 are drawn apart from the marks being edited: keep them as they are.
    const after = mergePage(annAll, b, [...next, ...(suggItems.get(n) ?? NO_ITEMS)]);
    annUndo.current.push({ before: annAll, after });
    annRedo.current = [];
    void savePageItems(score.id, 0, after);
    bump((x) => x + 1);
  };
  const undoAnnot = () => {
    const s = annUndo.current.pop();
    if (!s) return;
    annRedo.current.push(s);
    void savePageItems(score.id, 0, s.before);
    bump((x) => x + 1);
  };
  const redoAnnot = () => {
    const s = annRedo.current.pop();
    if (!s) return;
    annUndo.current.push(s);
    void savePageItems(score.id, 0, s.after);
    bump((x) => x + 1);
  };
  const [pageItems, suggItems] = useMemo(() => {
    const m = new Map<number, AnnotItem[]>();
    const sg = new Map<number, AnnotItem[]>();
    for (const [n, b] of boxes.current) {
      const all = toPage(annAll, b);
      m.set(n, all.filter((i) => !i.s));
      sg.set(n, all.filter((i) => i.s));
    }
    return [m, sg];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annAll, boxRev]);
  const showSugg = !hidden.includes('suggest') && !annotating && !editing;
  /** The suggestion tapped, with the fingers stacked on the same chord, and the line of music it is on (screen px). */
  const [sugg, setSugg] = useState<{ id: string; ids: string[]; x: number; y: number; line?: { top: number; bottom: number } } | null>(null);
  const suggItem = sugg ? annAll.find((i) => i.id === sugg.id && i.s) : undefined;
  const suggGroup = useMemo(() => (sugg ? (sugg.ids.map((id) => annAll.find((i) => i.id === id && i.s)).filter(Boolean) as AnnotItem[]) : []), [sugg, annAll]);

  const overlay = (n: number) => (sz: { w: number; h: number; aspect: number }) => (
    <>
      {loop && !editing && <LoopLayer boxes={boxes.current.get(n)} from={loop.from} to={loop.to} numberOf={numberOf} w={sz.w} h={sz.h} aspect={sz.aspect} />}
      {theoryOn && theory && analysis && (
        <TheoryLayer boxes={boxes.current.get(n)} analysis={analysis} blocks={theory.blocks} numberOf={numberOf} semis={transpose} flats={flats} sel={sel} rightHand={mode !== 'lines'} w={sz.w} h={sz.h} aspect={sz.aspect} />
      )}
      {cueBase && <CueLayer boxes={boxes.current.get(n)} id={cueBase} w={sz.w} h={sz.h} aspect={sz.aspect} />}
      {showSugg && <SuggestLayer items={suggItems.get(n) ?? NO_ITEMS} selected={sugg?.ids} w={sz.w} h={sz.h} aspect={sz.aspect} palette={palette} />}
      {annotOverlay(n, sz)}
    </>
  );
  const annotOverlay = (n: number, sz: { w: number; h: number; aspect: number }) =>
    annotating || (pageItems.get(n)?.length ?? 0) > 0 ? (
      <AnnotOverlay
        page={n}
        aspect={sz.aspect}
        w={sz.w}
        h={sz.h}
        items={pageItems.get(n) ?? NO_ITEMS}
        visible={visibleFn}
        palette={palette}
        noteNames={settings.noteNames}
        editing={annotating}
        tools={tools}
        scrollMode={mode === 'lines' || mode === 'scroll' || strip}
        onCommit={(page, next) => commitAnnot(page, next)}
      />
    ) : null;

  // ---- taps ----
  /** The measure under a finger. The blank paper between the lines is not part of any SVG shape,
   * so go by each measure's box rather than by what was hit. */
  const measureAtPoint = (x: number, y: number, target: Element | null): string | null => {
    const hit = target?.closest?.('g.measure');
    if (hit?.id) return hit.id;
    let best: string | null = null;
    let bestD = Infinity;
    stageRef.current?.querySelectorAll<SVGGElement>('g.measure').forEach((g) => {
      const r = g.getBoundingClientRect();
      if (!r.width) return;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      // Inside: prefer the measure whose middle is nearest (boxes overlap a little at the barlines).
      const d = dx || dy ? 1000 + Math.hypot(dx, dy) : Math.abs(x - (r.left + r.right) / 2) / r.width;
      if (d < bestD) {
        bestD = d;
        best = g.id;
      }
    });
    return bestD < 1000 + 14 ? best : null;
  };
  const press = useRef<{ x: number; y: number; t: number; target: Element | null } | null>(null);
  // A finger's tap also sends mouse events after it: one that opened a sheet must not let them land on its backdrop.
  const swallowMouse = useRef(false);
  const longTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY, t: Date.now(), target: e.target as Element };
    swallowMouse.current = false;
    pager.down(e);
    if (!editing && !annotating) {
      // Hold a measure: a bubble to play or follow from there (the flag moves there too).
      const { clientX: x, clientY: y } = e;
      const id = measureAtPoint(x, y, e.target as Element);
      if (longTimer.current) clearTimeout(longTimer.current);
      if (id) {
        // Mice have the right button: no slow wash under a click.
        if (e.pointerType !== 'mouse') chargeMeasure(id);
        longTimer.current = setTimeout(() => {
          longTimer.current = null;
          press.current = null;
          chargeMeasure(null);
          holdLift.current = { down: true, at: 0 };
          if (navigator.vibrate) navigator.vibrate(10);
          openCueMenu(id, x, y);
        }, 500);
      }
    }
  };
  const liftHold = () => {
    if (holdLift.current.down) holdLift.current = { down: false, at: performance.now() };
  };
  const onContextMenu = (e: React.MouseEvent) => {
    if (editing || annotating) return;
    const id = measureAtPoint(e.clientX, e.clientY, e.target as Element);
    if (!id) return;
    e.preventDefault();
    cancelLong();
    // A finger held on Android also sends this: the bubble is already open.
    if (cueMenu?.id === id) return;
    openCueMenu(id, e.clientX, e.clientY);
  };
  const cancelLong = () => {
    if (longTimer.current) {
      clearTimeout(longTimer.current);
      chargeMeasure(null);
    }
    longTimer.current = null;
  };
  const pickAt = (x: number, y: number, target: Element | null): string | null => {
    const direct = target?.closest?.(PICKABLE);
    if (direct?.id) return direct.id;
    // Fingers are bigger than noteheads: take the nearest note within reach.
    let best: string | null = null;
    let bestD = 26 * 26;
    stageRef.current?.querySelectorAll('g.note, g.rest').forEach((g) => {
      const r = g.getBoundingClientRect();
      const cx = Math.max(r.left, Math.min(x, r.right));
      const cy = Math.max(r.top, Math.min(y, r.bottom));
      const d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = g.id;
      }
    });
    return best;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    cancelLong();
    liftHold();
    const s = press.current;
    press.current = null;
    // The page followed the finger: it has turned (or sprung back) by itself.
    if (pager.up(e)) return;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    const tap = Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - s.t < 500;
    if (editing) {
      if (tap) setSelected(pickAt(e.clientX, e.clientY, s.target));
      return;
    }
    if (annotating && penRecentlyActive()) return;
    if (annotating || !tap) return;
    const th = s.target?.closest?.('[data-th]');
    if (th) {
      if (e.pointerType !== 'mouse') swallowMouse.current = true;
      const at = measureAtPoint(e.clientX, e.clientY, null);
      openBlock(th.getAttribute('data-th')!, at ? numberOf(at) : null);
      return;
    }
    const sg = s.target?.closest?.('[data-sugg]');
    if (sg) {
      // A finger's tap is followed by mouse events: they must not land on the popover's backdrop and close it.
      if (e.pointerType !== 'mouse') swallowMouse.current = true;
      const id = sg.getAttribute('data-sugg')!;
      // The fingers on one chord open together; the popover stands clear of their line of music.
      const ids = chordGroup(doc, annAll, id, (i) => !!i.s).map((i) => i.id);
      let line: { top: number; bottom: number } | undefined;
      sg.closest('.music-page')
        ?.querySelectorAll('g.system')
        .forEach((g) => {
          const r = g.getBoundingClientRect();
          if (e.clientY >= r.top - 40 && e.clientY <= r.bottom + 40 && (!line || Math.abs(e.clientY - (r.top + r.bottom) / 2) < Math.abs(e.clientY - (line.top + line.bottom) / 2))) line = { top: r.top, bottom: r.bottom };
        });
      setSugg({ id, ids: ids.length ? ids : [id], x: e.clientX, y: e.clientY, line });
      return;
    }
    const markEl = s.target?.closest?.(MARKS);
    const kind = markEl && markKind(markEl);
    if (kind) {
      setMark({ kind, x: e.clientX, y: e.clientY });
      return;
    }
    if (following) {
      const g = s.target?.closest?.('g.measure');
      const num = g ? numberOf(g.id) : 0;
      if (num) {
        follow.moveToMeasure(num);
        toast(`從第 ${num} 小節開始聽`);
        return;
      }
    }
    if (playing) {
      // Tap a note or a line while playing: go there (the time through it nearest to now).
      const g = s.target?.closest?.('g.measure');
      const t = g ? timeOfMeasure(g.id) : null;
      if (t !== null) {
        player.seek(t);
        return;
      }
    }
    if (mode === 'lines' || mode === 'scroll' || strip) {
      setChrome((c) => !c);
      return;
    }
    const rect = stageRef.current!.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x < 0.3) go(-1);
    else if (x > 0.7) go(1);
    else setChrome((c) => !c);
  };

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A sheet (資訊, page jump, 辨識…) handles its own keys; Escape closes it, not the score.
      if (infoOpen || document.querySelector('.sheet-scrim:not(.is-leaving)') || (e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (cueMenu && e.key === 'Escape') {
        setCueMenu(null);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (editing) (e.shiftKey ? redoEdit : undoEdit)();
        else if (annotating) (e.shiftKey ? redoAnnot : undoAnnot)();
        return;
      }
      if (flowKind === 'lines' && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) flow.byHand();
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key) && mode !== 'lines' && mode !== 'scroll') {
        e.preventDefault();
        go(1);
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key) && mode !== 'lines' && mode !== 'scroll') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'Escape') {
        if (editing) stopEditing();
        else if (annotating) setAnnotating(false);
        else closeScore(score.id, navigate);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A new 簡單版 opens straight into note editing.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!params.get('edit') || !doc) return;
    setParams({}, { replace: true });
    startEditing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, doc]);

  // ---- modes ----
  const startEditing = () => {
    player.pause();
    if (follow.info.status !== 'off') follow.stop();
    setAnnotating(false);
    setEditing(true);
    setTab('edit');
    if (layout === 'wide') setPanel(true);
    if (transpose) toast('編輯時顯示原調，完成後會回到移調。');
  };
  const stopEditing = () => {
    setEditing(false);
    setSelected(null);
    if (tab === 'edit') setTab('info');
    void flush();
  };
  const startAnnotating = () => {
    setEditing(false);
    setSelected(null);
    setAnnotating(true);
    setTab('annot');
    if (layout === 'wide') setPanel(true);
  };

  const setTranspose = (n: number) => void updateProgress(score.id, { transpose: Math.max(-6, Math.min(6, n)) });
  const setSpeed = (pct: number) => {
    const v = Math.max(40, Math.min(150, Math.round(pct)));
    player.setPct(v / 100);
    void updateProgress(score.id, { speed: v });
  };
  const setHands = (next: Hands) => void updateProgress(score.id, { hands: next });

  const bpm = score.tempo ?? doc?.firstTempo() ?? 80;
  const keyNow = transposedKey(score, transpose);
  const trLabel = transpose === 0 ? '原調' : transpose > 0 ? `+${transpose}` : `${transpose}`;
  const hasLyrics = useMemo(() => !!doc && doc.all('verse').length > 0, [doc, rev]);

  const pairText = `${Math.min(...pair)}–${Math.max(...pair)}`;
  const pageText = mode === 'spread' && Math.max(...pair) <= total ? `第 ${pairText} / ${total} 頁` : mode === 'single' ? `第 ${page} / ${total} 頁` : `${score.music?.measures ?? doc?.measures().length ?? 0} 小節`;
  const subRest = [transpose ? `${keyNow}（移調 ${trLabel}）` : score.key && keyLabel(score.key), score.timeSig].filter(Boolean).join(' · ');
  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpToMeasure = (k: number) => {
    const m = doc?.measures()[k - 1];
    if (!m) return;
    // The strip: that measure's line goes where the line played goes (エルマ goes on following).
    if (strip && flow.place(idOf(m))) return;
    void eng.pageOfMeasure(idOf(m)).then((n) => n > 0 && reveal(n, true, false));
  };

  // ---- 看懂這首 ----
  /** Go to a measure once the pages are laid out (with the 樂理 layer, if `th`, which takes room). */
  const [pendingJump, setPendingJump] = useState<{ bar: number; th: boolean } | null>(null);
  useEffect(() => {
    if (!pendingJump || !doc || eng.status !== 'ready') return;
    if (pendingJump.th && !eng.layoutKey.includes('|th:')) return;
    jumpToMeasure(pendingJump.bar);
    setPendingJump(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJump, doc, eng.status, eng.layoutKey]);
  const barOnScreen = (bars: number[]) => bars.some((k) => {
    const m = doc?.measures()[k - 1];
    return !!m && onScreen(idOf(m));
  });
  /** A 積木 tapped on the score: its sheet on a phone, picked in the 看懂 tab on a wide screen. */
  const openBlock = (id: string, bar: number | null = null) => {
    setTapped(bar ? { id, bar } : null);
    if (showPanel) {
      setTab('look');
      setSel(id);
    } else setBlockSheet(id);
  };
  const pickBlock = (id: string) => {
    setTapped(null);
    if (sel === id) return setSel(null);
    setSel(id);
    const b = theory?.blocks.find((x) => x.id === id);
    const bars = b ? [...b.block.bars].sort((x, y) => x - y) : [];
    if (bars.length && !barOnScreen(bars)) setPendingJump({ bar: bars[0], th: true });
  };
  const toggleTheory = () => {
    if (theoryOn) {
      setSel(null);
      void updateProgress(score.id, { theory: false });
    } else void updateProgress(score.id, { theory: true });
  };
  // On a wide screen 看懂 is the side panel's tab: opening it shows the layer (and answers the home card).
  useEffect(() => {
    if (layout !== 'wide') return;
    if (!lookTab) {
      setSel(null);
      if (look) onLook?.(false);
      return;
    }
    if (!look) onLook?.(true);
    if (analysis && !progress?.theory) void updateProgress(score.id, { theory: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookTab, !!analysis]);
  useEffect(() => {
    if (lookTab && analysis && progress?.analysisSeen !== analysis.at) void updateProgress(score.id, { analysisSeen: analysis.at });
  }, [lookTab, analysis, progress?.analysisSeen, score.id]);

  // 在譜上看 / 去這一段 from the 看懂 page.
  const shownReq = useRef(0);
  useEffect(() => {
    if (!show || shownReq.current === show.key) return;
    shownReq.current = show.key;
    if (show.concept) setSel(show.concept);
    setPendingJump({ bar: show.bar, th: !!show.concept || theoryOn });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  // 練這一步: A–B, the hand and a slower tempo set up on the score; put back when it ends.
  useEffect(() => {
    if (!coach || coach.applied || !doc) return;
    coach.applied = true;
    if (!coach.snap) coach.snap = { practice: { ...prefs }, hands, speed };
    const p = coach.parts[coach.part];
    player.setPct(coach.pct / 100);
    void updateProgress(score.id, {
      hands: coach.hand,
      speed: coach.pct,
      practice: { ...prefs, a: p?.from ?? null, b: p?.to ?? null, slow: coach.pct < 100, pct: coach.pct, listen: coach.hand },
    });
    if (coach.kind === 'block' && coach.concept) setSel(coach.concept);
    if (p) setPendingJump({ bar: p.from, th: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coach, doc]);
  const startCoach = (req: CoachReq) => onCoach?.({ ...req, snap: coach?.snap });
  const endCoach = () => {
    const c = coach;
    if (!c) return;
    onCoach?.(null);
    setSel(null);
    if (c.snap) {
      player.setPct(c.snap.speed / 100);
      void updateProgress(score.id, { hands: c.snap.hands, speed: c.snap.speed, practice: c.snap.practice });
    }
  };
  const coachDone = () => {
    const c = coach;
    if (!c) return;
    if (c.kind === 'step' && c.step != null) void markStep(score.id, c.at, c.step);
    noteDone(score.id, `${c.kind === 'step' ? '練好' : '練了'}${c.title.replace(' · ', '：')}`);
    if (following) follow.stop();
    requestFlush(score.id);
    toast(c.kind === 'step' && c.step != null ? `第 ${c.step + 1} 步完成，記到今天的日記了` : '記到今天的日記了');
    endCoach();
  };
  const coachPart = (i: number) => {
    const c = coach;
    const p = c?.parts[i];
    if (!c || !p) return;
    onCoach?.({ ...c, part: i, applied: true });
    void updatePractice(score.id, { a: p.from, b: p.to });
    jumpToMeasure(p.from);
  };
  const picked = sel ? theory?.blocks.find((b) => b.id === sel) : undefined;
  const sheetBlock = blockSheet ? theory?.blocks.find((b) => b.id === blockSheet) : undefined;
  const [mapSel, setMapSel] = useState<number | null>(null);
  const thStrip =
    !editing && !annotating && analysis && (coach || theoryOn) ? (
      coach ? (
        <Coach coach={coach} onDone={coachDone} onClose={endCoach} onPart={coachPart} compact={mode === 'lines'} />
      ) : mode !== 'lines' && (analysis.sections.length > 0 || picked) ? (
        <div className="th-strip">
          {picked && (
            <button className="chip chip--small th-strip__sel" onClick={() => setSel(null)} aria-label={`取消只看「${picked.name}」`}>
              {circled(picked.n)} {picked.name}
              <IconClose size={14} />
            </button>
          )}
          {analysis.sections.length > 0 && (
            <SectionMap
              mini
              sections={analysis.sections}
              sel={mapSel}
              onPick={(i) => {
                const sec = analysis.sections[i];
                setMapSel(i);
                jumpToMeasure(sec.from);
                toast(`${sec.label} 段 · ${sec.where || rangeText(sec.from, sec.to)}`);
              }}
            />
          )}
        </div>
      ) : null
    ) : null;

  // Where 跟彈 thinks you are: beside the layer chips, off the music (in the
  // header where the chips are there, shorter in the one-line view).
  const followChip =
    follow.info.status !== 'off' && !editing ? <FollowChip follow={follow} onOpen={openPractice} onStop={() => follow.stop()} lines={mode === 'lines'} /> : null;

  const chips = (
    <LayerChips
      scoreId={score.id}
      hidden={hidden}
      pages={annPages ?? NO_PAGES}
      palette={palette}
      editing={annotating}
      always
      before={
        <>
          {(onOriginal || (onLook && layout !== 'wide')) && !editing && !annotating && <ViewSwitch score={score} view="music" pages={!!onOriginal} onLook={layout !== 'wide' ? onLook : undefined} />}
          {mode === 'lines' && (
            <button className="layer-chip" aria-pressed={bigLine} onClick={() => setBigLine(!bigLine)}>
              放大一行
            </button>
          )}
        </>
      }
      after={
        <>
          {analysis && !editing && !annotating && (
            <button className="layer-chip" aria-pressed={theoryOn} onClick={toggleTheory} title={theoryOn ? '隱藏樂理' : '在譜上標出和弦和積木'}>
              <span className="layer-chip__dot" style={{ background: 'var(--accent)' }} />
              樂理
            </button>
          )}
          <OmrStatusChip score={score} onOpen={() => setOmrOpen(true)} />
          {hasLyrics && (
            <button className="layer-chip" aria-pressed={lyrics} onClick={() => void updateProgress(score.id, { lyrics: !lyrics })}>
              <span className="layer-chip__dot" style={{ background: 'var(--warm)' }} />
              歌詞
            </button>
          )}
        </>
      }
    />
  );

  const editPanel = doc && (
    <EditPanel
      variant={showPanel ? 'panel' : 'sheet'}
      doc={doc}
      rev={rev}
      selected={selected}
      onSelect={setSelected}
      apply={apply}
      canUndo={undoStack.current.length > 0}
      canRedo={redoStack.current.length > 0}
      onUndo={undoEdit}
      onRedo={redoEdit}
      onDone={stopEditing}
      score={score}
      onReset={() => void doReset()}
      onSimplify={() => setSimplifying(true)}
    />
  );

  async function doReset() {
    if (!confirm(`把所有修改還原成${musicFrom(score).reset}的樣子？`)) return;
    try {
      await flush();
      const text = await resetMusic(score);
      if (text) {
        setDoc(new MeiDoc(text));
        setRev((r) => r + 1);
        undoStack.current = [];
        redoStack.current = [];
        toast('已還原');
      }
    } catch (e) {
      toast((e as Error).message);
    }
  }

  const annotBar = (variant: 'panel' | 'bar') => (
    <AnnotToolbar
      variant={variant}
      palette={palette}
      canUndo={annUndo.current.length > 0}
      canRedo={annRedo.current.length > 0}
      onUndo={undoAnnot}
      onRedo={redoAnnot}
      onDone={() => setAnnotating(false)}
      page={variant === 'bar' && mode !== 'lines' && mode !== 'scroll' ? { cur: page, total, prev: () => go(-1), next: () => go(1) } : undefined}
    />
  );

  const practicePanel = (variant: 'sheet' | 'panel') => (
    <PracticePanel
      score={score}
      prefs={prefs}
      follow={follow}
      measures={doc?.measures().length ?? 0}
      bpm={bpm}
      variant={variant}
      onStart={startPractice}
      onFinish={finishPractice}
      onLoop={(a, b) => {
        setLoop(a, b);
      }}
    />
  );

  const download = async () => {
    if (!score.music) return;
    const ref = score.music.original;
    const blob = await getBlob(ref, score.id);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ref.name || `${score.title}.mxl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const renderPage = (n: number, w: number, h?: number, cls?: string) => (
    <MusicPage
      key={n}
      n={n}
      svg={eng.svg(n)}
      w={w}
      h={h}
      // Line by line, a line taller than the screen (放大一行 with fingering) shrinks to fit.
      maxH={mode === 'lines' && stage.vh > 120 ? stage.vh : undefined}
      selected={editing ? selected : null}
      className={cls}
      onBoxes={onBoxes}
      overlay={overlay(n)}
      label={mode === 'single' || mode === 'spread' ? `— ${n} —` : undefined}
    />
  );

  const linesW = Math.min(stage.w, 1100);
  const status =
    loadError || eng.error ? (
      <div className="empty">
        <h2>樂譜打不開</h2>
        <p>{loadError || eng.error}</p>
        {onOriginal && (
          <button className="btn" onClick={onOriginal}>
            看原譜
          </button>
        )}
      </div>
    ) : !doc || eng.status === 'idle' || (eng.status === 'loading' && !eng.pages) ? (
      (mode === 'single' || mode === 'spread') && stage.w ? (
        // A blank page of the right size while the notes are laid out.
        <PaperSkeleton className="vt-paper" w={stage.w} h={stage.h} spread={mode === 'spread'} aspect={(mode === 'spread' ? (stage.w - 16) / 2 : Math.min(stage.w, stage.h * 0.9)) / Math.max(1, stage.h)} label="排版中…" />
      ) : (
        <div className="sub" style={{ fontSize: 14 }}>
          排版中…
        </div>
      )
    ) : null;

  const barBtn = 'viewer__barbtn';
  const loadingSound = pl.status === 'loading' && pl.scoreId === score.id;
  // ▶ and ⏸ turn into each other; while the piano sound loads, a ring fills around the button.
  const playBtn = (
    <button
      className={`play-btn${playing ? ' is-playing' : ''}${loadingSound ? ' is-loading' : ''}`}
      aria-label={playing ? '暫停' : loadingSound ? `載入鋼琴音色中 ${Math.round(pl.loading * 100)}%` : '播放'}
      onClick={togglePlay}
    >
      <span className="play-btn__glyph" aria-hidden="true">
        <i />
        <i />
      </span>
      <svg className="play-btn__ring" viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r="27" pathLength="100" style={{ strokeDashoffset: loadingSound ? 100 - Math.round(pl.loading * 100) : 100 }} />
      </svg>
    </button>
  );
  const controls = (
    <>
      {playBtn}
      <button className={`${barBtn} bar-stat`} aria-label="播放速度" aria-expanded={pop === 'tempo'} onClick={(e) => openPop('tempo', e)}>
        <span className="garamond bar-stat__big">
          ♩ <Roll value={speed} text={String(Math.round((bpm * speed) / 100))} />
        </span>
        <span>{hands === 'both' ? `速度 ${speed}%` : `${speed}% · ${hands === 'right' ? '右手' : '左手'}`}</span>
      </button>
      <button className={`${barBtn} bar-stat`} aria-label="移調" aria-expanded={pop === 'transpose'} onClick={(e) => openPop('transpose', e)}>
        <span className="garamond bar-stat__big">
          <Roll value={transpose} text={keyNow} />
        </span>
        <span>移調 {transpose === 0 ? '±0' : trLabel}</span>
      </button>
      <button
        className={`${barBtn} follow-btn${following ? ' follow-btn--on' : ''}`}
        aria-pressed={following}
        aria-label={following ? '停止跟彈' : '跟彈：聽我彈，自動翻頁'}
        onClick={toggleFollow}
      >
        <IconMic size={20} />
        跟彈
      </button>
      {/* With an A–B stretch set (it is kept between visits), the button says which: ▶ plays that stretch. */}
      <button
        className={`${barBtn}${loop ? ' practice-btn--loop' : ''}`}
        aria-label={loop ? `練習模式，A–B 第 ${loop.from}–${loop.to} 小節` : '練習模式'}
        aria-expanded={practiceOpen || (showPanel && tab === 'practice')}
        onClick={openPractice}
      >
        <IconLoop size={20} />
        {loop ? <span className="garamond practice-btn__range">{loop.from}–{loop.to}</span> : '練習'}
      </button>
      <button className={barBtn} aria-pressed={metroOpen} aria-label="節拍器" onClick={() => setMetroOpen(!metroOpen)}>
        <IconMetronome size={20} />
        節拍
      </button>
      <button className={barBtn} aria-label="標註或編輯音符" aria-expanded={pop === 'pen'} onClick={(e) => openPop('pen', e)}>
        <IconPen size={20} />
        標註
      </button>
    </>
  );

  return (
    <div className={`viewer music-viewer music-viewer--${mode} music-viewer--${layout}${layout === 'wide' ? ' viewer--wide' : ''}${chrome || editing || annotating ? '' : ' viewer--chromeless'}`}>
      <header className="viewer__head" style={mode === 'lines' ? { minHeight: 46, paddingTop: 'calc(var(--safe-top) + 2px)' } : undefined}>
        <button className="icon-btn" aria-label="返回" onClick={() => closeScore(score.id, navigate)}>
          <IconBack size={22} />
        </button>
        <div className="viewer__title">
          <h1 className="ellipsis">{score.title}</h1>
          <div className="viewer__sub">
            {layout === 'wide' && scoreMeta(score, ['composer', 'tempo']) && <span className="ellipsis">{scoreMeta(score, ['composer', 'tempo'])} ·</span>}
            <PageButton text={pageText} onClick={() => setJumpOpen(true)} />
            {subRest && <span className="ellipsis">· {subRest}</span>}
          </div>
        </div>
        {(layout === 'wide' || mode === 'lines') && followChip}
        {(layout === 'wide' || mode === 'lines') && chips}
        <HeartButton on={!!score.favorite} onToggle={() => void updateScore(score.id, { favorite: !score.favorite })} />
        {canSpread && mode !== 'lines' && (
          <button className="icon-btn" aria-label={mode === 'spread' ? '改成單頁' : '改成雙頁'} onClick={() => setSettings({ spread: mode === 'spread' ? 'single' : 'auto' })}>
            {mode === 'spread' ? <IconPage size={21} /> : <IconPages size={21} />}
          </button>
        )}
        {layout === 'wide' && mode !== 'lines' ? (
          <button className="icon-btn" aria-label={panel ? '收起資訊面板' : '打開資訊面板'} aria-pressed={panel} onClick={() => setPanel(!panel)}>
            <IconSidebar size={21} />
          </button>
        ) : (
          <button className="icon-btn" aria-label="琴譜資訊" onClick={() => setInfoSheet(true)}>
            <IconInfo size={21} />
          </button>
        )}
      </header>

      {layout !== 'wide' && mode !== 'lines' && (
        <div className={`viewer__chips${followChip ? ' viewer__chips--follow' : ''}`}>
          {followChip}
          {chips}
        </div>
      )}

      <div className="viewer__body">
        <div className="viewer__main">
        {thStrip}
        <div
          ref={stageRef}
          className={`viewer__stage music-stage music-stage--${mode}${strip ? ' music-stage--strip' : ''}${annotating ? ' viewer__stage--annotating' : ''}${editing ? ' music-stage--editing' : ''}${bigLine ? ' music-stage--big' : ''}${playing ? ' music-stage--playing' : ''}`}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onTouchEnd={(e) => {
            if (!swallowMouse.current) return;
            swallowMouse.current = false;
            if (e.cancelable) e.preventDefault();
          }}
          onPointerCancel={() => {
            cancelLong();
            liftHold();
            pager.cancel();
          }}
          onContextMenu={onContextMenu}
          onPointerMove={(e) => {
            const s = press.current;
            if (pager.move(e) || (s && (Math.abs(e.clientX - s.x) > 10 || Math.abs(e.clientY - s.y) > 10))) cancelLong();
          }}
          onScroll={mode === 'lines' || mode === 'scroll' || strip ? onScroll : undefined}
        >
          {status ??
            (mode === 'lines' || mode === 'scroll' ? (
              Array.from({ length: total }, (_, i) => i + 1).map((n) => renderPage(n, mode === 'lines' ? linesW : stage.w, undefined, mode === 'lines' ? 'music-page--line' : 'music-page--scroll'))
            ) : strip ? (
              // 跟彈 on one page: every page, one under the other (laid out exactly as when turning them).
              Array.from({ length: total }, (_, i) => i + 1).map((n) => renderPage(n, Math.min(stage.w, stage.h * 0.9), stage.h, n === page ? 'vt-paper' : undefined))
            ) : (
              <PageTrack
                pager={pager}
                render={(n, pos) => {
                  if (mode !== 'spread') return renderPage(n, Math.min(stage.w, stage.h * 0.9), stage.h, pos === 0 ? 'vt-paper' : undefined);
                  const w = (stage.w - 16) / 2;
                  // While following, the spread on screen may be two pages that do not usually face each other.
                  const two = pos === 0 && rollNow ? rollNow : [n, n + 1];
                  return two.map((k, i) =>
                    k <= total && !(pos !== 0 && rollNow?.includes(k)) ? renderPage(k, w, stage.h, pos === 0 && i === 0 ? 'vt-paper' : undefined) : <div key={`blank${i}`} style={{ width: w }} />,
                  );
                }}
              />
            ))}
        </div>
        {flowKind === 'strip' && <FlowPeekCard peek={flow.peek} stageRef={stageRef} rev={boxRev} lifted={metroOpen} />}
        {flowKind ? (
          <FlowBack dir={flow.back} onBack={flow.backToPlayed} lifted={metroOpen && flowKind === 'strip'} />
        ) : spreadFollow ? (
          <FlowBack
            dir={spreadHold !== null && played && !pair.includes(played.page) ? (played.page < Math.min(...pair) ? 'left' : 'right') : null}
            onBack={() => {
              const n = playedRef.current?.page;
              setSpreadHold(null);
              if (!n) return;
              autoTurn.current = n;
              pager.turnTo(n);
            }}
            lifted={metroOpen}
          />
        ) : null}
        </div>

        {mode === 'lines' && !annotating && !editing && (
          <nav className="rail rail--music" aria-label="播放">
            {controls}
          </nav>
        )}


        {metroOpen && <MetronomePill score={score} onClose={() => setMetroOpen(false)} style={mode === 'lines' ? { right: 84, left: 'auto', transform: 'none' } : { bottom: 10 }} />}

        {showPanel && (
          <aside className="side-panel" aria-label="琴譜面板">
            <div className="seg" role="tablist" aria-label="側邊面板">
              <button role="tab" aria-selected={tab === 'info'} onClick={() => (editing ? stopEditing() : annotating ? setAnnotating(false) : setTab('info'))}>
                資訊
              </button>
              <button role="tab" aria-selected={tab === 'annot'} onClick={startAnnotating}>
                標註
              </button>
              <button role="tab" aria-selected={tab === 'edit'} onClick={startEditing}>
                {analysis ? '編輯' : '編輯音符'}
              </button>
              <button role="tab" aria-selected={tab === 'practice'} onClick={openPractice}>
                練習
              </button>
              <button role="tab" aria-selected={tab === 'look'} onClick={openLook}>
                看懂
              </button>
            </div>
            {tab === 'edit' && editing ? (
              editPanel
            ) : tab === 'annot' && annotating ? (
              annotBar('panel')
            ) : tab === 'practice' && !editing && !annotating ? (
              practicePanel('panel')
            ) : tab === 'look' && !editing && !annotating ? (
              theory ? (
                <AnalysisView
                  score={score}
                  theory={theory}
                  progress={progress}
                  variant="panel"
                  measures={doc?.measures().length}
                  sel={sel}
                  onBlock={pickBlock}
                  onDetails={setBlockSheet}
                  onSection={jumpToMeasure}
                  onStep={(i) => startCoach(stepCoach(theory.analysis, i))}
                  onPracticeBlock={(id) => {
                    const b = theory.blocks.find((x) => x.id === id);
                    if (b) startCoach(blockCoach(theory.analysis, b));
                  }}
                  onBook={() => navigate('/journal?book=1')}
                />
              ) : theory === null ? (
                <div className="th-empty th-empty--panel">
                  <h3>エルマ 還沒分析這首</h3>
                  <p>跟 Claude 說「分析新歌」，看完就會出現在這裡：這首由哪幾段組成、有哪些可以帶到別首的積木，和建議的練法。</p>
                </div>
              ) : null
            ) : (
              <MusicInfo score={score} measures={doc?.measures().length} annot={annAll} onEdit={() => setInfoOpen(true)} onDownload={() => void download()} onExport={() => setExporting(true)} onOriginal={onOriginal} onRerun={onOriginal && (() => setOmrOpen(true))} />
            )}
          </aside>
        )}
      </div>

      {pop === 'tempo' && <TempoPop from={popFrom.current} bpm={bpm} speed={speed} onSpeed={setSpeed} hands={hands} onHands={setHands} onClose={() => setPop(null)} />}
      {pop === 'transpose' && <TransposePop from={popFrom.current} score={score} value={transpose} onChange={setTranspose} onClose={() => setPop(null)} />}
      {pop === 'pen' && <PenMenu from={popFrom.current} onAnnotate={() => (setPop(null), startAnnotating())} onEdit={() => (setPop(null), startEditing())} onClose={() => setPop(null)} />}

      {mark && <MarkInfo key={`${mark.x},${mark.y}`} mark={mark} onClose={() => setMark(null)} />}

      {cueMenu && (
        <MeasureMenu
          num={cueMenu.num}
          x={cueMenu.x}
          y={cueMenu.y}
          passes={cuePasses}
          pass={cueMenu.pass}
          onPass={pickPass}
          onPlay={cuePlay}
          onFollow={cueFollow}
          onClose={() => setCueMenu(null)}
          justOpened={justOpened}
        />
      )}

      {sheetBlock && theory && (
        <BlockSheet
          b={sheetBlock}
          nudged={theory.nudges.includes(sheetBlock.id)}
          fromBar={tapped?.id === sheetBlock.id ? tapped.bar : null}
          lyrics={theory.analysis.lyrics}
          onClose={() => {
            setBlockSheet(null);
            setTapped(null);
          }}
          onBar={(bar) => {
            setBlockSheet(null);
            setSel(sheetBlock.id);
            setPendingJump({ bar, th: true });
          }}
          onShow={() => {
            setBlockSheet(null);
            setSel(sheetBlock.id);
            const bars = [...sheetBlock.block.bars].sort((x, y) => x - y);
            if (bars.length && !barOnScreen(bars)) setPendingJump({ bar: bars[0], th: true });
          }}
          onPractice={() => {
            setBlockSheet(null);
            startCoach(blockCoach(theory.analysis, sheetBlock));
          }}
        />
      )}

      {sugg && suggItem && (
        <SuggestPop
          item={suggItem}
          group={suggGroup}
          noteName={(it) => shownName(doc, it.n, transpose, flats, settings.noteNames)}
          line={sugg.line}
          x={sugg.x}
          y={sugg.y}
          onClose={() => setSugg(null)}
          onAccept={() => {
            setSugg(null);
            void resolveSuggestions(score.id, annAll, suggGroup.length ? suggGroup.map((i) => i.id) : [suggItem.id], 'accept');
          }}
          onDelete={() => {
            setSugg(null);
            void resolveSuggestions(score.id, annAll, suggGroup.length ? suggGroup.map((i) => i.id) : [suggItem.id], 'delete');
          }}
        />
      )}

      {editing && !showPanel && <div className="edit-sheet">{editPanel}</div>}
      {annotating && !showPanel && annotBar('bar')}

      {mode !== 'lines' && !editing && !(annotating && !showPanel) && (
        <div className="viewer__bar music-bar" style={showPanel ? { marginRight: 312 } : undefined}>
          {layout !== 'phone' && (
            <button className={barBtn} aria-label={mode === 'spread' ? '上兩頁' : '上一頁'} onClick={() => go(-1)} disabled={left <= 1 || mode === 'scroll'}>
              <IconBack size={20} />
            </button>
          )}
          {controls}
          {layout !== 'phone' && (
            <>
              <span className="music-bar__page garamond">
                <Roll value={left} text={mode === 'spread' && Math.max(...pair) <= total ? pairText : String(page)} /> / {total}
              </span>
              <button className={barBtn} aria-label={mode === 'spread' ? '下兩頁' : '下一頁'} onClick={() => go(1)} disabled={left + step > total}>
                <IconForward size={20} />
              </button>
            </>
          )}
        </div>
      )}

      {jumpOpen && (
        <PageJumpSheet
          total={mode === 'single' || mode === 'spread' ? total : 0}
          current={page}
          onPick={(n) => reveal(n)}
          onClose={() => setJumpOpen(false)}
          measures={{ count: doc?.measures().length ?? 0, onPick: jumpAndCue, cue: true }}
        />
      )}
      {infoSheet && (
        <Sheet title="琴譜資訊" onClose={() => setInfoSheet(false)}>
          <div className="info-sheet">
            <MusicInfo
              score={score}
              annot={annAll}
              onEdit={() => (setInfoSheet(false), setInfoOpen(true))}
              onDownload={() => void download()}
              onExport={() => (setInfoSheet(false), setExporting(true))}
              onOriginal={onOriginal && (() => (setInfoSheet(false), onOriginal()))}
              onRerun={onOriginal && (() => (setInfoSheet(false), setOmrOpen(true)))}
            />
          </div>
        </Sheet>
      )}
      {practiceOpen && (
        <Sheet title="練習模式" onClose={() => setPracticeOpen(false)}>
          {practicePanel('sheet')}
        </Sheet>
      )}
      {infoOpen && <EditScoreSheet score={score} onClose={() => setInfoOpen(false)} />}
      {omrOpen && <OmrSheet score={score} onClose={() => setOmrOpen(false)} />}
      {simplifying && <CreateVersionSheet score={score} from={score} onClose={() => setSimplifying(false)} />}
      {exporting && doc && (
        <ExportSheet
          score={score}
          current={[]}
          pages={annPages ?? NO_PAGES}
          hidden={hidden}
          music={{ mei: () => doc.toString(), transpose, keyName: transposedKey(score, transpose), lyrics, hasLyrics: doc.all('verse').length > 0 }}
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  );
}

function MusicInfo({ score, measures, annot, onEdit, onDownload, onExport, onOriginal, onRerun }: { score: Score; measures?: number; annot: AnnotItem[]; onEdit: () => void; onDownload: () => void; onExport: () => void; onOriginal?: () => void; onRerun?: () => void }) {
  const cats = useLiveQuery(() => db.categories.toArray(), []) ?? [];
  const names = cats.filter((c) => score.categoryIds.includes(c.id)).map((c) => c.name);
  const rows: [string, React.ReactNode][] = [
    ['作曲者', score.composer],
    ['編曲者', score.arranger],
    ['出處', score.origin],
    ['調性', score.key && keyLabel(score.key)],
    ['拍號', score.timeSig],
    ['速度', score.tempo && `♩ = ${score.tempo}`],
    ['分類', names.join('、')],
    ['標籤', score.tags.join('、')],
    ['樂譜', score.music ? `${measures ?? score.music.measures ?? ''} 小節 · ${musicFrom(score).what}${score.music.fixes ? `，已修 ${score.music.fixes} 處` : ''}` : ''],
  ];
  return (
    <>
      <InfoBody
        score={score}
        rows={rows}
        onEdit={onEdit}
        onExport={onExport}
        onOriginal={onOriginal}
        download={onDownload}
        musicMode
        extra={
          <>
            <SuggestSummary scoreId={score.id} all={annot} />
            {onRerun && score.music?.from === 'omr' && score.omr?.status !== 'running' && (
              <div className="rerun">
                <span className="hint">辨識結果怪怪的？辨識程式更新後，可以用原譜重新辨識一次。</span>
                <button className="btn btn--small" onClick={onRerun}>
                  重新辨識
                </button>
              </div>
            )}
          </>
        }
      />
    </>
  );
}

function HandsIcon({ hands }: { hands: Hands }) {
  return (
    <svg width="22" height="20" viewBox="0 0 22 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2" y="4" width="7" height="12" rx="2" opacity={hands === 'right' ? 0.3 : 1} />
      <rect x="13" y="4" width="7" height="12" rx="2" opacity={hands === 'left' ? 0.3 : 1} />
    </svg>
  );
}

function PenMenu({ from, onAnnotate, onEdit, onClose }: { from: DOMRect | null; onAnnotate: () => void; onEdit: () => void; onClose: () => void }) {
  const ref = usePopMotion<HTMLDivElement>(from);
  return (
    <div ref={ref} className="pop pop--bottom" role="menu" onPointerDown={(e) => e.stopPropagation()}>
      <button role="menuitem" className="pop__item" onClick={onAnnotate}>
        <IconPen size={18} /> 標註<span className="hint">手寫、螢光筆、指法、文字</span>
      </button>
      <button role="menuitem" className="pop__item" onClick={onEdit}>
        <IconEdit size={18} /> 編輯音符<span className="hint">修正辨識錯誤、隱藏和音、記號、歌詞</span>
      </button>
      <div className="pop__scrim" onClick={onClose} />
    </div>
  );
}

function MarkInfo({ mark, onClose }: { mark: { kind: string; x: number; y: number }; onClose: () => void }) {
  const ref = usePopMotion<HTMLDivElement>({ x: mark.x, y: mark.y });
  return (
    <div ref={ref} className="mark-info" role="dialog" aria-label={MARK_INFO[mark.kind]?.[0]} style={{ left: Math.min(Math.max(12, mark.x - 140), window.innerWidth - 292), top: Math.min(mark.y + 14, window.innerHeight - 170) }}>
      <strong>{MARK_INFO[mark.kind]?.[0]}</strong>
      <p>{MARK_INFO[mark.kind]?.[1]}</p>
      <button className="btn btn--small" onClick={onClose}>
        知道了
      </button>
      <div className="pop__scrim" onClick={onClose} />
    </div>
  );
}

function TempoPop({ from, bpm, speed, onSpeed, hands, onHands, onClose }: { from: DOMRect | null; bpm: number; speed: number; onSpeed: (n: number) => void; hands: Hands; onHands: (h: Hands) => void; onClose: () => void }) {
  const ref = usePopMotion<HTMLDivElement>(from);
  return (
    <div ref={ref} className="pop pop--bottom" role="dialog" aria-label="播放速度與聲部">
      <div className="pop__row">
        <strong className="garamond" style={{ fontSize: 20 }}>
          ♩ <Roll value={speed} text={String(Math.round((bpm * speed) / 100))} />
        </strong>
        <span className="sub">原速 ♩ {bpm} 的 {speed}%</span>
      </div>
      <div className="pop__row">
        <button className="btn btn--small" aria-label="減慢 5%" onClick={() => onSpeed(speed - 5)}>
          −
        </button>
        <input type="range" min={40} max={150} step={5} value={speed} onChange={(e) => onSpeed(Number(e.target.value))} aria-label="速度百分比" style={{ flex: 1 }} />
        <button className="btn btn--small" aria-label="加快 5%" onClick={() => onSpeed(speed + 5)}>
          +
        </button>
      </div>
      <div className="pop__row">
        {[50, 75, 90, 100].map((v) => (
          <button key={v} className="chip chip--small" aria-pressed={speed === v} onClick={() => onSpeed(v)}>
            {v}%
          </button>
        ))}
      </div>
      <div className="pop__row">
        <span className="sub" style={{ flex: 'none' }}>
          播放
        </span>
        <div className="seg seg--small" role="radiogroup" aria-label="播放哪一手" style={{ flex: 1 }}>
          {(['both', 'right', 'left'] as Hands[]).map((h) => (
            <button key={h} role="radio" aria-checked={hands === h} onClick={() => onHands(h)} style={{ flex: 1 }}>
              <HandsIcon hands={h} />
              {h === 'both' ? '雙手' : h === 'right' ? '右手' : '左手'}
            </button>
          ))}
        </div>
      </div>
      <div className="pop__scrim" onClick={onClose} />
    </div>
  );
}

function TransposePop({ from, score, value, onChange, onClose }: { from: DOMRect | null; score: Score; value: number; onChange: (n: number) => void; onClose: () => void }) {
  const ref = usePopMotion<HTMLDivElement>(from);
  return (
    <div ref={ref} className="pop pop--bottom" role="dialog" aria-label="移調">
      <div className="pop__row" style={{ justifyContent: 'center', gap: 18 }}>
        <button className="btn" aria-label="降半音" onClick={() => onChange(value - 1)} disabled={value <= -6}>
          −
        </button>
        <div style={{ textAlign: 'center', minWidth: 90 }}>
          <strong className="garamond" style={{ fontSize: 26 }}>
            <Roll value={value} text={transposedKey(score, value)} />
          </strong>
          <div className="sub" style={{ fontSize: 12 }}>
            {value === 0 ? '原調' : `${value > 0 ? '升' : '降'} ${Math.abs(value)} 個半音`}
          </div>
        </div>
        <button className="btn" aria-label="升半音" onClick={() => onChange(value + 1)} disabled={value >= 6}>
          +
        </button>
      </div>
      <p className="hint" style={{ margin: 0, textAlign: 'center' }}>
        譜、音名和播放都會一起換調；原本的樂譜不會被改。
      </p>
      {value !== 0 && (
        <button className="btn btn--small" onClick={() => onChange(0)} style={{ alignSelf: 'center' }}>
          回原調
        </button>
      )}
      <div className="pop__scrim" onClick={onClose} />
    </div>
  );
}

/** Floating over the score while 跟彈 is on: where it thinks you are, and that it hears you. */
function FollowChip({ follow, onOpen, onStop, lines }: { follow: ReturnType<typeof useFollow>; onOpen: () => void; onStop: () => void; lines: boolean }) {
  const info = follow.info;
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (info.status !== 'on') return;
    let raf = 0;
    const loop = () => {
      const l = follow.level();
      if (dot.current) dot.current.style.setProperty('--lv', String(Math.max(0, Math.min(1, l))));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [info.status, follow]);
  const text =
    info.status === 'starting'
      ? '準備跟彈…'
      : info.status === 'error'
        ? (info.error ?? '跟彈打不開')
        : lines
          ? [info.measure ? `第 ${info.measure} 小節` : '跟彈中', info.accuracy !== null ? `${Math.round(info.accuracy * 100)}%` : ''].filter(Boolean).join(' · ')
          : [`跟彈中${info.measure ? ` · 第 ${info.measure} 小節` : ''}`, info.round > 1 || info.accuracy !== null ? `第 ${info.round} 輪` : '', info.accuracy !== null ? `${Math.round(info.accuracy * 100)}%` : '']
              .filter(Boolean)
              .join(' · ');
  return (
    <div className={`follow-chip${info.status === 'error' ? ' follow-chip--error' : ''}${lines ? ' follow-chip--lines' : ''}`} role="status" aria-live="polite">
      <button className="follow-chip__main" onClick={onOpen} aria-label={`${text}，打開練習模式`}>
        {info.status === 'on' && <span ref={dot} className={`follow-chip__dot${info.input === 'midi' ? ' follow-chip__dot--midi' : ''}`} aria-hidden="true" />}
        <span className="ellipsis">{text}</span>
      </button>
      <button className="follow-chip__x" onClick={onStop} aria-label={info.status === 'error' ? '關閉' : '停止跟彈'}>
        <IconClose size={16} />
      </button>
    </div>
  );
}
