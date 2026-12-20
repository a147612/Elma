import { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { Switch } from '../components/Bits';
import { OmrTokenSheet, useOmrReadiness } from '../components/music/Omr';
import { ClaudeLinkSheet } from '../components/ClaudeLinkSheet';
import { DriveBackupSheet } from '../components/DriveBackupSheet';
import { useImport } from '../components/ImportSheet';
import { Sheet } from '../components/Sheet';
import { toast } from '../components/Toast';
import { useScores } from '../hooks/useLibrary';
import { bytes, relative } from '../lib/format';
import { micSupported } from '../lib/follow/mic';
import { choosePort, midiAccess, midiSettingsChanged, useMidi, type MidiPort } from '../lib/follow/midi';
import { NOTE_NAMES_LABEL, setSettings, useSettings, type FollowInput, type NoteNames, type Settings as AppSettings, type ThemePref } from '../lib/settings';
import { cloudConfigured } from '../lib/sync/supabase';
import { driveStatus, driveSummary, type DriveStatus } from '../lib/driveBackup';
import { downloadAll, missingFiles, signIn, signOut, signUp, syncNow, useSyncStatus, type SyncStatus } from '../lib/sync/sync';
import { fadeTheme } from '../lib/motion';

const THEMES: [ThemePref, string][] = [
  ['light', '淺色 · 米白紙'],
  ['dark', '深色 · 夜空'],
  ['auto', '跟隨系統'],
];
const NAME_ORDER: NoteNames[] = ['ja', 'solfege', 'letter', 'off'];
const FOLLOW_ORDER: FollowInput[] = ['auto', 'mic', 'midi'];
const FOLLOW_LABEL: Record<FollowInput, string> = { auto: '自動', mic: '麥克風', midi: '電鋼琴（MIDI）' };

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
  const [tokenOpen, setTokenOpen] = useState(false);
  const [claudeOpen, setClaudeOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [omrRev, setOmrRev] = useState(0);
  const omr = useOmrReadiness(`${sync.email}:${omrRev}`);
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();

  // From 練習模式's 「跟彈設定」.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  // Arriving from a score's 「轉成可播放」: go straight to what is missing.
  useEffect(() => {
    if (!params.get('omr') || !omr) return;
    setParams({}, { replace: true });
    if (!omr.cloud) setAccount(true);
    else if (!omr.token) setTokenOpen(true);
    document.getElementById('omr')?.scrollIntoView({ block: 'start' });
  }, [params, omr, setParams]);

  // Back from Google's sign-in page (Google 雲端硬碟備份 › 連接).
  useEffect(() => {
    const d = params.get('drive');
    if (!d) return;
    toast(d === 'ok' ? '已連接 Google 雲端硬碟，第一次備份開始了。' : params.get('msg') || '沒有連上 Google 雲端硬碟。');
    setParams({}, { replace: true });
    setDriveOpen(true);
  }, [params, setParams]);

  useEffect(() => {
    if (!sync.email) return setDrive(null);
    let live = true;
    const load = () =>
      driveStatus()
        .then((d) => live && setDrive(d))
        .catch(() => live && setDrive(null));
    void load();
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sync.email]);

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

      {cloudConfigured && (
        <section>
          <h2 className="form-section-label">帳號與備份</h2>
          <div className="form-group">
            <button className="settings-row" onClick={() => setAccount(true)}>
              <span>
                雲端同步
                <span className="hint">{sync.email ?? '登入後，手機、平板、電腦都是同一份譜庫；樂譜辨識、備份、Claude 連線也要先登入'}</span>
              </span>
              <SyncValue sync={sync} />
            </button>
            <button className="settings-row" onClick={() => (sync.email ? setDriveOpen(true) : setAccount(true))}>
              <span>
                Google 雲端硬碟備份
                <span className="hint">每天自動在你自己的雲端硬碟留一份，可以挑一天還原</span>
              </span>
              <DriveValue signedIn={!!sync.email} drive={drive} />
            </button>
            {sync.email && missing !== null && missing > 0 && (
              <button className="settings-row" onClick={fetchAll} disabled={!!dl}>
                <span>
                  下載全部琴譜到這台裝置
                  <span className="hint">離線時也能打開每一份</span>
                </span>
                <span className="value">{dl ? `${dl.done} / ${dl.total}` : `${missing} 個檔案 ›`}</span>
              </button>
            )}
          </div>
        </section>
      )}

      <section>
        <h2 className="form-section-label">外觀</h2>
        <div className="card" style={{ padding: 8, borderRadius: 16 }}>
          <div role="radiogroup" aria-label="外觀" style={{ display: 'flex', gap: 6 }}>
            {THEMES.map(([k, label]) => (
              <button
                key={k}
                role="radio"
                aria-checked={s.theme === k}
                className={`chip${s.theme === k ? ' chip--on' : ''}`}
                style={{ flex: 1, height: 40, borderRadius: 12, padding: '0 6px', fontSize: 14, background: s.theme === k ? undefined : 'transparent' }}
                onClick={() => s.theme !== k && fadeTheme(() => setSettings({ theme: k }))}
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

      <FollowSection s={s} />

      <section id="omr">
        <h2 className="form-section-label">樂譜辨識與 Claude</h2>
        <div className="form-group">
          <button className="settings-row" onClick={() => (omr?.cloud ? setTokenOpen(true) : setAccount(true))}>
            <span>
              GitHub 權杖
              <span className="hint">讓エルマ在雲端把 PDF／照片辨識成可播放的樂譜</span>
            </span>
            <span className="value">{!omr ? '—' : !omr.cloud ? '需登入 ›' : omr.token ? '已設定 ›' : '設定 ›'}</span>
          </button>
          <div className="settings-row">
            <span>
              匯入後自動辨識
              <span className="hint">匯入 PDF 或照片後，自動轉成可播放的樂譜</span>
            </span>
            <Switch label="匯入後自動辨識" checked={s.omrAuto} onChange={(omrAuto) => setSettings({ omrAuto })} />
          </div>
        </div>
        <div className="form-group" id="claude" style={{ marginTop: 10 }}>
          <button className="settings-row" onClick={() => (sync.email ? setClaudeOpen(true) : setAccount(true))}>
            <span>
              讓 Claude 幫忙
              <span className="hint">匯入、辨識、修正辨識錯誤，提出指法與練習重點</span>
            </span>
            <span className="value">{sync.email ? '連結 ›' : '需登入 ›'}</span>
          </button>
        </div>
        <p className="form-caption" style={{ marginTop: 8 }}>
          辨識大約 1–3 分鐘，印刷清楚的譜最準。已經有 MusicXML 檔（.musicxml、.mxl）可以直接匯入，不用辨識。
        </p>
      </section>

      <section>
        <h2 className="form-section-label">這台裝置</h2>
        <div className="form-group">
          <button className="settings-row" onClick={() => openImport()}>
            <span>匯入琴譜</span>
            <span className="value">PDF · 圖片 · MusicXML ›</span>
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
          匯出 PDF／圖片在每份琴譜的「資訊」裡。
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
        <p className="form-caption credits">
          平台鋼琴音色：Salamander Grand Piano，Alexander Holm 錄製（CC BY 3.0）。
          <br />
          樂譜排版：Verovio（LGPL-3.0）。樂譜辨識：Audiveris（AGPL-3.0）。
        </p>
      </section>

      {account && <AccountSheet onClose={() => setAccount(false)} />}
      {tokenOpen && <OmrTokenSheet onClose={() => setTokenOpen(false)} onSaved={() => setOmrRev((r) => r + 1)} />}
      {claudeOpen && <ClaudeLinkSheet onClose={() => setClaudeOpen(false)} />}
      {driveOpen && <DriveBackupSheet onClose={() => setDriveOpen(false)} onChange={setDrive} />}
    </div>
  );
}

function FollowSection({ s }: { s: AppSettings }) {
  const midi = useMidi();
  const mic = micSupported();
  const change = (p: Partial<AppSettings>) => {
    setSettings(p);
    midiSettingsChanged();
  };
  const connect = () => void midiAccess();
  const midiValue = !midi.supported
    ? '這個瀏覽器不支援'
    : midi.status === 'idle'
      ? '連接 ›'
      : midi.status === 'asking'
        ? '連接中…'
        : midi.status === 'denied'
          ? '被瀏覽器拒絕'
          : midi.status === 'error'
            ? '連接失敗 ›'
            : midi.inputs.length
              ? `${pickName(midi.inputs, s.midiIn)}${midi.inputs.length > 1 ? ' ›' : ''}`
              : '沒有找到裝置';
  const cycle = (ports: MidiPort[], cur: string | null) => {
    if (ports.length < 2) return cur;
    const i = ports.findIndex((p) => p.id === choosePort(ports, cur)?.id);
    return ports[(i + 1) % ports.length].id;
  };

  return (
    <section id="follow">
      <h2 className="form-section-label">跟彈與電鋼琴</h2>
      <div className="form-group">
        <button className="settings-row" onClick={() => change({ followInput: FOLLOW_ORDER[(FOLLOW_ORDER.indexOf(s.followInput) + 1) % FOLLOW_ORDER.length] })}>
          <span>
            跟彈時怎麼聽你彈
            <span className="hint">自動：有接電鋼琴就用它，沒有就用麥克風</span>
          </span>
          <span className="value">{FOLLOW_LABEL[s.followInput]} ›</span>
        </button>
        <div className="settings-row settings-row--slider">
          <span>
            麥克風靈敏度
            <span className="hint">{mic ? '房間吵或譜自己亂跳就調低；彈小聲聽不到就調高' : '這個瀏覽器不能用麥克風'}</span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.1}
            value={s.micSensitivity}
            disabled={!mic}
            aria-label="麥克風靈敏度"
            onChange={(e) => change({ micSensitivity: Number(e.target.value) })}
          />
        </div>
        <button
          className="settings-row"
          disabled={!midi.supported || midi.status === 'asking'}
          onClick={() => (midi.status === 'ready' ? change({ midiIn: cycle(midi.inputs, s.midiIn) }) : connect())}
        >
          <span>
            電鋼琴（MIDI）
            <span className="hint">{midi.supported ? '用 USB 線或藍牙接上 Roland FP-40，彈的音最準' : 'iPhone、iPad 沒有 MIDI；請用 Mac 上的 Chrome'}</span>
          </span>
          <span className="value value--clip">
            <span className="ellipsis">{midiValue}</span>
          </span>
        </button>
        <div className="settings-row">
          <span>
            播放時用電鋼琴發聲
            <span className="hint">
              {s.midiOut && midi.status === 'ready' && midi.outputs.length
                ? `由 ${pickName(midi.outputs, s.midiOutId)} 彈出來`
                : '按播放時，琴譜由電鋼琴自己彈出來'}
            </span>
          </span>
          <Switch
            label="播放時用電鋼琴發聲"
            checked={s.midiOut}
            disabled={!midi.supported}
            onChange={(midiOut) => {
              change({ midiOut });
              if (midiOut) connect();
            }}
          />
        </div>
        {s.midiOut && midi.status === 'ready' && midi.outputs.length > 1 && (
          <button className="settings-row" onClick={() => change({ midiOutId: cycle(midi.outputs, s.midiOutId) })}>
            <span>發聲的裝置</span>
            <span className="value value--clip">
              <span className="ellipsis">{pickName(midi.outputs, s.midiOutId)} ›</span>
            </span>
          </button>
        )}
      </div>
      <p className="form-caption" style={{ marginTop: 8 }}>
        跟彈：彈琴時譜會跟著你走，快到頁尾就自動翻頁。iPhone 用麥克風聽，放在琴旁邊就好；在 Mac 用 Chrome 接電鋼琴最準，藍牙要先在「音訊 MIDI 設定」配對。
      </p>
    </section>
  );
}

function pickName(ports: MidiPort[], id: string | null): string {
  return choosePort(ports, id)?.name ?? '—';
}

function DriveValue({ signedIn, drive }: { signedIn: boolean; drive: DriveStatus | null }) {
  if (!signedIn) return <span className="value">需登入 ›</span>;
  const { text, tone } = driveSummary(drive);
  return (
    <span className="value">
      {tone && <span className={`sync-dot sync-dot--${tone}`} />}
      {drive && !drive.connected && !drive.reconnect && drive.configured ? '連接 ›' : `${text} ›`}
    </span>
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
          琴譜、分類、每首的設定和練習紀錄會在每台登入同一帳號的裝置之間同步。手機存的譜，平板打開就看得到。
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
