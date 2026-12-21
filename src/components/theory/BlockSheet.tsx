import { useNavigate } from 'react-router';
import { Sheet } from '../Sheet';
import { IconLoop } from '../Icons';
import { circled, countText, HAND_LABEL } from '../../lib/music/theory';
import { snoozeNudge, setMastery } from '../../lib/repo';
import { hasWhy, type BlockView } from '../../lib/theory';
import { MasteryControl, StatusPill } from './Parts';
import { Viz, type Tone } from './Viz';
import { Interp, WhyBody } from './Why';

// 一塊積木: what it is and sounds like, why this song uses it here, how to
// remember it, where it is in this song and in others, and Luke's own
// 還沒練｜練過｜熟了. Understand first, then remember: 是什麼 → 為什麼 → 怎麼記.

export function toneOf(b: BlockView): Tone {
  return b.status !== 'new' ? 'known' : b.block.hand === 'right' ? 'warm' : 'plain';
}

export function BlockViz({ b }: { b: BlockView }) {
  const blk = b.block;
  return (
    <Viz
      title={blk.rhythm ? (blk.rhythmBar ? `第 ${blk.rhythmBar} 小節的節奏` : '一小節的節奏') : b.sig || b.name}
      small={blk.rhythm ? undefined : blk.chords}
      keys={blk.keys}
      rhythm={blk.rhythm}
      play={blk.play}
      bpm={blk.bpm}
      tone={toneOf(b)}
    />
  );
}

/** 連續兩天彈對 9 成以上: a question, never a change on its own. */
export function NudgeCard({ b }: { b: BlockView }) {
  return (
    <section className="card th-nudge">
      <p>
        <b>「{b.name}」</b>這兩天跟彈，這幾小節都彈對 9 成以上。要標成熟了嗎？
      </p>
      <div className="th-row">
        <button className="btn btn--small btn--primary" onClick={() => void setMastery([b.id], 'known')}>
          標成熟了
        </button>
        <button className="btn btn--small" onClick={() => void snoozeNudge(b.id)}>
          先不要
        </button>
      </div>
    </section>
  );
}

export function BlockSheet({
  b,
  nudged,
  fromBar,
  lyrics,
  onClose,
  onBar,
  onShow,
  onPractice,
}: {
  b: BlockView;
  nudged?: boolean;
  /** Opened from this measure on the score: its spot comes first. */
  fromBar?: number | null;
  /** The score has lyrics (the reading may quote them). */
  lyrics?: boolean;
  onClose: () => void;
  onBar: (bar: number) => void;
  onShow: () => void;
  onPractice: () => void;
}) {
  const navigate = useNavigate();
  const blk = b.block;
  const bars = [...new Set(blk.bars)].sort((x, y) => x - y);
  const why = hasWhy(b);
  return (
    <Sheet title={`積木 ${circled(b.n)} · ${HAND_LABEL[blk.hand]}`} onClose={onClose}>
      <div className="th-sheet">
        <div className="th-row th-row--between th-row--top">
          <div>
            <h3 className="th-sheet__name">
              {b.name}
              {b.sig && <em>{b.sig}</em>}
            </h3>
            {b.formal && <div className="th-formal">正式名稱：{b.formal}</div>}
          </div>
          <StatusPill status={b.status} />
        </div>
        <BlockViz b={b} />
        {(b.what || b.how || why) && (
          <dl className="th-qa">
            {b.what && (
              <>
                <dt>是什麼</dt>
                <dd>{b.what}</dd>
              </>
            )}
            {why && (
              <>
                <dt>為什麼</dt>
                <dd>
                  <WhyBody b={b} fromBar={fromBar} onBar={onBar} />
                </dd>
              </>
            )}
            {b.how && (
              <>
                <dt>怎麼記</dt>
                <dd>{b.how}</dd>
              </>
            )}
          </dl>
        )}
        <div>
          <div className="th-eyebrow">在這首的第幾小節（{countText(blk)}）</div>
          <div className="th-bars">
            {bars.map((n) => (
              <button key={n} className="garamond" onClick={() => onBar(n)} aria-label={`看第 ${n} 小節`}>
                {n}
              </button>
            ))}
          </div>
        </div>
        {(blk.also || b.also.length > 0) && <div className="th-else">別首也有：{blk.also || b.also.join('、')}</div>}
        <button className="link-btn th-tobook" onClick={() => navigate(`/book/${encodeURIComponent(b.id)}`)}>
          {blk.why ? '在樂理本看這塊積木：每首歌怎麼用它' : '在樂理本看這塊積木'}
        </button>
        {nudged && <NudgeCard b={b} />}
        <MasteryControl id={b.id} status={b.status} note="只有你按了才會變。匯入、分析、練完一步都不會自動改。" />
        <div className="th-row">
          <button className="btn th-grow" onClick={onShow}>
            在譜上看
          </button>
          <button className="btn btn--primary th-grow" onClick={onPractice}>
            <IconLoop size={18} />
            練這一塊
          </button>
        </div>
        {(blk.why || blk.spots?.length || blk.alt || blk.effect) && <Interp lyrics={lyrics} />}
      </div>
    </Sheet>
  );
}
