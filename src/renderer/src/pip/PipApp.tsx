import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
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

  // The shell's height is the window's height. A trailing throttle keeps the
  // native resize from outpacing the compositor while the lyric section grows.
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    let timer = 0;
    let last = 0;
    const report = () => {
      timer = 0;
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height > 0 && height !== last) {
        last = height;
        bridge.resize(height);
      }
    };
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(report, 28);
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
      <div className='pip-shell' ref={shellRef}>
        <EmptyCard bridge={bridge} connecting={!snapshot} />
      </div>
    );
  }

  const remaining = duration > 0 ? Math.max(0, duration - time) : 0;

  return (
    <div className='pip-shell' ref={shellRef}>
      <motion.section
        className={'pip-card' + (playing ? ' is-playing' : '')}
        initial={{ opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING}
        aria-label='Picture-in-picture player'
      >
        <div className='pip-wash' aria-hidden='true'>
          <AnimatePresence initial={false}>
            <motion.div
              key={track.videoId}
              className='pip-wash-art'
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
            >
              <SmartArt track={track} className='pip-bg-art' />
            </motion.div>
          </AnimatePresence>
          <span className='pip-wash-veil' />
        </div>

        <header className='pip-head'>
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
        </header>

        <div className='pip-main'>
          <button
            type='button'
            className='pip-art-wrap'
            onClick={expand}
            aria-label='Open the full player'
            title='Open the full player'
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
                key={track.videoId}
                className='pip-meta-inner'
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
              >
                <div className='pip-title' title={track.title}>
                  {track.title}
                </div>
                <div className='pip-artist' title={track.author + (track.album ? ' · ' + track.album : '')}>
                  <span>{track.author}</span>
                  {track.album && (
                    <>
                      <span className='pip-sep'>·</span>
                      <span className='pip-album'>{track.album}</span>
                    </>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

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
      </motion.section>
    </div>
  );
}
