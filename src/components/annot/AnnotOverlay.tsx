import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  itemAt,
  itemBBox,
  lassoSelect,
  layerOf,
  moveItem,
  PAGE_W,
  q,
  rectFrom,
  unionRect,
  type Palette,
  type Rect,
} from '../../lib/annot/model';
import {
  FINGER_SIZE,
  HIGHLIGHTER_WIDTH,
  LABEL_SCALE,
  markPenActivity,
  NAME_SIZE,
  PEN_WIDTH,
  penOnlyActive,
  setTools,
  TEXT_SIZE,
  type ToolState,
} from '../../lib/annot/tools';
import { newId } from '../../lib/repo';
import type { NoteNames } from '../../lib/settings';
import type { AnnotItem, BoxItem, InkColor, StrokeItem, TextItem } from '../../lib/types';
import { AnnotItems, Item } from './AnnotItems';

export type OverlayProps = {
  page: number;
  aspect: number;
  /** Size on screen, CSS px. */
  w: number;
  h: number;
  /** Live items of this page. */
  items: AnnotItem[];
  visible: (it: AnnotItem) => boolean;
  palette: Palette;
  noteNames: NoteNames;
  editing: boolean;
  tools: ToolState;
  /** Fingers scroll the page (phone on its side) when drawing is pencil-only. */
  scrollMode?: boolean;
  onCommit: (page: number, nextLive: AnnotItem[], pageH: number) => void;
};

type Draft =
  | { kind: 'stroke'; item: StrokeItem }
  | { kind: 'rect'; tool: 'box' | 'cover'; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'label'; item: AnnotItem }
  | { kind: 'erase'; ids: Set<string>; x: number; y: number }
  | { kind: 'lasso'; pts: number[][] }
  | { kind: 'move'; x0: number; y0: number; dx: number; dy: number };

type TextEdit = { mode: 'text'; id: string | null; x: number; y: number; text: string; color: InkColor; size: number } | { mode: 'label'; id: string; text: string };

const ERASER_R = 14;

