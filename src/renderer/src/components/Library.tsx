import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import type { FeedItem } from '../../../shared/feed';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { TrackMenu } from './TrackMenu';
import {
  anchorFromEvent,
  openCollectionMenu,
  openTrackMenu,
  type CollectionMenuTarget
} from './ContextMenu';

type LibraryTab = 'liked' | 'playlists' | 'recent' | 'albums' | 'artists';

const TABS: Array<{ id: LibraryTab; label: string; emptyIcon: string }> = [
  { id: 'liked', label: 'Liked songs', emptyIcon: 'heart' },
  { id: 'playlists', label: 'Playlists', emptyIcon: 'queue' },
  { id: 'recent', label: 'Recently played', emptyIcon: 'clock' },
  { id: 'albums', label: 'Albums', emptyIcon: 'disc' },
  { id: 'artists', label: 'Artists', emptyIcon: 'person' }
];

interface CollectionEntry {
  id: string;
  kind: 'album' | 'artist' | 'playlist';
  title: string;
  subtitle: string;
  thumb?: string;
  artistId?: string;
  artistName?: string;
  count: number;
}

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Roll the tracks Wavy already knows into albums and artists. */
function collectionsFrom(tracks: Track[]): { albums: CollectionEntry[]; artists: CollectionEntry[] } {
  const albums = new Map<string, CollectionEntry>();
  const artists = new Map<string, CollectionEntry>();

  for (const track of tracks) {
    if (track.albumId && track.album) {
      const key = track.albumId;
      const entry = albums.get(key) ?? {
        id: key,
        kind: 'album' as const,
        title: track.album,
        subtitle: track.author || 'Album',
        thumb: trackThumb(track),
        artistId: track.authorId,
        artistName: track.author,
        count: 0
      };
      entry.count += 1;
      if (!entry.thumb) entry.thumb = trackThumb(track);
      if (!entry.artistId && track.authorId) {
        entry.artistId = track.authorId;
        entry.artistName = track.author;
      }
      albums.set(key, entry);
    }

    if (track.authorId && track.author) {
      const key = track.authorId;
      const entry = artists.get(key) ?? {
        id: key,
        kind: 'artist' as const,
        title: track.author,
        subtitle: 'Artist',
        thumb: trackThumb(track),
        artistId: key,
        artistName: track.author,
        count: 0
      };
      entry.count += 1;
      if (!entry.thumb) entry.thumb = trackThumb(track);
      artists.set(key, entry);
    }
  }

  for (const entry of artists.values()) {
    entry.subtitle = `${entry.count} ${entry.count === 1 ? 'song' : 'songs'} in your library`;
  }
  return { albums: [...albums.values()], artists: [...artists.values()] };
}

function TrackRow({
  track,
  index,
  list,
  source
}: {
  track: Track;
  index: number;
  list: Track[];
  source: string;
}) {
  const play = useStore((s) => s.play);
  const liked = useStore((s) => !!s.likes[track.videoId]);
  const isCurrent = useStore((s) => s.queue[s.index]?.videoId === track.videoId);

  return (
    <div
      className={`track-row ${isCurrent ? 'current' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Play ${track.title}`}
      title={track.title}
      onClick={() => play(list, index, source)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openTrackMenu(track, anchorFromEvent(e));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          play(list, index, source);
        }
      }}
    >
      <Artwork displayWidth={46} className="track-thumb" src={trackThumb(track)} />
      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-author">{track.author}</span>
      </div>
      {liked && <Icon name="heart" size={14} />}
      {isCurrent && <span className="eq" aria-hidden="true" />}
      {track.duration ? <span className="track-duration">{fmtTime(track.duration)}</span> : null}
      <button
        className="track-play"
        aria-label={`Play ${track.title}`}
        onClick={(e) => {
          e.stopPropagation();
          play(list, index, source);
        }}
      >
        <Icon name="play" size={16} />
      </button>
      <TrackMenu track={track} label={`More options for ${track.title}`} />
    </div>
  );
}

