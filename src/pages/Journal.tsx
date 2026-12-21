import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EASE, reduced } from '../lib/motion';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { TheoryBook } from '../components/theory/TheoryBook';
import { openScore } from '../lib/openScore';
import { IconBack, IconForward } from '../components/Icons';
import { useScores, useSessions } from '../hooks/useLibrary';
import { dayKey, minutes, monthDay, zhWeekday } from '../lib/format';
import { sumLogs } from '../lib/practice/log';
import type { PracticeLog, Session } from '../lib/types';

const DAY = 24 * 60 * 60 * 1000;

/** 日記｜樂理本: a switch at the top of the tab. */
export function Journal() {
  const [params, setParams] = useSearchParams();
  const book = params.get('book') === '1';
  const pick = (b: boolean) => b !== book && setParams(b ? { book: '1' } : {}, { replace: true });
  return (
    <div className="page page--narrow">
      <div className="page-head th-book-head">
        <h1 className="page-title">{book ? '樂理本' : '日記'}</h1>
        <div className="seg" role="tablist" aria-label="日記或樂理本">
          <button role="tab" aria-selected={!book} onClick={() => pick(false)}>
            日記
          </button>
          <button role="tab" aria-selected={book} onClick={() => pick(true)}>
            樂理本
          </button>
        </div>
      </div>
      {book ? <TheoryBook /> : <Diary />}
    </div>
  );
}

