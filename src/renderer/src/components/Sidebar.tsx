import { motion } from 'framer-motion';
import { useStore } from '../store';
import { Icon } from './Icons';
import guitarMark from '../assets/guitar.png';

const items = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
] as const;

export function Sidebar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const setShortcutsOpen = useStore((s) => s.setShortcutsOpen);

  return (
    <nav className="sidebar">
      {/* standalone logo — the sidebar's top strip doubles as a drag surface */}
      <div className="side-logo">
        <img className="logo-mark" src={guitarMark} alt="Wavy" draggable={false} />
      </div>
      <div className="sidebar-top">
        {items.map((item) => (
          <button
            key={item.id}
            className={`side-item ${view === item.id ? 'active' : ''}`}
            onClick={() => setView(item.id)}
            aria-current={view === item.id ? 'page' : undefined}
          >
            {/* Mochy nav: the active item owns a filled pill that glides between items */}
            {view === item.id && (
              <motion.span
                layoutId="nav-pill"
                className="side-pill"
                transition={{ type: 'spring', damping: 20, stiffness: 300, mass: 0.9 }}
              />
            )}
            <Icon name={item.icon} size={18} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="sidebar-foot">
        <button
          className="side-shortcuts"
          onClick={() => setShortcutsOpen(true)}
          title="Keyboard shortcuts"
        >
          <Icon name="keyboard" size={15} />
          <span>Shortcuts</span>
          <kbd>?</kbd>
        </button>
        <span className="side-note">v0.3.0 · thumbnails + matching</span>
      </div>
    </nav>
  );
}
