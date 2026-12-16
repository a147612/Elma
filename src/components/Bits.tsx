import { STATUS_LABEL, difficultyDots } from '../lib/music';
import type { PracticeStatus } from '../lib/types';

export function StatusChip({ status }: { status?: PracticeStatus | null }) {
  if (!status) return null;
  return <span className={`status status--${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Dots({ n }: { n?: number | null }) {
  if (!n) return null;
  return (
    <span className="dots" aria-label={`難度 ${n}`}>
      {difficultyDots(n)}
    </span>
  );
}

export function DifficultyPicker({ value, onChange }: { value: number | null | undefined; onChange: (v: number | null) => void }) {
  return (
    <div className="diff-pick" role="radiogroup" aria-label="難度">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`難度 ${n}`}
          onClick={() => onChange(value === n ? null : n)}
        >
          {value && n <= value ? '●' : '○'}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <span className="switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </span>
  );
}
