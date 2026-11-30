import React from 'react';
import { createRoot } from 'react-dom/client';
import { PipApp } from './PipApp';
import { electronPipBridge } from './bridge';
import '../styles/tokens.css';
import '../styles/app.css';
import '../styles/player.css';
import '../styles/pip.css';

async function boot() {
  let bridge = electronPipBridge();
  const preview = !bridge && (location.protocol === 'http:' || location.protocol === 'https:');
  if (!bridge && preview) {
    const { createPreviewBridge } = await import('./previewBridge');
    bridge = createPreviewBridge();
    document.documentElement.classList.add('pip-preview');
  } else if (bridge) {
    document.documentElement.classList.add('pip-window');
  }

  const root = createRoot(document.getElementById('root')!);

  if (!bridge) {
    root.render(<div className='pip-bridge-missing'>Player unavailable</div>);
    return;
  }

  root.render(
    <React.StrictMode>
      <PipApp bridge={bridge} />
    </React.StrictMode>
  );
}

void boot();
