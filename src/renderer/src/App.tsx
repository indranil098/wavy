import { AnimatePresence } from 'framer-motion';
import { useStore } from './store';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Home } from './components/Home';
import { MiniPlayer } from './components/MiniPlayer';
import { FullPlayer } from './components/FullPlayer';

export default function App() {
  const expanded = useStore((s) => s.expanded);
  const view = useStore((s) => s.view);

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
      <AnimatePresence>{expanded && <FullPlayer key="fullplayer" />}</AnimatePresence>
      <MiniPlayer />
    </div>
  );
}
