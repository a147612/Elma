import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { initTheme } from './lib/settings';
import { initSync } from './lib/sync/sync';
import { initOmr } from './lib/omr';
import './styles/app.css';

initTheme();
initSync();
initOmr();

// Offline support: the service worker caches the app and updates itself.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({ immediate: true });
}

// iOS only applies :active styles (the pressed look of buttons) when the page
// listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
