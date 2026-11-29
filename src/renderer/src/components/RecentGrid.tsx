import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

const ROWS = 4;

/**
 * YouTube titles expose video cuts that arrived through search or a share link:
 * "Official Visualiser", "Official Video", "Lyric Video". The provider marks
 * the ones it knows about with isVideo; this catches the rest before a video
 * still lands in the listening history.
 */
const VIDEO_TITLE =
  /\b(?:official\s*(?:music\s*)?video|official\s*visuali[sz]er|visuali[sz]er|lyric\s*video|music\s*video|video\s*(?:version|edit))\b/i;

function isVideoRecent(track: { title?: string; isVideo?: boolean }): boolean {
  return track.isVideo === true || VIDEO_TITLE.test(track.title ?? '');
}

function durationLabel(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Three columns on a wide page, two once the app sidebar takes its share,
 * and one on a phone. Four rows stay constant, so the shelf gets shorter
 * instead of turning into another dense wall of history.
 */
function useRecentColumns(): number {
  const [columns, setColumns] = useState(() =>
    window.matchMedia('(max-width: 720px)').matches
      ? 1
      : window.matchMedia('(max-width: 1100px)').matches
        ? 2
        : 3
  );

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 720px)');
    const medium = window.matchMedia('(max-width: 1100px)');
    const update = () => setColumns(narrow.matches ? 1 : medium.matches ? 2 : 3);
    update();
    narrow.addEventListener('change', update);
    medium.addEventListener('change', update);
    return () => {
      narrow.removeEventListener('change', update);
      medium.removeEventListener('change', update);
    };
  }, []);

  return columns;
}

export function RecentGrid() {
  const recents = useStore((s) => s.recents);
  const playRecents = useStore((s) => s.playRecents);
  const toggle = useStore((s) => s.toggle);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const playing = useStore((s) => s.playing);
  const columns = useRecentColumns();
  const [durations, setDurations] = useState<Record<string, number>>({});

  const entries = recents
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => !isVideoRecent(track));
  const visible = entries.slice(0, columns * ROWS);

  // Station tails sometimes arrive without a duration. Fill the visible gaps
  // once from the provider instead of leaving a ragged blank column.
  const missingKey = visible
    .filter(({ track }) => !track.duration && !durations[track.videoId])
    .map(({ track }) => track.videoId)
    .join(',');
  useEffect(() => {
    if (!missingKey || !window.wavy.trackDurations) return;
    let cancelled = false;
    void window.wavy
      .trackDurations(missingKey.split(','))
      .then((found) => {
        if (!cancelled && found) setDurations((prev) => ({ ...prev, ...found }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [missingKey]);

  if (!entries.length) return null;

  return (
    <section className="recent-section" aria-labelledby="recent-title">
      <div className="rail-head">
        <h2 id="recent-title" className="section-title section-rule">Recent</h2>
        <span className="rail-meta">
          {entries.length > visible.length ? `Latest ${visible.length} of ${entries.length}` : `${entries.length} ${entries.length === 1 ? 'song' : 'songs'}`}
        </span>
      </div>
      <div className="recent-grid">
        {visible.map(({ track, index }) => {
          const art = trackThumb(track);
          const current = track.videoId === currentId;
          const duration = durationLabel(track.duration ?? durations[track.videoId]);
          return (
            <button
              key={`${track.videoId}-${index}`}
              type="button"
              className={`recent-tile ${current ? 'is-current' : ''}`}
              onClick={() => (current ? toggle() : playRecents(index))}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openTrackMenu(track, anchorFromEvent(e));
              }}
              title={`${track.title} — ${track.author}`}
            >
              <span className="recent-art-wrap">
                <Artwork displayWidth={160} className="recent-art" src={art} />
                <span className="recent-art-play" aria-hidden="true">
                  <Icon name={current && playing ? 'pause' : 'play'} size={16} />
                </span>
              </span>
              <span className="recent-copy">
                <span className="recent-name">{track.title || 'Untitled'}</span>
                <span className="recent-sub">{track.author || track.album || 'Song'}</span>
              </span>
              {duration && <span className="recent-duration">{duration}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
