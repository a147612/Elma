import { useLayoutEffect } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router';
import { markRouteCommit } from './lib/motion';
import { AppShell } from './components/AppShell';
import { ImportProvider } from './components/ImportSheet';
import { SongMenuHost } from './components/SongMenu';
import { ToastHost } from './components/Toast';
import { UpdateHost } from './components/UpdateUI';
import { Home } from './pages/Home';
import { Concept } from './pages/Concept';
import { Journal } from './pages/Journal';
import { Library } from './pages/Library';
import { Metronome } from './pages/Metronome';
import { ScoreView } from './pages/ScoreView';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';

/** Tells page transitions that React has put the new page on screen. */
function RouteMark() {
  const loc = useLocation();
  useLayoutEffect(() => markRouteCommit(), [loc.key]);
  return null;
}

export function App() {
  return (
    <HashRouter>
      <RouteMark />
      <ImportProvider>
        <Routes>
          <Route path="/score/:id" element={<ScoreView />} />
          <Route
            path="*"
            element={
              <AppShell>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/library" element={<Library />} />
                  <Route path="/search" element={<Search />} />
                  <Route path="/journal" element={<Journal />} />
                  <Route path="/book/:id" element={<Concept />} />
                  <Route path="/metronome" element={<Metronome />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<Home />} />
                </Routes>
              </AppShell>
            }
          />
        </Routes>
        <SongMenuHost />
        <UpdateHost />
        <ToastHost />
      </ImportProvider>
    </HashRouter>
  );
}
