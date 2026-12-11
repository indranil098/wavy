import { motion } from 'framer-motion';
import { useStore } from '../store';
import { Icon } from './Icons';
import { useRoom } from '../room/engine';
import { formatRoomCode } from '../room/code';
import logoMark from '../assets/logo.png';

const items = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
] as const;

export function Sidebar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const setShortcutsOpen = useStore((s) => s.setShortcutsOpen);
  const setRoomOpen = useRoom((s) => s.setOpen);
  const roomLive = useRoom((s) => s.phase === 'live');
  const roomCode = useRoom((s) => s.code);
  const appVersion = useStore((s) => s.appVersion);
  const updater = useStore((s) => s.updater);
  const openUpdatePopup = useStore((s) => s.openUpdatePopup);
  const updaterCheck = () => void window.wavy.updaterCheck().catch(() => {});

  return (
    <nav className="sidebar">
      {/* standalone logo — the sidebar's top strip doubles as a drag surface */}
      <div className="side-logo">
        <img className="logo-mark" src={logoMark} alt="Wavy" draggable={false} />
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
          className={`side-shortcuts side-room${roomLive ? ' is-live' : ''}`}
          onClick={() => setRoomOpen(true)}
          title="Listen together"
        >
          <Icon name="people" size={15} />
          <span>Listen together</span>
          <kbd>{roomLive && roomCode ? formatRoomCode(roomCode) : 'Room'}</kbd>
        </button>
        <button className="side-shortcuts" onClick={() => setShortcutsOpen(true)} title="Keyboard shortcuts">
          <Icon name="keyboard" size={15} />
          <span>Shortcuts</span>
          <kbd>?</kbd>
        </button>
        {/* the update surface: quiet when idle, one row at a time when an
            update is in flight. Downloads start automatically in main — the
            row only reports, and the button finishes what the app began. */}
        {updater.status === 'downloading' && (
          <div className="side-update" role="status">
            <div className="side-update-row">
              <span>Updating</span>
              <span>{Math.round(updater.percent ?? 0)}%</span>
            </div>
            <div className="side-update-track">
              <div className="side-update-fill" style={{ width: `${Math.min(100, updater.percent ?? 0)}%` }} />
            </div>
          </div>
        )}
        {updater.status === 'ready' && (
          <button
            className="side-update-btn"
            onClick={openUpdatePopup}
            title={`Wavy v${updater.next} is downloaded — review what's new, then install`}
          >
            <Icon name="repeat" size={14} />
            <span>Update ready — review</span>
          </button>
        )}
        {updater.status === 'error' && (
          <button className="side-update-btn is-quiet" onClick={updaterCheck} title={updater.message}>
            <span>Update check failed — retry</span>
          </button>
        )}
        <span className="side-note">v{appVersion}</span>
      </div>
    </nav>
  );
}
