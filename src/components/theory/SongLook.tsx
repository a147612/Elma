import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { IconBack } from '../Icons';
import { HeartButton } from '../HeartButton';
import { ViewSwitch } from '../music/Omr';
import { useSongTheory } from '../../hooks/useTheory';
import { keyLabel } from '../../lib/music';
import { closeScore } from '../../lib/openScore';
import { updateProgress, updateScore } from '../../lib/repo';
import { blockCoach, stepCoach, type CoachReq } from '../../lib/theory';
import type { Progress, Score } from '../../lib/types';
import { AnalysisView } from './AnalysisView';
import { BlockSheet } from './BlockSheet';

// 看懂 on a phone: a view of its own beside 樂譜｜原譜, read top to bottom.

export function SongLook({
  score,
  progress,
  pages,
  onLook,
  onCoach,
  onShow,
  startBlock,
}: {
  score: Score;
  progress: Progress | null | undefined;
  pages: boolean;
  onLook: (on: boolean) => void;
  /** 練這一步 / 練這一塊: set up on the score. */
  onCoach: (c: CoachReq) => void;
  /** Go to the score at a measure, with this 積木 picked (or none). */
  onShow: (bar: number, concept: string | null) => void;
  /** Open with this 積木's sheet (from the 樂理本's 看這首的說明). */
  startBlock?: string | null;
}) {
  const navigate = useNavigate();
  const theory = useSongTheory(score);
  const [sheet, setSheet] = useState<string | null>(startBlock ?? null);
  const at = theory?.analysis.at;
  // The home card about a new analysis has been answered.
  useEffect(() => {
    if (at && progress?.analysisSeen !== at) void updateProgress(score.id, { analysisSeen: at });
  }, [at, progress?.analysisSeen, score.id]);

  const sub = [score.key && keyLabel(score.key), score.timeSig, score.tempo && `♩${score.tempo}`].filter(Boolean).join(' · ');
  const b = sheet && theory ? theory.blocks.find((x) => x.id === sheet) : undefined;
  return (
    <div className="viewer th-look">
      <header className="viewer__head">
        <button className="icon-btn" aria-label="返回" onClick={() => closeScore(score.id, navigate)}>
          <IconBack size={22} />
        </button>
        <div className="viewer__title">
          <h1 className="ellipsis">{score.title}</h1>
          <div className="viewer__sub">{sub && <span className="ellipsis">{sub}</span>}</div>
        </div>
        <HeartButton on={!!score.favorite} onToggle={() => void updateScore(score.id, { favorite: !score.favorite })} />
      </header>
      <div className="viewer__chips">
        <div className="layer-chips">
          <ViewSwitch score={score} view="look" pages={pages} onLook={onLook} />
        </div>
      </div>
      <div className="th-look__scroll">
        {theory === undefined ? null : theory === null ? (
          <section className="card th-card th-empty">
            <h2>エルマ 還沒分析這首</h2>
            <p>跟 Claude 說「分析新歌」，看完就會出現在這裡：這首由哪幾段組成、有哪些可以帶到別首的積木，和建議的練法。</p>
          </section>
        ) : (
          <AnalysisView
            score={score}
            theory={theory}
            progress={progress}
            variant="page"
            onBlock={setSheet}
            onSection={(from) => onShow(from, null)}
            onStep={(i) => onCoach(stepCoach(theory.analysis, i))}
            onBook={() => navigate('/journal?book=1')}
          />
        )}
      </div>
      {b && (
        <BlockSheet
          b={b}
          nudged={theory?.nudges.includes(b.id)}
          lyrics={theory?.analysis.lyrics}
          onClose={() => setSheet(null)}
          onBar={(bar) => onShow(bar, b.id)}
          onShow={() => onShow(b.block.bars[0] ?? 1, b.id)}
          onPractice={() => theory && onCoach(blockCoach(theory.analysis, b))}
        />
      )}
    </div>
  );
}
