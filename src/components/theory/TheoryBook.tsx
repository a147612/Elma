import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAnalyses, useConcepts, useMastery, useScores } from '../../hooks/useLibrary';
import { GROUP_LABEL, GROUP_ORDER, STATUS_LABEL, STATUSES } from '../../lib/music/theory';
import { growthRows, statusOf, usesOf } from '../../lib/theory';
import type { MasteryStatus } from '../../lib/types';
import { IconChev, shortDate, StatusPill } from './Parts';

// 樂理本: every 積木 from the analysed songs, with Luke's own status, and how
// much of each song he already knows. The more songs, the greener a new one starts.

export function TheoryBook() {
  const concepts = useConcepts();
  const mastery = useMastery();
  const analyses = useAnalyses();
  const scores = useScores();
  const [filter, setFilter] = useState<MasteryStatus | 'all'>('all');
  const uses = useMemo(() => (analyses && scores ? usesOf(analyses, scores) : null), [analyses, scores]);
  if (!concepts || !mastery || !analyses || !scores || !uses) return null;

  const ids = [...concepts.keys()].filter((id) => uses.has(id));
  const count = (k: MasteryStatus) => ids.filter((id) => statusOf(mastery, id) === k).length;
  const rows = growthRows(scores, analyses, mastery);

  return (
    <div className="th-book">
      <p className="sub" style={{ margin: 0, fontSize: 14 }}>
        {ids.length ? `收集了 ${ids.length} 塊積木。你標了 ${count('practised')} 塊練過、${count('known')} 塊熟了。` : '分析過的歌，裡面的和弦進行、左手型和節奏會收在這裡。'}
      </p>

      {rows.length > 0 && (
        <section className="card th-card">
          <h3 className="th-h">每首歌，你已經會的部分</h3>
          <div className="th-growth">
            {rows.map((r) => (
              <Link key={r.family} to={`/score/${r.scoreId}?look=1`} className="th-growth__row">
                <span className="th-growth__top">
                  <span className="ellipsis">
                    {r.title} {r.at && <span className="sub">{shortDate(r.at)}</span>}
                  </span>
                  {r.at === null ? (
                    <span className="status status--wait">等 エルマ 分析</span>
                  ) : (
                    <span className="sub">{r.marked === r.total ? `${r.total} 塊都練過了` : `練過 ${r.marked}，還沒練 ${r.total - r.marked}`}</span>
                  )}
                </span>
                {r.at === null ? (
                  <span className="th-growth__bar th-growth__bar--wait" />
                ) : (
                  <span className="th-growth__bar">
                    {r.marked > 0 && <i className="g-known" style={{ flex: r.marked }} />}
                    {r.marked < r.total && <i className="g-new" style={{ flex: r.total - r.marked }} />}
                  </span>
                )}
              </Link>
            ))}
          </div>
          <div className="th-legend">
            <span>
              <i style={{ background: 'var(--ok)' }} />
              你標過練過或熟了
            </span>
            <span>
              <i style={{ background: 'var(--accent)' }} />
              還沒練
            </span>
          </div>
          {rows.some((r) => r.at === null) && <p className="th-note">還沒分析的歌：跟 Claude 說「分析新歌」。</p>}
        </section>
      )}

      {ids.length > 0 ? (
        <>
          <div className="th-filters" role="group" aria-label="依狀態篩選">
            <button className="chip chip--small" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              全部 {ids.length}
            </button>
            {STATUSES.map((k) => (
              <button key={k} className="chip chip--small" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {STATUS_LABEL[k]} {count(k)}
              </button>
            ))}
          </div>
          <section className="card th-card th-lib">
            <div className="th-blocks">
              {GROUP_ORDER.map((g) => {
                const list = ids
                  .filter((id) => concepts.get(id)!.group === g && (filter === 'all' || statusOf(mastery, id) === filter))
                  .sort((x, y) => (uses.get(y)?.length ?? 0) - (uses.get(x)?.length ?? 0) || concepts.get(x)!.createdAt - concepts.get(y)!.createdAt);
                if (!list.length) return null;
                return (
                  <div key={g} className="th-blocks__group">
                    <h4>{GROUP_LABEL[g]}</h4>
                    {list.map((id) => {
                      const c = concepts.get(id)!;
                      const st = statusOf(mastery, id);
                      const songs = uses.get(id) ?? [];
                      return (
                        <Link key={id} to={`/book/${encodeURIComponent(id)}`} className={`th-blk${st !== 'new' ? ' th-blk--known' : ''}`}>
                          <span className="th-blk__name">
                            {c.name}
                            {c.sig && <em>{c.sig}</em>}
                          </span>
                          <span className="th-blk__meta">
                            <span className="th-songdots" aria-hidden="true">
                              {songs.map((u) => (
                                <i key={u.family} />
                              ))}
                            </span>
                            {songs.map((u) => u.title).join('、')}
                          </span>
                          <span className="th-blk__st">
                            <StatusPill status={st} />
                            <IconChev />
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        <section className="card th-card th-empty">
          <h2>樂理本還是空的</h2>
          <p>跟 Claude 說「分析新歌」。エルマ 看懂一首歌之後，裡面可以帶到別首的積木會收在這裡，你自己標練過或熟了。</p>
        </section>
      )}
    </div>
  );
}
