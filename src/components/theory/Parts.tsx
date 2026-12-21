import { KIND_LABEL, KIND_ORDER, rangeText, STATUS_LABEL, STATUSES } from '../../lib/music/theory';
import { setMastery } from '../../lib/repo';
import type { MasteryStatus, SongSection } from '../../lib/types';

// Small pieces shared by 看懂這首, the 積木 sheet and the 樂理本.

const PILL: Record<MasteryStatus, string> = { new: 'status--learning', practised: 'status--want', known: 'status--learned' };

export function StatusPill({ status }: { status: MasteryStatus }) {
  return <span className={`status ${PILL[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** 這塊你 還沒練｜練過｜熟了 — changes only when Luke taps it. */
export function MasteryControl({ id, status, note }: { id: string; status: MasteryStatus; note: string }) {
  return (
    <section className="card th-mast">
      <div className="th-row th-row--between">
        <b>這塊你</b>
        <div className="seg th-mast__seg" role="radiogroup" aria-label="這塊積木你練到哪裡">
          {STATUSES.map((s) => (
            <button key={s} role="radio" aria-checked={status === s} onClick={() => s !== status && void setMastery([id], s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <p className="th-note">{note}</p>
    </section>
  );
}

export function kindClass(k: SongSection['kind']): string {
  return `th-k-${k}`;
}

/** 曲子地圖: the sections in play order, as wide as they are long; the same colour is the same music. */
export function SectionMap({ sections, sel, onPick, mini, dots }: { sections: SongSection[]; sel?: number | null; onPick: (i: number) => void; mini?: boolean; /** A small dot on the sections that say why. */ dots?: boolean }) {
  return (
    <div className={`th-map${mini ? ' th-map--mini' : ''}`} role="group" aria-label="曲子地圖">
      {sections.map((s, i) => (
        <button
          key={i}
          className={kindClass(s.kind)}
          style={{ flex: Math.max(1, s.len ?? s.to - s.from + 1) }}
          aria-pressed={sel === i}
          data-why={dots && s.why ? '' : undefined}
          aria-label={`${s.label} 段，${KIND_LABEL[s.kind]}，${s.where || rangeText(s.from, s.to)}${dots && s.why ? '，有寫為什麼' : ''}`}
          onClick={() => onPick(i)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

export function MapLegend({ sections }: { sections: SongSection[] }) {
  const kinds = KIND_ORDER.filter((k) => sections.some((s) => s.kind === k));
  return (
    <div className="th-legend">
      {kinds.map((k) => (
        <span key={k}>
          <i className={kindClass(k)} />
          {KIND_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

export function IconChev({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function IconCheck({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 12.5l4 4 8-9" />
    </svg>
  );
}

export function IconPlay({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5z" />
    </svg>
  );
}

/** 「12月20日」 */
export function shortDate(t: number): string {
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
