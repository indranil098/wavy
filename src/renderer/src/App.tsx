import { AnimatePresence } from 'framer-motion';
import { useEffect } from 'react';
import { useStore } from './store';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Home } from './components/Home';
import { MiniPlayer } from './components/MiniPlayer';
import { FullPlayer } from './components/FullPlayer';

export default function App() {
  const expanded = useStore((s) => s.expanded);
  const view = useStore((s) => s.view);

  // Global keyboard controls
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
      const s = useStore.getState();
      if (e.code === 'Space') {
        e.preventDefault();
        s.toggle();
      } else if (e.key === 'ArrowRight') {
        s.seek(Math.min(s.time + 5, s.duration || s.time + 5));
      } else if (e.key === 'ArrowLeft') {
        s.seek(Math.max(s.time - 5, 0));
      } else if (e.key === 'Escape' && s.expanded) {
        s.setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="view">
          {view === 'home' && <Home />}
          {view === 'library' && <div className="stub">Library is coming in phase 3.</div>}
          {view === 'settings' && <div className="stub">Settings are coming in phase 5.</div>}
        </main>
      </div>
      {/* Only one of the two shares the layoutId at a time — this is what makes
          the pill ↔ full-player morph clean and the back button reliable. */}
      <AnimatePresence>
        {expanded ? (
          <FullPlayer key="fullplayer" />
        ) : (
          <div className="mini-wrap">
            <MiniPlayer key="miniplayer" />
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
