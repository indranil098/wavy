import type { CSSProperties } from 'react';
import { motion, type Variants } from 'framer-motion';
import { prefetchCollection, useStore, type CollectionState } from '../store';
import type { FeedItem } from '../../../shared/feed';
import type { Track } from '../../../shared/types';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { Shelf } from './FeedShelf';
import { TrackMenu } from './TrackMenu';
import {
  anchorFromEvent,
  anchorFromRect,
  openCollectionMenu,
  openTrackMenu,
  type CollectionMenuTarget
} from './ContextMenu';

function fmtTime(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '';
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

function menuTargetOf(collection: CollectionState): CollectionMenuTarget {
  const art = collection.thumb ?? collection.tracks[0]?.thumb;
  return {
    id: collection.id,
    kind: collection.kind,
    title: collection.title,
    // an artist's description is a whole bio — the menu header only wants the
    // listener count, not paragraphs in a 320px card
    subtitle:
      collection.kind === 'artist'
        ? (collection.audience ?? collection.subtitle ?? eyebrowOf(collection.kind))
        : (collection.subtitle ?? collection.description ?? eyebrowOf(collection.kind)),
    thumb: art,
    artistId: collection.kind === 'artist' ? undefined : collection.tracks[0]?.authorId,
    artistName: collection.kind === 'artist' ? undefined : collection.tracks[0]?.author
  };
}

/** Head-in stagger: each child rises a beat after the one above it. */
const headStagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055, delayChildren: 0.04 } }
};

const riseIn: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', damping: 24, stiffness: 220, mass: 0.9 } }
};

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
  const imported = useStore((s) => s.importedPlaylists.find((p) => p.id === s.collection?.id));
  const job = useStore((s) => s.downloadJobs[s.collection?.id ?? '']);
  const downloadImported = useStore((s) => s.downloadImported);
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
          {track.authorId && track.author ? (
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
          ) : track.author ? (
            <span>{track.author}</span>
          ) : null}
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

      {imported &&
        (imported.downloads[track.videoId] ? (
          <span className="track-download-state is-done" title="Audio downloaded — plays offline">
            <Icon name="check" size={15} />
          </span>
        ) : job?.state === 'downloading' && job.videoId === track.videoId ? (
          <span className="track-download-state" title="Downloading audio…">
            {job.percent != null ? `${job.percent}%` : '…'}
          </span>
        ) : (
          <button
            type="button"
            className="track-download-btn"
            title="Download audio for offline listening"
            aria-label={`Download ${track.title} for offline listening`}
            onClick={(e) => {
              e.stopPropagation();
              void downloadImported(imported.id, [track.videoId]);
            }}
          >
            <Icon name="download" size={15} />
          </button>
        ))}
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

function BackPill({ onClick }: { onClick: () => void }) {
  return (
    <button className="back-pill" onClick={onClick} title="Back" aria-label="Back">
      <Icon name="chevronDown" size={14} />
      <span>Back</span>
    </button>
  );
}

/**
 * Full-bleed blurred wash behind a hero, fading into the page. This is the
 * only place the app lets art bleed to the window edge — the page itself is
 * flat, so the colour comes from the record, never from a gradient token.
 */
function HeroBackdrop({ art }: { art?: string }) {
  return (
    <div className={`hero-band ${art ? 'has-art' : ''}`} aria-hidden="true">
      {art && <span className="hero-band-art" style={{ backgroundImage: `url("${art}")` }} />}
      <span className="hero-band-scrim" />
    </div>
  );
}

