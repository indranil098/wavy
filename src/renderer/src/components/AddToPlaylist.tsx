import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { trackThumb } from '../../../shared/thumbs';
import { ADD_TO_PLAYLIST_EVENT, type AddToPlaylistDetail } from './ContextMenu';

/**
 * The "Add to playlist" surface.
 *
 * The context menu is a flat list with no submenus, so this opens as its own
 * small sheet — a submenu that can scroll was not worth reworking the whole
 * menu for one action.
 */
export function AddToPlaylist() {
  const [track, setTrack] = useState<Track | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const playlists = useStore((s) => s.accountPlaylists);
  const playlistsState = useStore((s) => s.playlistsState);
  const loadAccountPlaylists = useStore((s) => s.loadAccountPlaylists);
  const addToPlaylist = useStore((s) => s.addToPlaylist);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<AddToPlaylistDetail>).detail;
      if (!detail?.track) return;
      setTrack(detail.track);
      setDone(null);
      setBusy(null);
      if (playlistsState === 'idle') void loadAccountPlaylists();
    };
    window.addEventListener(ADD_TO_PLAYLIST_EVENT, onOpen);
    return () => window.removeEventListener(ADD_TO_PLAYLIST_EVENT, onOpen);
  }, [playlistsState, loadAccountPlaylists]);

  useEffect(() => {
    if (!track) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrack(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [track]);

  const pick = async (id: string, title: string) => {
    if (!track || busy) return;
    setBusy(id);
    const ok = await addToPlaylist(id, track);
    setBusy(null);
    if (ok) {
      setDone(title);
      window.setTimeout(() => setTrack(null), 900);
    }
  };

  return (
    <AnimatePresence>
      {track && (
        <motion.div
          className="playlist-picker-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setTrack(null)}
        >
          <motion.div
            className="playlist-picker"
            role="dialog"
            aria-label="Add to playlist"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="playlist-picker-head">
              <div className="playlist-picker-what">
                <Artwork displayWidth={40} className="playlist-picker-art" src={trackThumb(track)} />
                <div className="playlist-picker-title">
                  <span>Add to playlist</span>
                  <small>{track.title}</small>
                </div>
              </div>
              <button
                type="button"
                className="playlist-picker-close"
                aria-label="Close"
                onClick={() => setTrack(null)}
              >
                <Icon name="close" size={16} />
              </button>
            </header>

            <div className="playlist-picker-list">
              {playlists.length ? (
                playlists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="playlist-picker-row"
                    disabled={!!busy}
                    onClick={() => pick(p.id, p.title)}
                  >
                    <Artwork displayWidth={36} className="playlist-picker-art" src={p.thumb ?? ''} />
                    <span className="playlist-picker-name">{p.title}</span>
                    {done === p.title ? (
                      <span className="playlist-picker-done">Added</span>
                    ) : busy === p.id ? (
                      <span className="playlist-picker-done">Adding…</span>
                    ) : (
                      <Icon name="plus" size={15} />
                    )}
                  </button>
                ))
              ) : (
                <p className="playlist-picker-empty">
                  {playlistsState === 'loading'
                    ? 'Loading your playlists…'
                    : 'No playlists found in your YouTube Music library.'}
                </p>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
