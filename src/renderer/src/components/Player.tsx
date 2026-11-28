import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, useReducedMotion } from 'framer-motion';
import * as SliderPrimitive from '@radix-ui/react-slider';
import {
  ChevronDown,
  Heart,
  ListMusic,
  Mic2,
  Minus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  X
} from 'lucide-react';
import { audio, useStore } from '../store';
import type { Track } from '../../../shared/types';
import { paletteThumb, trackThumb, upscaleThumb } from '../../../shared/thumbs';
import { QueuePanel } from './QueuePanel';
import { TrackMenu } from './TrackMenu';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

/** The house spring: every motion in the player shares these numbers. */
const SPRING = { type: 'spring', stiffness: 300, damping: 20 } as const;

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface Palette {
  c1: string;
  c2: string;
}

const FALLBACK: Palette = { c1: '#4a4276', c2: '#2a2547' };

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

const css = (r: number, g: number, b: number) => `rgb(${r | 0}, ${g | 0}, ${b | 0})`;

/**
 * Mochy rule: one artwork powers the whole identity. The extracted dominant
 * colour becomes the app accent (buttons, active states, chips) via CSS vars,
 * with the fixed token palette as fallback until a track loads.
 */
function applyArtAccent(pal: Palette): void {
  const m = pal.c1.match(/(\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return;
  const root = document.documentElement.style;
  root.setProperty('--accent', pal.c1);
  root.setProperty('--accent-rgb', `${m[1]}, ${m[2]}, ${m[3]}`);
}

function hueOf(r: number, g: number, b: number): number {
  const [h] = rgbToHsl(r, g, b);
  return h;
}

/**
 * Album-art palette: dominant-color bucketing on a tiny canvas (keeps distinct
 * hues instead of averaging busy covers into mud), then pear-desktop's
 * luminosity clamp. Second tone via hue shift. Neutral fallback on failure.
 * Results are cached per videoId — extraction is expensive and a re-render of
 * the same track must not recompute (or flash the previous track's colours).
 */
const paletteCache = new Map<string, Palette>();

async function extractPalette(src: string | undefined, videoId?: string): Promise<Palette> {
  if (videoId) {
    const hit = paletteCache.get(videoId);
    if (hit) return hit;
  }
  // small artwork is plenty for a 24px sampling canvas — the 544px data-URL
  // used to be fetched and decoded just to be averaged into 576 pixels
  const paletteSrc = paletteThumb(src);
  const load = async (url: string) => {
    const dataUrl = await window.wavy.imgdata(url);
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = dataUrl;
    });
  };

  const candidates = [
    ...(paletteSrc ? [paletteSrc] : []),
    ...(videoId ? [`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`] : [])
  ];

  for (const url of candidates) {
    try {
      const img = await load(url);
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);

      const buckets = new Map<number, { r: number; g: number; b: number; n: number; sat: number }>();
      for (let i = 0; i < data.length; i += 4) {
        const rr = data[i];
        const gg = data[i + 1];
        const bb = data[i + 2];
        const max = Math.max(rr, gg, bb);
        const min = Math.min(rr, gg, bb);
        if (max < 26 || max - min < 14) continue; // skip near-black & gray
        const key = ((rr >> 4) << 8) | ((gg >> 4) << 4) | (bb >> 4);
        const e = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0, sat: 0 };
        e.r += rr; e.g += gg; e.b += bb; e.n += 1; e.sat += (max - min) / max;
        buckets.set(key, e);
      }

      const colors = [...buckets.values()]
        .map((e) => ({
          r: e.r / e.n, g: e.g / e.n, b: e.b / e.n,
          weight: (e.sat / e.n) * Math.log(e.n + 1),
          hue: hueOf(e.r / e.n, e.g / e.n, e.b / e.n)
        }))
        .sort((a, b) => b.weight - a.weight);
      if (!colors.length) continue;

      // luminosity clamp (pear-desktop)
      let [r1, g1, b1] = [colors[0].r, colors[0].g, colors[0].b];
      for (let i = 0; i < 20; i++) {
        const lum = (0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1) / 255;
        if (lum <= 0.34) break;
        r1 *= 0.86; g1 *= 0.86; b1 *= 0.86;
      }
      const second = colors.find((c) => Math.abs(c.hue - colors[0].hue) > 40) ?? colors[colors.length - 1];
      let [r2, g2, b2] = [second.r, second.g, second.b];
      for (let i = 0; i < 20; i++) {
        const lum = (0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2) / 255;
        if (lum <= 0.26) break;
        r2 *= 0.84; g2 *= 0.84; b2 *= 0.84;
      }
      const pal = { c1: css(r1, g1, b1), c2: css(r2, g2, b2) };
      if (videoId) {
        paletteCache.set(videoId, pal);
        if (paletteCache.size > 120) {
          const oldest = paletteCache.keys().next().value;
          if (oldest !== undefined) paletteCache.delete(oldest);
        }
      }
      return pal;
    } catch {
      continue; // tainted canvas or dead URL — try next
    }
  }
  return FALLBACK;
}

