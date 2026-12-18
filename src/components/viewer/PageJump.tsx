import { useState } from 'react';
import { Sheet } from '../Sheet';

type Props = {
  total: number;
  current: number;
  onPick: (page: number) => void;
  onClose: () => void;
  /** Playable scores: jump to a measure as well. */
  measures?: { count: number; onPick: (measure: number) => void; /** ▶ then starts at that measure. */ cue?: boolean };
};

/** Pick a page (or a measure) to go to. Opened from the page number in the header. */
export function PageJumpSheet({ total, current, onPick, onClose, measures }: Props) {
  const [m, setM] = useState('');
  const n = Number(m);
  const okMeasure = measures && Number.isInteger(n) && n >= 1 && n <= measures.count;
  return (
    <Sheet title="跳到" onClose={onClose}>
      {measures && (
        <form
          className="page-jump__measure"
          onSubmit={(e) => {
            e.preventDefault();
            if (!okMeasure) return;
            measures.onPick(n);
            onClose();
          }}
        >
          <label className="page-jump__label" htmlFor="jump-measure">
            小節（共 {measures.count} 小節）
          </label>
          <div className="page-jump__row">
            <input id="jump-measure" type="number" inputMode="numeric" min={1} max={measures.count} value={m} onChange={(e) => setM(e.target.value)} placeholder="例如 39" />
            <button className="btn btn--primary" type="submit" disabled={!okMeasure}>
              跳過去
            </button>
          </div>
          {measures.cue && <p className="hint page-jump__hint">跳過去之後按 ▶，就從這一小節開始播。也可以直接長按譜上的小節。</p>}
        </form>
      )}
      {total > 0 && <div className="page-jump__label">頁</div>}
      <div className="page-jump__grid" role="list">
        {Array.from({ length: total }, (_, i) => i + 1).map((p) => (
          <button
            key={p}
            role="listitem"
            className={`page-jump__page garamond${p === current ? ' is-current' : ''}`}
            aria-current={p === current ? 'page' : undefined}
            onClick={() => {
              onPick(p);
              onClose();
            }}
          >
            {p}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** The "第 3 / 12 頁" text in a viewer header, as a button that opens the jump sheet. */
export function PageButton({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button className="viewer__pages" onClick={onClick} aria-label={`${text}，選擇要跳到哪一頁`}>
      {text}
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
