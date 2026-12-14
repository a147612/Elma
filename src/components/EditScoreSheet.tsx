import { useState } from 'react';
import { useNavigate } from 'react-router';
import { deleteScore, updateScore, type ScoreInput } from '../lib/repo';
import type { Score } from '../lib/types';
import { ScoreForm } from './ScoreForm';
import { Sheet } from './Sheet';
import { VersionsSection } from './VersionsSection';
import { toast } from './Toast';

function toInput(s: Score): ScoreInput {
  const {
    id: _id,
    updatedAt: _u,
    deleted: _d,
    dirty: _y,
    createdAt: _c,
    files: _f,
    thumbId: _t,
    pageCount: _p,
    source: _s,
    ...rest
  } = s;
  return rest;
}

export function EditScoreSheet({ score, onClose }: { score: Score; onClose: () => void }) {
  const [value, setValue] = useState<ScoreInput>(() => toInput(score));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const navigate = useNavigate();

  const save = async () => {
    await updateScore(score.id, { ...value, title: value.title.trim() || score.title });
    onClose();
  };

  const remove = async () => {
    if (!confirmDelete) return setConfirmDelete(true);
    await deleteScore(score.id);
    toast(`已刪除「${score.title}」`);
    onClose();
    navigate('/library', { replace: true });
  };

  return (
    <Sheet
      title="琴譜資訊"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--danger" onClick={remove}>
            {confirmDelete ? '確定刪除？' : '刪除'}
          </button>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn--primary" onClick={save}>
            儲存
          </button>
        </>
      }
    >
      <ScoreForm value={value} onChange={setValue} />
      <VersionsSection score={score} onNavigate={onClose} />
    </Sheet>
  );
}
