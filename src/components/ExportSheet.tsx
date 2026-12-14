import { useMemo, useState } from 'react';
import { LAYER_LABEL, LAYERS, layerOf } from '../lib/annot/model';
import { canShareFiles, downloadFiles, exportScore, prefersShare, shareFiles, type ExportFormat } from '../lib/export';
import { useSettings } from '../lib/settings';
import type { AnnotItem, AnnotLayer, Score } from '../lib/types';
import { Switch } from './Bits';
import { Sheet } from './Sheet';
import { toast } from './Toast';

type Props = {
  score: Score;
  /** Pages shown right now (one, or two in a spread). */
  current: number[];
  pages: Map<number, AnnotItem[]>;
  hidden: AnnotLayer[];
  onClose: () => void;
};

/** 匯出: PDF or PNG, all pages or the current one, with or without annotations. */
export function ExportSheet({ score, current, pages, hidden, onClose }: Props) {
  const settings = useSettings();
  const present = useMemo(() => {
    const s = new Set<AnnotLayer>();
    for (const items of pages.values()) for (const i of items) s.add(layerOf(i));
    return LAYERS.filter((l) => s.has(l));
  }, [pages]);
  const shownByDefault = present.filter((l) => (l === 'names' ? settings.noteNames !== 'off' : !hidden.includes(l)));

  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [range, setRange] = useState<'all' | 'current'>('all');
  const [withNotes, setWithNotes] = useState(present.length > 0);
  const [layers, setLayers] = useState<AnnotLayer[]>(shownByDefault.length ? shownByDefault : present);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [ready, setReady] = useState<File[] | null>(null);

  const total = score.pageCount;
  const pageList = range === 'all' ? Array.from({ length: total }, (_, i) => i + 1) : current;

  const run = async () => {
    setBusy({ done: 0, total: pageList.length });
    try {
      const files = await exportScore(
        score,
        { format, pages: pageList, layers: withNotes ? layers : [], noteNames: settings.noteNames },
        (done, t) => setBusy({ done, total: t }),
      );
      if (prefersShare() && canShareFiles(files)) {
        // Sharing needs a fresh tap, so hand over with a button.
        setReady(files);
      } else {
        await downloadFiles(files, score.title);
        toast(files.length > 1 ? `已下載 ${files.length} 張圖片（zip）` : `已下載 ${files[0].name}`);
        onClose();
      }
    } catch (e) {
      console.error(e);
      toast(`匯出失敗：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (!ready) return;
    const ok = await shareFiles(ready, score.title);
    if (!ok) await downloadFiles(ready, score.title);
    onClose();
  };

  const toggleLayer = (l: AnnotLayer) => setLayers((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]));

  if (ready) {
    return (
      <Sheet title="匯出完成" onClose={onClose}>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.7 }}>
          {ready.length > 1 ? `${ready.length} 張圖片` : ready[0].name} 準備好了。按「分享／儲存」可以存到「檔案」、「照片」，或傳給別人。
        </p>
        <button className="btn btn--primary btn--block" onClick={share}>
          分享／儲存
        </button>
        <button className="btn btn--block" onClick={() => void downloadFiles(ready, score.title).then(onClose)}>
          直接下載
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet
      title="匯出"
      onClose={onClose}
      footer={
        <>
          <span className="sub" style={{ flex: 1, fontSize: 13 }}>
            {busy ? `處理中… ${busy.done} / ${busy.total} 頁` : `${pageList.length} 頁`}
          </span>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn--primary" onClick={run} disabled={!!busy}>
            {busy ? '匯出中…' : '匯出'}
          </button>
        </>
      }
    >
      <div>
        <p className="form-section-label">格式</p>
        <div className="seg" role="radiogroup" aria-label="格式">
          <button role="radio" aria-checked={format === 'pdf'} onClick={() => setFormat('pdf')}>
            PDF
          </button>
          <button role="radio" aria-checked={format === 'png'} onClick={() => setFormat('png')}>
            PNG 圖片
          </button>
        </div>
      </div>

      <div>
        <p className="form-section-label">範圍</p>
        <div className="seg" role="radiogroup" aria-label="範圍">
          <button role="radio" aria-checked={range === 'all'} onClick={() => setRange('all')}>
            全部 {total} 頁
          </button>
          <button role="radio" aria-checked={range === 'current'} onClick={() => setRange('current')}>
            目前這{current.length > 1 ? '兩' : ''}頁（第 {current.join('–')} 頁）
          </button>
        </div>
      </div>

      <div>
        <p className="form-section-label">標註</p>
        <div className="form-group">
          <div className="settings-row">
            <span>
              包含標註
              <span className="hint">{present.length ? '關掉就是乾淨的原譜' : '這首還沒有標註'}</span>
            </span>
            <Switch label="包含標註" checked={withNotes && present.length > 0} onChange={setWithNotes} />
          </div>
        </div>
        {withNotes && present.length > 0 && (
          <div className="chips" style={{ marginTop: 10 }}>
            {present.map((l) => (
              <button key={l} className={`chip chip--small${layers.includes(l) ? ' chip--on' : ''}`} aria-pressed={layers.includes(l)} onClick={() => toggleLayer(l)}>
                {LAYER_LABEL[l]}
              </button>
            ))}
          </div>
        )}
      </div>

      <p className="sub" style={{ margin: 0, fontSize: 13, lineHeight: 1.7 }}>
        {format === 'pdf'
          ? score.source === 'pdf'
            ? 'PDF 會保留原譜的清晰度，標註疊在上面；列印也很清楚。'
            : '每一頁圖片放成 PDF 的一頁。'
          : '每一頁存成一張 PNG（長邊 2400 像素）。'}
      </p>
    </Sheet>
  );
}
