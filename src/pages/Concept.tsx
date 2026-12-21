import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { IconBack } from '../components/Icons';
import { MasteryControl } from '../components/theory/Parts';
import { Viz } from '../components/theory/Viz';
import { useAnalyses, useConcepts, useMastery, useScores } from '../hooks/useLibrary';
import { barsText, GROUP_LABEL } from '../lib/music/theory';
import { statusOf, usesOf } from '../lib/theory';

/** One 積木 of the 樂理本: the same move in each song (and key) it came up in. */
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
          <dt>怎麼記</dt>
          <dd>{c.how}</dd>
          {uses.length > 0 && (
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
      <MasteryControl id={id} status={status} note="只有你按了才會變。跟彈時這塊的小節連續兩天彈對 9 成以上，エルマ 會提醒你可以標成熟了。" />
    </div>
  );
}
