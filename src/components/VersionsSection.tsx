import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { db } from '../lib/db';
import type { Score } from '../lib/types';
import { versionTag } from '../lib/scoreText';
import { createVersion, versionTitle } from '../lib/versions';
import { Switch } from './Bits';
import { IconCopy } from './Icons';
import { Sheet } from './Sheet';
import { toast } from './Toast';

/** 原譜 and its 簡單版 copies, with a button to make a new one. */
export function VersionsSection({ score, onNavigate }: { score: Score; onNavigate?: () => void }) {
  const rootId = score.versionOf ?? score.id;
  const family = useLiveQuery(async () => {
    const root = await db.scores.get(rootId);
    const copies = await db.scores.filter((s) => !s.deleted && s.versionOf === rootId).toArray();
    copies.sort((a, b) => a.createdAt - b.createdAt);
    return { root: root && !root.deleted ? root : null, copies };
  }, [rootId]);
  const [creating, setCreating] = useState(false);

  if (!family) return null;
  const rows: { s: Score; label: string }[] = [];
  if (family.root) rows.push({ s: family.root, label: '原譜' });
  for (const c of family.copies) rows.push({ s: c, label: versionTag(c) });

  return (
    <div className="versions">
      <span className="versions__label">版本</span>
      {rows.length > 1 &&
        rows.map(({ s, label }) => (
          <Link key={s.id} to={`/score/${s.id}`} replace className="versions__row" aria-current={s.id === score.id ? 'page' : undefined} onClick={onNavigate}>
            <span className="ellipsis">{s.title}</span>
            <span className="sub" style={{ flex: 'none' }}>
              {label}
              {s.id === score.id ? ' · 正在看' : ''}
            </span>
          </Link>
        ))}
      {score.versionOf && !family.root && <p className="hint">原譜已經刪除了，這份{versionTag(score)}還在。</p>}
      <div className="versions__make">
        <span style={{ fontSize: 14, fontWeight: 500 }}>整首簡化</span>
        <span className="hint" style={{ lineHeight: 1.6 }}>
          {score.music
            ? '一次隱藏全部和音、只留旋律與低音。會另存為「簡單版」，原譜不會被改掉。'
            : '另存一份「簡單版」，原譜不會被改掉。用修正帶遮掉不彈的音（例如和弦裡的音），再用手寫筆寫上簡單的彈法。'}
        </span>
        <button className="btn btn--primary btn--small" onClick={() => setCreating(true)}>
          <IconCopy size={16} /> 建立簡單版
        </button>
      </div>
      {creating && <CreateVersionSheet score={family.root ?? score} from={score} onClose={() => setCreating(false)} onDone={onNavigate} />}
    </div>
  );
}

export function CreateVersionSheet({ score, from, onClose, onDone }: { score: Score; from: Score; onClose: () => void; onDone?: () => void }) {
  const [title, setTitle] = useState(versionTitle(score.title));
  const [withNotes, setWithNotes] = useState(true);
  const playable = !!from.music;
  const [simplify, setSimplify] = useState(playable);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const make = async () => {
    setBusy(true);
    try {
      const copy = await createVersion(from, title, withNotes, playable && simplify);
      toast('已建立簡單版。原譜沒有改動。');
      onClose();
      onDone?.();
      navigate(playable ? `/score/${copy.id}?edit=1` : `/score/${copy.id}?annotate=cover`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet
      title="建立簡單版"
      onClose={onClose}
      footer={
        <>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn--primary" onClick={make} disabled={busy}>
            {busy ? '建立中…' : '建立'}
          </button>
        </>
      }
    >
      <div className="form-group">
        <div className="form-row">
          <label htmlFor="v-title">名稱</label>
          <input id="v-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="settings-row">
          <span>
            一起複製「{from.title}」的標註
            <span className="hint">指法、音名、重點、手寫</span>
          </span>
          <Switch label="一起複製標註" checked={withNotes} onChange={setWithNotes} />
        </div>
        {playable && (
          <div className="settings-row">
            <span>
              自動簡化
              <span className="hint">隱藏和音，只留旋律（最高音）與低音</span>
            </span>
            <Switch label="自動簡化" checked={simplify} onChange={setSimplify} />
          </div>
        )}
      </div>
      <p className="sub" style={{ margin: 0, fontSize: 13, lineHeight: 1.7 }}>
        簡單版是另一份琴譜，可以有自己的難度、標註和練習紀錄。
        {playable
          ? '建好後會打開「編輯音符」：被隱藏的音會淡淡地顯示，點一下可以再加回來。'
          : '建好後會直接打開「修正帶」，把不彈的音遮掉就好。'}
      </p>
    </Sheet>
  );
}
