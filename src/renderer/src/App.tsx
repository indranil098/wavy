import { useEffect } from 'react';
import { useStore } from './store';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Home } from './components/Home';
import { Search } from './components/Search';
import { Queue } from './components/Queue';
import { Library } from './components/Library';
import { Settings } from './components/Settings';
import { Player } from './components/Player';

export default function App() {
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
          {view === 'search' && <Search />}
          {view === 'queue' && <Queue />}
          {view === 'library' && <Library />}
          {view === 'settings' && <Settings />}
        </main>
      </div>
      {/* single always-mounted player — two presentation states, no morph races */}
      <Player />
    </div>
  );
}
