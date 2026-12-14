import { useEffect, useState } from 'react';
import { createLink, deleteLink, listLinks, serverReady, type ClaudeLink } from '../lib/claudeLink';
import { relative } from '../lib/format';
import { Sheet } from './Sheet';
import { toast } from './Toast';

// 設定 › Claude 連線: make, copy and delete the links Claude uses.

export function ClaudeLinkSheet({ onClose }: { onClose: () => void }) {
  const [links, setLinks] = useState<ClaudeLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState('Claude');
  const [busy, setBusy] = useState(false);

  const load = () =>
    listLinks()
      .then((l) => (setLinks(l), setError(null)))
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void load();
    void serverReady().then(setReady);
  }, []);

  const make = async () => {
    setBusy(true);
    try {
      const url = await createLink(name);
      setFresh(url);
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('已複製連結');
    } catch {
      toast('沒辦法自動複製，請長按連結手動複製。');
    }
  };

  const remove = async (l: ClaudeLink) => {
    if (!confirm(`刪除「${l.name}」？用這個連結的 Claude 會立刻失去存取。`)) return;
    try {
      await deleteLink(l.id);
      await load();
      toast('已刪除連結');
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <Sheet title="Claude 連線" onClose={onClose}>
      <p style={{ margin: 0, lineHeight: 1.75, fontSize: 14 }}>
        連上之後，可以請 Claude 幫你匯入琴譜、填資料、辨識、修正辨識錯誤，並在「エルマ 建議」圖層提出指法和練習重點（你逐項接受或刪除）。每個連結就像一把鑰匙：只存在你的 Claude 設定裡，不要貼給別人；不用了就刪掉。
      </p>
      {ready === false && <p className="form-caption" style={{ color: 'var(--danger, #b3261e)' }}>エルマ 的 Claude 伺服器還沒部署好，連結建立後要等部署完成才能用。</p>}

      {fresh ? (
        <div className="claude-link__fresh">
          <strong>新的連結（只會顯示這一次）</strong>
          <code className="claude-link__url" onClick={() => void copy(fresh)}>
            {fresh}
          </code>
          <button className="btn btn--primary" onClick={() => void copy(fresh)}>
            複製連結
          </button>
          <ol className="steps">
            <li>
              在電腦上打開 claude.ai（或 Claude 桌面版）›「設定」›「連接器（Connectors）」›「新增自訂連接器（Add custom connector）」。加好之後手機的 Claude 也能用。
            </li>
            <li>
              名稱填 <b>エルマ</b>，網址貼上這個連結，按「新增」。不用填 OAuth 欄位。
            </li>
            <li>之後在對話裡就能說「幫我把這份譜匯入エルマ」或「幫我看 Butter-Fly 的指法」。</li>
          </ol>
        </div>
      ) : (
        <div className="claude-link__new">
          <div className="form-group">
            <div className="form-row">
              <label htmlFor="claude-link-name">名稱</label>
              <input id="claude-link-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Claude" />
            </div>
          </div>
          <button className="btn btn--primary" onClick={() => void make()} disabled={busy}>
            {busy ? '建立中…' : '建立連結'}
          </button>
        </div>
      )}

      <h3 className="form-section-label" style={{ marginTop: 18 }}>
        已建立的連結
      </h3>
      {error ? (
        <p className="form-caption">{error}</p>
      ) : !links ? (
        <p className="form-caption">讀取中…</p>
      ) : !links.length ? (
        <p className="form-caption">還沒有。</p>
      ) : (
        <div className="form-group">
          {links.map((l) => (
            <div key={l.id} className="settings-row">
              <span>
                {l.name}
                <span className="hint">
                  …{l.hint ?? ''} · 建立於 {relative(Date.parse(l.created_at))}
                  {l.last_used_at ? ` · 最近使用 ${relative(Date.parse(l.last_used_at))}` : ' · 還沒用過'}
                </span>
              </span>
              <button className="btn btn--small" onClick={() => void remove(l)}>
                刪除
              </button>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