/** 日記: the month at a glance, then what was practiced each day. The monthly 手紙 comes in a later phase. */
function Diary() {
  const since = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime() - 59 * DAY;
  }, []);
  const sessions = useSessions(since);
  const scores = useScores();
  const navigate = useNavigate();

  const days = useMemo(() => {
    const byDay = new Map<string, Session[]>();
    for (const s of sessions ?? []) {
      const k = dayKey(s.startedAt);
      byDay.set(k, [...(byDay.get(k) ?? []), s]);
    }
    return [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([k, list]) => {
        const per = new Map<string, number>();
        const logs = new Map<string, PracticeLog[]>();
        const done = new Map<string, string[]>();
        for (const s of list) {
          per.set(s.scoreId, (per.get(s.scoreId) ?? 0) + s.durationSec);
          if (s.practice) logs.set(s.scoreId, [...(logs.get(s.scoreId) ?? []), s.practice]);
          if (s.done?.length) done.set(s.scoreId, [...(done.get(s.scoreId) ?? []), ...s.done]);
        }
        return {
          k,
          date: new Date(list[0].startedAt),
          total: list.reduce((a, s) => a + s.durationSec, 0),
          songs: [...per.entries()].sort((a, b) => b[1] - a[1]).map(([id, sec]) => {
            const tags = [...(practiceParts(logs.get(id)) ?? []), ...new Set(done.get(id) ?? [])];
            return { id, sec, practice: tags.length ? tags : null };
          }),
        };
      });
  }, [sessions]);

  if (!sessions || !scores) return null;
  const titles = new Map(scores.map((s) => [s.id, s.title]));

  return (
    <>
      {days.length > 0 && <MonthCalendar days={days} />}
      {days.length === 0 ? (
        <div className="card coming">
          <h2>還沒有紀錄</h2>
          <p>打開琴譜練習超過 30 秒，エルマ 就會幫你記下今天練了哪些曲子、多久；用「練習模式」跟彈的話，還會記下彈了幾輪、正確率和哪幾小節常錯。月底的「手紙」會在之後的版本加入。</p>
        </div>
      ) : (
        days.map((d) => (
          <article className="card day" key={d.k} id={`day-${d.k}`}>
            <div className="day__head">
              <span className="day__date">
                {monthDay(d.date)}
                <span className="sub" style={{ fontFamily: 'var(--font-sans)', fontWeight: 400, fontSize: 13, marginLeft: 8 }}>
                  星期{zhWeekday(d.date)}
                </span>
              </span>
              <span className="garamond" style={{ fontStyle: 'italic' }}>
                {minutes(d.total)}
              </span>
            </div>
            <div className="day__songs">
              {d.songs.map(({ id, sec, practice }) => (
                <Link key={id} to={`/score/${id}`} className="day__song" onClick={(e) => openScore(e, id, navigate)}>
                  <span className="day__song-row">
                    <span className="ellipsis">{titles.get(id) ?? '（已刪除的琴譜）'}</span>
                    {/* One piece that day: its minutes are the day's, already in the corner. */}
                    {d.songs.length > 1 && <span className="sub">{minutes(sec)}</span>}
                  </span>
                  {practice && (
                    <span className="day__tags">
                      {practice.map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </article>
        ))
      )}
    </>
  );
}

/** 「跟彈 3 輪」「正確 92%」「第 9–12 小節」「練到 85%」 as separate small tags. */
function practiceParts(logs: PracticeLog[] | undefined): string[] | null {
  if (!logs?.length) return null;
  const sum = sumLogs(logs);
  const parts: string[] = [];
  if (sum.rounds) parts.push(`跟彈 ${sum.rounds} 輪${sum.clean ? `・${sum.clean} 輪彈對` : ''}`);
  else parts.push('跟彈');
  if (sum.accuracy !== null) parts.push(`正確 ${Math.round(sum.accuracy * 100)}%`);
  const loops = [...new Set(logs.filter((l) => l.loop).map((l) => `${l.loop![0]}–${l.loop![1]}`))];
  if (loops.length) parts.push(`第 ${loops.slice(0, 2).join('、')} 小節`);
  const pct = logs.map((l) => l.pct).filter((p): p is number => typeof p === 'number');
  if (pct.length) parts.push(`練到 ${Math.max(...pct)}%`);
  return parts;
}

/** One month at a glance: the more minutes in a day, the fuller its dot. Tap a day to jump to it. */
function MonthCalendar({ days }: { days: { k: string; total: number }[] }) {
  const [offset, setOffset] = useState(0);
  // A later month comes in from the right, an earlier one from the left.
  const grid = useRef<HTMLDivElement>(null);
  const shownOffset = useRef(offset);
  useLayoutEffect(() => {
    const dir = Math.sign(offset - shownOffset.current);
    shownOffset.current = offset;
    if (!dir || !grid.current) return;
    grid.current.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translateX(${dir * 60}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE });
  }, [offset]);
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const byKey = new Map(days.map((d) => [d.k, d.total]));
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array.from({ length: first.getDay() }, () => null), ...Array.from({ length: count }, (_, i) => i + 1)];
  const today = dayKey(now.getTime());
  let practiced = 0;
  let sec = 0;
  for (let d = 1; d <= count; d++) {
    const t = byKey.get(dayKey(new Date(first.getFullYear(), first.getMonth(), d).getTime()));
    if (t) {
      practiced++;
      sec += t;
    }
  }
  // Sessions are kept in view for the last two months.
  const hasEarlier = offset === 0 && days.some((d) => d.k < dayKey(first.getTime()));
  const level = (t: number) => (t >= 45 * 60 ? 4 : t >= 25 * 60 ? 3 : t >= 10 * 60 ? 2 : 1);
  return (
    <section className="card cal" aria-label="月曆">
      <div className="cal__head">
        <button className="icon-btn" aria-label="上個月" disabled={!hasEarlier} onClick={() => setOffset(-1)}>
          <IconBack size={18} />
        </button>
        <div className="cal__title">
          <span className="serif">
            {first.getFullYear()} 年 {first.getMonth() + 1} 月
          </span>
          <span className="sub">{practiced ? `練了 ${practiced} 天・${minutes(sec)}` : '這個月還沒有紀錄'}</span>
        </div>
        <button className="icon-btn" aria-label="下個月" disabled={offset === 0} onClick={() => setOffset(0)}>
          <IconForward size={18} />
        </button>
      </div>
      <div className="cal__grid" aria-hidden="true">
        {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
          <span key={w} className="cal__w">
            {w}
          </span>
        ))}
      </div>
      <div className="cal__grid cal__days" role="grid" ref={grid}>
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} />;
          const k = dayKey(new Date(first.getFullYear(), first.getMonth(), d).getTime());
          const t = byKey.get(k) ?? 0;
          const cls = `cal__day${t ? ` cal__day--${level(t)}` : ''}${k === today ? ' is-today' : ''}`;
          return t ? (
            <button key={k} className={cls} aria-label={`${first.getMonth() + 1}月${d}日，練了 ${minutes(t)}`} onClick={() => document.getElementById(`day-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
              {d}
            </button>
          ) : (
            <span key={k} className={cls}>
              {d}
            </span>
          );
        })}
      </div>
    </section>
  );
}
