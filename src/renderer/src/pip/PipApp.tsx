import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  Heart,
  Loader2,
  Maximize2,
  Mic2,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react';
import type { PipSnapshot } from '../../../shared/pip';
import { SmartArt, SliderCore, fmtTime, SPRING } from '../components/playerKit';
import type { PipBridge } from './bridge';

/** The same 0.25s grace the full rail uses, so both surfaces agree on the line. */
function activeIndex(lyrics: PipSnapshot['lyrics'], time: number): number {
  let found = -1;
  for (let i = 0; i < lyrics.length; i++) {
    if (lyrics[i].time <= time + 0.25) found = i;
    else break;
  }
  return found;
}

function wordProgress(start: number, end: number, time: number): string {
  const p = Math.min(1, Math.max(0, (time * 1000 - start) / Math.max(1, end - start)));
  return (p * 100).toFixed(1) + '%';
}

/**
 * One line in focus and one coming next — the mini player's behaviour, given
 * more room. The words fill from the clock the card extrapolates locally, so
 * the sweep stays smooth even though the audio lives in the other window.
 */
function PipLyrics({
  snapshot,
  time,
  onSeek
}: {
  snapshot: PipSnapshot;
  time: number;
  onSeek: (seconds: number) => void;
}) {
  const { lyrics, lyricsState } = snapshot;
  const synced = lyricsState === 'ready' && lyrics.length > 0 && lyrics[0].time >= 0;
  const index = useMemo(() => (synced ? activeIndex(lyrics, time) : -1), [lyrics, synced, time]);

  if (lyricsState === 'loading' || lyricsState === 'idle') {
    return (
      <div className='pip-lyrics-note'>
        <Loader2 size={13} className='pip-spin' />
        <span>Looking for lyrics…</span>
      </div>
    );
  }

  if (!lyrics.length) {
    return <div className='pip-lyrics-note'>No lyrics found for this track</div>;
  }

  if (!synced) {
    return (
      <div className='pip-lyrics-static'>
        <p>{lyrics[0]?.text}</p>
        {lyrics[1] && <p>{lyrics[1].text}</p>}
        <span>Un-timed lyrics</span>
      </div>
    );
  }

  // Between lines the next one comes forward, dim. It never sits empty while
  // an instrumental plays, and the line the listener is waiting for is ready.
  const leadIndex = index >= 0 ? index : 0;
  const lead = lyrics[leadIndex];
  const next = lyrics[leadIndex + 1];
  const live = index >= 0;
  const words = live && lead?.words?.length ? lead.words : null;

  return (
    <div className='pip-lyrics'>
      <motion.div
        key={leadIndex}
        className='pip-lyrics-swap'
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: 'easeOut' }}
      >
        {live ? (
          <button
            type='button'
            className='pip-lyric-lead is-live'
            onClick={() => onSeek(Math.max(0, lead.time - 0.15))}
            title='Jump to this line'
          >
            {words
              ? words.map((word, i) => (
                  <span
                    key={i}
                    className='kw'
                    style={{ '--p': wordProgress(word.start, word.end, time) } as CSSProperties}
                  >
                    {word.text}
                  </span>
                ))
              : lead.text}
          </button>
) : (
          <div className='pip-lyric-lead is-upcoming'>{lead.text}</div>
        )}
        {next ? (
          <div className='pip-lyric-next'>{next.text}</div>
) : (
          <div className='pip-lyric-next is-end'>That’s the last line</div>
        )}
      </motion.div>
    </div>
  );
}

/**
 * The compact island's centrepiece: just the line being sung. It falls
 * back to title/author before the first synced line lands.
 */
