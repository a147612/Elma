import { IconClose } from '../Icons';
import { rangeText } from '../../lib/music/theory';
import type { CoachReq } from '../../lib/theory';
import { IconCheck } from './Parts';

// Over the score while a step (or a 積木) is being practised: what to say or
// watch for, 練好了 when done (written to the 日記), × to stop.

export function Coach({ coach, onDone, onClose, onPart, compact }: { coach: CoachReq; onDone: () => void; onClose: () => void; onPart: (i: number) => void; compact?: boolean }) {
  const many = coach.parts.length > 1;
  return (
    <div className={`th-coach${compact ? ' th-coach--compact' : ''}`} role="status">
      <div className="th-grow">
        <b className="ellipsis">{coach.title}</b>
        {!compact && <span>{coach.cue}</span>}
        {many && (
          <span className="th-coach__parts">
            {coach.parts.map((p, i) => (
              <button key={i} className="chip chip--small" aria-pressed={i === coach.part} onClick={() => onPart(i)}>
                {rangeText(p.from, p.to)}
              </button>
            ))}
          </span>
        )}
      </div>
      <button className="btn btn--small th-coach__done" onClick={onDone}>
        <IconCheck size={15} />
        練好了
      </button>
      <button className="icon-btn th-coach__x" aria-label="不練了，回到原本的設定" onClick={onClose}>
        <IconClose size={18} />
      </button>
    </div>
  );
}
