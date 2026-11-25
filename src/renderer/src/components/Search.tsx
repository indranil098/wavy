import { useRef } from 'react';
import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function ResultRow({ track, index }: { track: Track; index: number }) {
  const results = useStore((s) => s.results);
  const play = useStore((s) => s.play);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const quality = useStore((s) => s.quality);
  const isCurrent = currentId === track.videoId;

  return (
    <div className={`track-row ${isCurrent ? 'current' : ''}`} onClick={() => play(results, index)}>
      <img className="track-thumb" src={track.thumb} alt="" draggable={false} />
      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-author">{track.author}</span>
      </div>
      {isCurrent && quality && (
        <span className={`chip ${quality.kind === 'lossless' ? 'chip-lossless' : ''}`}>
          {quality.codec} · {quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}
        </span>
      )}
      <span className="track-duration">{fmtTime(track.duration)}</span>
      <button
        className="track-play"
        aria-label={`Play ${track.title}`}
        onClick={(e) => {
          e.stopPropagation();
          play(results, index);
        }}
      >
        <Icon name="play" size={16} />
      </button>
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
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="page">
      <h1 className="hero-title">Search</h1>
      <p className="hero-sub">The whole YouTube Music catalog.</p>

      <div className={`search-pill in-page ${suggestionsOpen ? 'suggesting' : ''}`}>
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
          <div className="suggestions" onMouseDown={() => closeSuggestions()}>
            {suggestions.map((s, i) => (
              <button
                key={`${s}-${i}`}
                className="suggestion-row"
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

      {searching && <div className="hint">Searching…</div>}

      {!searching && results.length > 0 && (
        <div className="results">
          {results.map((t, i) => (
            <ResultRow key={t.videoId} track={t} index={i} />
          ))}
        </div>
      )}

      {!searching && results.length === 0 && query === '' && (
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
