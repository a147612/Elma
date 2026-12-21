import { useLayoutEffect, useMemo, useRef } from 'react';
import { EASE, reduced } from '../lib/motion';
import { Link, useNavigate } from 'react-router';
import { ScoreThumb } from '../components/ScoreThumb';
import { openSongMenu, useHold } from '../components/SongMenu';
import { IconPlus } from '../components/Icons';
import { useImport } from '../components/ImportSheet';
import { useAnalyses, useMastery, useProgressMap, useScores, useSessions } from '../hooks/useLibrary';
import { IconChev } from '../components/theory/Parts';
import { conceptsOf, markedCount } from '../lib/theory';
import { useLayout } from '../hooks/useLayout';
import { dayAndTime, dayKey, homeDate, minutes, relative, zhWeekday } from '../lib/format';
import { keyLabel } from '../lib/music';
import type { Analysis, Mastery, Progress, Score, Session } from '../lib/types';
import { openScore } from '../lib/openScore';
import { reloadedForUpdate } from '../lib/appUpdate';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Only once each time the app opens: coming back to this tab, or the reload that swaps in a new version, does not replay it. */
let drawnIn = false;

/** The week's dots light up left to right. */
function useDrawIn(ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ready || drawnIn || reloadedForUpdate()) return;
    drawnIn = true;
    const root = ref.current;
    if (!root || reduced()) return;
    root.querySelectorAll<HTMLElement>('.week__dot').forEach((d, n) =>
      d.animate([{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 250 + n * 70, fill: 'backwards', easing: EASE }),
    );
  }, [ready]);
  return ref;
}

/** A few stars in the night-sky card (dark theme), each with its own slow breath. */
const STARS: [number, number][] = [
  [12, 18],
  [28, 40],
  [47, 12],
  [63, 30],
  [78, 10],
  [90, 46],
  [38, 64],
  [70, 58],
  [20, 74],
  [55, 44],
];
function Stars() {
  return (
    <span className="hero__stars" aria-hidden="true">
      {STARS.map(([l, t], n) => (
        <i key={n} style={{ left: `${l}%`, top: `${t}%`, ['--d' as string]: `${3.5 + (n % 4) * 1.3}s`, ['--o' as string]: `${-n * 0.9}s` }} />
      ))}
    </span>
  );
}

export function Home() {
  const scores = useScores();
  const progress = useProgressMap();
  const { layout } = useLayout();
  const { openImport } = useImport();
  const navigate = useNavigate();
  const since = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime() - 6 * 24 * 60 * 60 * 1000;
  }, []);
  const sessions = useSessions(since);

  const recent = useMemo(() => {
    if (!scores || !progress) return [];
    const byId = new Map(scores.map((s) => [s.id, s]));
    return [...progress.values()]
      .filter((p) => byId.has(p.id))
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .map((p) => ({ score: byId.get(p.id)!, p }));
  }, [scores, progress]);

  const drawRef = useDrawIn(!!scores && !!progress && !!sessions);
  if (!scores || !progress) return null;
  const cur = recent[0];
  const recentCount = layout === 'phone' ? 3 : 6;

  return (
    <div className="page" ref={drawRef}>
      <header className="home-head">
        <p className="date">{homeDate()}</p>
        <h1>エルマ</h1>
        <p className="tagline">今天也沿著譜，慢慢走一段路。</p>
      </header>

      <div className="home-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {cur ? (() => {
            const week = weekOf(cur.score.id, sessions ?? [], since);
            return (
            <Link to={`/score/${cur.score.id}`} className="hero hero--link" aria-label={`上次練習 ${cur.score.title}，打開琴譜`} onClick={(e) => openScore(e, cur.score.id, navigate)}>
              <Stars />
              <Rings />
              <div className="hero__top">
                <span>上次練習</span>
                <span>{dayAndTime(cur.p.lastOpenedAt)}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <h2>{cur.score.title}</h2>
                <p>{heroMeta(cur.score)}</p>
              </div>
              {week && (
                <div className="hero__stats">
                  <span>最近 7 天練了 {week.days} 天</span>
                  <span>共 {minutes(week.sec)}</span>
                </div>
              )}
              <span className="hero__primary">打開琴譜</span>
            </Link>
            );
          })() : (
            <section className="hero" aria-label="開始">
              <Stars />
              <Rings />
              <div className="hero__top">
                <span>歡迎</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <h2>{scores.length ? '挑一首開始練吧' : '放進第一份琴譜'}</h2>
                <p>{scores.length ? '上次練的曲子會放在這裡，一按就打開。' : 'PDF、圖片或直接拍照都可以。'}</p>
              </div>
              <div className="hero__actions">
                {scores.length ? (
                  <Link to="/library" className="hero__primary">
                    打開譜庫
                  </Link>
                ) : (
                  <button className="hero__primary" onClick={() => openImport()}>
                    <IconPlus size={18} />
                    匯入琴譜
                  </button>
                )}
              </div>
            </section>
          )}

          <AnalysisCard scores={scores} progress={progress} />

          {/* The card above is the latest one: the list starts from the one before it. */}
          {recent.length > 1 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="section-head">
                <h2 className="section-title">最近開啟</h2>
                <Link to="/library?sort=recent" className="link-btn">
                  全部
                </Link>
              </div>
              <div className="recents">
                {recent.slice(1, 1 + recentCount).map(({ score, p }) => (
                  <RecentCard key={score.id} score={score} when={relative(p.lastOpenedAt)} />
                ))}
              </div>
            </section>
          )}
        </div>

        <JournalCard sessions={sessions ?? []} scores={scores} since={since} />
      </div>
    </div>
  );
}