function CollectionCard({
  entry,
  onOpen
}: {
  entry: CollectionEntry;
  onOpen: (entry: CollectionEntry) => void;
}) {
  return (
    <button
      type="button"
      className={`search-card ${entry.kind === 'artist' ? 'is-circle' : ''}`}
      title={entry.title}
      onClick={() => onOpen(entry)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const target: CollectionMenuTarget = {
          id: entry.id,
          kind: entry.kind,
          title: entry.title,
          subtitle: entry.subtitle,
          thumb: entry.thumb,
          artistId: entry.artistId,
          artistName: entry.artistName
        };
        openCollectionMenu(target, anchorFromEvent(e));
      }}
    >
      <span className="search-card-art">
        <Artwork
          displayWidth={entry.kind === 'artist' ? 160 : 200}
          className="search-card-img"
          src={entry.thumb ?? ''}
        />
        <span className="feed-play" aria-hidden="true">
          <Icon name="play" size={18} />
        </span>
      </span>
      <span className="dial-name">{entry.title}</span>
      <span className="dial-sub">{entry.subtitle}</span>
    </button>
  );
}

function EmptyState({
  tab,
  onFind
}: {
  tab: LibraryTab;
  onFind: () => void;
}) {
  const copy =
    tab === 'liked'
      ? {
          title: 'No liked songs yet',
          detail: 'Tap the heart on a song and it stays here, ready for whenever you come back.',
          action: 'Find music'
        }
      : tab === 'playlists'
        ? {
            title: 'No playlists yet',
            detail: 'Playlists saved in your YouTube Music library appear here — or paste a link in Import Your Music above.',
            action: 'Find music'
          }
        : tab === 'recent'
        ? {
            title: 'Nothing played yet',
            detail: 'Start a song and your listening history will build itself here.',
            action: 'Find music'
          }
        : tab === 'albums'
          ? {
              title: 'No albums to show yet',
              detail: 'Like or play songs with album details and their albums will collect here.',
              action: 'Find music'
            }
          : {
              title: 'No artists to show yet',
              detail: 'Artists appear here as you like and play their music.',
              action: 'Find music'
            };
  const icon = TABS.find((item) => item.id === tab)?.emptyIcon ?? 'wave';

  return (
    <div className="library-empty">
      <span className="library-empty-icon">
        <Icon name={icon} size={24} />
      </span>
      <h2>{copy.title}</h2>
      <p>{copy.detail}</p>
      <button className="btn-primary" onClick={onFind}>
        <Icon name="search" size={15} />
        {copy.action}
      </button>
    </div>
  );
}

