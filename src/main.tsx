import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTheme } from './lib/settings';
import { initSync } from './lib/sync/sync';
import { initOmr } from './lib/omr';
import { initSegPills } from './lib/segPill';
import { initAppUpdate } from './lib/appUpdate';
import './styles/app.css';

initTheme();
initSync();
initOmr();
initSegPills();

// Offline support: the service worker caches the app. New versions download in
// the background and are swapped in at a quiet moment (lib/appUpdate).
initAppUpdate();

// iOS only applies :active styles (the pressed look of buttons) when the page
// listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
