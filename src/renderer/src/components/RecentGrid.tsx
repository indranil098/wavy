import { useStore } from '../store';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { ShelfScroller } from './ShelfScroller';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

/** 4 rows per column; the rail pages sideways for older history. */
const LIMIT = 48;

export function RecentGrid() {
  const recents = useStore((s) => s.recents);
  const playRecents = useStore((s) => s.playRecents);
  const toggle = useStore((s) => s.toggle);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const playing = useStore((s) => s.playing);

  if (!recents.length) return null;
  const items = recents.slice(0, LIMIT);

  return (
    <section className="recent-section" aria-labelledby="recent-title">
      <div className="rail-head">
        <h2 id="recent-title" className="section-title section-rule">Recent</h2>
        <span className="rail-meta">
          {recents.length > LIMIT ? `Latest ${LIMIT} of ${recents.length}` : `${recents.length} ${recents.length === 1 ? 'song' : 'songs'}`}
        </span>
      </div>
      <ShelfScroller rowClassName="recent-grid" wheelMode="native">
        {items.map((track, i) => {
          const art = trackThumb(track);
          const current = track.videoId === currentId;
          return (
            <button
              key={`${track.videoId}-${i}`}
              type="button"
              className={`recent-tile ${current ? 'is-current' : ''}`}
              onClick={() => (current ? toggle() : playRecents(i))}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openTrackMenu(track, anchorFromEvent(e));
              }}
              title={`${track.title} — ${track.author}`}
            >
              <span className="recent-art-wrap">
                <Artwork displayWidth={96} className="recent-art" src={art} />
                <span className="recent-art-play" aria-hidden="true">
                  <Icon name={current && playing ? 'pause' : 'play'} size={13} />
                </span>
              </span>
              <span className="recent-copy">
                <span className="recent-name">{track.title || 'Untitled'}</span>
                <span className="recent-sub">{track.author || track.album || 'Song'}</span>
              </span>
              <span className="recent-index" aria-hidden="true">
                {String(i + 1).padStart(2, '0')}
              </span>
            </button>
          );
        })}
      </ShelfScroller>
    </section>
  );
}
