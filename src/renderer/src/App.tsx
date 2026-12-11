import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import { useStore } from './store';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProgressiveBlur } from './components/ProgressiveBlur';
import { TopCluster } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Home } from './components/Home';
import { Search } from './components/Search';
import { Library } from './components/Library';
import { Settings } from './components/Settings';
import { Collection } from './components/Collection';
import { Player } from './components/Player';
import { PipBridge } from './components/PipBridge';
import { ShortcutSheet } from './components/ShortcutSheet';
import { UpdatePopup } from './components/UpdatePopup';
import { DiscordJoinPrompt } from './components/DiscordJoinPrompt';
import { ListenTogether } from './components/ListenTogether';
import { useRoom } from './room/engine';
import { ContextMenuHost } from './components/ContextMenu';
import { AddToPlaylist } from './components/AddToPlaylist';
import { getAudioOutput, initAudioOutput, subscribeAudioOutput } from './audio/output';

/** remembers the last audible volume across a mute, for M to restore it */
let lastAudibleVolume = 0.8;

// The blur preference lives on the root class so every surface opts out together.
export default function App() {
  const view = useStore((s) => s.view);
  const motionSpeed = useStore((s) => s.motionSpeed);
  const blurEffects = useStore((s) => s.blurEffects);
  const hasQueue = useStore((s) => s.queue.length > 0);
  const expanded = useStore((s) => s.expanded);
  const viewRef = useRef<HTMLDivElement>(null);
  const scrollCache = useRef<Record<string, number>>({});
  const prevViewRef = useRef(view);
  const [perfLite, setPerfLite] = useState(false);

  // restore the saved endpoint before the first play; ensureGraph() applies it
  // to the AudioContext as soon as playback creates one. Direct mode also
  // forces transitions off here, not only while Settings is mounted — a saved
  // Direct + crossfade pair must not survive a restart.
  useEffect(() => {
    void initAudioOutput();
    const enforce = () => {
      if (getAudioOutput().mode !== 'direct') return;
      const s = useStore.getState();

      if (s.transitionMode !== 'off') s.setTransitionMode('off');
    };
    enforce();
    return subscribeAudioOutput(enforce);
  }, []);

  // every view change starts at the top — scrolling Home then opening Search
  // used to land you mid-page with the hero above the fold
  // Restore each view's scroll position instead of resetting to the top.
  // The .view scroller is one persistent node, so capture the outgoing
  // view's offset before the incoming content paints, then apply its own.
  useLayoutEffect(() => {
    const el = viewRef.current;
    if (el) {
      scrollCache.current[prevViewRef.current] = el.scrollTop;
      el.scrollTop = scrollCache.current[view] ?? 0;
    }
    prevViewRef.current = view;
  }, [view]);

  // Pause expensive infinite animations while the window is hidden/minimized
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => root.classList.toggle('app-hidden', document.hidden);
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => {
      document.removeEventListener('visibilitychange', apply);
      root.classList.remove('app-hidden');
    };
  }, []);

  // Auto-degrade: sample real frame rate a few seconds after launch (past
  // startup jank). If the machine cannot hold ~40fps with blur on, drop the
  // priciest blend layers via .perf-lite instead of making the user hunt
  // for the Blur toggle in Settings.
  useEffect(() => {
    if (!blurEffects) {
      setPerfLite(false);
      return;
    }
    let raf = 0;
    let frames = 0;
    let start = 0;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const tick = (now: number) => {
        if (cancelled) return;
        if (!start) start = now;
        frames++;
        if (frames >= 150) {
          const fps = (frames / Math.max(1, now - start)) * 1000;
          if (fps < 40 && !document.hidden) setPerfLite(true);
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, 4000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [blurEffects]);

  // Global keyboard controls. Text fields own every key; a focused button owns
  // Space/Enter only, so shortcuts keep working after clicking a card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // a local handler already claimed this key
      const t = e.target instanceof Element ? e.target : null;
      const tag = t?.tagName ?? '';
      const typing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t instanceof HTMLElement && t.isContentEditable);
      const s = useStore.getState();

      // the room sheet is front-most while open: no playback shortcut should
      // reach the deck behind it (the sheet itself owns Escape)
      if (useRoom.getState().open) return;

      // the shortcut sheet is modal: Escape or ? closes it, nothing else leaks
      if (s.shortcutsOpen) {
        if (e.key === 'Escape' || e.key === '?') {
          e.preventDefault();
          s.setShortcutsOpen(false);
        }
        return;
      }
      if (typing) return;

      const mod = e.ctrlKey || e.metaKey;
      const isButton = tag === 'BUTTON' || !!t?.closest('[role="button"]');

      if (e.key === '?' && !mod) {
        e.preventDefault();
        s.setShortcutsOpen(true);
        return;
      }

      if (e.key === '/' || (mod && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        if (s.expanded) s.setExpanded(false);
        s.setView('search');
        // wait for the Search view to mount before focusing its input
        window.setTimeout(() => {
          const input = document.querySelector<HTMLInputElement>('.search-pill input');
          input?.focus();
          input?.select();
        }, 60);
        return;
      }

      if (e.key === 'Escape') {
        if (s.expanded) {
          s.setExpanded(false);
        } else if (s.view === 'collection') {
          s.goBack();
        }
        return;
      }

      // a focused button reacts to Space/Enter on its own; don't double-fire
      if (isButton && (e.code === 'Space' || e.key === 'Enter')) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) s.toggle();
      } else if (mod && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        if (e.key === 'ArrowRight') s.next();
        else s.prev();
      } else if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const step = e.key === 'ArrowUp' ? 0.05 : -0.05;
        s.setVolume(Math.min(1, Math.max(0, s.volume + step)));
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        // arrows scroll the view when it can scroll; only then do they seek
        const el = document.querySelector<HTMLElement>('.view');
        if (el && el.scrollHeight > el.clientHeight + 4) return;
        e.preventDefault();
        if (e.key === 'ArrowRight') {
          s.seek(Math.min(s.time + 5, s.duration || s.time + 5));
        } else {
          s.seek(Math.max(s.time - 5, 0));
        }
      } else if (!e.repeat && !mod && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        if (s.volume > 0) {
          lastAudibleVolume = s.volume;
          s.setVolume(0);
        } else {
          s.setVolume(lastAudibleVolume || 0.8);
        }
      } else if (!e.repeat && !mod && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        s.toggleLike();
      } else if (!e.repeat && !mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        s.toggleShuffle();
      } else if (!e.repeat && !mod && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        s.cycleRepeat();
      } else if (!e.repeat && !mod && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        // the queue is a sheet over the player now, not a page of its own
        window.dispatchEvent(new Event('wavy:toggle-queue'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    // Mochy motion: one spring vocabulary for the whole app — soft, gliding,
    // never stiff. The speed setting replays the same trajectory faster
    // (stiffness ×s², damping ×s), so 2× is butter at double pace.
    <MotionConfig
      transition={{
        type: 'spring',
        damping: 20 * motionSpeed,
        stiffness: Math.round(240 * motionSpeed * motionSpeed),
        mass: 0.9,
      }}
      reducedMotion="user"
    >
      {/* is-player-full: drag regions (sidebar rail, drag strip) must not pierce
          the expanded player — Electron app-regions ignore z-order, so a drag
          surface underneath eats clicks on player controls */}
      <div
        className={`app${expanded ? ' is-player-full' : ''}${blurEffects ? '' : ' no-blur'}${perfLite ? ' perf-lite' : ''}`}
      >
        <ErrorBoundary>
          <TopCluster />
          <div className="app-body">
            <Sidebar />
            <main className="view-wrap">
              <div className={`view${view === 'home' ? ' is-home' : ''}`} ref={viewRef}>
                <motion.div
                  key={view}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                >
                {view === 'home' && <Home />}
                {view === 'search' && <Search />}
                {view === 'library' && <Library />}
                {view === 'settings' && <Settings />}
                {view === 'collection' && <Collection />}
                </motion.div>
              </div>
              {/* real progressive blur — six feathered backdrop bands */}
              {hasQueue && <ProgressiveBlur edge="bottom" height={120} />}
            </main>
          </div>
          {/* single always-mounted player — two presentation states, no morph races */}
          <Player />
          <PipBridge />
          <ListenTogether />
          <ShortcutSheet />
          <UpdatePopup />
          <DiscordJoinPrompt />
          <ContextMenuHost />
          <AddToPlaylist />
        </ErrorBoundary>
      </div>
    </MotionConfig>
  );
}