/** This score's practice in the last 7 days (today and the 6 before): on how many days, and how long. */
function weekOf(scoreId: string, sessions: Session[], since: number): { days: number; sec: number } | null {
  const mine = sessions.filter((s) => s.scoreId === scoreId && s.startedAt >= since && s.durationSec > 0);
  if (!mine.length) return null;
  return { days: new Set(mine.map((s) => dayKey(s.startedAt))).size, sec: mine.reduce((a, s) => a + s.durationSec, 0) };
}

function heroMeta(s: Score) {
  return [s.composer, s.arranger && `編曲 ${s.arranger}`, s.difficulty && `難度 ${s.difficulty}`, s.key && keyLabel(s.key)]
    .filter(Boolean)
    .join(' · ');
}

function Rings() {
  return (
    <svg className="hero__rings" width="150" height="150" viewBox="0 0 150 150" fill="none" aria-hidden="true">
      <circle cx="75" cy="75" r="56" stroke="currentColor" strokeWidth="1" />
      <circle cx="75" cy="75" r="40" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

function JournalCard({ sessions, scores, since }: { sessions: Session[]; scores: Score[]; since: number }) {
  const today = dayKey(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = since + i * 24 * 60 * 60 * 1000;
    const k = dayKey(t);
    return { k, label: k === today ? '今' : zhWeekday(new Date(t)), on: sessions.some((s) => dayKey(s.startedAt) === k) };
  });
  const practiced = days.filter((d) => d.on).length;
  const todays = sessions.filter((s) => dayKey(s.startedAt) === today);
  const todaySec = todays.reduce((a, s) => a + s.durationSec, 0);
  const titles = [...new Set(todays.map((s) => scores.find((x) => x.id === s.scoreId)?.title).filter(Boolean))];
  const weekSec = sessions.filter((s) => s.startedAt >= Date.now() - WEEK_MS).reduce((a, s) => a + s.durationSec, 0);

  return (
    <Link to="/journal" className="card journal-card">
      <div className="section-head">
        <span className="serif" style={{ fontWeight: 700, fontSize: 16 }}>
          今日的日記
        </span>
        <span className="sub" style={{ fontSize: 13 }}>
          最近 7 天練了 {practiced} 天
        </span>
      </div>
      <div className="week">
        {days.map((d) => (
          <div className="week__day" key={d.k}>
            <span>{d.label}</span>
            <span className={`week__dot${d.on ? ' week__dot--on' : ''}`} />
          </div>
        ))}
      </div>
      <p className="sub" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
        {todaySec > 0
          ? `今天 ${minutes(todaySec)} · ${titles.slice(0, 2).join('、')}`
          : weekSec > 0
            ? `這週一共 ${minutes(weekSec)}，今天還沒打開琴譜。`
            : '打開琴譜練習，這裡就會慢慢寫滿。'}
      </p>
    </Link>
  );
}

const FORTNIGHT = 14 * 24 * 60 * 60 * 1000;

/** A song エルマ has just analysed, until it is opened in 看懂. */
function AnalysisCard({ scores, progress }: { scores: Score[]; progress: Map<string, Progress> }) {
  const analyses = useAnalyses();
  const mastery = useMastery();
  const pick = useMemo(() => {
    if (!analyses) return null;
    const byId = new Map(scores.map((s) => [s.id, s]));
    const fresh = analyses
      .filter((a) => byId.has(a.id) && a.at > Date.now() - FORTNIGHT && progress.get(a.id)?.analysisSeen !== a.at)
      .sort((x, y) => y.at - x.at);
    return fresh[0] ? { a: fresh[0], score: byId.get(fresh[0].id)! } : null;
  }, [analyses, scores, progress]);
  if (!pick || !mastery) return null;
  return <AnalysisCardBody a={pick.a} score={pick.score} mastery={mastery} />;
}

function AnalysisCardBody({ a, score, mastery }: { a: Analysis; score: Score; mastery: Map<string, Mastery> }) {
  const total = conceptsOf(a).length;
  const marked = markedCount(a, mastery);
  return (
    <Link to={`/score/${score.id}?look=1`} className="card th-home">
      <span className="th-row th-row--between">
        <span className="th-eyebrow">エルマ 看完這首了</span>
        <span className="status status--learning">新的分析</span>
      </span>
      <h3>看懂「{score.title}」</h3>
      <p>
        {a.headline.replace(/[。．.！!]$/, '')}。{total} 塊積木裡，{marked} 塊是你標過練過的。
      </p>
      <span className="th-home__go">
        看懂這首 <IconChev size={15} />
      </span>
    </Link>
  );
}

function RecentCard({ score, when }: { score: Score; when: string }) {
  const hold = useHold(() => openSongMenu(score.id));
  const navigate = useNavigate();
  return (
    <Link to={`/score/${score.id}`} className="recent" {...hold} onClick={(e) => openScore(e, score.id, navigate)}>
      <ScoreThumb score={score} style={{ height: 100, borderRadius: 12 }} />
      <span className="t ellipsis">{score.title}</span>
      <span className="w">{when}</span>
    </Link>
  );
}
