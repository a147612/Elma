import { useState } from 'react';
import { IconLoop } from '../Icons';
import { HAND_LABEL, HAND_ORDER, rangeText, staleBy, KIND_LABEL } from '../../lib/music/theory';
import { setMastery } from '../../lib/repo';
import { markedCount, readsWhy, stepState, type BlockView } from '../../lib/theory';
import type { SongTheory } from '../../hooks/useTheory';
import type { PracticeStep, Progress, Score } from '../../lib/types';
import { toast } from '../Toast';
import { BlockViz, NudgeCard } from './BlockSheet';
import { IconCheck, IconChev, IconPlay, MapLegend, SectionMap, shortDate, StatusPill } from './Parts';
import { Interp, lead as leadLine } from './Why';

// 看懂這首: one sentence that makes the song small, the map of its sections,
// its 積木, and five steps to practise it. A page of its own on a phone, the
// 看懂 tab of the side panel on a wide screen.

type Props = {
  score: Score;
  theory: SongTheory;
  progress: Progress | null | undefined;
  /** 看懂 page (phone) or side panel (wide). */
  variant: 'page' | 'panel';
  /** The loaded score's measure count, when the score is open. */
  measures?: number;
  /** Picked 積木 (panel: marked on the score). */
  sel?: string | null;
  onBlock: (id: string) => void;
  /** Open a 積木's sheet (panel: the details). */
  onDetails?: (id: string) => void;
  onSection: (from: number) => void;
  onStep: (i: number) => void;
  onPracticeBlock?: (id: string) => void;
  onBook: () => void;
};

