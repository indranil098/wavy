import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { useStore, type FeedItem } from '../store';
import type { Track } from '../../../shared/types';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { Shelf } from './FeedShelf';
import { ShelfSkeleton } from './ShelfSkeleton';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Late night waves.';
  if (h < 12) return 'Good morning.';
  if (h < 18) return 'Good afternoon.';
  return 'Good evening.';
}

/**
 * Mochy-style speed dials: big tactile tiles for the tracks you are one tap
 * away from playing — recents first, then the feed's top songs.
 */
function SpeedDials() {
  const recents = useStore((s) => s.recents);
  const homeFeed = useStore((s) => s.homeFeed);
  const playFeedSong = useStore((s) => s.playFeedSong);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);

  const DIAL_LIMIT = 8;
  const candidates: FeedItem[] = [];
  const seen = new Set<string>();
  for (const t of recents.slice(0, 12)) {
    if (seen.has(t.videoId)) continue;
    seen.add(t.videoId);
    candidates.push({
      id: t.videoId,
      kind: 'song',
      title: t.title,
      subtitle: t.author,
      thumb: t.thumb,
      author: t.author,
      duration: t.duration,
      album: t.album
    });
  }
  for (const section of homeFeed) {
    for (const item of section.items) {
      if (item.kind !== 'song' || seen.has(item.id)) continue;
      seen.add(item.id);
      candidates.push(item);
    }
  }

  // One tile per record first; if eight distinct covers are not available,
  // fill the remaining slots with another song from the same record.
  const coverKey = (item: FeedItem) =>
    item.album?.trim().toLowerCase() || item.thumb || item.id;
  const dials: FeedItem[] = [];
  const seenCovers = new Set<string>();
  for (const item of candidates) {
    if (dials.length >= DIAL_LIMIT) break;
    const key = coverKey(item);
    if (seenCovers.has(key)) continue;
    seenCovers.add(key);
    dials.push(item);
  }
  if (dials.length < DIAL_LIMIT) {
    for (const item of candidates) {
      if (dials.length >= DIAL_LIMIT) break;
      if (dials.includes(item)) continue;
      dials.push(item);
    }
  }

  if (!dials.length) return null;

  return (
    <section className="dials-section">
      <h2 className="section-title section-rule">Speed dials</h2>
      <div className="dials-grid">
        {dials.map((d, i) => {
          const art = trackThumb({ videoId: d.id, thumb: d.thumb });
          const menuTrack: Track = {
            videoId: d.id,
            title: d.title,
            author: d.author || d.subtitle || '',
            thumb: d.thumb,
            duration: d.duration,
            album: d.album
          };
          return (
            <motion.button
              key={d.id}
              type="button"
              className={`dial ${d.id === currentId ? 'is-current' : ''}`}
              onClick={() => playFeedSong(d)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openTrackMenu(menuTrack, anchorFromEvent(e));
              }}
              title={d.title}
              initial={{ opacity: 0, y: 22, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: Math.min(i * 0.05, 0.35), type: 'spring', damping: 19, stiffness: 260, mass: 0.9 }}
              whileHover={{ y: -4 }}
              whileTap={{ scale: 0.98 }}
            >
              <span className="dial-art">
                <Artwork displayWidth={120} className="dial-img" src={art} />
              </span>
              <span className="dial-copy">
                <span className="dial-name">{d.title}</span>
                <span className="dial-sub">
                  {d.author || d.subtitle || (d.kind === 'album' ? 'Album' : 'Song')}
                </span>
              </span>
              <span className="dial-play" aria-hidden="true">
                <Icon name="play" size={15} />
              </span>
            </motion.button>
          );
        })}
      </div>
    </section>
  );
}

export function Home() {
  const homeFeed = useStore((s) => s.homeFeed);
  const homeState = useStore((s) => s.homeState);
  const feedHasMore = useStore((s) => s.feedHasMore);
  const feedLoadingMore = useStore((s) => s.feedLoadingMore);
  const feedMoreError = useStore((s) => s.feedMoreError);
  const loadMoreFeed = useStore((s) => s.loadMoreFeed);
  const recents = useStore((s) => s.recents);
  const auth = useStore((s) => s.auth);
  const error = useStore((s) => s.error);
  const refreshHome = useStore((s) => s.refreshHome);
  const setView = useStore((s) => s.setView);
  const goToSearch = () => setView('search');
  const sentinel = useRef<HTMLDivElement>(null);

  // Loads the next shelves while the sentinel is still 600px above the bottom;
  // after a failed page it waits for Try Again rather than retrying every scroll.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !feedHasMore || feedMoreError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !feedLoadingMore) loadMoreFeed();
      },
      { root: document.querySelector('.view'), rootMargin: '600px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [feedHasMore, feedLoadingMore, feedMoreError, loadMoreFeed, homeFeed.length]);

  return (
    <div className="page home-page">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', damping: 24, stiffness: 320 }}
      >
        <h1 className="hero-title">{greeting()}</h1>
        <p className="hero-sub">
          {auth.authed ? `Signed in${auth.account?.name ? ` as ${auth.account.name}` : ''}` : 'What are you listening to?'}
        </p>
      </motion.div>

      {error && (
        <div className="home-error" role="alert">
          <span>Something broke: {error}</span>
          <button className="ghost-btn" onClick={refreshHome}>
            Retry
          </button>
        </div>
      )}

      <SpeedDials />

      {homeState === 'loading' && <div className="hint">Loading your feed…</div>}

      {homeFeed.map((section, i) => (
        <Shelf key={`${section.title}-${i}`} section={section} />
      ))}

      <div ref={sentinel} aria-hidden="true" />
      {feedLoadingMore && <ShelfSkeleton />}
      {feedMoreError && (
        <div className="home-error" role="alert">
          <span>Couldn't load the next shelves.</span>
          <button className="ghost-btn" onClick={loadMoreFeed}>
            Try again
          </button>
        </div>
      )}

      {homeState === 'ready' && homeFeed.length === 0 && recents.length === 0 && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">▸</span>
            <p>Your YouTube Music feed lands here — quick picks, listen again and your mixes.</p>
            <button className="ghost-btn" onClick={goToSearch}>
              Search something
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
