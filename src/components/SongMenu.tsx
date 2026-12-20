import { useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent } from 'react';
import { useCategories, useScore } from '../hooks/useLibrary';
import { deleteScore, updateScore } from '../lib/repo';
import { EditScoreSheet } from './EditScoreSheet';
import { IconEdit, IconHeart } from './Icons';
import { Sheet } from './Sheet';
import { toast } from './Toast';

// Hold a song anywhere in the library to act on it without opening it first. A finger has no
// hover, so this is where 編輯 lives on phones and tablets; a right click opens it on a computer.

let current: string | null = null;
const subs = new Set<() => void>();
function set(id: string | null) {
  current = id;
  subs.forEach((fn) => fn());
}

export function openSongMenu(scoreId: string) {
  set(scoreId);
}

const HOLD_MS = 480;
// The finger is still down when the menu opens. Lifting it lands a press on the dimmed backdrop,
// which must not close the menu it just opened.
let fingerDown = false;
let liftedAt = 0;
const justOpened = () => fingerDown || performance.now() - liftedAt < 400;
const SLOP = 10;

/** Handlers for a link or button: holding it (or a right click) calls `onHold` instead of opening it. */
export function useHold(onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<[number, number]>([0, 0]);
  const held = useRef(false);
  /** While the finger holds, the row slowly darkens, so a hold is seen to register. */
  const charging = useRef<HTMLElement | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    charging.current?.removeAttribute('data-charging');
    charging.current = null;
  };
  const lift = () => {
    clear();
    if (fingerDown) liftedAt = performance.now();
    fingerDown = false;
  };
  return {
    draggable: false,
    onPointerDown: (e: PointerEvent) => {
      held.current = false;
      if (e.pointerType === 'mouse') return; // the mouse has the right button
      start.current = [e.clientX, e.clientY];
      clear();
      charging.current = e.currentTarget as HTMLElement;
      charging.current.setAttribute('data-charging', '');
      timer.current = setTimeout(() => {
        clear();
        held.current = true;
        fingerDown = true;
        onHold();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (timer.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > SLOP) clear();
    },
    onPointerUp: lift,
    onPointerCancel: lift,
    onPointerLeave: clear,
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      clear();
      if (!held.current) {
        held.current = true;
        onHold();
      }
    },
    onClickCapture: (e: MouseEvent) => {
      if (!held.current) return;
      held.current = false; // the finger lifting after a hold is not a tap on the link
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

export function SongMenuHost() {
  const id = useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => current,
  );
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {id && (
        <SongMenu
          key={id}
          id={id}
          onClose={() => {
            if (!justOpened()) set(null);
          }}
          onEdit={() => {
            setEditing(id);
            set(null);
          }}
        />
      )}
      {editing && <EditHost id={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function EditHost({ id, onClose }: { id: string; onClose: () => void }) {
  const score = useScore(id);
  if (!score) return null;
  return <EditScoreSheet score={score} onClose={onClose} />;
}

function SongMenu({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: () => void }) {
  const score = useScore(id);
  const cats = useCategories();
  const [confirm, setConfirm] = useState(false);
  if (!score) return null;

  const toggleCat = (catId: string) => {
    const has = score.categoryIds.includes(catId);
    void updateScore(score.id, { categoryIds: has ? score.categoryIds.filter((c) => c !== catId) : [...score.categoryIds, catId] });
  };
  const remove = async () => {
    if (!confirm) return setConfirm(true);
    await deleteScore(score.id);
    toast(`已刪除「${score.title}」`);
    onClose();
  };

  return (
    <Sheet title={score.title} onClose={onClose}>
      <div className="song-menu">
        <div className="form-group">
          <button
            className="settings-row"
            onClick={() => {
              void updateScore(score.id, { favorite: !score.favorite });
              toast(score.favorite ? '已取消最愛' : '已加到最愛');
              onClose();
            }}
          >
            <span className="song-menu__label">
              <IconHeart size={18} filled={score.favorite} style={{ color: 'var(--warm)' }} />
              {score.favorite ? '取消最愛' : '設為最愛'}
            </span>
          </button>
          <button className="settings-row" onClick={onEdit}>
            <span className="song-menu__label">
              <IconEdit size={18} />
              編輯資訊
            </span>
            <span className="value">›</span>
          </button>
        </div>
        {cats && cats.length > 0 && (
          <div>
            <h3 className="form-section-label">分類</h3>
            <div className="chips">
              {cats.map((c) => (
                <button key={c.id} type="button" className="chip" aria-pressed={score.categoryIds.includes(c.id)} onClick={() => toggleCat(c.id)}>
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <button className="btn btn--block btn--danger" onClick={remove}>
          {confirm ? `確定刪除「${score.title}」？再按一次` : '刪除這份琴譜'}
        </button>
      </div>
    </Sheet>
  );
}
