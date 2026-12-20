import { useEffect, useMemo, useRef, useState } from 'react';
import { useBlobUrl } from '../hooks/useBlobUrl';
import { bannerPosition, cropToView, fitView, sameCrop, viewToCrop, type CropView } from '../lib/coverCrop';
import { pictureSize, prepareCoverSource, renderCover } from '../lib/images';
import { reduced } from '../lib/motion';
import { createCategory, deleteCategory, updateCategory, type CoverPatch } from '../lib/repo';
import { getBlob } from '../lib/sync/sync';
import type { Category, CoverCrop } from '../lib/types';
import { DrawnCover } from './CategoryCover';
import { CoverCropper } from './CoverCropper';
import { IconCrop } from './Icons';
import { Sheet } from './Sheet';
import { toast } from './Toast';

/** The picture a cover is cut from: one just chosen, or the category's own original. */
type Original = { blob: Blob; w: number; h: number; isNew: boolean };
/** A cover chosen in this sheet and not saved yet. `cover` is left out when the crop is the saved one (only the banner band moved). */
type Pending = { src: Original; view: CropView; crop: CoverCrop; cover?: Blob };

/** Create a category, or edit one (name, cover picture and its crop, delete). */
export function CategorySheet({ category, onClose }: { category?: Category; onClose: (created?: Category) => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [pending, setPending] = useState<Pending | null | undefined>(undefined); // undefined = unchanged, null = drawn cover
  const [cropping, setCropping] = useState<{ src: Original; start: CropView } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const savedRef = useMemo(() => (category?.coverId ? { id: category.coverId, role: 'cover' as const, mime: 'image/jpeg', size: 0 } : null), [category?.coverId]);
  const savedUrl = useBlobUrl(savedRef, category?.id, true);
  const pendingUrl = useObjectUrl(pending?.cover ?? null);

  const hasCover = pending === undefined ? !!category?.coverId : pending !== null;
  const shown: Shown = !hasCover ? { kind: 'drawn' } : pending?.cover ? { kind: 'img', url: pendingUrl } : { kind: 'img', url: savedUrl };
  const bannerY = pending ? pending.view.fy : (category?.bannerY ?? 0.5);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setLoading(true);
    try {
      const s = await prepareCoverSource(f);
      setCropping({ src: { ...s, isNew: true }, start: fitView(s) });
    } catch {
      toast('這張圖片讀不出來，換一張試試。');
    } finally {
      setLoading(false);
    }
  };

  /** 調整範圍: start from the original and the crop the cover was cut with. */
  const adjust = async () => {
    if (pending) return setCropping({ src: pending.src, start: pending.view });
    if (!category?.coverId) return;
    setLoading(true);
    try {
      // Covers from before originals were kept: their own 960 × 540 is the original.
      const id = category.coverSrcId ?? category.coverId;
      const blob = await getBlob({ id, role: 'cover', mime: 'image/jpeg', size: 0 }, category.id);
      const { w, h } = await pictureSize(blob);
      const crop = category.coverSrcId ? category.coverCrop : null;
      setCropping({ src: { blob, w, h, isNew: false }, start: cropToView({ w, h }, crop, category.bannerY ?? 0.5) });
    } catch {
      toast('原圖還在雲端，連上網路後再調整一次。');
    } finally {
      setLoading(false);
    }
  };

  const cropped = async (view: CropView) => {
    const c = cropping;
    setCropping(null);
    if (!c) return;
    const { src } = c;
    const crop = viewToCrop(src, view);
    // What the cover on show was cut with; the same crop needs no new picture.
    const before: CoverCrop | null = pending
      ? pending.crop
      : category?.coverId && !src.isNew
        ? category.coverSrcId
          ? (category.coverCrop ?? viewToCrop(src, fitView(src)))
          : viewToCrop(src, fitView(src))
        : null;
    if (!src.isNew && before && sameCrop(crop, before)) {
      setPending({ src, view, crop, cover: pending?.cover });
      return;
    }
    setBusy(true);
    try {
      setPending({ src, view, crop, cover: await renderCover(src.blob, crop) });
    } catch {
      toast('封面做不出來，換一張圖片試試。');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    try {
      const patch = (p: Pending): CoverPatch => ({ src: p.src.isNew ? p.src.blob : undefined, cover: p.cover, crop: p.crop, bannerY: p.view.fy });
      if (category) {
        await updateCategory(category.id, { name: n, ...(pending !== undefined ? { cover: pending && patch(pending) } : {}) });
        onClose();
      } else {
        const p = pending && pending.cover ? { ...patch(pending), src: pending.src.blob, cover: pending.cover } : null;
        onClose(await createCategory(n, p));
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
      <button type="button" className="cover-pick" onClick={() => void adjust()} disabled={!hasCover || loading} aria-label="調整封面範圍">
        <FadingCover shown={shown} position={bannerPosition(bannerY)} seed={category?.id ?? name} index={category ? category.sortOrder - 1 : undefined} />
        {hasCover && (
          <span className="cover-pick__pill">
            <IconCrop size={14} />
            {loading ? '讀取中…' : '調整範圍'}
          </span>
        )}
      </button>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={loading}>
          {hasCover ? '更換圖片' : '選擇封面圖片'}
        </button>
        {hasCover && (
          <button className="btn" onClick={() => setPending(null)}>
            用預設封面
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = ''; // the same picture can be chosen again
          }}
        />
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
      <p className="form-caption">{hasCover ? '點封面可以調整範圍。' : ''}一首曲子可以同時放在好幾個分類。</p>
      {cropping && <CoverCropper pic={cropping.src} start={cropping.start} name={name.trim()} onDone={(v) => void cropped(v)} onCancel={() => setCropping(null)} />}
    </Sheet>
  );
}

type Shown = { kind: 'drawn' } | { kind: 'img'; url: string | null };

/** The cover preview; a new picture or crop fades in over the old one. */
function FadingCover({ shown, position, seed, index }: { shown: Shown; position: string; seed: string; index?: number }) {
  const key = shown.kind === 'drawn' ? 'drawn' : (shown.url ?? '');
  const [layers, setLayers] = useState([{ n: 0, key, shown }]);
  const count = useRef(0);
  useEffect(() => {
    // A picture still loading: keep showing the one before until it is there.
    if (!key) return;
    setLayers((ls) => {
      const last = ls[ls.length - 1];
      if (last.key === key) return ls;
      const next = { n: ++count.current, key, shown };
      // Nothing to fade from (the first picture loading), or 減少動態效果: just show it.
      return reduced() || !last.key ? [next] : [last, next];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <span className="cover">
      {layers.map((l, i) => (
        <span key={l.n} className={`cover-pick__layer${i > 0 ? ' is-new' : ''}`} onAnimationEnd={() => setLayers((ls) => ls.slice(-1))}>
          {l.shown.kind === 'drawn' ? (
            <DrawnCover seed={seed} index={index} />
          ) : l.shown.url ? (
            <img src={l.shown.url} alt="" draggable={false} style={{ objectPosition: position }} />
          ) : null}
        </span>
      ))}
    </span>
  );
}

/** An object URL for a blob while it is in use. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    // A little later: the old picture is still fading out.
    return () => void setTimeout(() => URL.revokeObjectURL(u), 1000);
  }, [blob]);
  return url;
}
