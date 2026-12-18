import { HashRouter, Route, Routes } from 'react-router';
import { AppShell } from './components/AppShell';
import { ImportProvider } from './components/ImportSheet';
import { SongMenuHost } from './components/SongMenu';
import { ToastHost } from './components/Toast';
import { Home } from './pages/Home';
import { Journal } from './pages/Journal';
import { Library } from './pages/Library';
import { Metronome } from './pages/Metronome';
import { ScoreView } from './pages/ScoreView';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';

export function App() {
  return (
    <HashRouter>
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
                  <Route path="/metronome" element={<Metronome />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<Home />} />
                </Routes>
              </AppShell>
            }
          />
        </Routes>
        <SongMenuHost />
        <ToastHost />
      </ImportProvider>
    </HashRouter>
  );
}
