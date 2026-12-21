import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Sheet } from '../Sheet';
import { toast } from '../Toast';
import { cancelOmr, checkToken, getToken, OMR_REPO, pollSoon, readiness, saveToken, startOmr, tokenUrl, type OmrReadiness } from '../../lib/omr';
import { attachMusic, isMusicXmlFile } from '../../lib/music/store';
import { updateProgress } from '../../lib/repo';
import { relative } from '../../lib/format';
import type { Score } from '../../lib/types';

// 樂譜辨識 in the picture viewer: a chip that says where the playable
// version stands, and a sheet to start (or retry, or cancel) recognition.

export function useOmrReadiness(dep?: unknown): OmrReadiness | null {
  const [r, setR] = useState<OmrReadiness | null>(null);
  useEffect(() => {
    let alive = true;
    void readiness().then((x) => alive && setR(x));
    return () => {
      alive = false;
    };
  }, [dep]);
  return r;
}

/** Chip beside the layer chips of a picture score. */
export function PlayableChip({ score, onOpen, onLook }: { score: Score; onOpen: () => void; onLook?: (on: boolean) => void }) {
  useEffect(() => {
    if (score.omr?.status === 'running') pollSoon();
  }, [score.omr?.status]);
  if (score.music && score.omr?.status !== 'running') return <ViewSwitch score={score} view="original" onLook={onLook} />;
  if (score.omr?.status === 'running')
    return (
      <button className="layer-chip layer-chip--busy" onClick={onOpen}>
        <span className="spinner" aria-hidden="true" /> 辨識中…
      </button>
    );
  if (score.omr?.status === 'failed')
    return (
      <button className="layer-chip" onClick={onOpen}>
        辨識失敗
      </button>
    );
  return (
    <button className="layer-chip layer-chip--play" onClick={onOpen}>
      <span aria-hidden="true">♪</span> 轉成可播放
    </button>
  );
}

/**
 * 樂譜 ｜ 原譜 ｜ 看懂: the ways to look at a recognised score. It sits in the same
 * place in every view, so switching never moves the control under the finger.
 * 原譜 only where there are pages; 看懂 only where it is a view of its own (not
 * on a wide screen, where it is a tab of the side panel).
 */
export function ViewSwitch({ score, view, pages = true, onLook }: { score: Score; view: 'music' | 'original' | 'look'; pages?: boolean; onLook?: (on: boolean) => void }) {
  const go = (v: 'music' | 'original') => {
    if (view === 'look') onLook?.(false);
    if (v !== view) void updateProgress(score.id, { view: v });
  };
  return (
    <div className="view-switch" role="tablist" aria-label={onLook ? '看樂譜、原譜或分析' : '看樂譜或原譜'}>
      <button role="tab" aria-selected={view === 'music'} onClick={() => go('music')}>
        <span aria-hidden="true">♪</span> 樂譜
      </button>
      {pages && (
        <button role="tab" aria-selected={view === 'original'} onClick={() => go('original')} title="原本的 PDF／圖片">
          原譜
        </button>
      )}
      {onLook && (
        <button role="tab" aria-selected={view === 'look'} onClick={() => view !== 'look' && onLook(true)} title="這首的樂理分析和建議練法">
          看懂
        </button>
      )}
    </div>
  );
}

/** In the playable view: only while a new recognition runs or after it failed. */
export function OmrStatusChip({ score, onOpen }: { score: Score; onOpen: () => void }) {
  useEffect(() => {
    if (score.omr?.status === 'running') pollSoon();
  }, [score.omr?.status]);
  if (score.omr?.status === 'running')
    return (
      <button className="layer-chip layer-chip--busy" onClick={onOpen}>
        <span className="spinner" aria-hidden="true" /> 重新辨識中…
      </button>
    );
  if (score.omr?.status === 'failed')
    return (
      <button className="layer-chip" onClick={onOpen}>
        重新辨識失敗
      </button>
    );
  return null;
}

