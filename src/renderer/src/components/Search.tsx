import { useEffect, useRef } from 'react';
import type React from 'react';
import { prefetchCollection, useStore, type SearchItem } from '../store';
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

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Enter/Space activates a row exactly like a click would. */
function rowKeyDown(e: React.KeyboardEvent, activate: () => void): void {
  if (e.key === 'Enter' || e.code === 'Space') {
    e.preventDefault();
    activate();
  }
}

function songTrack(item: SearchItem) {
  return {
    videoId: item.id,
    title: item.title,
    author: item.author ?? '',
    authorId: item.authorId,
    duration: item.duration,
    thumb: item.thumb,
    album: item.album,
    albumId: item.albumId
  };
}

function collectionTarget(item: SearchItem): CollectionMenuTarget | null {
  if (item.kind === 'song') return null;
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    subtitle: item.subtitle,
    thumb: item.thumb,
    artistId: item.authorId,
    artistName: item.author
  };
}

/** Songs stay the familiar playable rows. */
function SongRows({ songs }: { songs: SearchItem[] }) {
  const play = useStore((s) => s.play);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const quality = useStore((s) => s.quality);
  const tracks = songs.map(songTrack);

  return (
    <section className="search-section" aria-label="Songs">
      <h2 className="section-title">Songs</h2>
      <div className="results">
        {songs.map((item, i) => {
          const isCurrent = currentId === item.id;
          return (
            <div
              key={item.id}
              className={`track-row ${isCurrent ? 'current' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`Play ${item.title}`}
              onClick={() => play(tracks, i, 'Search')}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openTrackMenu(songTrack(item), anchorFromEvent(e));
              }}
              onKeyDown={(e) => rowKeyDown(e, () => play(tracks, i, 'Search'))}
            >
              <Artwork displayWidth={46} className="track-thumb" src={trackThumb(songTrack(item))} />
              <div className="track-meta">
                <span className="track-title">{item.title}</span>
                <span className="track-author">{item.author}</span>
              </div>
              {isCurrent && quality && (
                <span className={`chip ${quality.kind === 'lossless' ? 'chip-lossless' : ''}`}>
                  {quality.codec} · {quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}
                </span>
              )}
              {item.duration ? <span className="track-duration">{fmtTime(item.duration)}</span> : null}
              <button
                className="track-play"
                aria-label={`Play ${item.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  play(tracks, i, 'Search');
                }}
              >
                <Icon name="play" size={16} />
              </button>
              <TrackMenu track={songTrack(item)} label={`More options for ${item.title}`} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Albums / Playlists as square card shelves; Artists wear round art. */
function CardShelf({ title, items, circle }: { title: string; items: SearchItem[]; circle?: boolean }) {
  const openCollection = useStore((s) => s.openCollection);
  if (!items.length) return null;
  return (
    <section className="search-section" aria-label={title}>
      <h2 className="section-title">{title}</h2>
      <div className="search-cards">
        {items.map((item) => (
          <button
            key={item.id}
            className={`search-card ${circle ? 'is-circle' : ''}`}
            onClick={() =>
              openCollection({
                id: item.id,
                // never force a playlist: albums and artist channels have ids
                // YouTube's browse endpoint only understands in their own kind
                kind: item.kind === 'song' ? 'song' : item.kind,
                title: item.title,
                subtitle: item.subtitle,
                thumb: item.thumb,
                author: item.author
              })
            }
            onPointerEnter={() => prefetchCollection(item.id)}
            onFocus={() => prefetchCollection(item.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const target = collectionTarget(item);
              if (target) {
                prefetchCollection(item.id);
                openCollectionMenu(target, anchorFromEvent(e));
              } else {
                openTrackMenu(songTrack(item), anchorFromEvent(e));
              }
            }}
            title={item.title}
          >
            <span className="search-card-art">
              <Artwork
                displayWidth={circle ? 140 : 160}
                className="search-card-img"
                src={trackThumb({ videoId: circle ? '' : item.id, thumb: item.thumb })}
              />
              <span className="feed-play" aria-hidden="true">
                <Icon name="play" size={18} />
              </span>
            </span>
            <span className="dial-name">{item.title}</span>
            <span className="dial-sub">{item.author || item.subtitle}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Top Results: three wide cards — songs play, the rest open their page. */
function TopResults({ items }: { items: SearchItem[] }) {
  const openCollection = useStore((s) => s.openCollection);
  const play = useStore((s) => s.play);
  if (!items.length) return null;
  return (
    <section className="search-section" aria-label="Top results">
      <h2 className="section-title">Top results</h2>
      <div className="top-grid">
        {items.map((item) => {
          const playable = item.kind === 'song';
          return (
            <button
              key={item.id}
              className="top-card"
              onPointerEnter={() => {
                if (!playable) prefetchCollection(item.id);
              }}
              onFocus={() => {
                if (!playable) prefetchCollection(item.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const target = collectionTarget(item);
                if (target) {
                  prefetchCollection(item.id);
                  openCollectionMenu(target, anchorFromEvent(e));
                } else {
                  openTrackMenu(songTrack(item), anchorFromEvent(e));
                }
              }}
              onClick={() =>
                playable
                  ? play([songTrack(item)], 0, 'Search')
                  : openCollection({
                      id: item.id,
                      kind: item.kind === 'song' ? 'song' : item.kind,
                      title: item.title,
                      subtitle: item.subtitle,
                      thumb: item.thumb,
                      author: item.author
                    })
              }
            >
              <Artwork
                displayWidth={90}
                className={`top-card-art ${item.kind === 'artist' ? 'is-circle' : ''}`}
                src={trackThumb({ videoId: item.kind === 'song' ? item.id : '', thumb: item.thumb })}
              />
              <span className="top-card-text">
                <span className="top-card-kind">{item.kind}</span>
                <span className="top-card-title">{item.title}</span>
                <span className="top-card-sub">{item.author || item.subtitle}</span>
              </span>
              {playable && (
                <span className="feed-play top-card-play" aria-hidden="true">
                  <Icon name="play" size={18} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function SearchSkeleton() {
  return (
    <div aria-busy="true">
      {[0, 1].map((s) => (
        <section className="search-section" key={s}>
          <div className="skeleton-line" style={{ width: 140, height: 16 }} />
          <div className="skeleton-row">
            {Array.from({ length: 6 }, (_, i) => (
              <div className="skeleton-card" key={i}>
                <div className="skeleton-art" />
                <div className="skeleton-line" style={{ width: '70%' }} />
                <div className="skeleton-line" style={{ width: '40%' }} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function Search() {
  const query = useStore((s) => s.query);
  const setQuery = useStore((s) => s.setQuery);
  const doSearch = useStore((s) => s.doSearch);
  const results = useStore((s) => s.results);
  const searching = useStore((s) => s.searching);
  const error = useStore((s) => s.error);
  const suggestions = useStore((s) => s.suggestions);
  const suggestionsOpen = useStore((s) => s.suggestionsOpen);
  const suggest = useStore((s) => s.suggest);
  const closeSuggestions = useStore((s) => s.closeSuggestions);
  const searchHistory = useStore((s) => s.searchHistory);
  const clearSearchHistory = useStore((s) => s.clearSearchHistory);
  const inputRef = useRef<HTMLInputElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  // click outside the search pill dismisses suggestions — closing on the
  // container's own mousedown used to unmount the button before its mouseup,
  // so a suggestion could never actually be clicked
  useEffect(() => {
    if (!suggestionsOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (pillRef.current?.contains(t)) return;
      closeSuggestions();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [suggestionsOpen, closeSuggestions]);

  const empty =
    !searching &&
    !results.top.length &&
    !results.songs.length &&
    !results.albums.length &&
    !results.artists.length &&
    !results.playlists.length;

  return (
    <div className="page">
      <h1 className="hero-title">Search</h1>
      <p className="hero-sub">The whole YouTube Music catalog.</p>

      <div ref={pillRef} className={`search-pill in-page ${suggestionsOpen ? 'suggesting' : ''}`}>
        <Icon name="search" size={18} />
        <input
          ref={inputRef}
          value={query}
          placeholder="Search YouTube Music…"
          spellCheck={false}
          onFocus={() => {
            if (suggestions.length) useStore.setState({ suggestionsOpen: true });
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            suggest(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              closeSuggestions();
              if (query.trim()) void doSearch(query.trim());
              inputRef.current?.blur();
            } else if (e.key === 'Escape') {
              closeSuggestions();
              inputRef.current?.blur();
            }
          }}
        />
        {query && (
          <button className="search-clear" aria-label="Clear search" onClick={() => { setQuery(''); closeSuggestions(); }}>
            <Icon name="close" size={13} />
          </button>
        )}
        {suggestionsOpen && suggestions.length > 0 && (
          <div className="suggestions">
            {suggestions.map((s, i) => (
              <button
                key={`${s}-${i}`}
                className="suggestion-row"
                // keep the input focused so the list doesn't unmount mid-click
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery(s);
                  closeSuggestions();
                  void doSearch(s);
                }}
              >
                <Icon name="search" size={14} />
                <span>{s}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <div className="home-error">Something broke: {error}</div>}

      {!searching && query.trim() === '' && searchHistory.length > 0 && (
        <section className="search-section recent-searches" aria-label="Recent searches">
          <div className="recent-head">
            <h2 className="section-title">Recent searches</h2>
            <button className="ghost-btn" onClick={clearSearchHistory}>
              Clear
            </button>
          </div>
          <div className="recent-chips">
            {searchHistory.map((term) => (
              <button
                key={term}
                className="recent-chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery(term);
                  closeSuggestions();
                  void doSearch(term);
                }}
              >
                <Icon name="clock" size={14} />
                <span>{term}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {searching && <SearchSkeleton />}

      {!searching && !empty && (
        <>
          <TopResults items={results.top} />
          <CardShelf title="Artists" items={results.artists} circle />
          <CardShelf title="Albums" items={results.albums} />
          <CardShelf title="Playlists" items={results.playlists} />
          <SongRows songs={results.songs} />
        </>
      )}

      {!searching && empty && query.trim() !== '' && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">∅</span>
            <p>No results for “{query}”. Try a different search.</p>
          </div>
        </div>
      )}

      {!searching && empty && query.trim() === '' && searchHistory.length === 0 && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">↵</span>
            <p>Type and hit enter. Suggestions appear as you type, straight from YouTube Music.</p>
          </div>
        </div>
      )}
    </div>
  );
}
