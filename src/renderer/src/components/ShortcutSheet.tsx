import { useStore } from '../store';
import { Icon } from './Icons';

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Playback',
    rows: [
      ['Space', 'Play / pause'],
      ['← / →', 'Seek 5 seconds'],
      ['Ctrl + ← / →', 'Previous / next track'],
      ['Ctrl + ↑ / ↓', 'Volume up / down'],
      ['M', 'Mute / unmute'],
      ['L', 'Like the current track'],
      ['S', 'Shuffle'],
      ['R', 'Repeat off / all / one']
    ]
  },
  {
    title: 'Navigate',
    rows: [
      ['/', 'Jump to search'],
      ['Ctrl + F', 'Jump to search'],
      ['Q', 'Show or hide the queue'],
      ['Esc', 'Close player, menu, or go back'],
      ['?', 'This sheet']
    ]
  }
];

export function ShortcutSheet() {
  const open = useStore((s) => s.shortcutsOpen);
  const setOpen = useStore((s) => s.setShortcutsOpen);
  if (!open) return null;

  return (
    <div className="shortcut-backdrop" role="presentation" onMouseDown={() => setOpen(false)}>
      <section
        className="shortcut-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="shortcut-head">
          <div>
            <span className="queue-kicker">Keyboard</span>
            <h2>Shortcuts</h2>
          </div>
          <button className="queue-close" aria-label="Close shortcuts" onClick={() => setOpen(false)}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="shortcut-groups">
          {GROUPS.map((group) => (
            <div className="shortcut-group" key={group.title}>
              <h3>{group.title}</h3>
              {group.rows.map(([key, label]) => (
                <div className="shortcut-row" key={key}>
                  <span>{label}</span>
                  <kbd>{key}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