export function Library() {
  const likedTracks = useStore((s) => s.likedTracks);
  const recents = useStore((s) => s.recents);
  const play = useStore((s) => s.play);
  const clearRecents = useStore((s) => s.clearRecents);
  const openCollection = useStore((s) => s.openCollection);
  const setView = useStore((s) => s.setView);
  const [tab, setTab] = useState<LibraryTab>(() => {
    try {
      const saved = localStorage.getItem('wavy-library-tab');
      return TABS.some((item) => item.id === saved) ? (saved as LibraryTab) : 'liked';
    } catch {
      return 'liked';
    }
  });

  const allTracks = useMemo(() => {
    const seen = new Set<string>();
    return [...likedTracks, ...recents].filter((track) => {
      if (seen.has(track.videoId)) return false;
      seen.add(track.videoId);
      return true;
    });
  }, [likedTracks, recents]);
  const { albums, artists } = useMemo(() => collectionsFrom(allTracks), [allTracks]);
  const accountPlaylists = useStore((s) => s.accountPlaylists);
  const playlistsState = useStore((s) => s.playlistsState);
  const loadAccountPlaylists = useStore((s) => s.loadAccountPlaylists);
  const authed = useStore((s) => s.auth.authed);
  const importedPlaylists = useStore((s) => s.importedPlaylists);
  const importingLink = useStore((s) => s.importingLink);
  const importFromLink = useStore((s) => s.importFromLink);
  const [importText, setImportText] = useState('');
  const [importNotes, setImportNotes] = useState<Array<{ ok: boolean; text: string }>>([]);

  // open the tab from the account the moment it is asked for, not on boot, so
  // a signed-out first run never pays for a library request
  useEffect(() => {
    if (tab === 'playlists' && authed && playlistsState === 'idle') void loadAccountPlaylists();
  }, [tab, authed, playlistsState, loadAccountPlaylists]);

  const playlistEntries: CollectionEntry[] = useMemo(
    () => [
      // pasted-in imports lead: they are the user's own additions, stored locally
      ...importedPlaylists.map((p) => ({
        id: p.id,
        kind: 'playlist' as const,
        title: p.title,
        subtitle: `${p.source === 'spotify' ? 'Spotify' : 'YouTube Music'} · ${p.tracks.length} ${p.tracks.length === 1 ? 'song' : 'songs'}${Object.keys(p.downloads).length ? ` · ${Object.keys(p.downloads).length} downloaded` : ''}`,
        thumb: p.thumb,
        count: p.tracks.length
      })),
      ...accountPlaylists
        // the library landing mixes playlists with artists, albums and profiles;
        // this tab is only the playlists, and the other kinds have their own tabs
        .filter((p) => p.kind === 'playlist')
        // Liked Music is the account's like list, which already has its own tab
        .filter((p) => p.id !== 'LM' && p.id !== 'VLLM')
        .map((p) => ({
          id: p.id,
          kind: 'playlist' as const,
          title: p.title,
          subtitle: p.subtitle,
          thumb: p.thumb,
          count: 0
        }))
    ],
    [accountPlaylists, importedPlaylists]
  );

  const counts: Record<LibraryTab, number> = {
    liked: likedTracks.length,
    playlists: playlistEntries.length,
    recent: recents.length,
    albums: albums.length,
    artists: artists.length
  };

  const chooseTab = (next: LibraryTab) => {
    setTab(next);
    try {
      localStorage.setItem('wavy-library-tab', next);
    } catch {
      // the tab still works without persistence
    }
  };

  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else return;
    e.preventDefault();
    chooseTab(TABS[next].id);
    requestAnimationFrame(() => document.getElementById(`library-tab-${TABS[next].id}`)?.focus());
  };

  const playLiked = () => {
    if (likedTracks.length) play(likedTracks, 0, 'Liked songs');
  };

  const shuffleLiked = () => {
    if (!likedTracks.length) return;
    const shuffled = [...likedTracks];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    play(shuffled, 0, 'Liked songs');
  };

  const openEntry = (entry: CollectionEntry) => {
    const item: FeedItem = {
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      subtitle: entry.subtitle,
      thumb: entry.thumb,
      author: entry.kind === 'album' ? entry.artistName : undefined,
      artistId: entry.artistId,
      shape: entry.kind === 'artist' ? 'circle' : 'square'
    };
    openCollection(item);
  };

  const mosaic = allTracks.slice(0, 4);
  const findMusic = () => setView('search');

  /** One link per line; each resolves in turn (a Spotify playlist is a search per song). */
  const onImport = async () => {
    const links = importText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!links.length || importingLink) return;
    const notes: Array<{ ok: boolean; text: string }> = [];
    for (const link of links) {
      try {
        const playlist = await importFromLink(link);
        notes.push({
          ok: true,
          text: `Imported “${playlist.title}” — ${playlist.tracks.length} ${playlist.tracks.length === 1 ? 'song' : 'songs'}${playlist.unmatched?.length ? ` (${playlist.unmatched.length} couldn't be matched on YouTube Music)` : ''}.`
        });
      } catch (err) {
        const message = String(err).replace(/Error invoking remote method '[^']+': (?:Error: )?/, '');
        notes.push({ ok: false, text: message.slice(0, 220) });
      }
      setImportNotes([...notes]);
    }
    if (notes.some((n) => n.ok)) setImportText('');
  };

  return (
    <div className="page library-page">
      <header className="library-hero">
        <div className="library-hero-copy">
          <h1 className="hero-title">Library</h1>
          <p className="hero-sub">Songs you keep, and the ones you keep coming back to.</p>
        </div>
        {mosaic.length > 0 && (
          <div className="library-mosaic" aria-hidden="true">
            {mosaic.map((track) => (
              <Artwork
                key={track.videoId}
                displayWidth={92}
                className="library-mosaic-art"
                src={trackThumb(track)}
              />
            ))}
            {Array.from({ length: 4 - mosaic.length }, (_, i) => (
              <span className="library-mosaic-gap" key={`gap-${i}`} />
            ))}
          </div>
        )}
      </header>

      <section className="library-import" aria-label="Import your music">
        <div className="library-import-copy">
          <h2>Import Your Music</h2>
          <p>
            Paste a YouTube Music or Spotify playlist, album or song link (one per line).
            Songs are matched to their audio versions on YouTube Music and saved to your
            Playlists — open one to download its audio for offline listening.
          </p>
        </div>
        <div className="library-import-row">
          <textarea
            className="library-import-input"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void onImport();
            }}
            placeholder={'https://music.youtube.com/playlist?list=…  or  https://open.spotify.com/playlist/…'}
            rows={2}
            disabled={importingLink}
            aria-label="Playlist, album or song link"
          />
          <button className="btn-primary library-import-btn" onClick={() => void onImport()} disabled={importingLink || !importText.trim()}>
            <Icon name="download" size={15} />
            <span>{importingLink ? 'Importing…' : 'Import'}</span>
          </button>
        </div>
        {importingLink && (
          <p className="library-import-note">Reading the playlist and matching its songs — a long Spotify playlist can take a minute.</p>
        )}
        {importNotes.length > 0 && (
          <ul className="library-import-notes" role="status">
            {importNotes.map((note, i) => (
              <li key={i} className={note.ok ? 'is-ok' : 'is-err'}>
                {note.text}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="library-bar">
        <div className="library-tabs" role="tablist" aria-label="Library sections">
          {TABS.map((item, index) => (
            <button
              key={item.id}
              id={`library-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls="library-panel"
              tabIndex={tab === item.id ? 0 : -1}
              className={`library-tab ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => chooseTab(item.id)}
              onKeyDown={(e) => onTabKey(e, index)}
            >
              <span>{item.label}</span>
              <span className="library-tab-count">{counts[item.id]}</span>
              {tab === item.id && <motion.span className="library-tab-line" layoutId="library-tab-line" />}
            </button>
          ))}
        </div>

        <div className="library-actions">
          {tab === 'liked' && likedTracks.length > 0 && (
            <>
              <button className="btn-primary" onClick={playLiked}>
                <Icon name="play" size={14} />
                Play all
              </button>
              <button className="ghost-btn" onClick={shuffleLiked}>
                <Icon name="shuffle" size={14} />
                Shuffle
              </button>
            </>
          )}
          {tab === 'recent' && recents.length > 0 && (
            <button className="ghost-btn library-clear" onClick={clearRecents}>
              <Icon name="trash" size={14} />
              Clear history
            </button>
          )}
        </div>
      </div>

      <div
        id="library-panel"
        className="library-panel"
        role="tabpanel"
        aria-labelledby={`library-tab-${tab}`}
      >
        {tab === 'liked' &&
          (likedTracks.length ? (
            <div className="results library-results">
              {likedTracks.map((track, index) => (
                <TrackRow
                  key={track.videoId}
                  track={track}
                  index={index}
                  list={likedTracks}
                  source="Liked songs"
                />
              ))}
            </div>
          ) : (
            <EmptyState tab="liked" onFind={findMusic} />
          ))}

        {tab === 'playlists' &&
          (playlistEntries.length ? (
            <div className="library-grid">
              {playlistEntries.map((entry) => (
                <CollectionCard key={entry.id} entry={entry} onOpen={openEntry} />
              ))}
            </div>
          ) : (
            <EmptyState tab="playlists" onFind={findMusic} />
          ))}

        {tab === 'recent' &&
          (recents.length ? (
            <div className="results library-results">
              {recents.map((track, index) => (
                <TrackRow
                  key={`${track.videoId}-${index}`}
                  track={track}
                  index={index}
                  list={recents}
                  source="Recently played"
                />
              ))}
            </div>
          ) : (
            <EmptyState tab="recent" onFind={findMusic} />
          ))}

        {tab === 'albums' &&
          (albums.length ? (
            <div className="library-grid">
              {albums.map((entry) => (
                <CollectionCard key={entry.id} entry={entry} onOpen={openEntry} />
              ))}
            </div>
          ) : (
            <EmptyState tab="albums" onFind={findMusic} />
          ))}

        {tab === 'artists' &&
          (artists.length ? (
            <div className="library-grid">
              {artists.map((entry) => (
                <CollectionCard key={entry.id} entry={entry} onOpen={openEntry} />
              ))}
            </div>
          ) : (
            <EmptyState tab="artists" onFind={findMusic} />
          ))}
      </div>
    </div>
  );
}
