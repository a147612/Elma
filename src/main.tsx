import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { initTheme } from './lib/settings';
import { initSync } from './lib/sync/sync';
import { initOmr } from './lib/omr';
import { initSegPills } from './lib/segPill';
import './styles/app.css';

initTheme();
initSync();
initOmr();
initSegPills();

// Offline support: the service worker caches the app and updates itself.
// Browsers only look for a new version when the page loads, and a Home Screen
// app can stay open in the background for days, so also look each time エルマ
// comes back to the front. (Not on a timer: a new version reloads the page,
// which must not happen in the middle of practice.)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      let last = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || !navigator.onLine || reg.installing) return;
        if (Date.now() - last < 5 * 60_000) return;
        last = Date.now();
        void reg.update().catch(() => {});
      });
    },
  });
}

// iOS only applies :active styles (the pressed look of buttons) when the page
// listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
