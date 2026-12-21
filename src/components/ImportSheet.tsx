import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ACCEPT, commitDraft, draftFromImages, draftsFromFiles, isImage, type ImportDraft } from '../lib/importer';
import { createFromMusicXml, isMusicXmlFile } from '../lib/music/store';
import { useBusy } from '../lib/busy';
import { maybeAutoOmr } from '../lib/omr';
import { emptyScoreInput, type ScoreInput } from '../lib/repo';
import { Switch } from './Bits';
import { IconCamera, IconFile, IconImage } from './Icons';
import { ScoreForm } from './ScoreForm';
import { Sheet } from './Sheet';
import { toast } from './Toast';

type OpenOpts = { files?: File[]; categoryId?: string | null };
type Ctx = { openImport: (o?: OpenOpts) => void };
const ImportCtx = createContext<Ctx>({ openImport: () => {} });

export function useImport() {
  return useContext(ImportCtx);
}

export function ImportProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<OpenOpts | null>(null);
  const openImport = useCallback((o: OpenOpts = {}) => setOpts(o), []);
  const value = useMemo(() => ({ openImport }), [openImport]);
  return (
    <ImportCtx.Provider value={value}>
      {children}
      {opts && <ImportSheet initialFiles={opts.files} categoryId={opts.categoryId ?? null} onClose={() => setOpts(null)} />}
    </ImportCtx.Provider>
  );
}

type Stage = 'choose' | 'loading' | 'edit' | 'saving';

