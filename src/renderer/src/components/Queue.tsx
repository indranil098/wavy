import { useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function QueueRow({ track, index }: { track: Track; index: number }) {
  const currentIndex = useStore((s) => s.index);
  const playFromQueue = useStore((s) => s.playFromQueue);
  const removeFromQueue = useStore((s) => s.removeFromQueue);
  const isCurrent = index === currentIndex;

  return (
    <div
      className={`track-row queue-row ${isCurrent ? 'current' : ''}`}
      onClick={() => playFromQueue(index)}
    >
      <img className="track-thumb" src={track.thumb} alt="" draggable={false} />
      <div className="track-meta">
        <span className="track-title">{track.title}</span>
        <span className="track-author">{track.author}</span>
      </div>
      {isCurrent && <span className="chip">playing</span>}
      <span className="track-duration">{fmtTime(track.duration)}</span>
      <button
        className="track-remove"
        aria-label={`Remove ${track.title}`}
        onClick={(e) => {
          e.stopPropagation();
          removeFromQueue(index);
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

export function Queue() {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const clearUpNext = useStore((s) => s.clearUpNext);

  const upcoming = queue.slice(index + 1);

  return (
    <div className="page">
      <h1 className="hero-title">Up next</h1>
      <p className="hero-sub">
        {queue.length
          ? `${upcoming.length} track${upcoming.length === 1 ? '' : 's'} in the queue`
          : 'Search something and it lands here.'}
      </p>

      {queue.length > 0 && upcoming.length > 0 && (
        <button className="ghost-btn" onClick={clearUpNext}>
          Clear up next
        </button>
      )}

      {queue.length ? (
        <div className="results">
          {queue.map((t, i) => (
            <QueueRow key={`${t.videoId}-${i}`} track={t} index={i} />
          ))}
        </div>
      ) : (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">≡</span>
            <p>Your queue shows here. Play anything from Home and the whole search result joins the queue.</p>
          </div>
        </div>
      )}
    </div>
  );
}