export function AnnotOverlay(p: OverlayProps) {
  const pageH = PAGE_W / p.aspect;
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const pointer = useRef<number | null>(null);
  const raf = useRef(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [edit, setEditState] = useState<TextEdit | null>(null);
  // The ref guards against committing twice (blur and a tap can both finish an edit).
  const editRef = useRef<TextEdit | null>(null);
  const setEdit = (e: TextEdit | null) => {
    editRef.current = e;
    setEditState(e);
  };
  const t = p.tools;
  const penOnly = penOnlyActive(t);
  const unit = p.w / PAGE_W; // CSS px per page unit

  const visibleItems = useMemo(() => p.items.filter(p.visible), [p.items, p.visible]);

  // Drop the selection when the tool changes or editing ends.
  useEffect(() => {
    setSelected([]);
    finishEdit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.tool, p.editing]);

  // Selection may point at items that were erased elsewhere.
  useEffect(() => {
    setSelected((s) => {
      const next = s.filter((id) => p.items.some((i) => i.id === id));
      return next.length === s.length ? s : next;
    });
  }, [p.items]);

  // iPad: a pencil must never scroll the page, while fingers still can.
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !p.editing) return;
    const stop = (e: TouchEvent) => {
      for (const touch of Array.from(e.touches)) {
        if ((touch as Touch & { touchType?: string }).touchType === 'stylus') {
          e.preventDefault();
          return;
        }
      }
    };
    el.addEventListener('touchstart', stop, { passive: false });
    el.addEventListener('touchmove', stop, { passive: false });
    return () => {
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('touchmove', stop);
    };
  }, [p.editing]);

  const show = (d: Draft | null) => {
    draftRef.current = d;
    if (!raf.current) {
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        setDraft(draftRef.current);
      });
    }
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const toPage = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * PAGE_W, y: ((clientY - r.top) / r.height) * pageH };
  };

  const commit = (next: AnnotItem[]) => p.onCommit(p.page, next, q(pageH));

  const selBox: Rect | null = useMemo(
    () => unionRect(p.items.filter((i) => selected.includes(i.id)).map(itemBBox)),
    [p.items, selected],
  );

  const finishEdit = () => {
    const e = editRef.current;
    if (!e) return;
    setEdit(null);
    if (e.mode === 'label') {
      const box = p.items.find((i) => i.id === e.id) as BoxItem | undefined;
      if (!box) return;
      const label = e.text.trim();
      commit(p.items.map((i) => (i.id === e.id ? ({ ...box, label: label || undefined } as BoxItem) : i)));
      return;
    }
    const text = e.text.replace(/\s+$/, '');
    if (e.id) {
      if (!text) commit(p.items.filter((i) => i.id !== e.id));
      else commit(p.items.map((i) => (i.id === e.id ? ({ ...(i as TextItem), text } as TextItem) : i)));
    } else if (text) {
      const item: TextItem = { id: newId(), u: 0, t: 'text', x: q(e.x), y: q(e.y), text, color: e.color, size: e.size };
      commit([...p.items, item]);
    }
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!p.editing) return;
    if (e.pointerType === 'pen') {
      markPenActivity();
      if (!t.penSeen) setTools({ penSeen: true });
    }
    // Pencil-only: fingers keep turning pages.
    if (penOnly && e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (pointer.current !== null) return; // a second finger while drawing
    e.stopPropagation();
    e.preventDefault();
    if (editRef.current) {
      finishEdit();
      return;
    }
    try {
      svgRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-ended pointer */
    }
    pointer.current = e.pointerId;
    const { x, y } = toPage(e.clientX, e.clientY);
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;
    const scale = LABEL_SCALE[t.labelSize];
    switch (t.tool) {
      case 'pen':
      case 'highlighter': {
        const hl = t.tool === 'highlighter';
        const item: StrokeItem = {
          id: newId(),
          u: 0,
          t: 'stroke',
          layer: hl ? 'highlight' : 'pen',
          color: hl ? t.hlColor : t.penColor,
          width: hl ? HIGHLIGHTER_WIDTH : PEN_WIDTH[t.penSize],
          pts: [q(x), q(y), Math.round(pressure * 100) / 100],
        };
        show({ kind: 'stroke', item });
        break;
      }
      case 'box':
      case 'cover':
        show({ kind: 'rect', tool: t.tool, x0: x, y0: y, x1: x, y1: y });
        break;
      case 'finger':
        show({ kind: 'label', item: { id: newId(), u: 0, t: 'finger', x: q(x), y: q(y), text: t.finger, size: Math.round(FINGER_SIZE * scale) } });
        break;
      case 'name':
        show({
          kind: 'label',
          item: { id: newId(), u: 0, t: 'name', x: q(x), y: q(y), step: t.nameStep, alt: t.nameAlt, size: Math.round(NAME_SIZE * scale) },
        });
        break;
      case 'eraser': {
        const ids = new Set<string>();
        eraseAt(ids, x, y);
        show({ kind: 'erase', ids, x, y });
        break;
      }
      case 'lasso':
        if (selBox && x >= selBox.x - 10 && x <= selBox.x + selBox.w + 10 && y >= selBox.y - 10 && y <= selBox.y + selBox.h + 10) {
          show({ kind: 'move', x0: x, y0: y, dx: 0, dy: 0 });
        } else {
          setSelected([]);
          show({ kind: 'lasso', pts: [[x, y]] });
        }
        break;
      case 'text':
        // Placed on release, so a tap on existing text edits it.
        show({ kind: 'lasso', pts: [[x, y]] });
        break;
    }
  };

  const eraseAt = (ids: Set<string>, x: number, y: number) => {
    const r = ERASER_R / Math.max(0.5, unit * 2);
    for (const it of visibleItems) if (!ids.has(it.id) && itemAt([it], x, y, r)) ids.add(it.id);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointer.current !== e.pointerId) return;
    const d = draftRef.current;
    if (!d) return;
    e.preventDefault();
    if (e.pointerType === 'pen') markPenActivity();
    const events = (e.nativeEvent.getCoalescedEvents?.() ?? []) as PointerEvent[];
    const list = events.length ? events : [e.nativeEvent];
    const last = toPage(e.clientX, e.clientY);
    switch (d.kind) {
      case 'stroke': {
        const pts = d.item.pts.slice();
        for (const ev of list) {
          const { x, y } = toPage(ev.clientX, ev.clientY);
          const n = pts.length;
          if (Math.hypot(x - pts[n - 3], y - pts[n - 2]) < 0.8) continue;
          const pr = ev.pointerType === 'pen' ? ev.pressure || 0.5 : 0.5;
          pts.push(q(x), q(y), Math.round(pr * 100) / 100);
        }
        show({ kind: 'stroke', item: { ...d.item, pts } });
        break;
      }
      case 'rect':
        show({ ...d, x1: last.x, y1: last.y });
        break;
      case 'label':
        show({ kind: 'label', item: { ...d.item, x: q(last.x), y: q(last.y) } as AnnotItem });
        break;
      case 'erase': {
        const ids = new Set(d.ids);
        for (const ev of list) {
          const { x, y } = toPage(ev.clientX, ev.clientY);
          eraseAt(ids, x, y);
        }
        show({ kind: 'erase', ids, x: last.x, y: last.y });
        break;
      }
      case 'lasso':
        show({ kind: 'lasso', pts: [...d.pts, [last.x, last.y]] });
        break;
      case 'move':
        show({ ...d, dx: last.x - d.x0, dy: last.y - d.y0 });
        break;
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    const d = draftRef.current;
    show(null);
    if (!d || e.type === 'pointercancel') return;
    e.stopPropagation();
    const { x, y } = toPage(e.clientX, e.clientY);
    switch (d.kind) {
      case 'stroke':
        commit([...p.items, d.item]);
        break;
      case 'rect': {
        const r = rectFrom(d.x0, d.y0, d.x1, d.y1);
        if (r.w < 8 || r.h < 8) {
          // A tap with the box tool on an existing box edits its label.
          const hit = itemAt(p.items, x, y, 4, (i) => i.t === d.tool && p.visible(i));
          if (hit?.t === 'box') setEdit({ mode: 'label', id: hit.id, text: hit.label ?? '' });
          return;
        }
        const id = newId();
        commit([...p.items, d.tool === 'box' ? { id, u: 0, t: 'box', ...r } : { id, u: 0, t: 'cover', ...r }]);
        if (d.tool === 'box') setEdit({ mode: 'label', id, text: '' });
        break;
      }
      case 'label':
        commit([...p.items, d.item]);
        break;
      case 'erase':
        if (d.ids.size) commit(p.items.filter((i) => !d.ids.has(i.id)));
        break;
      case 'move':
        if (Math.abs(d.dx) > 1 || Math.abs(d.dy) > 1) {
          commit(p.items.map((i) => (selected.includes(i.id) ? moveItem(i, q(d.dx), q(d.dy)) : i)));
        }
        break;
      case 'lasso': {
        const [x0, y0] = d.pts[0];
        const tap = d.pts.every(([px, py]) => Math.hypot(px - x0, py - y0) < 6);
        if (t.tool === 'text') {
          if (!tap) return;
          const hit = itemAt(p.items, x0, y0, 6, (i) => i.t === 'text' && p.visible(i));
          if (hit?.t === 'text') setEdit({ mode: 'text', id: hit.id, x: hit.x, y: hit.y, text: hit.text, color: hit.color, size: hit.size });
          else {
            const size = Math.round(TEXT_SIZE * LABEL_SCALE[t.labelSize]);
            setEdit({ mode: 'text', id: null, x: x0, y: y0 - size * 0.65, text: '', color: t.textColor, size });
          }
          return;
        }
        if (tap) {
          const hit = itemAt(p.items, x0, y0, 8, p.visible);
          setSelected(hit ? [hit.id] : []);
        } else setSelected(lassoSelect(p.items, d.pts, p.visible));
        break;
      }
    }
  };

  const deleteSelected = () => {
    commit(p.items.filter((i) => !selected.includes(i.id)));
    setSelected([]);
  };

  // Delete / Backspace removes the selection on a keyboard.
  useEffect(() => {
    if (!selected.length || edit) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape') setSelected([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const selectedItems = p.items.filter((i) => selected.includes(i.id));
  const moving = draft?.kind === 'move' ? draft : null;
  const fading = draft?.kind === 'erase' ? draft.ids : undefined;
  const shown = moving ? visibleItems.filter((i) => !selected.includes(i.id)) : visibleItems;

  const touchAction = !p.editing ? undefined : penOnly && p.scrollMode ? 'pan-y' : 'none';

  return (
    <>
      <svg
        ref={svgRef}
        className={`annot${p.editing ? ' annot--editing' : ''}`}
        viewBox={`0 0 ${PAGE_W} ${pageH}`}
        width={p.w}
        height={p.h}
        preserveAspectRatio="none"
        style={{ touchAction }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-hidden={!p.editing}
      >
        <AnnotItems items={shown} palette={p.palette} noteNames={p.noteNames} editing={p.editing} fading={fading} />
        {moving && (
          <g transform={`translate(${moving.dx} ${moving.dy})`}>
            {selectedItems.map((it) => (
              <Item key={it.id} it={it} palette={p.palette} noteNames={p.noteNames} editing />
            ))}
          </g>
        )}
        {selBox && (
          <rect
            x={selBox.x - 6 + (moving?.dx ?? 0)}
            y={selBox.y - 6 + (moving?.dy ?? 0)}
            width={selBox.w + 12}
            height={selBox.h + 12}
            rx={6}
            fill="none"
            stroke={p.palette.select}
            strokeWidth={1.5 / Math.max(unit, 0.2)}
            strokeDasharray={`${5 / Math.max(unit, 0.2)} ${4 / Math.max(unit, 0.2)}`}
          />
        )}
        {draft && <DraftView d={draft} palette={p.palette} noteNames={p.noteNames} unit={unit} />}
      </svg>

      {selBox && !moving && !edit && p.editing && (
        <SelectionBar
          box={selBox}
          unit={unit}
          w={p.w}
          items={selectedItems}
          onDelete={deleteSelected}
          onLabel={(b) => setEdit({ mode: 'label', id: b.id, text: b.label ?? '' })}
          onEditText={(x) => setEdit({ mode: 'text', id: x.id, x: x.x, y: x.y, text: x.text, color: x.color, size: x.size })}
        />
      )}

      {edit && <TextEditor edit={edit} items={p.items} unit={unit} w={p.w} palette={p.palette} onChange={(text) => setEdit({ ...edit, text })} onDone={finishEdit} onCancel={() => setEdit(null)} />}
    </>
  );
}

function DraftView({ d, palette, noteNames, unit }: { d: Draft; palette: Palette; noteNames: NoteNames; unit: number }) {
  switch (d.kind) {
    case 'stroke':
      return <Item it={d.item} palette={palette} noteNames={noteNames} />;
    case 'label':
      return <Item it={d.item} palette={palette} noteNames={noteNames} />;
    case 'rect': {
      const r = rectFrom(d.x0, d.y0, d.x1, d.y1);
      return d.tool === 'box' ? (
        <rect {...{ x: r.x, y: r.y, width: r.w, height: r.h }} rx={6} fill={palette.hl} />
      ) : (
        <rect {...{ x: r.x, y: r.y, width: r.w, height: r.h }} fill="var(--sheet-paper, #fffdf8)" stroke={palette.select} strokeWidth={1.5} strokeDasharray="6 5" />
      );
    }
    case 'erase':
      return <circle cx={d.x} cy={d.y} r={ERASER_R / Math.max(0.5, unit * 2)} fill="none" stroke={palette.select} strokeWidth={1.5} strokeOpacity={0.7} />;
    case 'lasso':
      return d.pts.length > 1 ? (
        <polyline
          points={d.pts.map((pt) => pt.join(',')).join(' ')}
          fill={palette.select}
          fillOpacity={0.06}
          stroke={palette.select}
          strokeWidth={1.5 / Math.max(unit, 0.2)}
          strokeDasharray={`${5 / Math.max(unit, 0.2)} ${4 / Math.max(unit, 0.2)}`}
        />
      ) : null;
    case 'move':
      return null;
  }
}

function SelectionBar({
  box,
  unit,
  w,
  items,
  onDelete,
  onLabel,
  onEditText,
}: {
  box: Rect;
  unit: number;
  w: number;
  items: AnnotItem[];
  onDelete: () => void;
  onLabel: (b: BoxItem) => void;
  onEditText: (t: TextItem) => void;
}) {
  const one = items.length === 1 ? items[0] : null;
  const top = Math.max(4, (box.y - 6) * unit - 46);
  const left = Math.min(Math.max(4, (box.x + box.w / 2) * unit - 90), Math.max(4, w - 184));
  return (
    <div className="annot-selbar" style={{ top, left }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      {one?.t === 'box' && <button onClick={() => onLabel(one)}>{one.label ? '改標籤' : '加標籤'}</button>}
      {one?.t === 'text' && <button onClick={() => onEditText(one)}>編輯</button>}
      <button className="danger" onClick={onDelete}>
        刪除{items.length > 1 ? ` ${items.length} 個` : ''}
      </button>
    </div>
  );
}

function TextEditor({
  edit,
  items,
  unit,
  w,
  palette,
  onChange,
  onDone,
  onCancel,
}: {
  edit: TextEdit;
  items: AnnotItem[];
  unit: number;
  w: number;
  palette: Palette;
  onChange: (text: string) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
  }, []);
  let left: number;
  let top: number;
  let size: number;
  let color: string;
  if (edit.mode === 'text') {
    left = edit.x * unit;
    top = edit.y * unit;
    size = Math.max(14, edit.size * unit);
    color = palette[edit.color];
  } else {
    const b = items.find((i) => i.id === edit.id);
    const r = b ? itemBBox(b) : { x: 0, y: 0, w: 0, h: 0 };
    left = r.x * unit;
    top = Math.max(0, r.y * unit - 40);
    size = 15;
    color = palette.hlLabel;
  }
  left = Math.min(left, Math.max(0, w - 200));
  return (
    <div className="annot-text" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        value={edit.text}
        rows={Math.max(1, edit.text.split('\n').length)}
        placeholder={edit.mode === 'label' ? '標籤，例如：右手連音' : '寫點什麼…'}
        style={{ fontSize: size, color, fontStyle: edit.mode === 'text' ? 'italic' : undefined }}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onDone();
          } else if (e.key === 'Escape') onCancel();
        }}
        onBlur={onDone}
        enterKeyHint="done"
      />
    </div>
  );
}

export { layerOf };
