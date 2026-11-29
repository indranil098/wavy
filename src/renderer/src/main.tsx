import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/app.css';
import './styles/player.css';
import './styles/feed.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

/**
 * Dev-only handle on the REAL modules. Inspecting via a dynamic
 * `import('/src/store.ts')` after an HMR update can hand back a stale module
 * instance whose state has nothing to do with what the window is showing —
 * this exposes the live objects instead. The dev server always runs off
 * localhost; a packaged build loads from file://.
 */
const isDev = location.protocol === 'http:' || location.protocol === 'https:';

if (isDev) {
  void (async () => {
    const [{ useStore }, decks, analysis, autodj] = await Promise.all([
      import('./store'),
      import('./audio/decks'),
      import('./audio/analysis'),
      import('./audio/autodj')
    ]);
    (window as unknown as { __wavy: unknown }).__wavy = {
      useStore,
      get state() {
        return useStore.getState();
      },
      decks,
      analysis,
      autodj,
      snapshot() {
        const s = useStore.getState();
        const front = decks.frontDeck();
        return {
          view: s.view,
          track: s.queue[s.index] ?? null,
          index: s.index,
          queueLength: s.queue.length,
          playing: s.playing,
          volume: s.volume,
          time: s.time,
          quality: s.quality ?? null,
          audio: {
            frontDeck: front.label,
            src: (front.el.src || '').split('/').pop() || null,
            elementVolume: front.el.volume,
            mixVolume: front.mixVolume,
            paused: front.el.paused,
            currentTime: front.el.currentTime,
            duration: front.el.duration
          },
          decks: decks.decks.map((d) => ({
            label: d.label,
            mixVolume: d.mixVolume,
            elementVolume: d.el.volume,
            src: (d.el.src || '').split('/').pop() || null,
            paused: d.el.paused
          })),
          analysisStatus: s.queue[s.index] ? analysis.analysisStatus(s.queue[s.index].videoId) : null,
          analysis: s.queue[s.index] ? analysis.analysisOf(s.queue[s.index].videoId) : null
        };
      }
    };
  })();
}
