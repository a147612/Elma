import { memo } from 'react';
import { FONT_GARAMOND, FONT_SANS } from '../../lib/annot/draw';
import type { Palette } from '../../lib/annot/model';
import { BOX_LABEL_SIZE } from '../../lib/annot/tools';
import { savePageItems } from '../../lib/repo';
import type { AnnotItem } from '../../lib/types';
import { toast } from '../Toast';
import { usePopMotion } from '../usePopMotion';

// エルマ 建議: fingering and key points Claude suggested through the エルマ
// MCP server. They wait in their own layer, drawn dashed in green, until Luke
// taps one and accepts it (it becomes an ordinary mark) or deletes it.

/** Suggestions drawn over one engraved page (page units). Tapping one opens it. */
export const SuggestLayer = memo(function SuggestLayer({ items, w, h, aspect, palette }: { items: AnnotItem[]; w: number; h: number; aspect: number; palette: Palette }) {
  if (!items.length) return null;
  const c = palette.green;
  // Boxes under fingering, so a finger inside a key point can still be tapped.
  const ordered = [...items.filter((i) => i.t === 'box'), ...items.filter((i) => i.t !== 'box')];
  return (
    <svg className="sugg-layer" viewBox={`0 0 1000 ${1000 / aspect}`} width={w} height={h} preserveAspectRatio="none" aria-label="エルマ 建議">
      {ordered.map((it) => {
        if (it.t === 'finger') {
          // Same size as the fingering it becomes once accepted.
          const r = it.size * 0.62;
          return (
            <g key={it.id} data-sugg={it.id.split('~')[0]} className="sugg-item" role="button" aria-label={`建議指法 ${it.text}`}>
              <circle cx={it.x} cy={it.y} r={Math.max(r, 14)} fill="transparent" />
              <circle cx={it.x} cy={it.y} r={r} style={{ fill: 'var(--paper)' }} fillOpacity={0.92} />
              <circle cx={it.x} cy={it.y} r={r} fill={c} fillOpacity={0.1} stroke={c} strokeWidth={1.4} strokeDasharray="3 2.5" />
              <text x={it.x} y={it.y} fontSize={it.size} fontWeight={600} fill={c} fontFamily={FONT_GARAMOND} textAnchor="middle" dominantBaseline="central">
                {it.text}
              </text>
            </g>
          );
        }
        if (it.t === 'box') {
          return (
            // Only the frame and the label take taps: the notes inside stay usable.
            <g key={it.id} data-sugg={it.id.split('~')[0]} className="sugg-item sugg-item--box" role="button" aria-label={`建議重點 ${it.label ?? ''}`}>
              <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={6} fill={c} fillOpacity={0.07} stroke="none" />
              <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={6} fill="none" stroke="transparent" strokeWidth={14} className="sugg-hit" />
              <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={6} fill="none" stroke={c} strokeWidth={2} strokeDasharray="8 6" />
              {it.label && (
                <text x={it.x + 4} y={it.y - 7} fontSize={BOX_LABEL_SIZE} fontWeight={500} fill={c} fontFamily={FONT_SANS} className="sugg-hit">
                  ✦ {it.label}
                </text>
              )}
            </g>
          );
        }
        return null;
      })}
    </svg>
  );
});

function accepted(i: AnnotItem): AnnotItem {
  const { s: _s, why: _w, ...rest } = i;
  return rest as AnnotItem;
}

/** Accept (keep as Luke's own mark) or delete some suggestions; `ids` null = all. */
export async function resolveSuggestions(scoreId: string, all: AnnotItem[], ids: string[] | null, how: 'accept' | 'delete') {
  const hit = (i: AnnotItem) => !!i.s && (!ids || ids.includes(i.id));
  const n = all.filter(hit).length;
  if (!n) return;
  const next = how === 'accept' ? all.map((i) => (hit(i) ? accepted(i) : i)) : all.filter((i) => !hit(i));
  await savePageItems(scoreId, 0, next);
  if (n > 1) toast(how === 'accept' ? `已接受 ${n} 個建議` : `已刪除 ${n} 個建議`);
}

/** One suggestion, opened by a tap. */
export function SuggestPop({ item, x, y, onAccept, onDelete, onClose }: { item: AnnotItem; x: number; y: number; onAccept: () => void; onDelete: () => void; onClose: () => void }) {
  const title = item.t === 'finger' ? `建議指法 ${item.text}` : item.t === 'box' ? `建議重點：${item.label ?? ''}` : '建議';
  const ref = usePopMotion<HTMLDivElement>({ x, y });
  return (
    <div ref={ref} className="mark-info sugg-pop" role="dialog" aria-label={title} style={{ left: Math.min(Math.max(12, x - 140), window.innerWidth - 292), top: Math.min(y + 14, window.innerHeight - 200) }}>
      <span className="sugg-pop__who">エルマ 建議</span>
      <strong>{title}</strong>
      {item.why && <p>{item.why}</p>}
      <div className="sugg-pop__actions">
        <button className="btn btn--small btn--primary" onClick={onAccept}>
          接受
        </button>
        <button className="btn btn--small" onClick={onDelete}>
          刪除
        </button>
      </div>
      <div className="pop__scrim" onClick={onClose} />
    </div>
  );
}

/** In 琴譜資訊: how many suggestions wait, with accept / delete all. */
export function SuggestSummary({ scoreId, all }: { scoreId: string; all: AnnotItem[] }) {
  const pending = all.filter((i) => i.s);
  if (!pending.length) return null;
  const fingers = pending.filter((i) => i.t === 'finger').length;
  const points = pending.length - fingers;
  const parts = [fingers ? `指法 ${fingers}` : '', points ? `重點 ${points}` : ''].filter(Boolean).join('、');
  return (
    <div className="rerun sugg-summary">
      <span className="hint">
        エルマ 建議 {pending.length} 個（{parts}）：綠色虛線標出，點一下可以個別接受或刪除。
      </span>
      <div className="sugg-pop__actions">
        <button className="btn btn--small" onClick={() => void resolveSuggestions(scoreId, all, null, 'accept')}>
          全部接受
        </button>
        <button className="btn btn--small" onClick={() => confirm(`刪除全部 ${pending.length} 個建議？`) && void resolveSuggestions(scoreId, all, null, 'delete')}>
          全部刪除
        </button>
      </div>
    </div>
  );
}
