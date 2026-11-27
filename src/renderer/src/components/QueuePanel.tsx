import { Reorder, useDragControls } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import { useStore } from '../store';
import type { QueueTrack } from '../queue/userQueue';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

/**
 * Up next, drawn for both homes: the popover over the mini player and the
 * column inside the full player. Rows are one height, the artwork one size, and
 * everything that can move (hover, remove) moves inside the row, so the list
 * never reflows under the pointer.
 */
export function QueuePanel({ onClose, className = '' }: { onClose: () => void; className?: string }) {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const source = useStore((s) => s.queueSource);
  const playFromQueue = useStore((s) => s.playFromQueue);
  const removeFromQueue = useStore((s) => s.removeFromQueue);
  const reorder = useStore((s) => s.reorderUpNext);
  const clearUpNext = useStore((s) => s.clearUpNext);
  const autoplay = useStore((s) => s.autoplay);
  const setAutoplay = useStore((s) => s.setAutoplay);
  const current = queue[index];
  const upcoming = queue.slice(index + 1);
  const next = (i: number) => removeFromQueue(i + index + 1);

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
          <Reorder.Group
            as="ul"
            axis="y"
            className="queue-list"
            values={upcoming}
            /* layoutScroll keeps the dragged row's coordinates correct inside
               .queue-scroll; without it every move is measured against the
               viewport and the row snaps back after one slot */
            layoutScroll
            onReorder={(list) => reorder(list as QueueTrack[])}
          >
            {upcoming.map((t, k) => (
              <UpNextRow
                /* keyed by identity, never by position: an index in the key
                   remounts every row the moment the order changes, which kills
                   the drag after a single slot */
                key={t.entryId ?? t.videoId}
                track={t}
                index={index + 1 + k}
                onPlay={() => playFromQueue(index + 1 + k)}
                onRemove={() => next(k)}
              />
            ))}
          </Reorder.Group>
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

/**
 * One up-next row. Dragging is armed only from the grip, so a click still
 * plays the track and a right-click still opens its menu — a drag that starts
 * anywhere would swallow both.
 */
function UpNextRow({
  track,
  index,
  onPlay,
  onRemove
}: {
  track: QueueTrack;
  index: number;
  onPlay: () => void;
  onRemove: () => void;
}) {
  const controls = useDragControls();

  return (
    <Reorder.Item
      as="li"
      value={track}
      className="queue-row"
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, zIndex: 2 }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openTrackMenu(track, anchorFromEvent(e), { queueIndex: index });
      }}
    >
      <button
        type="button"
        className="queue-grip"
        aria-label={'Reorder ' + track.title}
        title="Drag to reorder"
        onPointerDown={(e) => {
          e.preventDefault();
          controls.start(e);
        }}
      >
        <GripVertical size={15} />
      </button>
      <div
        className="queue-row-main"
        role="button"
        tabIndex={0}
        aria-label={'Play ' + track.title}
        onClick={onPlay}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.code === 'Space') {
            e.preventDefault();
            onPlay();
          }
        }}
      >
        <Artwork displayWidth={44} className="queue-thumb" src={trackThumb(track)} />
        <div className="queue-meta">
          <span className="queue-song">{track.title}</span>
          <span className="queue-artist">{track.author}</span>
        </div>
      </div>
      <button
        className="queue-remove"
        aria-label={'Remove ' + track.title}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
      >
        <Icon name="close" size={13} />
      </button>
    </Reorder.Item>
  );
}