function HeroActions({ collection, menuTarget }: { collection: CollectionState; menuTarget: CollectionMenuTarget }) {
  const playCollection = useStore((s) => s.playCollection);
  const disabled = !collection.tracks.length;
  return (
    <div className="hero-actions">
      <motion.button
        type="button"
        className="hero-play"
        onClick={() => playCollection(false)}
        disabled={disabled}
        whileHover={{ scale: 1.025 }}
        whileTap={{ scale: 0.965 }}
        transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      >
        <Icon name="play" size={16} />
        <span>Play</span>
      </motion.button>
      <motion.button
        type="button"
        className="hero-round"
        onClick={() => playCollection(true)}
        disabled={disabled}
        title="Shuffle"
        aria-label="Shuffle"
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 420, damping: 22 }}
      >
        <Icon name="shuffle" size={18} />
      </motion.button>
      <motion.button
        type="button"
        className="hero-round"
        onClick={(e) => openCollectionMenu(menuTarget, anchorFromRect(e.currentTarget.getBoundingClientRect()))}
        title="More options"
        aria-label="More options"
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 420, damping: 22 }}
      >
        <Icon name="more" size={18} />
      </motion.button>
    </div>
  );
}

function TopSong({ track, index }: { track: Track; index: number }) {
  const collection = useStore((s) => s.collection);
  const play = useStore((s) => s.play);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const active = useStore((s) => s.playing);
  const isCurrent = currentId === track.videoId;

  return (
    <button
      type="button"
      className={`top-song ${isCurrent ? 'is-current' : ''}`}
      style={{ '--row': index } as CSSProperties}
      onClick={() => {
        if (collection) play(collection.tracks, index, collection.title);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openTrackMenu(track, anchorFromEvent(e));
      }}
      aria-label={`Play ${track.title}`}
    >
      <span className="top-song-rank">
        {isCurrent ? active ? <span className="eq" aria-hidden="true" /> : '❚❚' : index + 1}
      </span>
      <Artwork displayWidth={88} className="top-song-art" src={trackThumb(track)} />
      <span className="top-song-copy">
        <span className={`top-song-title ${isCurrent ? 'accent' : ''}`}>{track.title}</span>
        <span className="top-song-artist">{track.author}</span>
      </span>
      {track.duration ? <span className="top-song-duration">{fmtTime(track.duration)}</span> : <span className="top-song-duration" />}
      <span className="top-song-play" aria-hidden="true">
        <Icon name="play" size={13} />
      </span>
    </button>
  );
}

/** First album/single row on the page — what the artist shipped last. */
function latestRelease(collection: CollectionState): FeedItem | null {
  const prefer = [/^albums?\b/i, /^singles?\b/i, /^eps?\b/i, /^latest\b/i];
  for (const pattern of prefer) {
    const section = collection.sections.find((s) => pattern.test(s.title.trim()));
    const item = section?.items.find((i) => i.kind === 'album');
    if (item) return item;
  }
  for (const section of collection.sections) {
    const item = section.items.find((i) => i.kind === 'album');
    if (item) return item;
  }
  return null;
}

function LatestRelease({ item }: { item: FeedItem }) {
  const openCollection = useStore((s) => s.openCollection);
  return (
    <motion.button
      type="button"
      className="latest-card"
      onPointerEnter={() => prefetchCollection(item.id)}
      onFocus={() => prefetchCollection(item.id)}
      onClick={() =>
        openCollection({
          id: item.id,
          kind: 'album',
          title: item.title,
          subtitle: item.author || 'Album',
          thumb: item.thumb
        })
      }
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 380, damping: 26 }}
    >
      <Artwork displayWidth={220} className="latest-art" src={item.thumb ?? ''} />
      <span className="latest-copy">
        <span className="latest-kind">{item.kind === 'album' ? 'Album' : 'Release'}</span>
        <span className="latest-title">{item.title}</span>
        <span className="latest-sub">{item.subtitle || item.author}</span>
      </span>
      <span className="latest-arrow">
        <Icon name="arrowRight" size={16} />
      </span>
    </motion.button>
  );
}

function CollectionSongs({ collection, title }: { collection: CollectionState; title: string }) {
  if (!collection.tracks.length) return null;
  return (
    <section className="collection-songs hero-songs" id="collection-all-songs">
      <h2 className="section-title section-rule">{title}</h2>
      <div className="results">
        {collection.tracks.map((track, i) => (
          <CollectionRow key={`${track.videoId}-${i}`} track={track} index={i} />
        ))}
      </div>
    </section>
  );
}

