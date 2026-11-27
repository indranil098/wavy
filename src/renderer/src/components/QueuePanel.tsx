import { useStore } from '../store';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

/**
 * Up next, drawn for both homes: the popover over the mini player and the
 * sheet over the full player. Rows are one height, the artwork one size, and
 * everything that can move (hover, remove) moves inside the row, so the list
 * never reflows under the pointer.
 */
export function QueuePanel({ onClose, className = '' }: { onClose: () => void; className?: string }) {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const source = useStore((s) => s.queueSource);
  const playFromQueue = useStore((s) => s.playFromQueue);
  const removeFromQueue = useStore((s) => s.removeFromQueue);
  const clearUpNext = useStore((s) => s.clearUpNext);
  const autoplay = useStore((s) => s.autoplay);
  const setAutoplay = useStore((s) => s.setAutoplay);
  const current = queue[index];
  const upcoming = queue.slice(index + 1);

  return (
    <div className={'queue-panel ' + className} onClick={(e) => e.stopPropagation()}>
      <header className="queue-head">
        <div className="queue-head-text">
          <span className="queue-kicker">Up next</span>
          {source && <span className="queue-source">Playing from {source}</span>}
        </div>
        <button className="queue-close" aria-label="Close queue" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </header>

      <div className="queue-scroll">
        {current && (
          <div
            className="queue-now"
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openTrackMenu(current, anchorFromEvent(e), { nowPlaying: true });
            }}
          >
            <Artwork displayWidth={52} className="queue-thumb" src={trackThumb(current)} />
            <div className="queue-meta">
              <span className="queue-song">{current.title}</span>
              <span className="queue-artist">{current.author}</span>
            </div>
            <span className="queue-now-tag">Now playing</span>
          </div>
        )}

        <div className="queue-label">
          <span>Next in queue</span>
          {upcoming.length > 0 && <span className="queue-count">{upcoming.length}</span>}
        </div>

        {upcoming.length > 0 ? (
          <ul className="queue-list">
            {upcoming.map((t, k) => {
              const i = index + 1 + k;
              return (
                <li
                  key={t.videoId + '-' + i}
                  className="queue-row"
                  role="button"
                  tabIndex={0}
                  aria-label={'Play ' + t.title}
                  onClick={() => playFromQueue(i)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openTrackMenu(t, anchorFromEvent(e), { queueIndex: i });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.code === 'Space') {
                      e.preventDefault();
                      playFromQueue(i);
                    }
                  }}
                >
                  <Artwork displayWidth={44} className="queue-thumb" src={trackThumb(t)} />
                  <div className="queue-meta">
                    <span className="queue-song">{t.title}</span>
                    <span className="queue-artist">{t.author}</span>
                  </div>
                  <button
                    className="queue-remove"
                    aria-label={'Remove ' + t.title}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFromQueue(i);
                    }}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="queue-empty">
            <Icon name="library" size={22} />
            <p>{current ? 'Nothing else queued.' : 'Nothing queued yet.'}</p>
            <small>Pick a song and it lands here.</small>
          </div>
        )}
      </div>

      <footer className="queue-foot">
        <button
          className="queue-auto"
          role="switch"
          aria-checked={autoplay}
          onClick={() => setAutoplay(!autoplay)}
        >
          <span>Autoplay</span>
          <span className={autoplay ? 'switch is-on' : 'switch'} aria-hidden="true">
            <i />
          </span>
        </button>
        <button className="queue-clear" disabled={upcoming.length === 0} onClick={clearUpNext}>
          Clear queue
        </button>
      </footer>
    </div>
  );
}
