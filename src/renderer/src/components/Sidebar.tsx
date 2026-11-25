import { useStore } from '../store';
import { Icon } from './Icons';

const items = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
] as const;

export function Sidebar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);

  return (
    <nav className="sidebar">
      <div className="sidebar-top">
        {items.map((item) => (
          <button
            key={item.id}
            className={`side-item ${view === item.id ? 'active' : ''}`}
            onClick={() => setView(item.id)}
          >
            <Icon name={item.icon} size={18} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="sidebar-foot">
        <span className="side-note">v0.1.0 · phase 1</span>
      </div>
    </nav>
  );
}
