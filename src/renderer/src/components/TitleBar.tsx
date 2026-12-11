import { useEffect, useState } from 'react';
import { Icon } from './Icons';
import { TitleBarAccountButton } from './Account';

/**
 * Live maximized state for the caption buttons, shared by the floating
 * cluster and the full player's own chrome. Subscribes to main-process
 * maximize/unmaximize broadcasts; falls back to a one-shot query.
 */
export function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let alive = true;
    void window.wavy.windowMaximized?.().then((v) => {
      if (alive) setMaximized(!!v);
    }).catch(() => {});
    const off = window.wavy.onWindowState?.((v) => setMaximized(v));
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return maximized;
}

/**
 * No titlebar row — the window controls and account float over the content
 * (Mochy-style), freeing the top edge for the actual page. The pill behind
 * them is the drag surface; the buttons opt out of dragging. Drag surfaces
 * double-click to maximize/restore, like a native Windows title bar.
 */
export function TopCluster() {
  const maximized = useWindowMaximized();
  const toggleMax = () => window.wavy.window('maximize');
  return (
    <>
      <div className="top-cluster" role="toolbar" aria-label="Window" onDoubleClick={toggleMax}>
        <TitleBarAccountButton />
        <button
          className="win-btn"
          aria-label="Minimize"
          title="Minimize"
          onClick={() => window.wavy.window('minimize')}
        >
          <Icon name="minimize" size={14} />
        </button>
        <button
          className="win-btn"
          aria-label={maximized ? 'Restore' : 'Maximize'}
          title={maximized ? 'Restore' : 'Maximize'}
          // a double-click fires click twice before dblclick — all three used to
          // toggle, so a double-click left the window unmoved
          onClick={toggleMax}
        >
          <Icon name={maximized ? 'restore' : 'maximize'} size={12} />
        </button>
        <button
          className="win-btn win-btn-close"
          aria-label="Close"
          title="Close"
          onClick={() => window.wavy.window('close')}
        >
          <Icon name="close" size={13} />
        </button>
      </div>
      {/* slim drag strip between the sidebar and the cluster — content can
          still be clicked through the rest of the top edge */}
      <div className="drag-strip" aria-hidden="true" onDoubleClick={toggleMax} />
    </>
  );
}