function ShelfList({ collection }: { collection: CollectionState }) {
  return (
    <div className="hero-shelves">
      {collection.sections.map((section, i) => (
        <Shelf key={`${section.title}-${i}`} section={section} />
      ))}
    </div>
  );
}

function ArtistPage({ collection }: { collection: CollectionState }) {
  const goBack = useStore((s) => s.goBack);
  const menuTarget = menuTargetOf(collection);
  const art = collection.thumb ?? collection.tracks[0]?.thumb;
  const heroArt = collection.banner ?? art;
  const latest = latestRelease(collection);
  const total = collection.tracks.reduce((s, t) => s + (t.duration ?? 0), 0);
  const meta = [
    collection.loading ? 'loading songs…' : `${collection.tracks.length} ${collection.tracks.length === 1 ? 'song' : 'songs'}`,
    collection.audience,
    !collection.loading && total > 0 ? fmtTotal(total) : null
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="page collection-page hero-page is-artist">
      <HeroBackdrop art={heroArt} />
      <div className="hero-inner">
        <BackPill onClick={goBack} />

        <motion.header className="hero-head" variants={headStagger} initial="hidden" animate="show">
          <motion.div className="hero-avatar-wrap" variants={riseIn}>
            <Artwork displayWidth={340} className="hero-avatar" src={trackThumb({ videoId: '', thumb: art })} eager />
          </motion.div>
          <motion.h1 className="hero-title" variants={riseIn}>
            {collection.title}
          </motion.h1>
          <motion.p className="hero-meta" variants={riseIn}>
            {meta}
          </motion.p>
          <motion.div variants={riseIn}>
            <HeroActions collection={collection} menuTarget={menuTarget} />
          </motion.div>
          {collection.description && (
            <motion.p className="hero-bio" variants={riseIn}>
              {collection.description}
            </motion.p>
          )}
        </motion.header>

        <div className="artist-grid">
          <motion.section
            className="artist-latest"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, type: 'spring', damping: 26, stiffness: 200 }}
          >
            <h2 className="hero-section-title">Latest release</h2>
            {latest ? (
              <LatestRelease item={latest} />
            ) : collection.loading ? null : (
              <p className="hero-empty">No releases yet.</p>
            )}
          </motion.section>

          <motion.section
            className="artist-top"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.26, type: 'spring', damping: 26, stiffness: 200 }}
          >
            <div className="hero-section-head">
              <h2 className="hero-section-title">Top songs</h2>
              {collection.tracks.length > 8 && (
                <button
                  type="button"
                  className="hero-link"
                  onClick={() => document.getElementById('collection-all-songs')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  See all
                  <Icon name="chevronDown" size={13} />
                </button>
              )}
            </div>
            <div className="top-songs">
              {collection.tracks.slice(0, 8).map((track, i) => (
                <TopSong key={`${track.videoId}-${i}`} track={track} index={i} />
              ))}
              {!collection.tracks.length && !collection.loading && <p className="hero-empty">No songs yet.</p>}
            </div>
          </motion.section>
        </div>

        {collection.error && (
          <div className="home-error" role="alert">
            <span>Something broke: {collection.error}</span>
            <button className="ghost-btn" onClick={() => useStore.getState().refreshCollection()}>
              Try again
            </button>
            <button className="ghost-btn" onClick={goBack}>
              Go back
            </button>
          </div>
        )}

        {collection.loading && !collection.tracks.length && <SkeletonRows />}

        <CollectionSongs collection={collection} title="All songs" />
        <ShelfList collection={collection} />

        {!collection.loading && !collection.error && !collection.tracks.length && (
          <div className="home-hints">
            <div className="hint-card">
              <span className="hint-kbd">∅</span>
              <p>This artist has no playable tracks right now.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AlbumPage({ collection }: { collection: CollectionState }) {
  const goBack = useStore((s) => s.goBack);
  const openCollection = useStore((s) => s.openCollection);
  const menuTarget = menuTargetOf(collection);
  const art = collection.thumb ?? collection.tracks[0]?.thumb;
  const total = collection.tracks.reduce((s, t) => s + (t.duration ?? 0), 0);
  const first = collection.tracks.find((t) => t.authorId && t.author);
  const meta = [
    collection.loading ? 'loading tracks…' : `${collection.tracks.length} ${collection.tracks.length === 1 ? 'track' : 'tracks'}`,
    !collection.loading && total > 0 ? fmtTotal(total) : null
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="page collection-page hero-page is-album">
      <HeroBackdrop art={art} />
      <div className="hero-inner is-narrow">
        <BackPill onClick={goBack} />

        <motion.header className="hero-head is-album" variants={headStagger} initial="hidden" animate="show">
          <motion.div className="hero-cover-wrap" variants={riseIn}>
            <Artwork displayWidth={480} className="hero-cover" src={trackThumb({ videoId: collection.id, thumb: art })} eager />
          </motion.div>
          <motion.span className="hero-eyebrow" variants={riseIn}>
            Album
          </motion.span>
          <motion.h1 className="hero-title is-album" variants={riseIn}>
            {collection.title}
          </motion.h1>
          <motion.p className="hero-meta" variants={riseIn}>
            {first ? (
              <>
                <button
                  type="button"
                  className="hero-artist-link"
                  onClick={() => openCollection({ id: first.authorId!, kind: 'artist', title: first.author, subtitle: 'Artist' })}
                >
                  {first.author}
                </button>
                <span className="hero-dot"> · </span>
              </>
            ) : null}
            {meta}
          </motion.p>
          <motion.div variants={riseIn}>
            <HeroActions collection={collection} menuTarget={menuTarget} />
          </motion.div>
        </motion.header>

        {collection.error && (
          <div className="home-error" role="alert">
            <span>Something broke: {collection.error}</span>
            <button className="ghost-btn" onClick={() => useStore.getState().refreshCollection()}>
              Try again
            </button>
            <button className="ghost-btn" onClick={goBack}>
              Go back
            </button>
          </div>
        )}

        {collection.loading && !collection.tracks.length && <SkeletonRows />}

        <CollectionSongs collection={collection} title="Tracks" />
        <ShelfList collection={collection} />

        {!collection.loading && !collection.error && !collection.tracks.length && (
          <div className="home-hints">
            <div className="hint-card">
              <span className="hint-kbd">∅</span>
              <p>This album has no playable tracks right now.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Phase-2 controls on an imported playlist: save its audio for offline, watch it happen, remove it. */
function ImportedActions({
  playlistId,
  total,
  downloadedCount,
  note,
  onDownload,
  onCancel,
  onOpenFolder,
  onRemove
}: {
  playlistId: string;
  title: string;
  total: number;
  downloadedCount: number;
  note?: string;
  onDownload: () => void;
  onCancel: () => void;
  onOpenFolder: () => void;
  onRemove: () => void;
}) {
  const job = useStore((s) => s.downloadJobs[playlistId]);
  const active = job?.state === 'downloading';
  const allDownloaded = total > 0 && downloadedCount >= total;
  const overall =
    active && job && job.totalCount
      ? Math.min(100, Math.round((((job.doneCount ?? 0) + (job.percent ?? 0) / 100) / job.totalCount) * 100))
      : undefined;
  return (
    <div className="imported-actions">
      <div className="imported-actions-row">
        <button type="button" className="ghost-btn" onClick={onDownload} disabled={active || allDownloaded}>
          <Icon name="download" size={14} />
          <span>{allDownloaded ? 'Audio downloaded' : active ? 'Downloading…' : 'Download audio'}</span>
        </button>
        {active && (
          <button type="button" className="ghost-btn" onClick={onCancel}>
            <span>Cancel</span>
          </button>
        )}
        {downloadedCount > 0 && (
          <button type="button" className="ghost-btn" onClick={onOpenFolder}>
            <Icon name="folder" size={14} />
            <span>Open folder</span>
          </button>
        )}
        <button type="button" className="ghost-btn imported-remove" onClick={onRemove} disabled={active}>
          <Icon name="trash" size={14} />
          <span>Remove import</span>
        </button>
      </div>
      <p className="imported-note">
        {downloadedCount} of {total} {total === 1 ? 'song' : 'songs'} saved on this device — downloaded songs play
        offline automatically.{note ? ` ${note}` : ''}
      </p>
      {active && (
        <div className="import-progress" role="status" aria-label="Download progress">
          <span style={{ width: `${overall ?? 0}%` }} />
        </div>
      )}
      {active && job?.currentTitle && <p className="imported-note">Saving: {job.currentTitle}</p>}
    </div>
  );
}

function PlaylistPage({ collection }: { collection: CollectionState }) {
  const playCollection = useStore((s) => s.playCollection);
  const startRadio = useStore((s) => s.startRadio);
  const goBack = useStore((s) => s.goBack);
  const refreshCollection = useStore((s) => s.refreshCollection);
  const imported = useStore((s) => s.importedPlaylists.find((p) => p.id === collection.id));
  const downloadImported = useStore((s) => s.downloadImported);
  const cancelImportedDownload = useStore((s) => s.cancelImportedDownload);
  const openImportedFolder = useStore((s) => s.openImportedFolder);
  const removeImported = useStore((s) => s.removeImported);
  const { tracks } = collection;
  const total = tracks.reduce((s, t) => s + (t.duration ?? 0), 0);
  const art = collection.thumb ?? tracks[0]?.thumb;
  const menuTarget = menuTargetOf(collection);

  return (
    <div className="page collection-page">
      <button className="ghost-btn back-btn" onClick={goBack} title="Back">
        <Icon name="chevronDown" size={14} />
        <span>Back</span>
      </button>

      <motion.header
        className="collection-head"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', damping: 22, stiffness: 260, mass: 0.9 }}
        onContextMenu={(e) => {
          e.preventDefault();
          openCollectionMenu(menuTarget, anchorFromEvent(e));
        }}
      >
        <Artwork
          displayWidth={224}
          className="collection-art"
          src={trackThumb({ videoId: collection.id, thumb: art })}
        />
        <div className="collection-meta">
          <span className="collection-eyebrow">{eyebrowOf(collection.kind)}</span>
          <h1 className="collection-title">{collection.title}</h1>
          {(collection.description || collection.subtitle) && (
            <p className="collection-sub">{collection.description || collection.subtitle}</p>
          )}
          <p className="collection-stats">
            {collection.loading
              ? 'loading tracks…'
              : [`${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`, total > 0 ? fmtTotal(total) : null]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
          <div className="collection-actions">
            <button className="btn-primary" onClick={() => playCollection(false)} disabled={!tracks.length}>
              <Icon name="play" size={14} />
              <span>Play</span>
            </button>
            <button className="ghost-btn" onClick={() => playCollection(true)} disabled={!tracks.length}>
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
          {imported && (
            <ImportedActions
              playlistId={imported.id}
              title={imported.title}
              total={imported.tracks.length}
              downloadedCount={imported.tracks.filter((t) => imported.downloads[t.videoId]).length}
              note={imported.note}
              onDownload={() => void downloadImported(imported.id)}
              onCancel={() => void cancelImportedDownload(imported.id)}
              onOpenFolder={() => void openImportedFolder(imported.id)}
              onRemove={async () => {
                if (!window.confirm(`Remove “${imported.title}” and its downloaded audio files from Wavy?`)) return;
                await removeImported(imported.id);
                goBack();
              }}
            />
          )}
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
            <p>This playlist has no playable tracks right now.</p>
          </div>
        </div>
      )}

      <CollectionSongs collection={collection} title="Tracks" />
      <ShelfList collection={collection} />
    </div>
  );
}

export function Collection() {
  const collection = useStore((s) => s.collection);
  if (!collection) return null;
  if (collection.kind === 'artist') return <ArtistPage collection={collection} />;
  if (collection.kind === 'album') return <AlbumPage collection={collection} />;
  return <PlaylistPage collection={collection} />;
}
