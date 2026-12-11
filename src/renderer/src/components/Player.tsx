import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import type { MotionValue } from 'framer-motion';
import * as SliderPrimitive from '@radix-ui/react-slider';
import {
  ChevronDown,
  Heart,
  ListMusic,
  Mic2,
  Minus,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  Users,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { audio, useStore } from '../store';
import { useRoom } from '../room/engine';
import type { LyricLine, Track } from '../../../shared/types';
import { trackThumb } from '../../../shared/thumbs';
import { BurnArt } from './BurnArt';
import { QueuePanel } from './QueuePanel';
import { TrackMenu } from './TrackMenu';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';
import { SPRING, SmartArt, SliderCore, fmtTime } from './playerKit';
import { Icon } from './Icons';
import { useWindowMaximized } from './TitleBar';

/* ------------------------------------------------------------------ lyrics */

// fallback only — the live line box is measured from the DOM (the rail's type
// scale moves with the viewport), and the scroll anchor is computed from it
const LINE_STEP = 108;

function LyricsSourcePicker() {
  const providers = useStore((s) => s.providers);
  const provider = useStore((s) => s.lyricsProvider);
  const setProvider = useStore((s) => s.setLyricsProvider);

  useEffect(() => {
    if (providers.length) return;
    void window.wavy.providers().then((list) => useStore.setState({ providers: list }));
  }, [providers.length]);

  return (
    <label className="lyrics-src">
      <select
        value={provider}
        aria-label="Lyrics source"
        title="Lyrics source"
        onChange={(e) => setProvider(e.target.value)}
      >
        <option value="auto">Auto (all sources)</option>
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.wordLevel ? ' · word' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Smooth per-line falloff as a function of signed distance from the play
 * position (in line units, fractional). Continuous — no cliffs where a
 * line suddenly snaps blurred/unblurred or bright/dim (the old dist<=2
 * cutoff made distant lines *sharper* than near ones). Past (sung) lines
 * sit a touch dimmer than upcoming ones at the same distance, like the
 * current line leaving focus.
 */
function lineOpacity(d: number): number {
  const a = Math.abs(d);
  const base = 1 / (1 + a * 0.85);
  return d < 0 ? base * 0.88 : base;
}
function lineBlur(d: number): number {
  // asymptotic: 0 at the sung line, ~1.4px one away, saturating ~3.4px far
  return 3.4 * (1 - Math.exp(-0.5 * Math.abs(d)));
}
function lineScale(d: number): number {
  return 1 - 0.07 * (1 - Math.exp(-0.45 * Math.abs(d)));
}

const LyricsLine = memo(function LyricsLine({
  line,
  index,
  pos,
  synced,
  isWord,
  registerRef,
  onSeekLine,
}: {
  line: LyricLine;
  index: number;
  pos: MotionValue<number>;
  synced: boolean;
  isWord: boolean;
  registerRef: (i: number, el: HTMLDivElement | null) => void;
  onSeekLine: (time: number) => void;
}) {
  // MotionValues, not React state: these update at display rate straight
  // from the audio clock with zero re-renders (Apple-style continuous
  // focus pull as the fractional play position moves through the lines).
  const opacity = useTransform(pos, (v) => lineOpacity(v - index));
  const scale = useTransform(pos, (v) => lineScale(v - index));
  const filter = useTransform(pos, (v) => `blur(${lineBlur(v - index).toFixed(2)}px)`);
  return (
    <motion.div
      ref={(el) => registerRef(index, el)}
      className="lyrics-line"
      style={
        synced
          ? { opacity, scale, filter, transformOrigin: 'left center' }
          : { opacity: 0.82 }
      }
      onClick={() => synced && onSeekLine(line.time)}
    >
      <span className="lyrics-line-text">
        {isWord && line.words
          ? line.words.map((w, j) => (
              <span
                key={j}
                className="kw"
                data-start={w.start}
                data-end={w.end}
                style={{ '--p': '0%' } as React.CSSProperties}
              >
                {w.text}
              </span>
            ))
          : line.text}
      </span>
    </motion.div>
  );
});

function Lyrics() {
  const lyrics = useStore((s) => s.lyrics);
  const lyricsState = useStore((s) => s.lyricsState);
  const seek = useStore((s) => s.seek);
  const listRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const activeIdxRef = useRef(-1);

  const synced = lyrics.length > 0 && lyrics[0].time >= 0;
  const isWord = synced && lyrics.some((l) => l.words?.length);

  // Fractional play position in line units (e.g. 12.4 = 40% from line 12
  // to line 13). Driven by the audio clock on rAF — never React state.
  const pos = useMotionValue(-1);

  // 60fps clock: fractional position for the focus pull + karaoke sweep.
  useEffect(() => {
    if (!synced) {
      pos.set(-1);
      activeIdxRef.current = -1;
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let lastIdx = -999;
    const tick = () => {
      const t = audio.currentTime;
      let idx = -1;
      for (let i = 0; i < lyrics.length; i++) {
        if (lyrics[i].time <= t + 0.25) idx = i;
        else break;
      }
      activeIdxRef.current = idx;
      // word colours: when the sung line changes (incl. seeks / new track),
      // reset every line's sweep — past fully lit, upcoming dim — then the
      // sweep below paints only the active line.
      if (isWord && idx !== lastIdx) {
        lastIdx = idx;
        lineRefs.current.forEach((el, i) => {
          const fill = i < idx ? '100%' : '0%';
          el.querySelectorAll<HTMLSpanElement>('.kw').forEach((sp) => sp.style.setProperty('--p', fill));
        });
      }
      if (isWord && idx >= 0) {
        const el = lineRefs.current.get(idx);
        if (el) {
          const nowMs = t * 1000;
          el.querySelectorAll<HTMLSpanElement>('.kw').forEach((sp) => {
            const s = Number(sp.dataset.start);
            const e = Number(sp.dataset.end);
            const p = Math.min(1, Math.max(0, (nowMs - s) / Math.max(1, e - s)));
            sp.style.setProperty('--p', `${(p * 100).toFixed(1)}%`);
          });
        }
      }
      // fractional position toward the next line (smoothstep-eased so the
      // hand-off breathes instead of moving at constant speed)
      let next = 0;
      if (idx < 0) {
        // before the first timestamp the opening line already holds focus
        next = 0;
      } else if (reduced) {
        next = idx;
      } else {
        const cur = lyrics[idx];
        const nxt = lyrics[idx + 1];
        if (nxt && nxt.time > cur.time) {
          // hand off in the last ~2s before the next line (Apple-style
          // anticipation), not stretched across a long instrumental gap
          const gap = nxt.time - cur.time;
          const span = Math.min(2.2, gap * 0.5);
          const from = nxt.time - span;
          const raw = Math.min(1, Math.max(0, (t + 0.25 - from) / Math.max(0.05, span)));
          next = idx + raw * raw * (3 - 2 * raw);
        } else {
          next = idx;
        }
      }
      if (Math.abs(pos.get() - next) > 0.0005 || (next === -1 && pos.get() !== -1)) pos.set(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [synced, isWord, lyrics, pos]);

  // Measure once per lyric set: the rail's height decides where the anchor
  // line sits, and the step comes from the real CSS line box.
  const [metrics, setMetrics] = useState({ viewH: 0, step: LINE_STEP });
  useLayoutEffect(() => {
    const view = listRef.current?.parentElement;
    if (!view) return;
    const measure = () => {
      const line = listRef.current?.querySelector<HTMLElement>('.lyrics-line');
      const viewH = view.clientHeight;
      const step = line?.offsetHeight || LINE_STEP;
      setMetrics((m) => (m.viewH === viewH && m.step === step ? m : { viewH, step }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(view);
    return () => ro.disconnect();
  }, [lyrics, lyricsState]);

  const registerRef = useCallback((i: number, el: HTMLDivElement | null) => {
    if (el) lineRefs.current.set(i, el);
    else lineRefs.current.delete(i);
  }, []);
  const onSeekLine = useCallback(
    (time: number) => seek(Math.max(0, time - 0.15)),
    [seek]
  );

  // The list rides the same fractional position: the anchor line eases
  // through the centre instead of stepping line-by-line.
  const listY = useTransform(pos, (v) => -Math.max(0, v) * metrics.step);

  if (lyricsState !== 'ready' || !lyrics.length) {
    return (
      <div className="lyrics-empty">
        {lyricsState === 'loading' ? 'Looking for lyrics…' : 'No lyrics found for this track'}
      </div>
    );
  }

  // The anchor line's centre rests on the middle of the rail. Symmetric
  // padding lets the first and last lines reach it, so the list never starts
  // pinned to the top or stops short of the end.
  const centerPad = synced ? Math.max(0, metrics.viewH / 2 - metrics.step / 2) : 0;

  return (
    <div className="lyrics-viewport">
      <motion.div
        ref={listRef}
        className={`lyrics-list ${synced ? 'is-synced' : ''}`}
        style={{
          y: listY,
          paddingTop: centerPad,
          paddingBottom: centerPad,
        }}
      >
        {lyrics.map((line, i) => (
          <LyricsLine
            key={i}
            line={line}
            index={i}
            pos={pos}
            synced={synced}
            isWord={isWord}
            registerRef={registerRef}
            onSeekLine={onSeekLine}
          />
        ))}
      </motion.div>
    </div>
  );
}

/* ----------------------------------------------------------- mini lyrics */

/**
 * The line being sung, growing out of the top of the mini pill.
 *
 * Not a second surface: this band is a child of the pill, full-bleed inside
 * it, so the bar itself wakes up — its top edge rises with the lyric and sinks
 * back into itself when the line is done. A long instrumental lets it sleep and
 * the next line wakes it again. Word-timed sources get the karaoke sweep from
 * the same audio clock the full rail reads; line-timed ones just cross-fade.
 */
function MiniLyrics() {
  const lyrics = useStore((s) => s.lyrics);
  const lyricsState = useStore((s) => s.lyricsState);
  const time = useStore((s) => s.time);
  const lineRef = useRef<HTMLSpanElement>(null);
  // the band measures its own line: one line of text opens it a little, two
  // lines open it more, so a long line is never cut off mid-word
  const [textH, setTextH] = useState(24);

  const synced = lyricsState === 'ready' && lyrics.length > 0 && lyrics[0].time >= 0;

  const idx = useMemo(() => {
    if (!synced) return -1;
    let found = -1;
    for (let i = 0; i < lyrics.length; i++) {
      if (lyrics[i].time <= time + 0.25) found = i;
      else break;
    }
    return found;
  }, [lyrics, time, synced]);

  const line = idx >= 0 ? lyrics[idx] : null;
  const words = line?.words?.length ? line.words : null;

  // when this line stops being sung: the last word's real end, or an estimate
  // for line-timed sources, which have no word clock to ask
  const lineEnd = !line ? 0 : words ? words[words.length - 1].end / 1000 : line.time + 4.4;
  const nextStart = idx >= 0 && lyrics[idx + 1] ? lyrics[idx + 1].time : Number.POSITIVE_INFINITY;
  const awake = !!line && (time <= lineEnd + 1.8 || nextStart - time <= 1.6);

  useEffect(() => {
    const el = lineRef.current;
    if (!el) return;
    const measure = () => setTextH(el.offsetHeight || 24);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [idx]);

  useEffect(() => {
    if (!words || !awake) return;
    let raf = 0;
    const tick = () => {
      const t = audio.currentTime * 1000;
      lineRef.current?.querySelectorAll<HTMLSpanElement>('.kw').forEach((sp) => {
        const start = Number(sp.dataset.start);
        const end = Number(sp.dataset.end);
        const p = Math.min(1, Math.max(0, (t - start) / Math.max(1, end - start)));
        sp.style.setProperty('--p', String((p * 100).toFixed(1)) + '%');
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [words, awake]);

  return (
    <motion.div
      className="player-mini-lyrics"
      initial={{ height: 0 }}
      animate={{ height: awake ? textH + 24 : 0 }}
      transition={{ type: 'spring', stiffness: 340, damping: 32, mass: 0.8 }}
    >
      {line ? (
        <motion.span
          key={idx}
          className="player-mini-line"
          initial={{ opacity: 0, y: 7 }}
          animate={{ opacity: awake ? 1 : 0, y: 0 }}
          transition={{ duration: 0.26, ease: [0.2, 1, 0.3, 1] }}
        >
          <span ref={lineRef} className="player-mini-line-text">
            {words
              ? words.map((w, j) => (
                  <span key={j} className="kw" data-start={w.start} data-end={w.end}>
                    {w.text}
                  </span>
                ))
              : line.text}
          </span>
        </motion.span>
      ) : null}
    </motion.div>
  );
}

/* -------------------------------------------------------------- micro UI */

const BURST = Array.from({ length: 10 }, (_, i) => {
  const angle = (Math.PI * 2 * i) / 10 - Math.PI / 2;
  const radius = 24 + (i % 3) * 6;
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    duration: 0.38 + (i % 4) * 0.05,
    size: i % 3 === 0 ? 3 : 2,
  };
});

function LikeButton({ liked, onToggle }: { liked: boolean; onToggle: () => void }) {
  const reduce = useReducedMotion();
  const [burst, setBurst] = useState(0);

  useEffect(() => {
    if (!burst) return;
    const timer = setTimeout(() => setBurst(0), 760);
    return () => clearTimeout(timer);
  }, [burst]);

  return (
    <motion.button
      type="button"
      className={`np-like${liked ? ' is-liked' : ''}`}
      aria-label={liked ? 'Remove from liked songs' : 'Add to liked songs'}
      aria-pressed={liked}
      title={liked ? 'Remove from liked songs' : 'Add to liked songs'}
      onClick={() => {
        onToggle();
        if (!liked && !reduce) setBurst((b) => b + 1);
      }}
      whileHover={{ scale: 1.08 }}
      whileTap={{ scale: 0.86 }}
      transition={SPRING}
    >
      <motion.span
        className="inline-flex"
        animate={liked ? (reduce ? { scale: 1 } : { scale: [1, 1.28, 0.94, 1] }) : { scale: 1 }}
        transition={reduce ? { duration: 0 } : { duration: 0.42, times: [0, 0.28, 0.62, 1] }}
      >
        <Heart size={19} strokeWidth={1.9} fill={liked ? 'currentColor' : 'none'} />
      </motion.span>
      <AnimatePresence>
        {burst > 0 && (
          <motion.span
            key={burst}
            className="pointer-events-none absolute inset-0"
            aria-hidden="true"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.span
              className="np-like-ring"
              initial={{ scale: 0.6, opacity: 0.75 }}
              animate={{ scale: 1.9, opacity: 0 }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
            />
            {BURST.map((p, i) => (
              <motion.i
                key={i}
                className="np-burst-particle"
                style={{ width: p.size, height: p.size }}
                initial={{ x: 0, y: 0, opacity: 0.95, scale: 1 }}
                animate={{ x: p.x, y: p.y, opacity: 0, scale: 0.4 }}
                transition={{ duration: p.duration, ease: [0.16, 1, 0.3, 1] }}
              />
            ))}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * The way into picture-in-picture. It sits on the same axis as the heart, so
 * the title row keeps one shape language; the card itself is the destination.
 */
function PipButton({ onClick }: { onClick: () => void }) {
  return (
    <motion.button
      type="button"
      className="np-like np-pip-btn"
      aria-label="Picture in picture"
      title="Picture in picture"
      onClick={onClick}
      whileHover={{ scale: 1.08 }}
      whileTap={{ scale: 0.86 }}
      transition={SPRING}
    >
      <PictureInPicture2 size={18} strokeWidth={1.9} />
    </motion.button>
  );
}

function NpButton({
  label,
  onClick,
  active,
  className = '',
  children,
}: {
  label: string;
  onClick?: () => void;
  active?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      className={`np-icon-btn ${className}${active ? ' is-on' : ''}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      whileHover={{ scale: 1.1 }}
      whileTap={{ scale: 0.9 }}
      transition={SPRING}
    >
      {children}
    </motion.button>
  );
}

/* ------------------------------------------------------------------ pieces */

/**
 * The cover, square and still — a sleeve set down on the page rather than a
 * record turning under a needle. The same art, blurred and overscaled, spills
 * out behind the frame so the sleeve sits in light instead of on a flat page.
 */
function CoverArt({ track }: { track: Track }) {
  const [burning, setBurning] = useState(false);

  return (
    <div className={`np-art${burning ? ' is-burning' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <div className="np-art-bloom" aria-hidden="true">
        <SmartArt track={track} className="np-art-bloom-img" variant="bg" />
      </div>
      <div className="np-art-frame">
        <BurnArt track={track} className="np-art-img" onBurning={setBurning} />
        <span className="np-art-edge" aria-hidden="true" />
      </div>
    </div>
  );
}

/** Mini pill timing row -- isolated time subscriber (see SeekBar). */
function MiniSeekRow({ trackDuration, onSeek }: { trackDuration: number; onSeek: (s: number) => void }) {
  const time = useStore((s) => s.time);
  const storeDuration = useStore((s) => s.duration);
  const dur = storeDuration || trackDuration || 0;
  return (
    <div className="player-mini-bottom">
      <span className="player-mini-time">{fmtTime(time)}</span>
      <SliderCore time={time} duration={dur} onSeek={onSeek} className="np-seek-mini" />
      <span className="player-mini-time is-right">-{fmtTime(Math.max(0, dur - time))}</span>
    </div>
  );
}

function SeekBar({
  trackDuration,
  loading,
  qualityLabel,
  upgrading,
  onSeek,
}: {
  trackDuration: number;
  loading: boolean;
  qualityLabel: string;
  upgrading?: boolean;
  onSeek: (seconds: number) => void;
}) {
  // isolated subscriber: the 4Hz store clock re-renders only this leaf,
  // not the whole player tree above it
  const time = useStore((s) => s.time);
  const storeDuration = useStore((s) => s.duration);
  const duration = storeDuration || trackDuration || 0;
  return (
    <div className="np-seek-block">
      <SliderCore time={time} duration={duration} onSeek={onSeek} />
      <div className="np-seek-times flex items-center gap-3">
        <span className="np-time">{fmtTime(time)}</span>
        <span className={`np-quality${upgrading && !loading ? ' is-upgrading' : ''}`}>
          {loading ? 'Buffering' : qualityLabel}
        </span>
        <span className="np-time">-{fmtTime(Math.max(0, duration - time))}</span>
      </div>
    </div>
  );
}

const WAVE = [0.55, 0.85, 1, 0.68];

function VolumeControl({ volume, onVolume }: { volume: number; onVolume: (v: number) => void }) {
  const lastAudible = useRef(volume > 0.01 ? volume : 0.8);
  useEffect(() => {
    if (volume > 0.01) lastAudible.current = volume;
  }, [volume]);

  const muted = volume <= 0.001;

  return (
    <div className="np-volume flex min-w-0 flex-1 items-center gap-3">
      <button
        type="button"
        className="np-vol-btn"
        aria-label={muted ? 'Unmute' : 'Mute'}
        title={muted ? 'Unmute' : 'Mute'}
        onClick={() => onVolume(muted ? Math.max(0.25, lastAudible.current) : 0)}
      >
        <span className="np-wave" aria-hidden="true">
          {WAVE.map((height, i) => (
            <motion.i
              key={i}
              animate={{ scaleY: muted ? 0.12 : Math.min(1, 0.16 + volume * height) }}
              transition={SPRING}
            />
          ))}
        </span>
      </button>
      <SliderPrimitive.Root
        className="np-seek np-vol-slider"
        value={[volume]}
        min={0}
        max={1}
        step={0.01}
        onValueChange={([v]) => onVolume(v)}
      >
        <SliderPrimitive.Track className="np-seek-track">
          <SliderPrimitive.Range className="np-seek-range" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb asChild aria-label="Volume">
          <motion.span className="np-seek-thumb" transition={SPRING} />
        </SliderPrimitive.Thumb>
      </SliderPrimitive.Root>
    </div>
  );
}

/* ------------------------------------------------------------------ player */

export function Player() {
  const roomLive = useRoom((s) => s.phase === 'live');
  const expanded = useStore((s) => s.expanded);
  const track = useStore((s) => s.queue[s.index]);
  const playing = useStore((s) => s.playing);
  const loading = useStore((s) => s.loading);
  const quality = useStore((s) => s.quality);
  const qualityUpgrading = useStore((s) => s.qualityUpgrading);
  const volume = useStore((s) => s.volume);
  const shuffle = useStore((s) => s.shuffle);
  const repeat = useStore((s) => s.repeat);
  const liked = useStore((s) => (track ? !!s.likes[track.videoId] : false));
  // subscribed (not getState) so the lyrics column appears the moment lyrics land
  const hasLyrics = useStore((s) => s.lyricsState === 'ready' && s.lyrics.length > 0);
  const reduce = useReducedMotion();
  const toggle = useStore((s) => s.toggle);
  const next = useStore((s) => s.next);
  const prev = useStore((s) => s.prev);
  const seek = useStore((s) => s.seek);
  const setVolume = useStore((s) => s.setVolume);
  const toggleShuffle = useStore((s) => s.toggleShuffle);
  const cycleRepeat = useStore((s) => s.cycleRepeat);
  const toggleLike = useStore((s) => s.toggleLike);
  const setExpanded = useStore((s) => s.setExpanded);
  const pipOpen = useStore((s) => s.pipOpen);
  const winMaximized = useWindowMaximized();
  const setPipOpen = useStore((s) => s.setPipOpen);
  const openCollection = useStore((s) => s.openCollection);
  // separate flags: one shared flag used to mount BOTH the mini popover and
  // the full-screen drawer at once (one visible, one invisible-but-clickable)
  const [miniQueueOpen, setMiniQueueOpen] = useState(false);
  const [fullQueueOpen, setFullQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(() => {
    try {
      return localStorage.getItem('wavy-lyrics-open') !== '0';
    } catch {
      return true;
    }
  });

  const toggleLyrics = () => {
    setLyricsOpen((open) => {
      const nextState = !open;
      try {
        localStorage.setItem('wavy-lyrics-open', nextState ? '1' : '0');
      } catch {
        // a broken localStorage must not take the player down with it
      }
      return nextState;
    });
  };

  // Q toggles the queue sheet whatever size the player is in. Keeping the
  // listener in the player means the shortcut follows the queue's real state.
  useEffect(() => {
    if (!track) return;
    const onToggleQueue = () => {
      if (expanded) setFullQueueOpen((open) => !open);
      else setMiniQueueOpen((open) => !open);
    };
    window.addEventListener('wavy:toggle-queue', onToggleQueue);
    return () => window.removeEventListener('wavy:toggle-queue', onToggleQueue);
  }, [expanded, track]);

  // outside click + Escape dismiss the mini popover; without it the 320×420
  // region swallowed clicks aimed at the cards underneath
  useEffect(() => {
    if (!miniQueueOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target;
      // target can be document on non-element hits — that's outside, close
      if (t instanceof Element && (t.closest('.queue-pop') || t.closest('.player-queue-btn'))) return;
      setMiniQueueOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMiniQueueOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [miniQueueOpen]);

  // one queue surface at a time: the pill's popover belongs to the pill, the
  // drawer belongs to the full player, and neither should reappear stale
  useEffect(() => {
    if (expanded) setMiniQueueOpen(false);
    else setFullQueueOpen(false);
  }, [expanded]);

  useEffect(() => {
    // loudness: element volume before the graph exists (follows device changes
    // natively), master gain after — the store handles both paths
    useStore.getState().setVolume(volume);
  }, [volume, track?.videoId]);

  // Desktop media controls: once Chromium has metadata, Windows/macOS show the
  // song in the system media overlay and route hardware play/next keys here.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!track) return;
    const art = trackThumb(track);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.author,
        album: track.album ?? '',
        artwork: art ? [{ src: art, sizes: '544x544' }] : [],
      });
    } catch {
      // older Chromium without MediaMetadata — nothing to do
    }
  }, [track]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: [MediaSessionAction, (d: MediaSessionActionDetails) => void][] = [
      [
        'play',
        () => {
          const s = useStore.getState();
          if (!s.playing) s.toggle();
        },
      ],
      [
        'pause',
        () => {
          const s = useStore.getState();
          if (s.playing) s.toggle();
        },
      ],
      ['previoustrack', () => useStore.getState().prev()],
      ['nexttrack', () => useStore.getState().next()],
      [
        'seekto',
        (d) => {
          if (typeof d.seekTime === 'number') useStore.getState().seek(Math.max(0, d.seekTime));
        },
      ],
      [
        'seekbackward',
        () => {
          const s = useStore.getState();
          s.seek(Math.max(0, s.time - 10));
        },
      ],
      [
        'seekforward',
        () => {
          const s = useStore.getState();
          s.seek(Math.min(s.duration || s.time + 10, s.time + 10));
        },
      ],
    ];
    try {
      for (const [action, handler] of handlers) ms.setActionHandler(action, handler);
    } catch {
      // unsupported action — keep the rest
    }
    return () => {
      for (const [action] of handlers) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }, [playing]);

  // Windows taskbar thumbnail buttons. The click arrives here and runs the same
  // store action the in-app transport uses, so the two can never disagree.
  useEffect(() => {
    const off = window.wavy.onMediaAction?.((action) => {
      const s = useStore.getState();
      if (action === 'prev') s.prev();
      else if (action === 'next') s.next();
      else s.toggle();
    });
    return off;
  }, []);

  // keep the middle button's glyph in step with the real state
  useEffect(() => {
    window.wavy.reportMediaState?.(playing);
  }, [playing]);

  // Name the window after what is playing. Windows shows this in the taskbar
  // preview header, in Alt-Tab and in the hover tooltip — the one place a
  // player should say which song it is, and the only place it can without the
  // caption being cut off mid-word by the shell.
  useEffect(() => {
    window.wavy.setNowPlaying?.(track ? { title: track.title, author: track.author } : null);
  }, [track?.videoId, track?.title, track?.author]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    // subscribe directly (no React re-render) and only report whole-second
    // changes -- the OS overlay doesn't need four updates a second
    let lastSecond = -1;
    const report = () => {
      const s = useStore.getState();
      const d = s.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      const sec = Math.floor(s.time);
      if (sec === lastSecond) return;
      lastSecond = sec;
      try {
        navigator.mediaSession.setPositionState({
          duration: d,
          playbackRate: 1,
          position: Math.min(Math.max(s.time, 0), d),
        });
      } catch {
        // some sources report a duration before the stream settles
      }
    };
    report();
    return useStore.subscribe(report);
  }, []);

  if (!track) return null;

  const dur = track.duration || 0;

  // PiP is a real destination, not an overlay on the room: the full player
  // leaves the screen first so the card is the only player in view.
  const enterPip = () => {
    setExpanded(false);
    setPipOpen(true);
  };

  const openCurrentMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openTrackMenu(track, anchorFromEvent(e), { nowPlaying: true });
  };

  const qualityLabel = qualityUpgrading
    ? 'Upgrading…'
    : !quality
      ? ''
      : quality.kind === 'lossless'
        ? 'FLAC · lossless'
        : `${quality.codec} · ${quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}`;

  const lyricsVisible = hasLyrics && lyricsOpen;
  // one rail, two panes: opening the queue takes the lyrics' place and vice
  // versa, so they dissolve into each other instead of stacking up
  const railMode: 'lyrics' | 'queue' | null = expanded
    ? fullQueueOpen
      ? 'queue'
      : lyricsVisible
        ? 'lyrics'
        : null
    : null;

  return (
    <div
      className={`player ${expanded ? 'is-full' : 'is-mini'}${pipOpen ? ' is-pip' : ''}`}
      onClick={
        !expanded
          ? (e) => {
              // the pill opens on its background, art, or title — never when
              // the click belonged to one of its controls (or the menu that
              // those controls can spawn above it), nor on the seek slider,
              // where a drag would otherwise open the full player mid-scrub
              const target = e.target instanceof Element ? e.target : null;
              if (target?.closest('button, input, .np-seek, .track-menu, .queue-anchor')) return;
              setExpanded(true);
            }
          : undefined
      }
    >
      {/* mini presentation — a compact glass pill that grows into the room */}
      <motion.div
        className="player-mini"
        onContextMenu={openCurrentMenu}
        aria-hidden={expanded || pipOpen}
        inert={expanded || pipOpen ? true : undefined}
        animate={{
          opacity: expanded || pipOpen ? 0 : 1,
          y: expanded ? 14 : pipOpen ? 8 : 0,
          scale: expanded ? 0.94 : pipOpen ? 0.9 : 1,
        }}
        transition={SPRING}
      >
        {!expanded && !pipOpen && <MiniLyrics />}
        <div className="player-mini-top">
          {!expanded && !pipOpen && <SmartArt track={track} className="player-mini-art" variant="mini" />}
          <div className="player-mini-meta">
            <span className="player-mini-title">{track.title}</span>
            {track.author ? <span className="player-mini-author">{track.author}</span> : null}
          </div>
          <NpButton label="Previous" onClick={prev}>
            <SkipBack size={17} fill="currentColor" />
          </NpButton>
          <NpButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>
            <motion.span
              key={playing ? 'pause' : 'play'}
              className="inline-flex"
              initial={{ opacity: 0, scale: 0.7, rotate: -14 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={{ duration: 0.17, ease: 'easeOut' }}
            >
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </motion.span>
          </NpButton>
          <NpButton label="Next" onClick={next}>
            <SkipForward size={17} fill="currentColor" />
          </NpButton>
          <NpButton
            label="Queue"
            active={miniQueueOpen}
            className="player-queue-btn"
            onClick={() => setMiniQueueOpen((v) => !v)}
          >
            <ListMusic size={17} />
          </NpButton>
          <NpButton label="Picture in picture" className="player-pip-btn" onClick={enterPip}>
            <PictureInPicture2 size={17} />
          </NpButton>
          <TrackMenu track={track} label="More options for this song" buttonClassName="np-menu-btn player-more-btn" />
        </div>

        {/* the bar is the only transport on non-player pages, so it carries the
            real timing readout rather than a decorative fill */}
        <MiniSeekRow trackDuration={dur} onSeek={seek} />
        <AnimatePresence>
          {miniQueueOpen && (
            <motion.div
              className="queue-anchor"
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', damping: 20, stiffness: 320, mass: 0.9 }}
            >
              <QueuePanel onClose={() => setMiniQueueOpen(false)} className="queue-pop" />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* full presentation — the record room */}
      <motion.div
        className="player-full"
        aria-hidden={!expanded}
        animate={{ opacity: expanded ? 1 : 0 }}
        initial={false}
        transition={{ duration: 0.3, ease: 'easeOut' }}
      >
        <div className="np-bg" aria-hidden="true">
          <AnimatePresence initial={false}>
            <motion.div
              key={track.videoId}
              className="np-bg-layer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.15, ease: 'easeInOut' }}
            >
              {/* Two offset copies of the same blur, drifting against each
                  other. One copy alone is a still photo; the pair keeps
                  folding the record's colours into new shapes. */}
              <div className="np-bg-flow np-bg-flow-a">
                <SmartArt track={track} className="np-bg-art" variant="bg" />
              </div>
              <div className="np-bg-flow np-bg-flow-b">
                <SmartArt track={track} className="np-bg-art np-bg-art-b" variant="bg" />
              </div>
            </motion.div>
          </AnimatePresence>
          <div className="np-bg-sheen" />
          <div className="np-bg-tint" />
          <div className="np-bg-veil" />
          {/* last word on the darkest pixels: a very dark cover must never drop
              the room to black, and additive light lifts only what is near black */}
          <div className="np-bg-lift" />
          <div className="np-noise" />
        </div>

        <header className="np-chrome" onDoubleClick={() => window.wavy.window('maximize')}>
          <button
            type="button"
            className="np-chrome-btn"
            aria-label="Close player"
            title="Close player (Esc)"
            onClick={() => setExpanded(false)}
          >
            <ChevronDown size={18} strokeWidth={2.2} />
          </button>
          <span className="np-brand">WAVY</span>
          <div className="np-win-controls">
            <button
              type="button"
              className="win-btn"
              aria-label="Minimize"
              title="Minimize"
              onClick={() => window.wavy.window('minimize')}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="win-btn"
              aria-label={winMaximized ? 'Restore' : 'Maximize'}
              title={winMaximized ? 'Restore' : 'Maximize'}
              onClick={() => window.wavy.window('maximize')}
            >
              <Icon name={winMaximized ? 'restore' : 'maximize'} size={12} />
            </button>
            <button
              type="button"
              className="win-btn win-btn-close"
              aria-label="Close window"
              title="Close window"
              onClick={() => window.wavy.window('close')}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="np-stage">
          <motion.section
            className={`np-card${railMode ? ' has-lyrics' : ''}`}
            initial={false}
            animate={expanded ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 26, scale: 0.975 }}
            transition={SPRING}
            aria-label="Now playing"
          >
            <div className="np-player flex min-w-0 flex-1 items-center">
              <CoverArt track={track} />

              <div className="np-readout flex min-w-0 flex-1 flex-col justify-center">
                <div className="np-meta" onContextMenu={openCurrentMenu}>
                  <motion.div
                    key={track.videoId}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5, delay: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="np-title-row">
                      <h1 className="np-title" title={track.title}>
                        {track.title}
                      </h1>
                      <div className="np-head-actions">
                        <button
                          type="button"
                          className={`np-room${roomLive ? ' is-live' : ''}`}
                          aria-label="Listen together"
                          title="Listen together"
                          onClick={() => useRoom.getState().setOpen(true)}
                        >
                          <Users size={18} strokeWidth={1.9} />
                          {roomLive && <span className="np-room-dot" aria-hidden="true" />}
                        </button>
                        <PipButton onClick={enterPip} />
                        <LikeButton liked={liked} onToggle={toggleLike} />
                      </div>
                    </div>
                    <div className="np-byline" hidden={!track.author && !track.album}>
                      {track.authorId ? (
                        <button
                          type="button"
                          className="row-link"
                          title={`Open ${track.author}`}
                          onClick={() => {
                            setExpanded(false);
                            openCollection({
                              id: track.authorId!,
                              kind: 'artist',
                              title: track.author,
                              subtitle: 'Artist',
                            });
                          }}
                        >
                          {track.author}
                        </button>
                      ) : track.author ? (
                        <span>{track.author}</span>
                      ) : null}
                      {track.album && (
                        <>
                          {track.author && <span className="np-dot" aria-hidden="true" />}
                          {track.albumId ? (
                            <button
                              type="button"
                              className="row-link"
                              title={`Open ${track.album}`}
                              onClick={() => {
                                setExpanded(false);
                                openCollection({
                                  id: track.albumId!,
                                  kind: 'album',
                                  title: track.album!,
                                  subtitle: 'Album',
                                });
                              }}
                            >
                              {track.album}
                            </button>
                          ) : (
                            <span>{track.album}</span>
                          )}
                        </>
                      )}
                    </div>
                  </motion.div>
                </div>

                <SeekBar
                  trackDuration={dur}
                  loading={loading}
                  qualityLabel={qualityLabel}
                  upgrading={qualityUpgrading}
                  onSeek={seek}
                />

                <div className="np-transport flex items-center justify-center gap-1.5">
                  <NpButton label={shuffle ? 'Shuffle on' : 'Shuffle off'} active={shuffle} onClick={toggleShuffle}>
                    <Shuffle size={19} />
                  </NpButton>
                  <NpButton label="Previous" className="np-skip" onClick={prev}>
                    <SkipBack size={25} fill="currentColor" />
                  </NpButton>
                  <motion.button
                    type="button"
                    className="np-play"
                    aria-label={playing ? 'Pause' : 'Play'}
                    title={playing ? 'Pause' : 'Play'}
                    onClick={toggle}
                    whileHover={reduce ? undefined : { scale: 1.04 }}
                    whileTap={reduce ? undefined : { scale: 0.94 }}
                    transition={SPRING}
                  >
                    <AnimatePresence initial={false}>
                      <motion.span
                        key={playing ? 'pause' : 'play'}
                        className="np-play-icon"
                        initial={{ opacity: 0, scale: 0.72, rotate: -18 }}
                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                        exit={{ opacity: 0, scale: 0.72, rotate: 18 }}
                        transition={{ duration: 0.17, ease: 'easeOut' }}
                      >
                        {playing ? (
                          <Pause size={26} fill="currentColor" strokeWidth={1.5} />
                        ) : (
                          <Play size={26} fill="currentColor" strokeWidth={1.5} className="ml-0.5" />
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </motion.button>
                  <NpButton label="Next" className="np-skip" onClick={next}>
                    <SkipForward size={25} fill="currentColor" />
                  </NpButton>
                  <NpButton label={`Repeat: ${repeat}`} active={repeat !== 'off'} onClick={cycleRepeat}>
                    {repeat === 'one' ? <Repeat1 size={19} /> : <Repeat size={19} />}
                  </NpButton>
                </div>

                <div className="np-bottom flex items-center gap-4">
                  <VolumeControl volume={volume} onVolume={setVolume} />
                  <div className="np-aux flex items-center gap-1">
                    {hasLyrics && (
                      <NpButton
                        label={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                        active={lyricsOpen}
                        onClick={toggleLyrics}
                      >
                        <Mic2 size={17} />
                      </NpButton>
                    )}
                    <NpButton
                      label="Queue"
                      active={fullQueueOpen}
                      className="player-queue-full"
                      onClick={() => setFullQueueOpen((v) => !v)}
                    >
                      <ListMusic size={17} />
                    </NpButton>
                    <TrackMenu
                      track={track}
                      label="More options for this song"
                      buttonClassName="np-menu-btn player-more-btn"
                    />
                  </div>
                </div>
              </div>
            </div>

            <aside
              className={`np-rail${railMode ? ' is-open' : ''}`}
              aria-hidden={!railMode}
              inert={!railMode ? true : undefined}
            >
              <div className="np-rail-inner">
                <AnimatePresence mode="wait" initial={false}>
                  {railMode === 'lyrics' ? (
                    <motion.div
                      key="lyrics"
                      className="np-rail-pane"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.22, ease: 'easeOut' }}
                    >
                      <div className="np-rail-head flex items-center gap-2.5">
                        <h2 className="np-rail-title">Lyrics</h2>
                        <LyricsSourcePicker />
                        <NpButton label="Hide lyrics" className="is-small" onClick={toggleLyrics}>
                          <X size={15} />
                        </NpButton>
                      </div>
                      <Lyrics />
                    </motion.div>
                  ) : (
                    <motion.div
                      key="queue"
                      className="np-rail-pane is-queue"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.22, ease: 'easeOut' }}
                    >
                      <QueuePanel onClose={() => setFullQueueOpen(false)} className="queue-rail" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </aside>
          </motion.section>
        </div>
      </motion.div>
    </div>
  );
}