function ImportSheet({ initialFiles, categoryId, onClose }: { initialFiles?: File[]; categoryId: string | null; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>(initialFiles?.length ? 'loading' : 'choose');
  useBusy('import', stage === 'loading' || stage === 'saving');
  const [drafts, setDrafts] = useState<ImportDraft[]>([]);
  const [single, setSingle] = useState<ScoreInput>(() => ({ ...emptyScoreInput(), categoryIds: categoryId ? [categoryId] : [] }));
  const [shared, setShared] = useState<ScoreInput>(() => ({ ...emptyScoreInput(), categoryIds: categoryId ? [categoryId] : [] }));
  const [progress, setProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const addImagesRef = useRef<HTMLInputElement>(null);
  const started = useRef(false);

  const load = useCallback(async (all: File[]) => {
    setStage('loading');
    // MusicXML is already playable: add it right away, no form needed.
    const xml = all.filter(isMusicXmlFile);
    const files = all.filter((f) => !isMusicXmlFile(f));
    for (const f of xml) {
      try {
        const s = await createFromMusicXml(f);
        toast(`已加入「${s.title}」（可播放）`);
      } catch (e) {
        console.error(e);
        toast(`讀不了「${f.name}」：${(e as Error).message}`);
      }
    }
    if (xml.length && !files.length) {
      onClose();
      return;
    }
    const { drafts: ds, skipped } = await draftsFromFiles(files);
    if (skipped.length) toast(`略過 ${skipped.length} 個無法讀取的檔案：${skipped.slice(0, 2).join('、')}`);
    if (!ds.length) {
      setStage('choose');
      return;
    }
    setDrafts(ds);
    if (ds.length === 1) setSingle((s) => ({ ...s, title: ds[0].title }));
    setStage('edit');
  }, [onClose]);

  useEffect(() => {
    if (initialFiles?.length && !started.current) {
      started.current = true;
      void load(initialFiles);
    }
  }, [initialFiles, load]);

  const onCamera = (files: FileList | null) => {
    const list = [...(files ?? [])].filter(isImage);
    if (!list.length) return;
    if (drafts.length === 1 && drafts[0].source === 'images') {
      // Another page for the score being scanned.
      setDrafts([{ ...drafts[0], blobs: [...drafts[0].blobs, ...list], names: [...drafts[0].names, ...list.map((f) => f.name)], pageCount: drafts[0].pageCount + list.length }]);
    } else {
      const d = draftFromImages(list, true);
      d.title = '';
      setDrafts([d]);
      setSingle((s) => ({ ...s, title: '' }));
      setStage('edit');
    }
  };

  const save = async () => {
    setStage('saving');
    let done = 0;
    try {
      const made = [];
      if (drafts.length === 1) {
        const title = single.title.trim() || drafts[0].title || '新的琴譜';
        made.push(await commitDraft(drafts[0], { ...single, title }));
        toast(`已加入「${title}」`);
      } else {
        for (const d of drafts) {
          made.push(await commitDraft(d, { ...shared, title: d.title.trim() || '新的琴譜', tags: [...shared.tags] }));
          setProgress(++done / drafts.length);
        }
        toast(`已加入 ${drafts.length} 份琴譜`);
      }
      onClose();
      // Recognition runs in the cloud; start it after the sheet is gone.
      void (async () => {
        let started = 0;
        for (const s of made) if (await maybeAutoOmr(s)) started++;
        if (started) toast(started > 1 ? `${started} 份琴譜開始辨識，好了會通知你。` : '開始辨識成可播放的樂譜，好了會通知你。');
      })();
    } catch (e) {
      console.error(e);
      toast('匯入時出了問題，請再試一次。');
      setStage('edit');
    }
  };

  const single1 = drafts.length === 1 ? drafts[0] : null;

  return (
    <Sheet
      title={stage === 'choose' ? '匯入琴譜' : drafts.length > 1 ? `匯入 ${drafts.length} 份琴譜` : '新的琴譜'}
      onClose={onClose}
      wide={drafts.length > 1}
      footer={
        stage === 'edit' || stage === 'saving' ? (
          <>
            <button className="btn" onClick={onClose} disabled={stage === 'saving'}>
              取消
            </button>
            <span style={{ flex: 1 }} />
            <button className="btn btn--primary" onClick={save} disabled={stage === 'saving'}>
              {stage === 'saving' ? '儲存中…' : drafts.length > 1 ? `全部匯入` : '加入譜庫'}
            </button>
          </>
        ) : undefined
      }
    >
      <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => e.target.files && void load([...e.target.files])} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onCamera(e.target.files)} />
      <input ref={addImagesRef} type="file" accept="image/*" multiple hidden onChange={(e) => onCamera(e.target.files)} />

      {stage === 'choose' && (
        <>
          <div className="import-choices">
            <button className="import-choice" onClick={() => fileRef.current?.click()}>
              <IconFile size={26} />
              <strong>選擇檔案</strong>
              <span>PDF、圖片或 MusicXML，可以一次選很多個</span>
            </button>
            <button className="import-choice" onClick={() => cameraRef.current?.click()}>
              <IconCamera size={26} />
              <strong>拍照掃描</strong>
              <span>一頁一頁拍，自動調成掃描的樣子</span>
            </button>
          </div>
          <p className="form-caption">
            每個 PDF 會變成一份琴譜；一起選的圖片會照檔名順序合成一份。在電腦上也可以直接把檔案拖進譜庫。
          </p>
        </>
      )}

      {stage === 'loading' && <p className="sub" style={{ textAlign: 'center', padding: 24 }}>讀取琴譜中…</p>}

      {(stage === 'edit' || stage === 'saving') && single1 && (
        <>
          <PagesPreview
            draft={single1}
            onChange={(d) => setDrafts([d])}
            onAddCamera={() => cameraRef.current?.click()}
            onAddImages={() => addImagesRef.current?.click()}
          />
          <ScoreForm value={single} onChange={setSingle} />
        </>
      )}

      {(stage === 'edit' || stage === 'saving') && drafts.length > 1 && (
        <>
          {stage === 'saving' && (
            <div className="progress-line" aria-label="匯入進度">
              <div style={{ width: `${progress * 100}%` }} />
            </div>
          )}
          <div>
            <p className="form-section-label">曲名（之後可以再補其他資訊）</p>
            <div className="form-group">
              {drafts.map((d, i) => (
                <div className="batch-row" key={d.key}>
                  <DraftThumb draft={d} />
                  <input
                    aria-label={`第 ${i + 1} 份的曲名`}
                    value={d.title}
                    onChange={(e) => setDrafts(drafts.map((x) => (x.key === d.key ? { ...x, title: e.target.value } : x)))}
                  />
                  <span className="sub" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                    {d.pageCount} 頁
                  </span>
                </div>
              ))}
            </div>
          </div>
          <p className="form-caption">下面的設定會套用到全部。</p>
          <ScoreForm value={shared} onChange={setShared} compact />
        </>
      )}
    </Sheet>
  );
}

