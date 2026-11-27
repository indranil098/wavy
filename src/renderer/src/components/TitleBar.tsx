import { Icon } from './Icons';
import { TitleBarAccountButton } from './Account';

/**
 * No titlebar row — the window controls and account float over the content
 * (Mochy-style), freeing the top edge for the actual page. The pill behind
 * them is the drag surface; the buttons opt out of dragging.
 */
export function TopCluster() {
  return (
    <>
      <div className="top-cluster" role="toolbar" aria-label="Window">
        <TitleBarAccountButton />
        <button
          className="win-btn"
          aria-label="Minimize"
          onClick={() => window.wavy.window('minimize')}
        >
          <Icon name="minimize" size={14} />
        </button>
        <button
          className="win-btn"
          aria-label="Maximize"
          // a double-click fires click twice before dblclick — all three used to
          // toggle, so a double-click left the window unmoved
          onClick={() => window.wavy.window('maximize')}
        >
          <Icon name="maximize" size={12} />
        </button>
        <button
          className="win-btn win-btn-close"
          aria-label="Close"
          onClick={() => window.wavy.window('close')}
        >
          <Icon name="close" size={13} />
        </button>
      </div>
      {/* slim drag strip between the sidebar and the cluster — content can
          still be clicked through the rest of the top edge */}
      <div className="drag-strip" aria-hidden="true" />
    </>
  );
}
