import { useStore } from '../store';
import { Icon } from './Icons';

export function QueuePanel({ onClose, className = '' }: { onClose: () => void; className?: string }) {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const playFromQueue = useStore((s) => s.playFromQueue);
  const removeFromQueue = useStore((s) => s.removeFromQueue);
  const clearUpNext = useStore((s) => s.clearUpNext);
  const current = queue[index];
  const upcoming = queue.slice(index + 1);

  return (
    <div className={`queue-panel ${className}`} onClick={(e) => e.stopPropagation()}>
      <div className="queue-head">
        <span className="queue-title">Up next</span>
        {upcoming.length > 0 && (
          <button className="queue-clear" onClick={clearUpNext}>
            Clear
          </button>
        )}
        <button className="queue-close" aria-label="Close queue" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>

      {current && (
        <>
          <div className="queue-label">Now playing</div>
          <div className="queue-row current">
            <img className="queue-thumb" src={current.thumb} alt="" draggable={false} />
            <div className="queue-meta">
              <span className="queue-song">{current.title}</span>
              <span className="queue-artist">{current.author}</span>
            </div>
          </div>
        </>
      )}

      {upcoming.length > 0 && (
        <>
          <div className="queue-label">
            Up next · {upcoming.length}
          </div>
          <div className="queue-list">
            {queue.map((t, i) => {
              if (i <= index) return null;
              return (
                <div key={`${t.videoId}-${i}`} className="queue-row" onClick={() => playFromQueue(i)}>
                  <img className="queue-thumb" src={t.thumb} alt="" draggable={false} />
                  <div className="queue-meta">
                    <span className="queue-song">{t.title}</span>
                    <span className="queue-artist">{t.author}</span>
                  </div>
                  <button
                    className="queue-remove"
                    aria-label={`Remove ${t.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFromQueue(i);
                    }}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {!current && (
        <div className="queue-empty">
          <Icon name="library" size={22} />
          <p>Nothing queued yet.</p>
        </div>
      )}
    </div>
  );
}