/** Artwork with a fallback chain — yt3 thumb → i.ytimg variants. */
function SmartArt({ track, className }: { track: Track; className: string }) {
  const srcs = useMemo(
    () =>
      [
        upscaleThumb(track.thumb),
        `https://i.ytimg.com/vi/${track.videoId}/maxresdefault.jpg`,
        `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`,
        `https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`
      ].filter(Boolean) as string[],
    [track.videoId, track.thumb]
  );
  const [idx, setIdx] = useState(0);
  useEffect(() => setIdx(0), [srcs]);
  return (
    <img
      className={className}
      src={srcs[Math.min(idx, srcs.length - 1)]}
      onError={() => setIdx((v) => v + 1)}
      draggable={false}
      alt=""
    />
  );
}

/* ------------------------------------------------------------------ lyrics */

// fallback only — the live line box is measured from the DOM (the rail's type
// scale moves with the viewport), and the scroll anchor is computed from it
const LINE_STEP = 64;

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

function Lyrics() {
  const lyrics = useStore((s) => s.lyrics);
  const lyricsState = useStore((s) => s.lyricsState);
  const time = useStore((s) => s.time);
  const seek = useStore((s) => s.seek);
  const listRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const activeIdxRef = useRef(-1);

  const synced = lyrics.length > 0 && lyrics[0].time >= 0;
  const isWord = synced && lyrics.some((l) => l.words?.length);

  const activeIdx = useMemo(() => {
    if (!synced) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.length; i++) {
      if (lyrics[i].time <= time + 0.25) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, time, synced]);

  activeIdxRef.current = activeIdx;

  // The line the rail is watching. Until the first timestamp nothing is
  // "active" yet — anchoring on the opening line keeps the lyrics in the
  // middle from the first frame instead of a dim smear against the top edge.
  const anchorIdx = synced ? Math.max(activeIdx, 0) : -1;

  // karaoke sweep — 60fps fill driven straight from the audio clock
  useEffect(() => {
    if (!isWord) return;
    let raf = 0;
    const tick = () => {
      const t = audio.currentTime * 1000;
      const el = lineRefs.current.get(activeIdxRef.current);
      if (el) {
        el.querySelectorAll<HTMLSpanElement>('.kw').forEach((sp) => {
          const s = Number(sp.dataset.start);
          const e = Number(sp.dataset.end);
          const p = Math.min(1, Math.max(0, (t - s) / Math.max(1, e - s)));
          sp.style.setProperty('--p', `${(p * 100).toFixed(1)}%`);
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isWord, activeIdx]);

  // fit long lines like Apple Music — shrink font until the line fits
  useLayoutEffect(() => {
    const nodes = listRef.current?.querySelectorAll<HTMLDivElement>('.lyrics-line');
    if (!nodes) return;
    nodes.forEach((el) => {
      el.style.fontSize = '';
      const sw = el.scrollWidth;
      const cw = el.clientWidth;
      if (sw > cw && cw > 0) {
        const f = Math.max(0.6, cw / sw);
        el.style.fontSize = `calc(${getComputedStyle(el).fontSize} * ${f.toFixed(3)})`;
      }
    });
  }, [lyrics, lyricsState]);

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
  const offset = anchorIdx > 0 ? anchorIdx * metrics.step : 0;

  return (
    <div className="lyrics-viewport">
      <div
        ref={listRef}
        className={`lyrics-list ${synced ? 'is-synced' : ''}`}
        style={{
          transform: `translateY(-${offset}px)`,
          paddingTop: centerPad,
          paddingBottom: centerPad
        }}
      >
        {lyrics.map((line, i) => {
          const dist = synced ? Math.abs(i - anchorIdx) : 99;
          const sung = synced && i < anchorIdx;
          return (
            <div
              key={i}
              ref={(el) => {
                if (el) lineRefs.current.set(i, el);
                else lineRefs.current.delete(i);
              }}
              className={`lyrics-line ${i === anchorIdx ? 'active' : ''}`}
              style={{
                filter: `blur(${Math.min(dist, 3) * 1.4}px)`,
                opacity: dist === 0 ? 1 : sung ? 0.55 : Math.max(0.28, 0.5 - dist * 0.04)
              } as React.CSSProperties}
              onClick={() => synced && seek(Math.max(0, line.time - 0.15))}
            >
              {isWord && line.words ? (
                line.words.map((w, j) => {
                  // the opening line reads fully before the song reaches it
                  const past = i < anchorIdx || (i === anchorIdx && activeIdx < 0);
                  const active = i === activeIdx;
                  return (
                    <span
                      key={j}
                      className="kw"
                      data-start={w.start}
                      data-end={w.end}
                      style={
                        (past ? { '--p': '100%' } : active ? {} : { '--p': '0%' }) as React.CSSProperties
                      }
                    >
                      {w.text}
                    </span>
                  );
                })
              ) : (
                line.text
              )}
            </div>
          );
        })}
      </div>
    </div>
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
    size: i % 3 === 0 ? 3 : 2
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

function NpButton({
  label,
  onClick,
  active,
  className = '',
  children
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
 * The record. Rotation is driven from the audio clock's own rAF rather than a
 * CSS animation so it can freeze exactly where it is when playback pauses —
 * and never starts at all for reduced-motion listeners.
 */
function Vinyl({ track, spinning }: { track: Track; spinning: boolean }) {
  const reduce = useReducedMotion();
  const rotate = useMotionValue(0);
  const DEGREES_PER_SECOND = 9; // 40 seconds per revolution

  useAnimationFrame((_, delta) => {
    if (!spinning || reduce) return;
    const step = (Math.min(delta, 64) / 1000) * DEGREES_PER_SECOND;
    rotate.set((rotate.get() + step) % 360);
  });

  return (
    <div className="np-disc-wrap" onContextMenu={(e) => e.preventDefault()}>
      <motion.div className="np-disc" style={{ rotate }}>
        <SmartArt track={track} className="np-disc-art" />
        <div className="np-disc-grooves" />
        <div className="np-disc-ring" />
        <div className="np-disc-hole" />
      </motion.div>
      <div className="np-disc-sheen" />
    </div>
  );
}

/**
 * The scrubbing slider itself, without the labels — shared by the full player's
 * SeekBar and the mini pill so a drag behaves identically in both. A drag holds
 * a local draft and only commits on release; keyboard steps commit live.
 */
function SliderCore({
  time,
  duration,
  onSeek,
  className = ''
}: {
  time: number;
  duration: number;
  onSeek: (seconds: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const max = Math.max(duration, 0.001);
  const value = Math.min(Math.max(draft ?? time, 0), max);

  return (
    <SliderPrimitive.Root
      className={`np-seek${dragging ? ' is-dragging' : ''}${className ? ' ' + className : ''}`}
      value={[value]}
      min={0}
      max={max}
      step={0.1}
      disabled={duration <= 0}
      onPointerDownCapture={() => {
        draggingRef.current = true;
        setDragging(true);
      }}
      onValueChange={([v]) => {
        setDraft(v);
        // keyboard steps arrive without a pointer, so commit them live
        if (!draggingRef.current) onSeek(v);
      }}
      onValueCommit={([v]) => {
        draggingRef.current = false;
        setDragging(false);
        setDraft(null);
        onSeek(v);
      }}
    >
      <SliderPrimitive.Track className="np-seek-track">
        <SliderPrimitive.Range className="np-seek-range" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb asChild aria-label="Seek">
        <motion.span
          className="np-seek-thumb"
          animate={{ scale: dragging ? 1.2 : 1 }}
          transition={SPRING}
        />
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );
}

function SeekBar({
  time,
  duration,
  loading,
  qualityLabel,
  onSeek
}: {
  time: number;
  duration: number;
  loading: boolean;
  qualityLabel: string;
  onSeek: (seconds: number) => void;
}) {
  return (
    <div className="np-seek-block">
      <SliderCore time={time} duration={duration} onSeek={onSeek} />
      <div className="np-seek-times flex items-center gap-3">
        <span className="np-time">{fmtTime(time)}</span>
        <span className="np-quality">{loading ? 'Buffering' : qualityLabel}</span>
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
  const expanded = useStore((s) => s.expanded);
  const track = useStore((s) => s.queue[s.index]);
  const playing = useStore((s) => s.playing);
  const loading = useStore((s) => s.loading);
  const time = useStore((s) => s.time);
  const duration = useStore((s) => s.duration);
  const quality = useStore((s) => s.quality);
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

  const [pal, setPal] = useState<Palette>(FALLBACK);
  const thumb = track?.thumb;
  const videoId = track?.videoId;

  useEffect(() => {
    // never show the previous track's colours — reset first, then reuse the
    // cached palette when we have one
    const cached = videoId ? paletteCache.get(videoId) : undefined;
    setPal(cached ?? FALLBACK);
    if (cached) {
      applyArtAccent(cached);
      return;
    }
    let alive = true;
    extractPalette(thumb, videoId).then((p) => {
      if (alive) {
        setPal(p);
        applyArtAccent(p);
      }
    });
    return () => {
      alive = false;
    };
  }, [thumb, videoId]);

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
        artwork: art ? [{ src: art, sizes: '544x544' }] : []
      });
    } catch {
      // older Chromium without MediaMetadata — nothing to do
    }
  }, [track]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: [MediaSessionAction, (d: MediaSessionActionDetails) => void][] = [
      ['play', () => { const s = useStore.getState(); if (!s.playing) s.toggle(); }],
      ['pause', () => { const s = useStore.getState(); if (s.playing) s.toggle(); }],
      ['previoustrack', () => useStore.getState().prev()],
      ['nexttrack', () => useStore.getState().next()],
      [
        'seekto',
        (d) => {
          if (typeof d.seekTime === 'number') useStore.getState().seek(Math.max(0, d.seekTime));
        }
      ],
      ['seekbackward', () => { const s = useStore.getState(); s.seek(Math.max(0, s.time - 10)); }],
      [
        'seekforward',
        () => {
          const s = useStore.getState();
          s.seek(Math.min(s.duration || s.time + 10, s.time + 10));
        }
      ]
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

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.min(Math.max(time, 0), duration)
      });
    } catch {
      // some sources report a duration before the stream settles
    }
  }, [time, duration]);

  if (!track) return null;

  const dur = duration || track.duration || 0;

  const openCurrentMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openTrackMenu(track, anchorFromEvent(e), { nowPlaying: true });
  };

  const qualityLabel = !quality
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
      className={`player ${expanded ? 'is-full' : 'is-mini'}`}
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
        aria-hidden={expanded}
        inert={expanded ? true : undefined}
        animate={{ opacity: expanded ? 0 : 1, y: expanded ? 14 : 0, scale: expanded ? 0.94 : 1 }}
        transition={SPRING}
      >
        <div className="player-mini-top">
          {!expanded && (
            <SmartArt track={track} className={`player-mini-art${playing ? ' is-spinning' : ''}`} />
          )}
          <div className="player-mini-meta">
            <span className="player-mini-title">{track.title}</span>
            <span className="player-mini-author">{track.author}</span>
          </div>
          <NpButton label="Previous" onClick={prev}>
            <SkipBack size={17} fill="currentColor" />
          </NpButton>
          <NpButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>
            {playing ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" />
            )}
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
          <TrackMenu
            track={track}
            label="More options for this song"
            buttonClassName="np-menu-btn player-more-btn"
          />
        </div>

        {/* the bar is the only transport on non-player pages, so it carries the
            real timing readout rather than a decorative fill */}
        <div className="player-mini-bottom">
          <span className="player-mini-time">{fmtTime(time)}</span>
          <SliderCore
            time={time}
            duration={dur}
            onSeek={seek}
            className="np-seek-mini"
          />
          <span className="player-mini-time is-right">
            -{fmtTime(Math.max(0, dur - time))}
          </span>
        </div>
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
          <div className="np-flat" style={{ background: pal.c1 }} />
          <AnimatePresence initial={false}>
            <motion.div
              key={track.videoId}
              className="np-bg-layer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.8, ease: 'easeInOut' }}
            >
              <SmartArt track={track} className="np-bg-art" />
            </motion.div>
          </AnimatePresence>
          <div className="np-bg-tint" />
          <div className="np-bg-veil" />
          <div className="np-noise" />
        </div>

        <header className="np-chrome">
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
              aria-label="Maximize"
              title="Maximize"
              onClick={() => window.wavy.window('maximize')}
            >
              <Square size={11} />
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
              <Vinyl track={track} spinning={expanded && playing} />

              <div className="np-readout flex min-w-0 flex-1 flex-col justify-center">
                <div className="np-meta" onContextMenu={openCurrentMenu}>
                  <motion.div
                    key={track.videoId}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="np-title-row">
                      <h1 className="np-title" title={track.title}>
                        {track.title}
                      </h1>
                      <LikeButton liked={liked} onToggle={toggleLike} />
                    </div>
                    <div className="np-byline">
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
                              subtitle: 'Artist'
                            });
                          }}
                        >
                          {track.author}
                        </button>
                      ) : (
                        <span>{track.author}</span>
                      )}
                      {track.album && (
                        <>
                          <span className="np-dot" aria-hidden="true" />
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
                                  subtitle: 'Album'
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
                  time={time}
                  duration={dur}
                  loading={loading}
                  qualityLabel={qualityLabel}
                  onSeek={seek}
                />

                <div className="np-transport flex items-center justify-center gap-1.5">
                  <NpButton
                    label={shuffle ? 'Shuffle on' : 'Shuffle off'}
                    active={shuffle}
                    onClick={toggleShuffle}
                  >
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
                  <NpButton
                    label={`Repeat: ${repeat}`}
                    active={repeat !== 'off'}
                    onClick={cycleRepeat}
                  >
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