export function OmrSheet({ score, onClose }: { score: Score; onClose: () => void }) {
  const ready = useOmrReadiness();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const omr = score.omr;

  const start = async () => {
    setBusy(true);
    try {
      await startOmr(score);
      toast('開始辨識了，好了會通知你。');
      onClose();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    await cancelOmr(score).catch(() => {});
    setBusy(false);
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    if (!isMusicXmlFile(f)) {
      toast('請選 MusicXML 檔（.musicxml、.mxl 或 .xml）。');
      return;
    }
    setBusy(true);
    try {
      const meta = await attachMusic(score.id, f, 'import', f.name);
      await updateProgress(score.id, { view: 'music' });
      toast(`已加入可播放的樂譜：${meta.measures} 小節。`);
      onClose();
    } catch (e) {
      toast(`讀不了這個檔案：${(e as Error).message}`);
      setBusy(false);
    }
  };

  const canStart = !!ready?.cloud && !!ready?.token;
  // Already playable: recognise again (a newer recogniser), replacing the notes.
  const again = !!score.music;
  return (
    <Sheet
      title={again ? '重新辨識' : '轉成可播放的樂譜'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => fileRef.current?.click()} disabled={busy}>
            匯入 MusicXML
          </button>
          <span style={{ flex: 1 }} />
          {omr?.status === 'running' ? (
            <button className="btn" onClick={() => void cancel()} disabled={busy}>
              取消辨識
            </button>
          ) : (
            <button className="btn btn--primary" onClick={() => void start()} disabled={busy || !canStart}>
              {busy ? '準備中…' : omr?.status === 'failed' ? '再試一次' : again ? '重新辨識' : '開始辨識'}
            </button>
          )}
        </>
      }
    >
      <input ref={fileRef} type="file" accept=".musicxml,.mxl,.xml,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
      {omr?.status === 'running' ? (
        <div className="omr-state">
          <span className="spinner spinner--big" aria-hidden="true" />
          <div>
            <strong>辨識中</strong>
            <p className="sub">
              {relative(omr.startedAt)}開始。一頁通常 1 分鐘內，第一次或頁數多會久一點。可以先去做別的事，好了會通知你。
            </p>
          </div>
        </div>
      ) : omr?.status === 'failed' ? (
        <div className="omr-state omr-state--failed">
          <div>
            <strong>這次沒有辨識成功</strong>
            <p className="sub">{omr.error || '沒有辨識出樂譜'}</p>
            <p className="sub">琴譜會維持圖片模式：看譜、標註、節拍器都照常可以用。印得清楚、拍得正的譜比較容易成功。</p>
          </div>
        </div>
      ) : again ? (
        <p style={{ margin: 0, lineHeight: 1.75, fontSize: 15 }}>
          用最新的辨識程式把原譜（{score.source === 'pdf' ? 'PDF' : '照片'}）再辨識一次，完成後<strong>取代目前可播放的樂譜</strong>
          {score.music?.fixes ? `：你在「編輯音符」改過的 ${score.music.fixes} 處會不見` : ''}。標註會保留。辨識期間照樣可以看譜、播放。
        </p>
      ) : (
        <p style={{ margin: 0, lineHeight: 1.75, fontSize: 15 }}>
          把這份 {score.source === 'pdf' ? 'PDF' : '照片'} 辨識成五線譜資料，就能
          <strong>播放、移調、自動標音名、修改音符</strong>。原本的 {score.source === 'pdf' ? 'PDF' : '圖片'}會留著，隨時可以切回來看。
        </p>
      )}

      {omr?.status !== 'running' && ready && !canStart && (
        <div className="omr-setup">
          <strong>第一次使用要先設定（只要一次）</strong>
          <ol>
            <li className={ready.cloud ? 'is-done' : undefined}>
              登入雲端同步{ready.cloud ? '（已完成）' : ''}
            </li>
            <li className={ready.token ? 'is-done' : undefined}>
              存一個 GitHub 權杖，讓エルマ能啟動辨識{ready.token ? '（已完成）' : ''}
            </li>
          </ol>
          <Link to="/settings?omr=1" className="btn btn--small" onClick={onClose}>
            到設定 ›
          </Link>
        </div>
      )}

      <p className="form-caption" style={{ margin: 0 }}>
        辨識在雲端進行（Audiveris，免費開源），樂譜只會暫存到你自己的雲端空間，完成後就刪掉。印刷譜效果最好，手寫譜通常辨識不出來。如果有 MuseScore 等軟體匯出的 MusicXML 檔，直接匯入最準。
      </p>
    </Sheet>
  );
}

/** 設定 › 樂譜辨識: save the GitHub token once. */
export function OmrTokenSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getToken().then(setSaved);
  }, []);

  const save = async () => {
    const t = value.trim();
    if (!t) return;
    setBusy(true);
    const r = await checkToken(t);
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) {
      await saveToken(t);
      toast('已存好。之後匯入的 PDF 和照片都能辨識了。');
      onSaved();
      onClose();
    }
    setBusy(false);
  };
  const test = async () => {
    if (!saved) return;
    setBusy(true);
    const r = await checkToken(saved);
    setMsg({ ok: r.ok, text: r.message });
    setBusy(false);
  };
  const remove = async () => {
    await saveToken(null);
    setSaved(null);
    onSaved();
    toast('已刪除權杖');
  };

  return (
    <Sheet
      title="樂譜辨識的 GitHub 權杖"
      onClose={onClose}
      footer={
        <>
          {saved && (
            <button className="btn" onClick={() => void remove()} disabled={busy}>
              刪除
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button className="btn btn--primary" onClick={() => void save()} disabled={busy || !value.trim()}>
            {busy ? '檢查中…' : '檢查並儲存'}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, lineHeight: 1.75, fontSize: 14 }}>
        辨識程式在エルマ自己的 GitHub 專案（{OMR_REPO}）裡免費執行。エルマ需要一個只能「啟動這個專案的流程」的權杖，存一次就好，會跟著雲端同步到你的其他裝置。
      </p>
      <ol className="steps">
        <li>
          <a href={tokenUrl()} target="_blank" rel="noreferrer">
            打開 GitHub 建立權杖的頁面 ↗
          </a>
          （名稱和權限已經幫你填好）
        </li>
        <li>
          「Repository access」選 <b>Only select repositories</b>，勾 <b>{OMR_REPO.split('/')[1]}</b>。
        </li>
        <li>
          確認「Permissions › Actions」是 <b>Read and write</b>，按最下面的 <b>Generate token</b>。
        </li>
        <li>把產生的權杖（github_pat_ 開頭）複製，貼到下面。</li>
      </ol>
      <div className="form-row">
        <label htmlFor="gh-token">權杖</label>
        <input
          id="gh-token"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={saved ? `已存：${saved.slice(0, 15)}…（貼新的會取代）` : 'github_pat_…'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </div>
      {saved && !value && (
        <button className="btn btn--small" onClick={() => void test()} disabled={busy} style={{ alignSelf: 'flex-start' }}>
          測試已存的權杖
        </button>
      )}
      {msg && (
        <p className={msg.ok ? 'sub' : 'form-error'} role="status" style={{ margin: 0 }}>
          {msg.text}
        </p>
      )}
    </Sheet>
  );
}
