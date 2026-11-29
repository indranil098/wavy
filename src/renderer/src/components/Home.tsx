import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';
import { TopPicksShelf } from './feed/TopPicks';
import { MoodGridPage, MoodShelf, useMoodOpener } from './feed/Moods';
import { RecentsShelf } from './feed/Recents';
import { ShelfBlock, ShelfSkeleton } from './feed/Shelf';

/**
 * Home is BitChord's listen-now feed, ported: a title, the sign-in prompt,
 * Top Picks, Find your mood, Recents, then every shelf YouTube Music returned
 * for the account. The feed pages in as it is scrolled, a page at a time.
 */
export function Home() {
  const homeFeed = useStore((s) => s.homeFeed);
  const homeState = useStore((s) => s.homeState);
  const feedHasMore = useStore((s) => s.feedHasMore);
  const feedLoadingMore = useStore((s) => s.feedLoadingMore);
  const feedMoreError = useStore((s) => s.feedMoreError);
  const loadMoreFeed = useStore((s) => s.loadMoreFeed);
  const recents = useStore((s) => s.recents);
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const hydrated = useStore((s) => s.hydrated);
  const dailyDiscovery = useStore((s) => s.dailyDiscovery);
  const loadDailyDiscovery = useStore((s) => s.loadDailyDiscovery);
  const loadMoods = useStore((s) => s.loadMoods);
  const error = useStore((s) => s.error);
  const refreshHome = useStore((s) => s.refreshHome);
  const setView = useStore((s) => s.setView);
  const { openMood, pending: pendingMood, note: moodNote } = useMoodOpener();
  const [moodsOpen, setMoodsOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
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

  const connect = useCallback(async () => {
    setConnecting(true);
    try {
      const result = await window.wavy.authConnect();
      setAuth(result);
    } catch {
      /* the banner just stays; the account page reports the failure properly */
    } finally {
      setConnecting(false);
    }
  }, [setAuth]);

  const openMoods = useCallback(() => {
    setMoodsOpen(true);
    document.querySelector('.view')?.scrollTo({ top: 0 });
  }, []);

  if (moodsOpen) {
    return (
      <div className="page hf-page">
        <MoodGridPage onBack={() => setMoodsOpen(false)} openMood={openMood} pending={pendingMood} />
      </div>
    );
  }

  const shelves = homeFeed.filter((section) => section.items.length > 0);

  return (
    <div className="page hf-page">
      <h1 className="hf-title">Home</h1>

      {!auth.authed && (
        <div className="hf-signin">
          <div className="hf-signin-card">
            <h2 className="hf-signin-title">Sign in to YouTube Music</h2>
            <p className="hf-signin-sub">Your mixes, recents and library follow you across devices.</p>
            <button className="hf-signin-btn" onClick={() => void connect()} disabled={connecting}>
              <Icon name="person" size={16} />
              {connecting ? 'Opening…' : 'Sign in with Google'}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="hf-note" role="alert">
          <span>Something broke: {error}</span>
          <button className="ghost-btn" onClick={refreshHome}>
            Retry
          </button>
        </div>
      )}

      {moodNote ? <div className="hf-note">{moodNote}</div> : null}

      <TopPicksShelf onOpenMood={openMood} />
      <MoodShelf onShowAll={openMoods} openMood={openMood} pending={pendingMood} />
      <RecentsShelf />

      {homeState === 'loading' && !shelves.length ? (
        <>
          <ShelfSkeleton />
          <ShelfSkeleton />
        </>
      ) : null}

      {shelves.map((section, i) => (
        <ShelfBlock key={`${section.title}-${i}`} section={section} />
      ))}

      <div ref={sentinel} className="hf-sentinel" aria-hidden="true" />
      {feedLoadingMore && <ShelfSkeleton />}
      {feedMoreError && (
        <div className="hf-note" role="alert">
          <span>Couldn't load the next shelves.</span>
          <button className="ghost-btn" onClick={loadMoreFeed}>
            Try again
          </button>
        </div>
      )}

      {homeState === 'ready' && homeFeed.length === 0 && recents.length === 0 && dailyDiscovery.length === 0 && (
        <div className="hf-empty">
          <p>Your YouTube Music feed lands here — quick picks, listen again and your mixes.</p>
          <button className="ghost-btn" onClick={() => setView('search')}>
            Search something
          </button>
        </div>
      )}
    </div>
  );
}
