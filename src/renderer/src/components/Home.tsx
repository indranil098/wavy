import { useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { useStore } from '../store';
import { daySeed, seededShuffle, type FeedSection } from '../../../shared/feed';
import { trackToFeedItem } from '../../../shared/daily';
import { DiscoveryHero } from './DiscoveryHero';
import { RecentGrid } from './RecentGrid';
import { MoodRail } from './MoodRail';
import { Shelf } from './FeedShelf';
import { ShelfSkeleton } from './ShelfSkeleton';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Late night waves.';
  if (h < 12) return 'Good morning.';
  if (h < 18) return 'Good afternoon.';
  return 'Good evening.';
}

/** The generic feed repeats these — Home renders its own version, once. */
const REPEATED_SHELVES = /^(listen again|your daily discover|listen together)$/i;

export function Home() {
  const homeFeed = useStore((s) => s.homeFeed);
  const homeState = useStore((s) => s.homeState);
  const feedHasMore = useStore((s) => s.feedHasMore);
  const feedLoadingMore = useStore((s) => s.feedLoadingMore);
  const feedMoreError = useStore((s) => s.feedMoreError);
  const loadMoreFeed = useStore((s) => s.loadMoreFeed);
  const recents = useStore((s) => s.recents);
  const auth = useStore((s) => s.auth);
  const hydrated = useStore((s) => s.hydrated);
  const dailyDiscovery = useStore((s) => s.dailyDiscovery);
  const dailyState = useStore((s) => s.dailyState);
  const loadDailyDiscovery = useStore((s) => s.loadDailyDiscovery);
  const loadMoods = useStore((s) => s.loadMoods);
  const error = useStore((s) => s.error);
  const refreshHome = useStore((s) => s.refreshHome);
  const setView = useStore((s) => s.setView);
  const goToSearch = () => setView('search');
  const sentinel = useRef<HTMLDivElement>(null);

  // Daily Discovery is ready before the feed when the listener has history;
  // once the account's Discover Mix arrives, the stored row upgrades in place.
  useEffect(() => {
    if (hydrated) void loadDailyDiscovery();
  }, [hydrated, homeState, auth.authed, homeFeed, loadDailyDiscovery]);

  useEffect(() => {
    if (hydrated && auth.authed) void loadMoods();
  }, [hydrated, auth.authed, loadMoods]);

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

  // Listen again is the account's own shelf, shuffled on a daily seed so it
  // feels different from Recent without reshuffling on every render.
  const listenAgain = useMemo(() => {
    const section = homeFeed.find((s) => /^listen again$/i.test(s.title.trim()));
    const fromFeed = section?.items.filter((item) => item.kind === 'song') ?? [];
    const fallback = recents.map(trackToFeedItem);
    // Never trade the account's shelf for local history: keep every song it
    // gave us, then top up a short shelf with the device's own recents.
    const base = fromFeed.length ? fromFeed : fallback;
    const shuffled = seededShuffle(base, daySeed());
    if (!fromFeed.length || fromFeed.length >= 6) return shuffled.slice(0, 20);
    const seen = new Set(shuffled.map((item) => item.id));
    const fill = seededShuffle(fallback.filter((item) => !seen.has(item.id)), daySeed() + 1);
    return [...shuffled, ...fill].slice(0, 20);
  }, [homeFeed, recents]);

  const genericShelves = homeFeed.filter((section) => !REPEATED_SHELVES.test(section.title.trim()));
  const listenAgainSection: FeedSection | null = listenAgain.length
    ? { title: 'Listen again', items: listenAgain }
    : null;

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

      <DiscoveryHero items={dailyDiscovery} loading={dailyState === 'loading'} />
      <RecentGrid />
      <MoodRail />
      {listenAgainSection && <Shelf section={listenAgainSection} />}

      {homeState === 'loading' && <div className="hint">Loading your feed…</div>}

      {genericShelves.map((section, i) => (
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

      {homeState === 'ready' && homeFeed.length === 0 && recents.length === 0 && dailyDiscovery.length === 0 && (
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
