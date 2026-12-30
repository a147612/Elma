import { memo, useCallback } from 'react';
import { FONT_GARAMOND, FONT_SANS } from '../../lib/annot/draw';
import type { Palette } from '../../lib/annot/model';
import { BOX_LABEL_SIZE } from '../../lib/annot/tools';
import { savePageItems } from '../../lib/repo';
import type { AnnotItem } from '../../lib/types';
import { toast } from '../Toast';
import { usePopMotion } from '../usePopMotion';

// エルマ 建議: fingering and key points Claude suggested through the エルマ
// MCP server. They wait in their own layer, drawn in green, until Luke
// taps one and accepts it (it becomes an ordinary mark) or deletes it.

/** Suggestions drawn over one engraved page (page units). Tapping one opens it. */
export const SuggestLayer = memo(function SuggestLayer({ items, w, h, aspect, palette, selected }: { items: AnnotItem[]; w: number; h: number; aspect: number; palette: Palette; selected?: string[] }) {
  if (!items.length) return null;
  const c = palette.green;
  // Boxes under fingering, so a finger inside a key point can still be tapped.
  const ordered = [...items.filter((i) => i.t === 'box'), ...items.filter((i) => i.t !== 'box')];
  // A fingertip's reach: 40 px across, whatever the page's size on screen.
  const reach = (20 * 1000) / Math.max(1, w);
  return (
    <svg className="sugg-layer" viewBox={`0 0 1000 ${1000 / aspect}`} width={w} height={h} preserveAspectRatio="none" aria-label="エルマ 建議">
      {ordered.map((it) => {
        if (it.t === 'finger') {
          // A green digit on a soft green dot, as wide as the room Verovio kept:
          // the fingers of a chord just touch. Accepted, it is Luke's own blue digit.
          const r = it.size * 0.47;
          const on = !!selected?.includes(it.id);
          return (
            <g key={it.id} data-sugg={it.id.split('~')[0]} className="sugg-item" role="button" aria-label={`建議指法 ${it.text}`}>
              <circle cx={it.x} cy={it.y} r={Math.max(r, reach)} fill="transparent" />
              <circle data-ink cx={it.x} cy={it.y} r={r} fill={c} fillOpacity={on ? 0.34 : 0.17} stroke={on ? c : 'none'} strokeWidth={on ? 1.2 : 0} />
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

/**
 * One suggestion opened by a tap, or the fingers stacked on one chord (`group`,
 * top first), which are accepted or deleted together. Fingering opens under
 * its line of music (`line`, screen px), above it when there is no room.
 */
export function SuggestPop({
  item,
  group,
  noteName,
  line,
  x,
  y,
  onAccept,
  onDelete,
  onClose,
}: {
  item: AnnotItem;
  group?: AnnotItem[];
  noteName?: (it: AnnotItem) => string;
  line?: { top: number; bottom: number };
  x: number;
  y: number;
  onAccept: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const all = group?.length ? group : [item];
  const fingers = all.filter((i) => i.t === 'finger') as (AnnotItem & { t: 'finger' })[];
  const names = fingers.map((f) => noteName?.(f) ?? '').filter(Boolean);
  const title = item.t === 'finger' ? `建議指法 ${fingers.map((f) => f.text).join('・')}` : item.t === 'box' ? `建議重點：${item.label ?? ''}` : '建議';
  const why = all.map((i) => i.why).find(Boolean);
  const ref = usePopMotion<HTMLDivElement>({ x, y });
  // Placed once it is drawn (its height depends on the reason), before it grows in.
  const place = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      if (!el) return;
      const h = el.offsetHeight;
      const vh = window.innerHeight;
      const top =
        item.t === 'finger' && line && line.bottom + 8 + h <= vh - 8
          ? line.bottom + 8
          : item.t === 'finger' && line && line.top - 8 - h >= 8
            ? line.top - 8 - h
            : Math.max(8, Math.min(y + 14, vh - h - 8));
      el.style.top = `${Math.round(top)}px`;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <div ref={place} className="mark-info sugg-pop" role="dialog" aria-label={title} style={{ left: Math.min(Math.max(12, x - 140), window.innerWidth - 292) }}>
      <span className="sugg-pop__who">エルマ 建議</span>
      <strong>
        {title}
        {names.length > 0 && <span className="sugg-pop__notes">{names.join('・')}</span>}
      </strong>
      {why && <p>{why}</p>}
      <div className="sugg-pop__actions">
        <button className="btn btn--small btn--primary" onClick={onAccept}>
          {fingers.length > 1 ? `接受這 ${fingers.length} 個` : '接受'}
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
        エルマ 建議 {pending.length} 個（{parts}）：綠色標出，點一下可以個別接受或刪除。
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