function useObjectUrl(blob: Blob | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

function DraftThumb({ draft }: { draft: ImportDraft }) {
  const url = useObjectUrl(draft.source === 'pdf' ? draft.thumb : draft.blobs[0]);
  return <span className="thumb">{url && <img src={url} alt="" />}</span>;
}

function PageImg({ blob, scan }: { blob: Blob; scan: boolean }) {
  const url = useObjectUrl(blob);
  return url ? <img src={url} alt="" className={scan ? 'scan' : ''} /> : null;
}

function PagesPreview({
  draft,
  onChange,
  onAddCamera,
  onAddImages,
}: {
  draft: ImportDraft;
  onChange: (d: ImportDraft) => void;
  onAddCamera: () => void;
  onAddImages: () => void;
}) {
  if (draft.source === 'pdf') {
    return (
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <span className="thumb" style={{ width: 92, height: 124, flex: 'none' }}>
          <DraftThumbImg blob={draft.thumb} />
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <strong className="ellipsis" style={{ fontWeight: 500 }}>
            {draft.names[0]}
          </strong>
          <span className="sub" style={{ fontSize: 13 }}>
            PDF · {draft.pageCount} 頁
          </span>
        </div>
      </div>
    );
  }
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= draft.blobs.length) return;
    const blobs = [...draft.blobs];
    const names = [...draft.names];
    [blobs[i], blobs[j]] = [blobs[j], blobs[i]];
    [names[i], names[j]] = [names[j], names[i]];
    onChange({ ...draft, blobs, names });
  };
  const remove = (i: number) => {
    const blobs = draft.blobs.filter((_, k) => k !== i);
    const names = draft.names.filter((_, k) => k !== i);
    onChange({ ...draft, blobs, names, pageCount: blobs.length });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="pages-strip">
        {draft.blobs.map((b, i) => (
          <figure key={`${draft.names[i]}-${i}`}>
            <span className="thumb">
              <PageImg blob={b} scan={draft.scan} />
            </span>
            <figcaption>第 {i + 1} 頁</figcaption>
            <div className="pages-strip__ops">
              <button aria-label={`第 ${i + 1} 頁往前`} onClick={() => move(i, -1)} disabled={i === 0}>
                ‹
              </button>
              <button aria-label={`移除第 ${i + 1} 頁`} onClick={() => remove(i)} disabled={draft.blobs.length === 1}>
                ×
              </button>
              <button aria-label={`第 ${i + 1} 頁往後`} onClick={() => move(i, 1)} disabled={i === draft.blobs.length - 1}>
                ›
              </button>
            </div>
          </figure>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="btn" style={{ height: 38 }} onClick={onAddCamera}>
          <IconCamera size={18} /> 再拍一頁
        </button>
        <button className="btn" style={{ height: 38 }} onClick={onAddImages}>
          <IconImage size={18} /> 加入圖片
        </button>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          掃描增強
          <Switch label="掃描增強" checked={draft.scan} onChange={(scan) => onChange({ ...draft, scan })} />
        </span>
      </div>
    </div>
  );
}

function DraftThumbImg({ blob }: { blob: Blob | null }) {
  const url = useObjectUrl(blob);
  return url ? <img src={url} alt="" /> : null;
}
