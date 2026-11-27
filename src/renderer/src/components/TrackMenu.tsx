import { useRef, useState } from 'react';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';
import { anchorFromRect, closeContextMenu, openTrackMenu } from './ContextMenu';

/**
 * A row or card's three-dot. The panel itself lives in ContextMenuHost so it
 * can escape overflow, flip near the window edge, and animate like a native
 * desktop menu. This button only owns its open state and anchor.
 */
export function TrackMenu({
  track,
  label = 'More options',
  buttonClassName = ''
}: {
  track: Track;
  label?: string;
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const show = () => {
    const button = buttonRef.current;
    if (!button) return;
    setOpen(true);
    openTrackMenu(track, anchorFromRect(button.getBoundingClientRect()), {
      onClose: () => setOpen(false)
    });
  };

  const toggle = () => {
    if (open) {
      closeContextMenu();
      setOpen(false);
    } else {
      show();
    }
  };

  return (
    <div className="track-menu">
      <button
        ref={buttonRef}
        type="button"
        className={[buttonClassName, open ? 'track-menu-btn is-open' : 'track-menu-btn'].filter(Boolean).join(' ')}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          show();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            show();
          }
        }}
      >
        <Icon name="more" size={16} />
      </button>
    </div>
  );
}
