import { motion } from 'framer-motion';
import { useStore, type CollectionState } from '../store';
import type { Track } from '../../../shared/types';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { Shelf } from './FeedShelf';
import { TrackMenu } from './TrackMenu';
import { anchorFromEvent, anchorFromRect, openCollectionMenu, openTrackMenu } from './ContextMenu';

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtTotal(sec: number): string {
  if (!sec) return '–';
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
}

function eyebrowOf(kind: CollectionState['kind']): string {
  return kind === 'album' ? 'Album' : kind === 'artist' ? 'Artist' : 'Playlist';
}

/**
 * One row of a collection. The row itself plays the whole list from this
 * track (BitChord's ListContext), while the artist and album names are their
 * own links — exactly the way the web app keeps every page connected.
 */
function CollectionRow({ track, index }: { track: Track; index: number }) {
  const collection = useStore((s) => s.collection);
  const play = useStore((s) => s.play);
  const openCollection = useStore((s) => s.openCollection);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const active = useStore((s) => s.playing);
  const quality = useStore((s) => s.quality);
  const isCurrent = currentId === track.videoId;
  const albumLinkable = !!track.albumId && !!track.album && track.album !== collection?.title;

  const playThis = () => {
    if (collection) play(collection.tracks, index, collection.title);
  };

  return (
    <div
      className={`track-row collection-row ${isCurrent ? 'current' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Play ${track.title}`}
      onClick={playThis}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openTrackMenu(track, anchorFromEvent(e));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          playThis();
        }
      }}
    >
      <span className={`collection-index ${isCurrent ? 'is-live' : ''}`}>
        {isCurrent ? (active ? <span className="eq" aria-hidden="true" /> : '❚❚') : index + 1}
      </span>
      <Artwork displayWidth={46} className="track-thumb" src={trackThumb(track)} />

      <div className="track-meta">
        <span className={`track-title ${isCurrent ? 'accent' : ''}`}>{track.title}</span>
        <span className="track-sub">
          {track.authorId ? (
            <button
              type="button"
              className="row-link"
              title={`Open ${track.author}`}
              onClick={(e) => {
                e.stopPropagation();
                openCollection({
                  id: track.authorId!,
                  kind: 'artist',
                  title: track.author,
                  subtitle: 'Artist'
                });
              }}
            >
              {track.author}
            </button>
          ) : (
            <span>{track.author}</span>
          )}
          {albumLinkable && (
            <>
              <span className="row-dot">·</span>
              <button
                type="button"
                className="row-link"
                title={`Open ${track.album}`}
                onClick={(e) => {
                  e.stopPropagation();
                  openCollection({
                    id: track.albumId!,
                    kind: 'album',
                    title: track.album!,
                    subtitle: 'Album'
                  });
                }}
              >
                {track.album}
              </button>
            </>
          )}
        </span>
      </div>

      {isCurrent && quality && (
        <span className={`chip ${quality.kind === 'lossless' ? 'chip-lossless' : ''}`}>
          {quality.codec} · {quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}
        </span>
      )}

      {track.duration ? <span className="track-duration">{fmtTime(track.duration)}</span> : null}
      <TrackMenu track={track} label={`More options for ${track.title}`} />
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="collection-skeleton" aria-busy="true">
      {Array.from({ length: 6 }, (_, i) => (
        <div className="collection-skeleton-row" key={i}>
          <div className="skeleton-art skeleton-art-sm" />
          <div className="collection-skeleton-text">
            <div className="skeleton-line" style={{ width: `${45 + ((i * 13) % 35)}%` }} />
            <div className="skeleton-line" style={{ width: `${22 + ((i * 7) % 18)}%`, height: 9 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Collection() {
  const collection = useStore((s) => s.collection);
  const playCollection = useStore((s) => s.playCollection);
  const startRadio = useStore((s) => s.startRadio);
  const goBack = useStore((s) => s.goBack);
  const refreshCollection = useStore((s) => s.refreshCollection);

  if (!collection) return null;
  const { kind, tracks } = collection;
  const total = tracks.reduce((s, t) => s + (t.duration ?? 0), 0);
  // Artists lead with their own banner. The first track's cover is only a
  // fallback for old cached pages that have no header art yet.
  const art = kind === 'artist' ? (collection.thumb ?? tracks[0]?.thumb) : (collection.thumb ?? tracks[0]?.thumb);
  const heroArt = kind === 'artist' ? (collection.banner ?? art) : art;
  const menuTarget = {
    id: collection.id,
    kind,
    title: collection.title,
    subtitle: collection.subtitle ?? collection.description ?? eyebrowOf(kind),
    thumb: art,
    artistId: kind === 'artist' ? undefined : tracks[0]?.authorId,
    artistName: kind === 'artist' ? undefined : tracks[0]?.author
  };

  return (
    <div className="page collection-page">
      <button className="ghost-btn back-btn" onClick={goBack} title="Back">
        <Icon name="chevronDown" size={14} />
        <span>Back</span>
      </button>

      <motion.header
        className={`collection-head ${kind === 'artist' ? 'is-artist' : ''}`}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', damping: 22, stiffness: 260, mass: 0.9 }}
        onContextMenu={(e) => {
          e.preventDefault();
          openCollectionMenu(menuTarget, anchorFromEvent(e));
        }}
      >
        {kind === 'artist' && art && (
          <>
            <span
              className="artist-hero-bg"
              style={{ backgroundImage: `url("${heroArt}")` }}
              aria-hidden="true"
            />
            <span className="artist-hero-shade" aria-hidden="true" />
          </>
        )}
        <Artwork
          displayWidth={224}
          className={`collection-art ${kind === 'artist' ? 'is-circle' : ''}`}
          src={trackThumb({ videoId: kind === 'artist' ? '' : collection.id, thumb: art })}
        />
        <div className="collection-meta">
          <span className="collection-eyebrow">{eyebrowOf(kind)}</span>
          <h1 className="collection-title">{collection.title}</h1>
          {(collection.description || collection.subtitle) && (
            <p className="collection-sub">{collection.description || collection.subtitle}</p>
          )}
          <p className="collection-stats">
            {collection.loading
              ? 'loading tracks…'
              : [
                  `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`,
                  // artists often have no track durations; don't print a dash
                  kind === 'artist' && collection.audience
                    ? collection.audience
                    : total > 0
                      ? fmtTotal(total)
                      : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
          <div className="collection-actions">
            <button
              className="btn-primary"
              onClick={() => playCollection(false)}
              disabled={!tracks.length}
            >
              <Icon name="play" size={14} />
              <span>Play</span>
            </button>
            <button
              className="ghost-btn"
              onClick={() => playCollection(true)}
              disabled={!tracks.length}
            >
              <Icon name="shuffle" size={14} />
              <span>Shuffle</span>
            </button>
            {tracks[0] && (
              <button
                className="ghost-btn"
                onClick={() => startRadio(tracks[0])}
                disabled={!tracks.length}
                title="Seeds a radio station on the first track and keeps queueing after it"
              >
                <Icon name="radio" size={13} />
                <span>Start radio</span>
              </button>
            )}
            <button
              type="button"
              className="ghost-btn collection-more"
              aria-label="More options"
              title="More options"
              onClick={(e) => {
                e.stopPropagation();
                openCollectionMenu(menuTarget, anchorFromRect(e.currentTarget.getBoundingClientRect()));
              }}
            >
              <Icon name="more" size={16} />
            </button>
          </div>
        </div>
      </motion.header>

      {collection.error && (
        <div className="home-error" role="alert">
          <span>Something broke: {collection.error}</span>
          <button className="ghost-btn" onClick={refreshCollection}>
            Try again
          </button>
          <button className="ghost-btn" onClick={goBack}>
            Go back
          </button>
        </div>
      )}

      {collection.loading && !tracks.length && <SkeletonRows />}

      {!collection.loading && !collection.error && !tracks.length && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">∅</span>
            <p>This {eyebrowOf(kind).toLowerCase()} has no playable tracks right now.</p>
          </div>
        </div>
      )}

      {tracks.length > 0 && (
        <section className="collection-songs">
          <h2 className="section-title section-rule">
            {kind === 'artist' ? 'All songs' : 'Tracks'}
          </h2>
          <div className="results">
            {tracks.map((track, i) => (
              <CollectionRow key={`${track.videoId}-${i}`} track={track} index={i} />
            ))}
          </div>
        </section>
      )}

      {collection.sections.map((section, i) => (
        <Shelf key={`${section.title}-${i}`} section={section} />
      ))}
    </div>
  );
}
