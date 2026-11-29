import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../../store';
import type { Track } from '../../../../shared/types';
import { trackThumb } from '../../../../shared/thumbs';
import { Artwork } from '../Artwork';
import { Icon } from '../Icons';
import { SectionHead, PlayingBars, useNowPlaying } from './Shelf';
import { anchorFromRect, openTrackMenu } from '../ContextMenu';

/** Four rows stay constant per column, as BitChord's Recents shelf does. */
const ROWS = 4;
const VIEW_KEY = 'wavy.feed.recentsView';

/**
 * YouTube titles expose video cuts that arrived through search or a share
 * link; the history keeps those out, as RecentGrid already did.
 */
const VIDEO_TITLE =
  /\b(?:official\s*(?:music\s*)?video|official\s*visuali[sz]er|visuali[sz]er|lyric\s*video|music\s*video|video\s*(?:version|edit))\b/i;

function isVideo(track: Track): boolean {
  return track.isVideo === true || VIDEO_TITLE.test(track.title ?? '');
}

function storedView(): 'list' | 'grid' {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

function MoreButton({ track, onOpen }: { track: Track; onOpen: (anchor: DOMRect) => void }) {
  return (
    <button
      className="hf-recent-more"
      aria-label={`More for ${track.title}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.currentTarget.getBoundingClientRect());
      }}
    >
      <Icon name="more" size={18} />
    </button>
  );
}

function RecentRow({ track, index }: { track: Track; index: number }) {
  const playRecents = useStore((s) => s.playRecents);
  const { isCurrent, playing } = useNowPlaying(track.videoId);
  return (
    <div className={`hf-recent-row ${isCurrent ? 'is-current' : ''}`}>
      <button
        className="hf-recent-open"
        onClick={() => playRecents(index)}
        onContextMenu={(e) => {
          e.preventDefault();
          openTrackMenu(track, anchorFromRect(e.currentTarget.getBoundingClientRect()));
        }}
      >
        <span className="hf-recent-art">
          <Artwork src={trackThumb(track)} displayWidth={48} />
          {isCurrent ? <PlayingBars playing={playing} /> : null}
        </span>
        <span className="hf-recent-copy">
          <span className="hf-recent-title">{track.title}</span>
          <span className="hf-recent-sub">{track.author}</span>
        </span>
      </button>
      <MoreButton track={track} onOpen={(rect) => openTrackMenu(track, anchorFromRect(rect))} />
    </div>
  );
}

function RecentCard({ track, index }: { track: Track; index: number }) {
  const playRecents = useStore((s) => s.playRecents);
  const { isCurrent, playing } = useNowPlaying(track.videoId);
  return (
    <button
      className="hf-recent-card"
      onClick={() => playRecents(index)}
      onContextMenu={(e) => {
        e.preventDefault();
        openTrackMenu(track, anchorFromRect(e.currentTarget.getBoundingClientRect()));
      }}
      title={track.title}
    >
      <span className="hf-recent-card-art">
        <Artwork src={trackThumb(track)} displayWidth={320} />
        {isCurrent ? <PlayingBars playing={playing} /> : null}
        <span className="hf-recent-card-cap">
          <span className="hf-recent-title">{track.title}</span>
          <span className="hf-recent-sub">{track.author}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * "Recents": the last tracks, four to a column paging sideways — or the same
 * list as big hero cards, which is what the header's toggle flips to.
 */
export function RecentsShelf() {
  const recents = useStore((s) => s.recents);
  const [view, setView] = useState<'list' | 'grid'>(storedView);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* a locked-down profile just forgets the preference */
    }
  }, [view]);

  const toggle = useCallback(() => setView((v) => (v === 'list' ? 'grid' : 'list')), []);

  if (!recents.length) return null;

  const indexed = recents.map((track, index) => ({ track, index })).filter(({ track }) => !isVideo(track));
  if (!indexed.length) return null;

  const columns: Array<typeof indexed> = [];
  for (let i = 0; i < indexed.length; i += ROWS) columns.push(indexed.slice(i, i + ROWS));

  return (
    <section className="hf-block">
      <SectionHead
        title="Recents"
        action={
          <button
            className="hf-toggle"
            onClick={toggle}
            aria-label={view === 'list' ? 'Show recents as cards' : 'Show recents as a list'}
            title={view === 'list' ? 'Cards' : 'List'}
          >
            <Icon name={view === 'list' ? 'grid' : 'list'} size={18} />
          </button>
        }
      />
      {view === 'list' ? (
        <div className="hf-recents-row">
          {columns.map((column, i) => (
            <div className="hf-recent-col" key={i}>
              {column.map(({ track, index }) => (
                <RecentRow key={`${track.videoId}-${index}`} track={track} index={index} />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="hf-recents-grid">
          {indexed.map(({ track, index }) => (
            <RecentCard key={`${track.videoId}-${index}`} track={track} index={index} />
          ))}
        </div>
      )}
    </section>
  );
}