import { useEffect, useState } from 'react';
import { Switch } from '../components/Bits';
import { useImport } from '../components/ImportSheet';
import { Sheet } from '../components/Sheet';
import { toast } from '../components/Toast';
import { useScores } from '../hooks/useLibrary';
import { bytes, relative } from '../lib/format';
import { NOTE_NAMES_LABEL, setSettings, useSettings, type NoteNames, type ThemePref } from '../lib/settings';
import { cloudConfigured } from '../lib/sync/supabase';
import { downloadAll, missingFiles, signIn, signOut, signUp, syncNow, useSyncStatus, type SyncStatus } from '../lib/sync/sync';

const THEMES: [ThemePref, string][] = [
  ['light', '淺色 · 米白紙'],
  ['dark', '深色 · 夜空'],
  ['auto', '跟隨系統'],
];
const NAME_ORDER: NoteNames[] = ['ja', 'solfege', 'letter', 'off'];

export function Settings() {
  const s = useSettings();
  const sync = useSyncStatus();
  const scores = useScores() ?? [];
  const { openImport } = useImport();
  const [account, setAccount] = useState(false);
  const [usage, setUsage] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [missing, setMissing] = useState<number | null>(null);
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.usage !== undefined && setUsage(bytes(e.usage)));
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [scores.length]);

  useEffect(() => {
    if (sync.email) void missingFiles().then((m) => setMissing(m.length));
  }, [sync.email, sync.lastSyncAt, scores.length]);

  const keepData = async () => {
    const ok = await navigator.storage?.persist?.();
    setPersisted(!!ok);
    toast(ok ? '這台裝置會保留琴譜，不會被系統自動清掉。' : '瀏覽器沒有同意。加到主畫面後再試一次。');
  };

  const fetchAll = async () => {
    try {
      await downloadAll((done, total) => setDl({ done, total }));
      toast('全部琴譜都已存到這台裝置，可以離線使用。');
      setMissing(0);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setDl(null);
    }
  };

  return (
    <div className="page page--narrow">
      <div className="page-head">
        <h1 className="page-title">設定</h1>
      </div>

      <section>
        <h2 className="form-section-label">外觀</h2>
        <div className="card" style={{ padding: 8, borderRadius: 14 }}>
          <div role="radiogroup" aria-label="外觀" style={{ display: 'flex', gap: 6 }}>
            {THEMES.map(([k, label]) => (
              <button
                key={k}
                role="radio"
                aria-checked={s.theme === k}
                className={`chip${s.theme === k ? ' chip--on' : ''}`}
                style={{ flex: 1, height: 40, borderRadius: 10, padding: '0 6px', fontSize: 14, background: s.theme === k ? undefined : 'transparent' }}
                onClick={() => setSettings({ theme: k })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section>
        <h2 className="form-section-label">琴譜</h2>
        <div className="form-group">
          <button
            className="settings-row"
            onClick={() => setSettings({ noteNames: NAME_ORDER[(NAME_ORDER.indexOf(s.noteNames) + 1) % NAME_ORDER.length] })}
          >
            <span>
              音名顯示
              <span className="hint">標在譜上的音名用這種寫法</span>
            </span>
            <span className="value">{NOTE_NAMES_LABEL[s.noteNames]} ›</span>
          </button>
          <div className="settings-row">
            <span>
              深色模式的夜空琴譜紙
              <span className="hint">關掉就維持白色譜紙</span>
            </span>
            <Switch label="深色模式的夜空琴譜紙" checked={s.nightPaper} onChange={(nightPaper) => setSettings({ nightPaper })} />
          </div>
          <div className="settings-row">
            <span>
              橫放時雙頁顯示
              <span className="hint">平板和電腦橫向時並排兩頁</span>
            </span>
            <Switch label="橫放時雙頁顯示" checked={s.spread === 'auto'} onChange={(on) => setSettings({ spread: on ? 'auto' : 'single' })} />
          </div>
        </div>
      </section>

      <section>
        <h2 className="form-section-label">資料與備份</h2>
        <div className="form-group">
          {cloudConfigured && (
            <button className="settings-row" onClick={() => setAccount(true)}>
              <span>
                雲端同步
                {sync.email && <span className="hint">{sync.email}</span>}
              </span>
              <SyncValue sync={sync} />
            </button>
          )}
          {sync.email && missing !== null && missing > 0 && (
            <button className="settings-row" onClick={fetchAll} disabled={!!dl}>
              <span>
                下載全部琴譜到這台裝置
                <span className="hint">離線時也能打開每一份</span>
              </span>
              <span className="value">{dl ? `${dl.done} / ${dl.total}` : `${missing} 個檔案 ›`}</span>
            </button>
          )}
          <button className="settings-row" onClick={() => openImport()}>
            <span>匯入琴譜</span>
            <span className="value">PDF · 圖片 · 拍照 ›</span>
          </button>
          <div className="settings-row">
            <span>
              這台裝置的儲存空間
              <span className="hint">{scores.length} 份琴譜</span>
            </span>
            <span className="value">{usage ?? '—'}</span>
          </div>
          {persisted === false && (
            <button className="settings-row" onClick={keepData}>
              <span>
                請系統保留琴譜資料
                <span className="hint">避免久沒打開時被瀏覽器清掉</span>
              </span>
              <span className="value">開啟 ›</span>
            </button>
          )}
        </div>
        <p className="form-caption" style={{ marginTop: 8 }}>
          Google 雲端硬碟備份、匯出 PDF／圖片會在第二階段加入。
        </p>
      </section>

      <section>
        <h2 className="form-section-label">關於</h2>
        <div className="form-group">
          <div className="settings-row">
            <span>エルマ</span>
            <span className="value garamond" style={{ fontStyle: 'italic' }}>
              v{__APP_VERSION__}
            </span>
          </div>
        </div>
        <p className="form-caption" style={{ marginTop: 8 }}>
          沿著譜，慢慢走一段路。
        </p>
      </section>

      {account && <AccountSheet onClose={() => setAccount(false)} />}
    </div>
  );
}

function SyncValue({ sync }: { sync: SyncStatus }) {
  const map: Record<SyncStatus['state'], [string, string]> = {
    off: ['', '未設定'],
    signedOut: ['', '未登入 ›'],
    idle: ['sync-dot--ok', sync.lastSyncAt ? `已同步 · ${relative(sync.lastSyncAt)}` : '已登入'],
    syncing: ['sync-dot--busy', '同步中…'],
    offline: ['', '離線，連線後會同步'],
    error: ['sync-dot--err', '同步失敗 ›'],
  };
  const [cls, text] = map[sync.state];
  return (
    <span className="value">
      <span className={`sync-dot ${cls}`} />
      {text}
    </span>
  );
}

function AccountSheet({ onClose }: { onClose: () => void }) {
  const sync = useSyncStatus();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'in') {
        await signIn(email.trim(), password);
        toast('已登入，開始同步。');
        onClose();
      } else {
        const r = await signUp(email.trim(), password);
        if (r === 'signedIn') {
          toast('帳號建立好了，開始同步。');
          onClose();
        } else {
          setMsg('確認信已寄出。點信裡的連結後，回來這裡登入。');
          setMode('in');
        }
      }
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (sync.email) {
    return (
      <Sheet title="雲端同步" onClose={onClose}>
        <div className="form-group">
          <div className="settings-row">
            <span>帳號</span>
            <span className="value">{sync.email}</span>
          </div>
          <div className="settings-row">
            <span>狀態</span>
            <SyncValue sync={sync} />
          </div>
        </div>
        {sync.error && (
          <p className="form-caption" style={{ color: 'var(--danger)' }}>
            {sync.error}
          </p>
        )}
        <p className="form-caption">
          琴譜、分類、閱讀進度和練習紀錄會在每台登入同一帳號的裝置之間同步。手機存的譜，平板打開就看得到。
        </p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn--primary" onClick={() => void syncNow()} disabled={sync.state === 'syncing'}>
            立即同步
          </button>
          <button
            className="btn"
            onClick={async () => {
              await signOut();
              toast('已登出。這台裝置上的琴譜都還在。');
              onClose();
            }}
          >
            登出
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={mode === 'in' ? '登入雲端同步' : '建立同步帳號'} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="form-group">
          <div className="form-row">
            <label htmlFor="acc-email">信箱</label>
            <input id="acc-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="form-row">
            <label htmlFor="acc-pass">密碼</label>
            <input
              id="acc-pass"
              type="password"
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
        {msg && <p className="form-caption">{msg}</p>}
        <button className="btn btn--primary btn--block" type="submit" disabled={busy}>
          {busy ? '請稍候…' : mode === 'in' ? '登入' : '建立帳號'}
        </button>
        <button type="button" className="link-btn" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? '第一次使用？建立帳號' : '已經有帳號？登入'}
        </button>
        <p className="form-caption">
          在手機、平板和電腦用同一組帳號登入，琴譜就會同步。登入前匯入的琴譜也會一起上傳。
        </p>
      </form>
    </Sheet>
  );
}
