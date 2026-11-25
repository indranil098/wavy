import { useRef } from 'react';
import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Late night waves.';
  if (h < 12) return 'Good morning.';
  if (h < 18) return 'Good afternoon.';
  return 'Good evening.';
}

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function QualityChip({ quality }: { quality?: { codec: string; sampleRate: number } }) {
  if (!quality) return null;
  return (
    <span className="chip">
      {quality.codec} · {(quality.sampleRate / 1000).toFixed(1)} kHz
    </span>
  );
}

function TrackRow({ track, index }: { track: Track; index: number }) {
  const results = useStore((s) => s.results);
  const play = useStore((s) => s.play);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const loading = useStore((s) => s.loading);
  const quality = useStore((s) => s.quality);
  const isCurrent = currentId === track.videoId;

  return (
    <div className={`track-row ${isCurrent ? 'current' : ''}`} onClick={() => play(results, index)}>
      <img className="track-thumb" src={track.thumb} alt="" draggable={false} />
      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-author">{track.author}</span>
      </div>
      {isCurrent && <QualityChip quality={loading ? undefined : quality} />}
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

export function Home() {
  const query = useStore((s) => s.query);
  const setQuery = useStore((s) => s.setQuery);
  const doSearch = useStore((s) => s.doSearch);
  const results = useStore((s) => s.results);
  const searching = useStore((s) => s.searching);
  const error = useStore((s) => s.error);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="home">
      <h1 className="hero-title">{greeting()}</h1>
      <p className="hero-sub">What are you listening to?</p>

      <div className="search-pill">
        <Icon name="search" size={18} />
        <input
          ref={inputRef}
          value={query}
          placeholder="Search YouTube Music…"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim()) void doSearch(query.trim());
          }}
        />
      </div>

      {error && <div className="home-error">Something broke: {error}</div>}

      {searching && <div className="hint">Searching…</div>}

      {!searching && results.length > 0 && (
        <div className="results">
          {results.map((t, i) => (
            <TrackRow key={t.videoId} track={t} index={i} />
          ))}
        </div>
      )}

      {!searching && results.length === 0 && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">↵</span>
            <p>Type and hit enter to search the full YouTube Music catalog.</p>
          </div>
          <div className="hint-card">
            <span className="hint-kbd">▸</span>
            <p>Tap any track. The bar at the bottom is your player — click it to open the full view.</p>
          </div>
        </div>
      )}
    </div>
  );
}
