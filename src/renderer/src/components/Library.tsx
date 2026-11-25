import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function LikedRow({ track, index }: { track: Track; index: number }) {
  const playRecents = useStore((s) => s.playRecents);
  const likes = useStore((s) => s.likes);
  const liked = likes[track.videoId];

  return (
    <div className="track-row" onClick={() => playRecents(index)}>
      <img className="track-thumb" src={track.thumb} alt="" draggable={false} />
      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-author">{track.author}</span>
      </div>
      {liked && <Icon name="heart" size={14} />}
      <span className="track-duration">{fmtTime(track.duration)}</span>
      <button className="track-play" aria-label={`Play ${track.title}`}>
        <Icon name="play" size={16} />
      </button>
    </div>
  );
}

export function Library() {
  const recents = useStore((s) => s.recents);
  const likes = useStore((s) => s.likes);
  const liked = recents.filter((t) => likes[t.videoId]);

  return (
    <div className="page">
      <h1 className="hero-title">Library</h1>
      <p className="hero-sub">
        {recents.length
          ? `${recents.length} recently played · ${liked.length} liked`
          : 'Play something and it will show up here.'}
      </p>

      {liked.length > 0 && (
        <>
          <h2 className="section-title">Liked</h2>
          <div className="results">
            {liked.map((t) => (
              <LikedRow key={t.videoId} track={t} index={recents.findIndex((r) => r.videoId === t.videoId)} />
            ))}
          </div>
        </>
      )}

      {recents.length > 0 && (
        <>
          <h2 className="section-title">Recently played</h2>
          <div className="results">
            {recents.map((t, i) => (
              <LikedRow key={`${t.videoId}-${i}`} track={t} index={i} />
            ))}
          </div>
        </>
      )}

      {recents.length === 0 && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">♥</span>
            <p>Everything you play and like is kept on this machine — nothing leaves your PC.</p>
          </div>
        </div>
      )}
    </div>
  );
}
