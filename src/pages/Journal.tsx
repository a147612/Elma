import { useMemo } from 'react';
import { Link } from 'react-router';
import { useScores, useSessions } from '../hooks/useLibrary';
import { dayKey, minutes, monthDay, zhWeekday } from '../lib/format';
import { sumLogs } from '../lib/practice/log';
import type { PracticeLog, Session } from '../lib/types';

const DAY = 24 * 60 * 60 * 1000;

/** 日記: what was practiced each day. The monthly 手紙 comes in a later phase. */
export function Journal() {
  const since = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime() - 59 * DAY;
  }, []);
  const sessions = useSessions(since);
  const scores = useScores();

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
        for (const s of list) {
          per.set(s.scoreId, (per.get(s.scoreId) ?? 0) + s.durationSec);
          if (s.practice) logs.set(s.scoreId, [...(logs.get(s.scoreId) ?? []), s.practice]);
        }
        return {
          k,
          date: new Date(list[0].startedAt),
          total: list.reduce((a, s) => a + s.durationSec, 0),
          songs: [...per.entries()].sort((a, b) => b[1] - a[1]).map(([id, sec]) => ({ id, sec, practice: practiceLine(logs.get(id)) })),
        };
      });
  }, [sessions]);

  if (!sessions || !scores) return null;
  const titles = new Map(scores.map((s) => [s.id, s.title]));
  const month = days.filter((d) => d.date.getMonth() === new Date().getMonth() && d.date.getFullYear() === new Date().getFullYear());
  const monthSec = month.reduce((a, d) => a + d.total, 0);

  return (
    <div className="page page--narrow">
      <div className="page-head">
        <h1 className="page-title">日記</h1>
        {month.length > 0 && (
          <span className="sub" style={{ fontSize: 13 }}>
            這個月 {month.length} 天 · {minutes(monthSec)}
          </span>
        )}
      </div>
      {days.length === 0 ? (
        <div className="card coming">
          <h2>還沒有紀錄</h2>
          <p>打開琴譜練習超過 30 秒，エルマ 就會幫你記下今天練了哪些曲子、多久；用「練習模式」跟彈的話，還會記下彈了幾輪、正確率和哪幾小節常錯。月底的「手紙」會在之後的版本加入。</p>
        </div>
      ) : (
        days.map((d) => (
          <article className="card day" key={d.k}>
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
                <Link key={id} to={`/score/${id}`} className="day__song">
                  <span className="day__song-row">
                    <span className="ellipsis">{titles.get(id) ?? '（已刪除的琴譜）'}</span>
                    <span className="sub">{minutes(sec)}</span>
                  </span>
                  {practice && <span className="day__practice">{practice}</span>}
                </Link>
              ))}
            </div>
          </article>
        ))
      )}
    </div>
  );
}

/** 「跟彈 3 輪 · 正確 92% · 循環 第 9–12 小節 · 練到 85%」 */
function practiceLine(logs: PracticeLog[] | undefined): string | null {
  if (!logs?.length) return null;
  const sum = sumLogs(logs);
  const parts: string[] = [];
  if (sum.rounds) parts.push(`跟彈 ${sum.rounds} 輪${sum.clean ? `（${sum.clean} 輪彈對）` : ''}`);
  else parts.push('跟彈');
  if (sum.accuracy !== null) parts.push(`正確 ${Math.round(sum.accuracy * 100)}%`);
  const loops = [...new Set(logs.filter((l) => l.loop).map((l) => `${l.loop![0]}–${l.loop![1]}`))];
  if (loops.length) parts.push(`循環 第 ${loops.slice(0, 2).join('、')} 小節`);
  const pct = logs.map((l) => l.pct).filter((p): p is number => typeof p === 'number');
  if (pct.length) parts.push(`練到 ${Math.max(...pct)}%`);
  return parts.join(' · ');
}