function PipIslandLyric({ snapshot, time }: { snapshot: PipSnapshot; time: number }) {
  const { lyrics, lyricsState, track } = snapshot;
  const synced = lyricsState === 'ready' && lyrics.length > 0 && lyrics[0].time >= 0;
  const index = useMemo(() => (synced ? activeIndex(lyrics, time) : -1), [lyrics, synced, time]);
  const line = index >= 0 ? lyrics[index] : null;
  const words = line?.words?.length ? line.words : null;

  if (!line) {
    return (
      <span className='pip-island-fallback'>
        <span className='pip-title' title={track?.title}>{track?.title}</span>
        {track?.author ? <span className='pip-artist'><span>{track.author}</span></span> : null}
      </span>
    );
  }

  return (
    <AnimatePresence mode='wait' initial={false}>
      <motion.span
        key={index}
        className='pip-island-line'
        initial={{ opacity: 0, y: 8, filter: 'blur(3px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, y: -8, filter: 'blur(3px)' }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        title={line.text}
      >
        {words
          ? words.map((word, i) => (
              <span key={i} className='kw' style={{ '--p': wordProgress(word.start, word.end, time) } as CSSProperties}>
                {word.text}
              </span>
            ))
          : line.text}
      </motion.span>
    </AnimatePresence>
  );
}

function EmptyCard({ bridge, connecting }: { bridge: PipBridge; connecting: boolean }) {
  return (
    <div className='pip-card is-empty'>
      <header className='pip-head'>
        <span className='pip-grip' aria-hidden='true'>
          <GripHorizontal size={13} />
        </span>
        <span className='pip-eyebrow'>Wavy</span>
        <div className='pip-head-actions'>
          <button type='button' className='pip-icon' onClick={() => bridge.close()} aria-label='Close picture-in-picture player' title='Close'>
            <X size={14} />
          </button>
        </div>
      </header>
      <div className='pip-empty'>
        {connecting ? <Loader2 size={15} className='pip-spin' /> : <span className='pip-empty-dot' aria-hidden='true' />}
        <div>
          <div className='pip-empty-title'>{connecting ? 'Connecting to the player' : 'Nothing is playing'}</div>
          <div className='pip-empty-note'>{connecting ? 'One moment…' : 'Start a song, then open picture in picture again.'}</div>
        </div>
      </div>
    </div>
  );
}

export function PipApp({ bridge }: { bridge: PipBridge }) {
  const [snapshot, setSnapshot] = useState<PipSnapshot | null>(null);
  const [pinned, setPinned] = useState(true);
  const [time, setTime] = useState(0);
  const [islandOpen, setIslandOpen] = useState(false);
  const [islandPinned, setIslandPinned] = useState(false);
  const islandHoverTimer = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void bridge
      .hello()
      .then((hello) => {
        if (!alive) return;
        setPinned(hello.pinned);
        if (hello.state) setSnapshot(hello.state);
      })
      .catch(() => undefined);
    const offState = bridge.onState((state) => setSnapshot(state));
    const offPin = bridge.onPin((value) => setPinned(value));
    return () => {
      alive = false;
      offState();
      offPin();
    };
  }, [bridge]);

  useEffect(() => {
    if (!snapshot) return;
    document.documentElement.classList.toggle('no-blur', !snapshot.blur);
    if (snapshot.theme === 'light') document.documentElement.dataset.theme = 'light';
    else delete document.documentElement.dataset.theme;
  }, [snapshot?.blur, snapshot?.theme]);

  // The audio clock cannot cross processes, but the snapshot carries both a
  // position and the instant it was sampled. Extrapolate between snapshots.
  useEffect(() => {
    if (!snapshot) return;
    const base = snapshot.time;
    const at = snapshot.at;
    const end = snapshot.duration > 0 ? snapshot.duration : Number.POSITIVE_INFINITY;
    const current = () =>
      Math.min(end, Math.max(0, base + (snapshot.playing ? (Date.now() - at) / 1000 : 0)));
    setTime(current());
    if (!snapshot.playing) return;
    let raf = 0;
    const tick = () => {
      setTime(current());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [snapshot]);

  // The shell's natural size is the native window's size. Reporting both
  // dimensions lets the shell morph between compact and expanded while the
  // main process keeps it anchored to the same resting edge.
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    let timer = 0;
    let lastWidth = 0;
    let lastHeight = 0;
    const report = () => {
      timer = 0;
      const rect = el.getBoundingClientRect();
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      if (width > 0 && height > 0 && (width !== lastWidth || height !== lastHeight)) {
        lastWidth = width;
        lastHeight = height;
        bridge.resize({ width, height });
      }
    };
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(report, 16);
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    report();
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [bridge]);

  const track = snapshot?.track ?? null;
  const playing = snapshot?.playing ?? false;
  const duration = snapshot?.duration || track?.duration || 0;
  const lyricsOpen = snapshot?.lyricsOpen ?? false;
  const liked = snapshot?.liked ?? false;
  const pipIslandMode = snapshot?.pipIslandMode ?? 'dynamic';
  const islandExpanded = pipIslandMode === 'expanded' || (pipIslandMode === 'dynamic' && (islandOpen || islandPinned));
  const shellWidth = islandExpanded ? 440 : 360;

  useEffect(() => {
    if (pipIslandMode === 'expanded') {
      setIslandOpen(true);
      setIslandPinned(false);
    } else if (pipIslandMode === 'compact') {
      setIslandOpen(false);
      setIslandPinned(false);
    }
  }, [pipIslandMode]);

  useEffect(() => () => {
    if (islandHoverTimer.current) window.clearTimeout(islandHoverTimer.current);
  }, []);

  const islandEnter = () => {
    if (pipIslandMode !== 'dynamic') return;
    if (islandHoverTimer.current) window.clearTimeout(islandHoverTimer.current);
    islandHoverTimer.current = window.setTimeout(() => setIslandOpen(true), 160);
  };

  const islandLeave = () => {
    if (islandHoverTimer.current) window.clearTimeout(islandHoverTimer.current);
    if (!islandPinned) setIslandOpen(false);
  };

  const expandIsland = () => {
    setIslandPinned(true);
    setIslandOpen(true);
  };

  const collapseIsland = () => {
    setIslandPinned(false);
    setIslandOpen(false);
  };

  const toggle = () => {
    if (!snapshot) return;
    setSnapshot({ ...snapshot, playing: !snapshot.playing, time, at: Date.now() });
    bridge.action({ type: 'toggle' });
  };

  const seek = (target: number) => {
    setTime(target);
    setSnapshot((s) => (s ? { ...s, time: target, at: Date.now() } : s));
    bridge.action({ type: 'seek', time: target });
  };

  const toggleLike = () => {
    if (!snapshot) return;
    setSnapshot({ ...snapshot, liked: !snapshot.liked });
    bridge.action({ type: 'like' });
  };

  const toggleLyrics = () => {
    if (!snapshot) return;
    const open = !snapshot.lyricsOpen;
    setSnapshot({ ...snapshot, lyricsOpen: open });
    bridge.action({ type: 'lyrics', open });
  };

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    bridge.setPinned(next);
  };

  const expand = () => bridge.action({ type: 'expand' });

  if (!snapshot || !track) {
    return (
      <motion.div
        className='pip-shell'
        ref={shellRef}
        initial={false}
        animate={{ width: 360 }}
        transition={{ ...SPRING, width: { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } }}
      >
        <EmptyCard bridge={bridge} connecting={!snapshot} />
      </motion.div>
    );
  }

  const remaining = duration > 0 ? Math.max(0, duration - time) : 0;

  return (
    <motion.div
      className='pip-shell'
      ref={shellRef}
      initial={false}
      animate={{ width: shellWidth }}
      transition={{ ...SPRING, width: { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } }}
    >
      <motion.section
        className={'pip-card pip-island ' + (islandExpanded ? 'is-expanded' : 'is-compact') + (playing ? ' is-playing' : '')}
        initial={{ opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING}
        onMouseEnter={islandEnter}
        onMouseLeave={islandLeave}
        onClick={(e) => {
          const target = e.target instanceof Element ? e.target : null;
          if (target?.closest('button, input, .pip-seek, .pip-head')) return;
          if (islandExpanded) expand();
          else if (pipIslandMode === 'dynamic') expandIsland();
        }}
        aria-label='Picture-in-picture player'
      >
        <AnimatePresence initial={false}>
          {islandExpanded && (
            <motion.header
              key='pip-island-head'
              className='pip-head'
              initial={{ height: 0, opacity: 0, marginBottom: 0 }}
              animate={{ height: 22, opacity: 1, marginBottom: 11 }}
              exit={{ height: 0, opacity: 0, marginBottom: 0 }}
              transition={{ height: { type: 'spring', stiffness: 300, damping: 30, mass: 0.9 }, opacity: { duration: 0.18 } }}
              style={{ overflow: 'hidden' }}
            >
          <span className='pip-grip' aria-hidden='true'>
            <GripHorizontal size={13} />
          </span>
          <span className='pip-eyebrow'>
            <span className={'pip-eq' + (playing ? ' is-live' : '')} aria-hidden='true'>
              <i />
              <i />
              <i />
            </span>
            {playing ? 'Now playing' : 'Paused'}
          </span>
          <div className='pip-head-actions'>
            {pipIslandMode === 'dynamic' && (
              <button
                type='button'
                className='pip-icon'
                onClick={collapseIsland}
                aria-label='Compact picture-in-picture player'
                title='Compact'
              >
                <ChevronUp size={13} />
              </button>
            )}
            <button
              type='button'
              className='pip-icon'
              onClick={expand}
              aria-label='Open the full player'
              title='Open the full player'
            >
              <Maximize2 size={13} />
            </button>
            <button
              type='button'
              className={'pip-icon pip-pin' + (pinned ? ' is-on' : '')}
              onClick={togglePin}
              aria-pressed={pinned}
              aria-label={pinned ? 'Unpin picture-in-picture player' : 'Pin picture-in-picture player'}
              title={pinned ? 'Unpin — dismiss when clicking away' : 'Pin — keep above every window'}
            >
              <motion.span
                className='pip-pin-glyph'
                animate={{ rotate: pinned ? 0 : -40 }}
                transition={SPRING}
              >
                {pinned ? <Pin size={13} /> : <PinOff size={13} />}
              </motion.span>
            </button>
            <button
              type='button'
              className='pip-icon pip-close'
              onClick={() => bridge.close()}
              aria-label='Close picture-in-picture player'
              title='Close'
            >
              <X size={14} />
            </button>
          </div>
            </motion.header>
          )}
        </AnimatePresence>

        <div className='pip-main'>
          <button
            type='button'
            className='pip-art-wrap'
            onClick={() => {
              if (!islandExpanded && pipIslandMode === 'dynamic') expandIsland();
              else expand();
            }}
            aria-label={islandExpanded ? 'Open the full player' : 'Expand picture-in-picture player'}
            title={islandExpanded ? 'Open the full player' : 'Expand'}
          >
            <AnimatePresence initial={false}>
              <motion.span
                key={track.videoId}
                className='pip-art-layer'
                initial={{ opacity: 0, scale: 0.8, rotate: -16 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
              >
                <SmartArt track={track} className='pip-art' />
              </motion.span>
            </AnimatePresence>
            <span className='pip-art-hole' aria-hidden='true' />
          </button>

          <div className='pip-meta'>
            <AnimatePresence initial={false} mode='wait'>
              <motion.div
                key={track.videoId + ':' + (islandExpanded ? 'expanded' : 'compact')}
                className='pip-meta-inner'
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
              >
                {islandExpanded ? (
                  <>
                    <div className='pip-title' title={track.title}>
                      {track.title}
                    </div>
                    <div className='pip-artist' title={track.author + (track.album ? ' · ' + track.album : '')}>
                      {track.author ? <span>{track.author}</span> : null}
                      {track.album && (
                        <>
                          {track.author && <span className='pip-sep'>·</span>}
                          <span className='pip-album'>{track.album}</span>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <PipIslandLyric snapshot={snapshot} time={time} />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          {!islandExpanded && (
            <div className='pip-island-actions'>
              <button
                type='button'
                className='pip-play'
                onClick={toggle}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause' : 'Play'}
              >
                <AnimatePresence initial={false} mode='wait'>
                  <motion.span
                    key={playing ? 'pause' : 'play'}
                    className='pip-play-glyph'
                    initial={{ opacity: 0, scale: 0.65 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.65 }}
                    transition={{ duration: 0.13, ease: 'easeOut' }}
                  >
                    {playing ? <Pause size={15} fill='currentColor' /> : <Play size={15} fill='currentColor' />}
                  </motion.span>
                </AnimatePresence>
              </button>
              {pipIslandMode === 'dynamic' && (
                <button
                  type='button'
                  className='pip-icon pip-island-expand'
                  onClick={expandIsland}
                  aria-label='Expand picture-in-picture player'
                  title='Expand'
                >
                  <ChevronDown size={15} />
                </button>
              )}
            </div>
          )}
        </div>

        <AnimatePresence initial={false}>
          {islandExpanded && (
            <motion.div
              key='pip-island-details'
              className='pip-island-details'
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ height: { type: 'spring', stiffness: 300, damping: 30, mass: 0.9 }, opacity: { duration: 0.18 } }}
            >
        <div className='pip-controls'>
          <div className='pip-transport'>
            <button type='button' className='pip-skip' onClick={() => bridge.action({ type: 'prev' })} aria-label='Previous track' title='Previous'>
              <SkipBack size={15} fill='currentColor' />
            </button>
            <button
              type='button'
              className='pip-play'
              onClick={toggle}
              aria-label={playing ? 'Pause' : 'Play'}
              title={playing ? 'Pause' : 'Play'}
            >
              <AnimatePresence initial={false} mode='wait'>
                <motion.span
                  key={playing ? 'pause' : 'play'}
                  className='pip-play-glyph'
                  initial={{ opacity: 0, scale: 0.65 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.65 }}
                  transition={{ duration: 0.13, ease: 'easeOut' }}
                >
                  {playing ? <Pause size={15} fill='currentColor' /> : <Play size={15} fill='currentColor' />}
                </motion.span>
              </AnimatePresence>
            </button>
            <button type='button' className='pip-skip' onClick={() => bridge.action({ type: 'next' })} aria-label='Next track' title='Next'>
              <SkipForward size={15} fill='currentColor' />
            </button>
          </div>
          <div className='pip-actions'>
            <button
              type='button'
              className={'pip-heart' + (liked ? ' is-on' : '')}
              onClick={toggleLike}
              aria-pressed={liked}
              aria-label={liked ? 'Remove from liked songs' : 'Like this song'}
              title={liked ? 'Liked' : 'Like'}
            >
              <motion.span
                className='pip-heart-glyph'
                animate={{ scale: liked ? 1.08 : 1 }}
                transition={SPRING}
              >
                <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
              </motion.span>
            </button>
            <button
              type='button'
              className={'pip-lyrics-toggle' + (lyricsOpen ? ' is-on' : '')}
              onClick={toggleLyrics}
              aria-pressed={lyricsOpen}
              aria-label={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
              title={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
            >
              <Mic2 size={12} />
              <span>Lyrics</span>
            </button>
          </div>
        </div>

        <div className='pip-seek'>
          <span className='pip-time'>{fmtTime(time)}</span>
          <SliderCore time={time} duration={duration} onSeek={seek} className='pip-seek-slider' />
          <span className='pip-time is-right'>{duration > 0 ? '-' + fmtTime(remaining) : '--:--'}</span>
        </div>

        <AnimatePresence initial={false}>
          {lyricsOpen && (
            <motion.div
              className='pip-lyrics-wrap'
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ height: { duration: 0.34, ease: [0.22, 1, 0.36, 1] }, opacity: { duration: 0.18 } }}
            >
              <div className='pip-lyrics-rule' />
              <PipLyrics snapshot={snapshot} time={time} onSeek={seek} />
            </motion.div>
          )}
        </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </motion.div>
  );
}
