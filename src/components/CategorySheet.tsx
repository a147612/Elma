import { useEffect, useRef, useState } from 'react';
import { prepareCover } from '../lib/images';
import { createCategory, deleteCategory, updateCategory } from '../lib/repo';
import type { Category } from '../lib/types';
import { CategoryCover, DrawnCover } from './CategoryCover';
import { Sheet } from './Sheet';
import { toast } from './Toast';

/** Create a category, or edit one (name, cover picture, delete). */
export function CategorySheet({ category, onClose }: { category?: Category; onClose: (created?: Category) => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [cover, setCover] = useState<Blob | null | undefined>(undefined); // undefined = unchanged
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!cover) return setPreview(null);
    const u = URL.createObjectURL(cover);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [cover]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      setCover(await prepareCover(f));
    } catch {
      toast('這張圖片讀不出來，換一張試試。');
    }
  };

  const save = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    try {
      if (category) {
        await updateCategory(category.id, { name: n, ...(cover !== undefined ? { cover } : {}) });
        onClose();
      } else {
        onClose(await createCategory(n, cover ?? null));
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!category) return;
    if (!confirmDelete) return setConfirmDelete(true);
    await deleteCategory(category.id);
    toast(`已刪除分類「${category.name}」，裡面的琴譜都還在。`);
    onClose();
  };

  const showDrawn = cover === null || (cover === undefined && !category?.coverId);

  return (
    <Sheet
      title={category ? '編輯分類' : '新分類'}
      onClose={() => onClose()}
      footer={
        <>
          {category && (
            <button className="btn btn--danger" onClick={remove}>
              {confirmDelete ? '確定刪除？' : '刪除'}
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={() => onClose()}>
            取消
          </button>
          <button className="btn btn--primary" onClick={save} disabled={!name.trim() || busy}>
            {category ? '儲存' : '建立'}
          </button>
        </>
      }
    >
      <div className="cover" style={{ height: 150 }}>
        {preview ? (
          <img src={preview} alt="" />
        ) : showDrawn ? (
          <DrawnCover seed={category?.id ?? name} index={category ? category.sortOrder - 1 : undefined} />
        ) : (
          category && <CategoryCover category={category} style={{ height: '100%' }} />
        )}
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          {category?.coverId || cover ? '更換封面' : '選擇封面圖片'}
        </button>
        {(cover || (cover === undefined && category?.coverId)) && (
          <button className="btn" onClick={() => setCover(null)}>
            用預設封面
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
      <div className="form-group">
        <div className="form-row">
          <label htmlFor="cat-name">名稱</label>
          <input
            id="cat-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ヨルシカ"
            autoFocus={!category}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
        </div>
      </div>
      <p className="form-caption">封面會裁成 16:9。一首曲子可以同時放在好幾個分類。</p>
    </Sheet>
  );
}
