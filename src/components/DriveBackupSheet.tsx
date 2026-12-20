import { useCallback, useEffect, useRef, useState } from 'react';
import { bytes, dayAndTime } from '../lib/format';
import {
  backupNow,
  connectDrive,
  disconnectDrive,
  driveStatus,
  driveSummary,
  previewRestore,
  restoreBackup,
  type DriveBackup,
  type DriveStatus,
  type RestoreMode,
  type RestoreResult,
} from '../lib/driveBackup';
import { Sheet } from './Sheet';
import { toast } from './Toast';

// 設定 › 資料與備份 › Google 雲端硬碟備份: connect, see the backups, back up
// now, restore one. The work happens on the server; this only shows it.

const SHOWN = 6;

export function DriveBackupSheet({ onClose, onChange }: { onClose: () => void; onChange?: (s: DriveStatus) => void }) {
  const [s, setS] = useState<DriveStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [restoring, setRestoring] = useState<DriveBackup | null>(null);
  const kicked = useRef(0);

  const load = useCallback(async () => {
    try {
      const st = await driveStatus();
      setS(st);
      setError(null);
      onChange?.(st);
      return st;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, [onChange]);

  useEffect(() => {
    void load();
    // Back from Google (on iPhone it opens over the app): read the new state.
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [load]);

  // While a backup runs, follow it; a large first backup goes on in steps.
  const working = !!s && (s.running || s.lastResult === 'partial' || (s.connected && !s.backups.length && !s.error && !s.reconnect));
  useEffect(() => {
    if (!working) return;
    const t = setInterval(async () => {
      const st = await load();
      if (st && !st.running && st.lastResult === 'partial' && Date.now() - kicked.current > 20_000) {
        kicked.current = Date.now();
        void backupNow().catch(() => {});
      }
    }, 3000);
    return () => clearInterval(t);
  }, [working, load]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const connect = () => act('connect', () => connectDrive());

  const runNow = () =>
    act('run', async () => {
      const r = await backupNow();
      toast(r.started ? '開始備份。' : '已經在備份了。');
      await load();
    });

  const disconnect = () => {
    if (!confirm('中斷和 Google 雲端硬碟的連接？之後就不會再自動備份。雲端硬碟裡已經有的備份會留著。')) return;
    void act('disconnect', async () => {
      await disconnectDrive();
      toast('已中斷連接。');
      await load();
    });
  };

  if (restoring && s) {
    return (
      <RestoreSheet
        backup={restoring}
        onClose={onClose}
        onBack={() => setRestoring(null)}
        onDone={async () => {
          setRestoring(null);
          await load();
        }}
      />
    );
  }

  const sum = driveSummary(s);
  const list = s?.backups ?? [];

  return (
    <Sheet title="Google 雲端硬碟備份" onClose={onClose}>
      {error && !s ? (
        <p className="form-caption">{error}</p>
      ) : !s ? (
        <p className="form-caption">讀取中…</p>
      ) : !s.configured ? (
        <p className="form-caption">備份伺服器還沒設定 Google 用戶端（Google Cloud 的 OAuth 用戶端 ID 和密鑰）。設定好之後，這裡就能連接。</p>
      ) : !s.connected || s.reconnect ? (
        <>
          <p style={{ margin: 0, lineHeight: 1.75, fontSize: 14 }}>
            連接之後，エルマ每天會在雲端自動把整個琴譜庫備份到你的 Google 雲端硬碟「エルマ 備份」資料夾：原譜、可播放樂譜、標記、分類、每首的設定和練習日記。不用開著 App，有變動才會備份。
          </p>
          {s.reconnect && <p className="form-error">Google 的連線失效了，請重新連接。{s.email ? `（${s.email}）` : ''}</p>}
          <button className="btn btn--primary btn--block" onClick={connect} disabled={!!busy}>
            {busy === 'connect' ? '前往 Google…' : s.reconnect ? '重新連接 Google 雲端硬碟' : '連接 Google 雲端硬碟'}
          </button>
          <p className="form-caption">
            エルマ只看得到自己建立的檔案，看不到你雲端硬碟裡的其他東西。最近 3 天的每一份、30 天內每天一份、更早的每月一份都會留著。
          </p>
        </>
      ) : (
        <>
          <div className="form-group" style={{ flex: 'none' }}>
            <div className="settings-row">
              <span>帳號</span>
              <span className="value value--clip">
                <span className="ellipsis">{s.email ?? '—'}</span>
              </span>
            </div>
            <div className="settings-row">
              <span>狀態</span>
              <span className="value">
                <span className={`sync-dot${sum.tone ? ` sync-dot--${sum.tone}` : ''}`} />
                {sum.text}
              </span>
            </div>
            {s.quota?.limit ? (
              <div className="settings-row">
                <span>雲端硬碟空間</span>
                <span className="value">
                  已用 {bytes(s.quota.usage ?? 0)} / {bytes(s.quota.limit)}
                </span>
              </div>
            ) : null}
          </div>
          {s.error && <p className="form-error">{s.error}</p>}
          {s.lastResult === 'unchanged' && !s.running && <p className="form-caption">上次檢查時沒有新的變動，最新的備份就是現在的樣子。</p>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn--primary" style={{ flex: 1 }} onClick={runNow} disabled={!!busy || s.running}>
              {s.running ? '備份中…' : '立即備份'}
            </button>
            {s.folderUrl && (
              <a className="btn" style={{ flex: 1 }} href={s.folderUrl} target="_blank" rel="noreferrer">
                在雲端硬碟打開
              </a>
            )}
          </div>

          <h3 className="form-section-label" style={{ margin: '6px 0 -10px 4px' }}>
            備份紀錄
          </h3>
          {!list.length ? (
            <p className="form-caption">{working ? '第一次備份進行中，琴譜多的話要幾分鐘。' : '還沒有備份。'}</p>
          ) : (
            <div className="form-group" style={{ flex: 'none' }}>
              {(all ? list : list.slice(0, SHOWN)).map((b) => (
                <div key={b.id} className="settings-row">
                  <span>
                    {dayAndTime(b.at)}
                    <span className="hint">
                      {b.scores} 份琴譜 · {bytes(b.bytes)}
                      {b.missing ? ` · ${b.missing} 個檔案還沒上傳` : ''}
                    </span>
                  </span>
                  <button className="btn btn--small" onClick={() => setRestoring(b)}>
                    還原…
                  </button>
                </div>
              ))}
              {list.length > SHOWN && !all && (
                <button className="settings-row" onClick={() => setAll(true)}>
                  <span>顯示全部</span>
                  <span className="value">{list.length} 份 ›</span>
                </button>
              )}
            </div>
          )}
          <p className="form-caption">最近 3 天的每一份、30 天內每天一份、更早的每月一份都會留著。</p>
          <button className="link-btn" style={{ color: 'var(--danger)', alignSelf: 'flex-start' }} onClick={disconnect} disabled={!!busy}>
            中斷連接
          </button>
        </>
      )}
    </Sheet>
  );
}

function describe(r: RestoreResult['restored'] | undefined): string {
  if (!r) return '…';
  const parts: string[] = [];
  if (r.scores) parts.push(`${r.scores} 份琴譜`);
  if (r.categories) parts.push(`${r.categories} 個分類`);
  if (r.other) parts.push(`${r.other} 筆標記、設定或日記`);
  return parts.length ? parts.join('、') : '沒有需要還原的';
}

function RestoreSheet({ backup, onClose, onBack, onDone }: { backup: DriveBackup; onClose: () => void; onBack: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<RestoreMode>('missing');
  const [preview, setPreview] = useState<Partial<Record<RestoreMode, RestoreResult>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [missing, all] = await Promise.all([previewRestore(backup.id, 'missing'), previewRestore(backup.id, 'all')]);
        if (live) setPreview({ missing, all });
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [backup.id]);

  const p = preview[mode];
  const nothing = !!p && p.restored.scores + p.restored.categories + p.restored.other === 0;

  const run = async () => {
    if (mode === 'all' && !confirm(`把琴譜庫改回 ${dayAndTime(backup.at)} 的樣子？之後改過的內容會被換掉（之後新增的琴譜會留著）。`)) return;
    setBusy(true);
    try {
      const r = await restoreBackup(backup.id, mode);
      if (r.busy) {
        toast(r.error ?? '正在備份，等一下再按一次。');
        return;
      }
      if (r.partial) {
        toast('檔案還沒搬完，再按一次「還原」繼續。');
        return;
      }
      toast(`已還原 ${describe(r.restored)}${r.lost ? `（${r.lost} 個檔案備份裡沒有）` : ''}。`);
      onDone();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="還原備份"
      onClose={onClose}
      footer={
        <>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onBack} disabled={busy}>
            返回
          </button>
          <button className="btn btn--primary" onClick={run} disabled={busy || !p || nothing}>
            {busy ? '還原中…' : '還原'}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7 }}>
        {dayAndTime(backup.at)} 的備份 · {backup.scores} 份琴譜
      </p>
      <div className="seg" role="radiogroup" aria-label="還原方式">
        <button role="radio" aria-checked={mode === 'missing'} onClick={() => setMode('missing')}>
          找回刪掉的
        </button>
        <button role="radio" aria-checked={mode === 'all'} onClick={() => setMode('all')}>
          整個回到這一天
        </button>
      </div>
      <p className="form-caption" style={{ margin: 0 }}>
        {mode === 'missing'
          ? '把這份備份之後刪掉的琴譜、分類和標記找回來，其他東西都不動。'
          : '琴譜資料、標記、分類和每首的設定都改回這份備份的樣子。之後新增的琴譜和標記會留著。'}
      </p>
      <div className="form-group" style={{ flex: 'none' }}>
        <div className="settings-row">
          <span>會還原</span>
          <span className="value">{error ? '—' : describe(p?.restored)}</span>
        </div>
      </div>
      {error && <p className="form-error">{error}</p>}
      <p className="form-caption">還原前會先自動備份現在的狀態，還原錯了也能再還原回來。還原後每台裝置同步一次就會看到。</p>
    </Sheet>
  );
}
