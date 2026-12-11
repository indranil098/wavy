import { useEffect } from 'react';
import type { PipSnapshot } from '../../../shared/pip';
import { audio } from '../audio/decks';
import { useStore } from '../store';

/**
 * The main window owns playback, so it owns the card's data too. This is the
 * headless link: it pushes a snapshot at 10 Hz and applies whatever the card
 * sends back through the normal player actions.
 */
function buildSnapshot(): PipSnapshot | null {
  const s = useStore.getState();
  const track = s.queue[s.index];
  if (!track) return null;

  // The store's clock is a rAF mirror; the live element is a touch fresher.
  // Ignore it while a crossfade has the front deck on another track.
  const live = audio.currentTime;
  const time = s.playing && Number.isFinite(live) && Math.abs(live - s.time) < 2 ? live : s.time;

  return {
    track: {
      videoId: track.videoId,
      title: track.title,
      author: track.author,
      album: track.album,
      thumb: track.thumb,
      duration: track.duration
    },
    playing: s.playing,
    time,
    duration: s.duration || track.duration || 0,
    liked: !!s.likes[track.videoId],
    lyrics: s.lyrics,
    lyricsState: s.lyricsState,
    lyricsOpen: s.pipLyrics,
    blur: s.blurEffects,
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    pipIslandPosition: s.pipIslandPosition,
    pipIslandMode: s.pipIslandMode,
    at: Date.now()
  };
}

export function PipBridge() {
  const pipOpen = useStore((s) => s.pipOpen);

  useEffect(() => {
    if (!pipOpen) return;
    const api = window.wavy;
    if (typeof api.pipState !== 'function') return;
    const push = () => {
      const snapshot = buildSnapshot();
      if (snapshot) api.pipState(snapshot);
    };
    push();
    const id = window.setInterval(push, 100);
    return () => clearInterval(id);
  }, [pipOpen]);

  useEffect(() => {
    const api = window.wavy;
    if (typeof api.onPipAction !== 'function') return;

    const offAction = api.onPipAction((action) => {
      const s = useStore.getState();
      switch (action.type) {
        case 'toggle':
          s.toggle();
          break;
        case 'next':
          s.next();
          break;
        case 'prev':
          s.prev();
          break;
        case 'seek':
          s.seek(action.time);
          break;
        case 'like':
          s.toggleLike();
          break;
        case 'lyrics':
          s.setPipLyrics(action.open);
          break;
        case 'expand':
          s.setExpanded(true);
          break;
        case 'close':
          s.setPipOpen(false);
          break;
      }
    });

    const offVisible =
      typeof api.onPipVisibility === 'function'
        ? api.onPipVisibility((open) => {
            if (useStore.getState().pipOpen !== open) useStore.setState({ pipOpen: open });
          })
        : () => undefined;

    const offPin =
      typeof api.onPipPin === 'function'
        ? api.onPipPin((pinned) => useStore.getState().syncPipPinned(pinned))
        : () => undefined;

    return () => {
      offAction();
      offVisible();
      offPin();
    };
  }, []);

  return null;
}