export function AnalysisView({ score, theory, progress, variant, measures, sel, onBlock, onDetails, onSection, onStep, onPracticeBlock, onBook }: Props) {
  const a = theory.analysis;
  const blocks = theory.blocks;
  const marked = markedCount(a, theory.mastery);
  const total = new Set(blocks.map((b) => b.id)).size;
  const fresh = blocks.filter((b, i) => b.status === 'new' && blocks.findIndex((x) => x.id === b.id) === i).length;
  const stale = staleBy(a, score, measures);
  const [sec, setSec] = useState<number | null>(a.sections.length ? 0 : null);
  const nudged = blocks.filter((b, i) => theory.nudges.includes(b.id) && blocks.findIndex((x) => x.id === b.id) === i);
  const steps = stepState(a, progress, theory.mastery);
  const picked = sel ? blocks.find((b) => b.id === sel) : undefined;
  const reading = readsWhy(a);

  const markAll = () => {
    const ids = [...new Set(blocks.filter((b) => b.status === 'new').map((b) => b.id))];
    if (!ids.length) return;
    void setMastery(ids, 'practised');
    toast(`這首的 ${ids.length} 塊都標成練過了`);
  };

  const lead =
    variant === 'page' ? (
      <section className="card th-card th-lead">
        <div className="th-eyebrow">エルマ 的分析 · {shortDate(a.at)}</div>
        <h2>{a.headline}</h2>
        <div className="th-stats">
          {a.stats.slice(0, 2).map((s, i) => (
            <div className="th-stat" key={i}>
              <b>
                {s.value}
                {s.unit && <small>{s.unit}</small>}
              </b>
              <span>{s.label}</span>
            </div>
          ))}
          <div className="th-stat">
            <b>
              {marked}
              <small>／{total}</small>
            </b>
            <span>積木你練過</span>
          </div>
        </div>
        {(a.note || a.key) && <p className="th-note">{a.note || a.key}</p>}
        {stale && <p className="th-note th-note--warn">{stale}可以請 Claude 再看一次。</p>}
      </section>
    ) : (
      <div className="th-lead th-lead--panel">
        <div className="th-eyebrow">エルマ 的分析 · {shortDate(a.at)}</div>
        <h2>{a.headline}</h2>
        <p className="th-note">{[...a.stats.slice(0, 2).map((s) => `${s.value} ${s.unit ?? ''}${s.label}`), `${total} 塊積木你練過 ${marked} 塊`].join(' · ')}</p>
        {stale && <p className="th-note th-note--warn">{stale}可以請 Claude 再看一次。</p>}
      </div>
    );

  const row = (b: BlockView) => (
    <button
      key={b.n}
      className={`th-blk${b.status !== 'new' ? ' th-blk--known' : ''}`}
      aria-pressed={variant === 'panel' ? sel === b.id : undefined}
      onClick={() => onBlock(b.id)}
    >
      <span className="th-blk__n garamond">{b.n}</span>
      <span className="th-blk__name">
        {b.name}
        {b.sig && <em>{b.sig}</em>}
      </span>
      <span className="th-blk__meta">
        {/* The effect in one line; on the page the hand is the group's heading already. */}
        {[b.effect || (variant === 'panel' ? HAND_LABEL[b.block.hand] : ''), b.block.count?.trim() || `${new Set(b.block.bars).size} 小節`, b.also.length ? `${b.also[0]} 也有` : ''].filter(Boolean).join(' · ')}
      </span>
      <span className="th-blk__st">
        <StatusPill status={b.status} />
        <IconChev />
      </span>
    </button>
  );

  const blockList =
    variant === 'page' ? (
      HAND_ORDER.map((h) => {
        const list = blocks.filter((b) => b.block.hand === h);
        return list.length ? (
          <div key={h} className="th-blocks__group">
            <h4>{HAND_LABEL[h]}</h4>
            {list.map(row)}
          </div>
        ) : null;
      })
    ) : (
      blocks.map(row)
    );

  const stepsCard = a.steps.length > 0 && (
    <section className={variant === 'page' ? 'card th-card' : 'th-panel-sec'}>
      <div className="th-row th-row--between">
        <h3 className="th-h">建議練法</h3>
        <span className="th-note">
          完成 {steps.done.size}／{a.steps.length}
        </span>
      </div>
      <div className="th-steps">
        {a.steps.map((s, i) => (
          <Step key={i} s={s} i={i} state={steps.done.has(i) ? 'done' : steps.skipped.has(i) ? 'skip' : steps.now === i ? 'now' : ''} onStep={() => onStep(i)} />
        ))}
      </div>
    </section>
  );

  const bulk = marked < total && (
    <div className="th-row th-row--between th-bulk">
      <span className="th-note">狀態只有你按了才會變。這首早就練過了？</span>
      <button className="btn btn--small" onClick={markAll}>
        全部標成練過
      </button>
    </div>
  );

  const footer = (
    <section className={variant === 'page' ? 'card th-card th-card--tight' : 'th-panel-sec'}>
      <div className="th-row th-row--between">
        <b>{fresh ? `新學的 ${fresh} 塊會收進樂理本` : '這首的積木都在樂理本裡'}</b>
        <button className="link-btn" onClick={onBook}>
          打開樂理本
        </button>
      </div>
      <p className="th-note">根據 {shortDate(a.at)} 的樂譜分析。看起來怪怪的地方，可以請 Claude 再看一次。</p>
    </section>
  );

  if (variant === 'panel')
    return (
      <div className="th-panel">
        {lead}
        {nudged.map((b) => (
          <NudgeCard key={b.id} b={b} />
        ))}
        {picked && (
          <div className="th-picked">
            <BlockViz b={picked} />
            {(picked.how || picked.effect || picked.block.why) && (
              <dl className="th-qa th-qa--small">
                {(picked.effect || picked.block.why) && (
                  <>
                    <dt>為什麼</dt>
                    <dd className="th-why">
                      {picked.effect && <p className="th-why__lead">{leadLine(picked.effect)}</p>}
                      {picked.block.why && <p>{picked.block.why}</p>}
                    </dd>
                  </>
                )}
                {picked.how && (
                  <>
                    <dt>怎麼記</dt>
                    <dd>{picked.how}</dd>
                  </>
                )}
              </dl>
            )}
            <div className="th-row">
              <button className="btn btn--small th-grow" onClick={() => onDetails?.(picked.id)}>
                說明與狀態
              </button>
              <button className="btn btn--small btn--primary th-grow" onClick={() => onPracticeBlock?.(picked.id)}>
                <IconLoop size={16} />
                練這一塊
              </button>
            </div>
          </div>
        )}
        <div className="th-panel-sec">
          <div className="th-row th-row--between">
            <h3 className="th-h">這首的積木</h3>
            <span className="th-note">點一塊，左邊的譜會標出來</span>
          </div>
          <div className="th-blocks">{blockList}</div>
          {bulk}
        </div>
        {stepsCard}
        {footer}
        {reading && <Interp lyrics={a.lyrics} />}
      </div>
    );

  const s = sec !== null ? a.sections[sec] : null;
  return (
    <div className="th-body">
      {lead}
      {nudged.map((b) => (
        <NudgeCard key={b.id} b={b} />
      ))}
      {a.sections.length > 0 && (
        <section className="card th-card">
          <div className="th-row th-row--between">
            <h3 className="th-h">曲子地圖</h3>
            <span className="th-note">照彈奏順序 · 同色是同一種</span>
          </div>
          <SectionMap sections={a.sections} sel={sec} onPick={setSec} dots />
          <MapLegend sections={a.sections} />
          {s && (
            <div className="th-mapnote">
              <div>
                <b>{s.label} 段</b> <span className="sub">{KIND_LABEL[s.kind]} · {s.where || rangeText(s.from, s.to)}</span>
                <br />
                {s.text}
              </div>
              {s.why && (
                <div className="th-mapnote__why">
                  <span className="th-tag-why">為什麼</span>
                  <span>{s.why}</span>
                </div>
              )}
              <div>
                <button className="btn btn--small" onClick={() => onSection(s.from)}>
                  去這一段
                </button>
              </div>
            </div>
          )}
        </section>
      )}
      <section className="card th-card">
        <div className="th-row th-row--between">
          <h3 className="th-h">這首的積木</h3>
          <span className="th-note">
            還沒練 {total - marked} · 練過或熟了 {marked}
          </span>
        </div>
        <div className="th-blocks">{blockList}</div>
        {bulk}
      </section>
      {stepsCard}
      {footer}
      {reading && <Interp lyrics={a.lyrics} className="th-interp--page" />}
    </div>
  );
}

function Step({ s, i, state, onStep }: { s: PracticeStep; i: number; state: '' | 'done' | 'skip' | 'now'; onStep: () => void }) {
  const tags = [
    ...(s.parts ?? []).map((p) => rangeText(p.from, p.to)),
    ...(s.hand ? [HAND_LABEL[s.hand]] : []),
    ...(s.pct && s.pct < 100 ? [s.ramp ? `${s.pct}% 起，彈對一輪加 5%` : `速度 ${s.pct}%`] : []),
    ...(s.tags ?? []),
    ...(state === 'skip' ? ['積木都熟了，可以跳過'] : []),
  ];
  return (
    <div className={`th-step${state ? ` th-step--${state}` : ''}`}>
      <span className="th-step__c garamond">{state === 'done' ? <IconCheck size={14} /> : i + 1}</span>
      <b>{s.title}</b>
      <p>{s.text}</p>
      <div className="th-step__set">
        {tags.map((t) => (
          <span key={t} className="th-tag">
            {t}
          </span>
        ))}
        {state === 'now' && (
          <button className="btn btn--small btn--primary" onClick={onStep}>
            <IconPlay size={14} />
            練這一步
          </button>
        )}
      </div>
    </div>
  );
}
