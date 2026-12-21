import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { CHANGELOG, notesFor, shownReleases } from '../changelog';
import { applyUpdate, checkForUpdate, getUpdateState, onScoreOffer, routeChanged, useUpdateState } from '../lib/appUpdate';
import { dayAndTime, relative } from '../lib/format';
import { Sheet } from './Sheet';
import { toast } from './Toast';

// ---- 更新紀錄 (one sheet for the whole app) ----

let logOpen = false;
const logSubs = new Set<() => void>();
function setLogOpen(on: boolean) {
  logOpen = on;
  logSubs.forEach((fn) => fn());
}
export const openChangelog = () => setLogOpen(true);

let announced = false;

/**
 * Lives inside the router: tells the updater where the person is, says
 * 「已更新到 vX」 after a new version came in, and offers 「現在更新」 inside a
 * score.
 */
export function UpdateHost() {
  const { pathname } = useLocation();
  useEffect(() => routeChanged(pathname), [pathname]);

  useEffect(() => {
    if (!announced && getUpdateState().updatedFrom !== null) {
      announced = true;
      toast('已更新到', { version: __APP_VERSION__, action: notesFor(__APP_VERSION__).length ? { label: '改了什麼', onClick: openChangelog } : undefined });
    }
    return onScoreOffer((v) => toast(v ? '新版本' : '有新版本', { version: v ?? undefined, action: { label: '現在更新', onClick: () => void applyUpdate('manual') } }));
  }, []);

  const open = useSyncExternalStore(
    (fn) => {
      logSubs.add(fn);
      return () => logSubs.delete(fn);
    },
    () => logOpen,
  );
  return open ? <ChangelogSheet onClose={() => setLogOpen(false)} /> : null;
}

function ChangelogSheet({ onClose }: { onClose: () => void }) {
  const fresh = getUpdateState().updatedFrom !== null;
  const list = shownReleases(CHANGELOG);
  return (
    <Sheet title="更新紀錄" onClose={onClose}>
      <ol className="changelog">
        {list.map((r, i) => {
          const now = r.version === __APP_VERSION__;
          return (
            <li key={r.version} className={i === 0 && now ? 'is-new' : undefined}>
              <div className="changelog__head">
                <span className="garamond changelog__v">v{r.version}</span>
                {now && fresh && <span className="changelog__tag">剛換上</span>}
                <span className="changelog__when">{dayAndTime(Date.parse(r.date))}</span>
              </div>
              <ul>
                {r.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </Sheet>
  );
}

// ---- 設定 › 關於 ----

/** The version, what the updater is doing, and 更新紀錄. */
export function UpdateRows() {
  const u = useUpdateState();
  // 「12 分鐘前檢查過」 keeps up with the clock.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const check = () => void checkForUpdate(true);

  return (
    <>
      <div className="settings-row">
        <span>エルマ</span>
        <span className="value garamond" style={{ fontStyle: 'italic' }}>
          v{__APP_VERSION__}
        </span>
      </div>
      {u.phase === 'idle' && (
        <button className="settings-row" onClick={check}>
          <span>
            已經是最新版本
            <span className="hint">{u.checkedAt ? `${relative(u.checkedAt)}檢查過` : '還沒檢查過'}</span>
          </span>
          <span className="value">檢查更新 ›</span>
        </button>
      )}
      {u.phase === 'checking' && (
        <div className="settings-row" aria-live="polite">
          <span>
            正在檢查…
            <span className="hint">有新版本會先在背景下載</span>
          </span>
          <span className="value">
            <span className="sync-dot sync-dot--busy" />
          </span>
        </div>
      )}
      {u.phase === 'ready' && (
        <div className="settings-row update-ready" aria-live="polite">
          <span>
            {u.next ? (
              <>
                新版本 <span className="garamond update-ready__v">v{u.next}</span> 準備好了
              </>
            ) : (
              '新版本準備好了'
            )}
            <span className="hint">換頁、或離開琴譜時會自己換上</span>
          </span>
          <button className="btn btn--primary btn--small" onClick={() => void applyUpdate('manual')}>
            現在更新
          </button>
        </div>
      )}
      {u.phase === 'offline' && (
        <div className="settings-row">
          <span>
            現在沒有網路
            <span className="hint">連上之後會自己檢查</span>
          </span>
          <span className="value">
            <span className="sync-dot" />
          </span>
        </div>
      )}
      {u.phase === 'error' && (
        <button className="settings-row" onClick={check}>
          <span>
            這次沒有檢查成功
            <span className="hint">過一會兒會自己再試</span>
          </span>
          <span className="value">再試一次 ›</span>
        </button>
      )}
      <button className="settings-row" onClick={openChangelog}>
        <span>更新紀錄</span>
        <span className="value">這次改了什麼 ›</span>
      </button>
    </>
  );
}
