import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { IconBack } from '../components/Icons';
import { MasteryControl } from '../components/theory/Parts';
import { Viz } from '../components/theory/Viz';
import { Interp, lead } from '../components/theory/Why';
import { useAnalyses, useConcepts, useMastery, useScores } from '../hooks/useLibrary';
import { barsText, countText, GROUP_LABEL } from '../lib/music/theory';
import { statusOf, usesOf } from '../lib/theory';

/** One 積木 of the 樂理本: the same move in each song (and key) it came up in, and how each song uses it. */
export function Concept() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const concepts = useConcepts();
  const mastery = useMastery();
  const analyses = useAnalyses();
  const scores = useScores();
  const uses = useMemo(() => (analyses && scores ? usesOf(analyses, scores).get(id) ?? [] : null), [analyses, scores, id]);
  if (!concepts || !mastery || !uses) return null;
  const c = concepts.get(id);
  const back = () => (history.length > 1 ? navigate(-1) : navigate('/journal?book=1'));
  if (!c)
    return (
      <div className="page page--narrow">
        <div className="empty">
          <h2>找不到這塊積木</h2>
          <button className="btn" onClick={() => navigate('/journal?book=1', { replace: true })}>
            回到樂理本
          </button>
        </div>
      </div>
    );
  const status = statusOf(mastery, id);
  const tone = status !== 'new' ? 'known' : 'plain';
  const pictured = uses.filter((u) => u.block.keys || u.block.rhythm);
  // 每首歌怎麼用它, once any song says why it uses this 積木 (it replaces 在哪裡).
  const told = uses.some((u) => u.block.why);
  const lyrics = new Map((analyses ?? []).map((a) => [a.id, !!a.lyrics]));
  return (
    <div className="page page--narrow th-concept">
      <div className="th-row">
        <button className="icon-btn" aria-label="回到樂理本" onClick={back}>
          <IconBack size={22} />
        </button>
        <span className="serif" style={{ fontWeight: 700 }}>
          樂理本
        </span>
      </div>
      <div>
        <div className="th-eyebrow">
          {GROUP_LABEL[c.group]} · 出現在 {uses.length} 首
        </div>
        <h1>
          {c.name}
          {c.sig && <span> {c.sig}</span>}
        </h1>
        {c.formal && <div className="th-formal">正式名稱：{c.formal}</div>}
      </div>
      {pictured.length > 0 && (
        <div className="th-keys2">
          {pictured.map((u) => (
            <Viz
              key={u.family}
              small={`${u.title}${u.key ? ` · ${u.key}` : ''}`}
              keys={u.block.keys}
              rhythm={u.block.keys ? null : u.block.rhythm}
              play={u.block.play}
              bpm={u.block.bpm}
              tone={tone}
              where={barsText(u.block.bars)}
            />
          ))}
        </div>
      )}
      {c.tryKey && <p className="th-note" style={{ fontSize: 13 }}>{c.tryKey}</p>}
      <section className="card th-card th-card--tight">
        <dl className="th-qa">
          <dt>是什麼</dt>
          <dd>{c.what}</dd>
          {(c.effect || c.principle) && (
            <>
              <dt>為什麼</dt>
              <dd className="th-why">
                {c.effect && <p className="th-why__lead">{lead(c.effect)}</p>}
                {c.principle && <p>{c.principle}</p>}
              </dd>
            </>
          )}
          <dt>怎麼記</dt>
          <dd>{c.how}</dd>
          {uses.length > 0 && !told && (
            <>
              <dt>在哪裡</dt>
              <dd>
                {uses.map((u, i) => (
                  <span key={u.family}>
                    {i > 0 && '；'}
                    <Link to={`/score/${u.scoreId}?look=1`} className="link-btn" style={{ padding: 0 }}>
                      {u.title}
                    </Link>{' '}
                    {barsText(u.block.bars)}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
      </section>
      {told && (
        <section className="card th-card">
          <div className="th-row th-row--between">
            <h3 className="th-h">每首歌怎麼用它</h3>
            <span className="th-note">{uses.length} 首</span>
          </div>
          <div className="th-uses">
            {uses.map((u) => (
              <div key={u.family} className="th-use">
                <span className="th-note">{[u.title, u.key, countText(u.block)].filter(Boolean).join(' · ')}</span>
                {(u.block.effect || c.effect) && <b className="th-use__lead">{u.block.effect || c.effect}</b>}
                {u.block.why ? <p>{u.block.why}</p> : <p className="th-note">這首還沒寫為什麼。</p>}
                <Link to={`/score/${u.scoreId}?look=1&block=${encodeURIComponent(id)}`} className="link-btn th-use__go">
                  看這首的說明
                </Link>
              </div>
            ))}
          </div>
          {uses.length === 1 && <p className="th-note">現在只有 1 首用到。下一首歌出現同一塊時，這裡會多一段，可以比較兩首的用法。</p>}
          <Interp lyrics={uses.some((u) => u.block.why && lyrics.get(u.scoreId))} />
        </section>
      )}
      <MasteryControl id={id} status={status} note="只有你按了才會變。跟彈時這塊的小節連續兩天彈對 9 成以上，エルマ 會提醒你可以標成熟了。" />
    </div>
  );
}
