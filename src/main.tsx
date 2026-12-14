import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { initTheme } from './lib/settings';
import { initSync } from './lib/sync/sync';
import './styles/app.css';

initTheme();
initSync();

// Offline support: the service worker caches the app and updates itself.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
