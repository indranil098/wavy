import { Icon } from './Icons';
import { TitleBarAccountButton } from './Account';

export function TitleBar() {
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className="logo-dot" />
        <span className="logo-text">wavy</span>
      </div>
      <div className="titlebar-controls">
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
          onDoubleClick={() => window.wavy.window('maximize')}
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
    </header>
  );
}
