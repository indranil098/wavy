import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { audio, useStore } from '../store';
import type { Track } from '../../../shared/types';
import { paletteThumb, trackThumb, upscaleThumb } from '../../../shared/thumbs';
import { Icon } from './Icons';
import { QueuePanel } from './QueuePanel';
import { TrackMenu } from './TrackMenu';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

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
function SmartArt({
  track,
  className,
  layoutId
}: {
  track: Track;
  className: string;
  /** framer shared-element id — the mini pill's art morphs into the full player's */
  layoutId?: string;
}) {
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
    <motion.img
      layoutId={layoutId}
      className={className}
      src={srcs[Math.min(idx, srcs.length - 1)]}
      onError={() => setIdx((v) => v + 1)}
      draggable={false}
      alt=""
    />
  );
}

/**
 * Apple-Music-style backdrop: four copies of the artwork at 112/82/54/34% of
 * the viewport, each spinning or orbiting at its own rate, then blurred and
 * oversaturated into a drifting field of the cover's own colours. Apple's web
 * player layers 125/80/50/25% copies and twists each in a shader; rotation
 * plus a long blur stands in for the twist at a fraction of the cost.
 */
function ArtGradient({ track, active }: { track: Track; active: boolean }) {
  const art = useMemo(() => trackThumb(track), [track.videoId, track.thumb]);
  return (
    <div
      className={`player-gradient ${active ? '' : 'is-idle'}`}
      style={{ '--art': `url("${art}")` } as React.CSSProperties}
    >
      <i className="g1" />
      <i className="g2" />
      <i className="g3" />
      <i className="g4" />
    </div>
  );
}

/* ------------------------------------------------------------------ lyrics */

const LINE_STEP = 56; // px per lyric line (line-height + gap)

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
      <span>Lyrics</span>
      <select value={provider} onChange={(e) => setProvider(e.target.value)} title="Lyrics provider">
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

  if (lyricsState !== 'ready' || !lyrics.length) {
    return (
      <div className="lyrics-empty">
        {lyricsState === 'loading' ? 'Looking for lyrics…' : 'No lyrics found for this track'}
      </div>
    );
  }

  // keep the active line anchored a bit above center; clamp within list bounds
  let offset = 0;
  if (synced && activeIdx >= 0) {
    const listEl = listRef.current;
    const viewH = listEl?.parentElement?.clientHeight ?? 600;
    offset = Math.max(0, activeIdx * LINE_STEP - viewH * 0.38);
  }

  return (
    <div className="lyrics-viewport">
      <div
        ref={listRef}
        className={`lyrics-list ${synced ? 'is-synced' : ''}`}
        style={{ transform: `translateY(-${offset}px)` }}
      >
        {lyrics.map((line, i) => {
          const dist = synced ? Math.abs(i - activeIdx) : 99;
          const sung = synced && i <= activeIdx;
          return (
            <div
              key={i}
              ref={(el) => {
                if (el) lineRefs.current.set(i, el);
                else lineRefs.current.delete(i);
              }}
              className={`lyrics-line ${i === activeIdx ? 'active' : ''}`}
              style={{
                filter: `blur(${Math.min(dist, 3) * 1.4}px)`,
                opacity: dist === 0 ? 1 : sung ? 0.55 : Math.max(0.28, 0.5 - dist * 0.04)
              } as React.CSSProperties}
              onClick={() => synced && seek(Math.max(0, line.time - 0.15))}
            >
              {isWord && line.words ? (
                line.words.map((w, j) => {
                  const past = i < activeIdx;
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
  // subscribed (not getState) so the two-column split appears the moment lyrics land
  const hasLyrics = useStore((s) => s.lyricsState === 'ready' && s.lyrics.length > 0);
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
      const next = !open;
      try {
        localStorage.setItem('wavy-lyrics-open', next ? '1' : '0');
      } catch {
        // a broken localStorage must not take the player down with it
      }
      return next;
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
  const fill = dur ? Math.min(100, (time / dur) * 100) : 0;

  const openCurrentMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openTrackMenu(track, anchorFromEvent(e), { nowPlaying: true });
  };

  const qualityLabel = !quality
    ? '—'
    : quality.kind === 'lossless'
      ? `FLAC · lossless`
      : `${quality.codec} · ${quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}`;

  return (
    <div
      className={`player ${expanded ? 'is-full' : 'is-mini'} ${hasLyrics && lyricsOpen ? 'has-lyrics' : ''}`}
      onClick={
        !expanded
          ? (e) => {
              // the pill opens on its background, art, or title — never when
              // the click belonged to one of its controls (or the menu that
              // those controls can spawn above it)
              const target = e.target instanceof Element ? e.target : null;
              if (target?.closest('button, input, .track-menu, .queue-anchor')) return;
              setExpanded(true);
            }
          : undefined
      }
    >
      {/* mini presentation — the pill bar; its artwork is the shared element */}
      <motion.div
        className="player-mini"
        onContextMenu={openCurrentMenu}
        animate={{ opacity: expanded ? 0 : 1, y: expanded ? 14 : 0, scale: expanded ? 0.94 : 1 }}
        transition={{ type: 'spring', damping: 20, stiffness: 260, mass: 0.9 }}
      >
        {!expanded && <SmartArt track={track} className="player-mini-art" layoutId="wavy-art" />}
        <div className="player-mini-meta">
          <span className="player-mini-title">{track.title}</span>
          <span className="player-mini-author">{track.author}</span>
        </div>
        <button
          className="ctl"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} size={20} />
        </button>
        <button
          className="ctl ctl-dim"
          aria-label="Next"
          onClick={(e) => {
            e.stopPropagation();
            next();
          }}
        >
          <Icon name="next" size={18} />
        </button>
        <button
          className="ctl ctl-dim player-queue-btn"
          aria-label="Queue"
          aria-expanded={miniQueueOpen}
          onClick={(e) => {
            e.stopPropagation();
            setMiniQueueOpen((v) => !v);
          }}
        >
          <Icon name="queue" size={17} />
        </button>
        <TrackMenu track={track} label="More options for this song" buttonClassName="player-more-btn" />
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

      {/* full presentation — Mochy "the bar IS the player": the pill's artwork
          morphs into the hero art via the shared layoutId */}
      <motion.div
        className="player-full"
        animate={{ opacity: expanded ? 1 : 0, scale: expanded ? 1 : 1.02 }}
        initial={false}
        transition={{ type: 'spring', damping: 22, stiffness: 240, mass: 0.9 }}
      >
        {/* the artwork gradient fades in only after the morph settles — four
            90px blurs painting mid-spring is the lag */}
        <div className="player-backdrop" aria-hidden="true">
          <motion.div
            className="player-gradient-wrap"
            initial={false}
            animate={{ opacity: expanded ? 1 : 0 }}
            transition={{ delay: expanded ? 0.28 : 0, duration: 0.55, ease: 'easeOut' }}
          >
            <AnimatePresence initial={false}>
              <motion.div
                key={track.videoId}
                className="player-gradient-fade"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.9, ease: 'easeInOut' }}
              >
                <ArtGradient track={track} active={expanded} />
              </motion.div>
            </AnimatePresence>
          </motion.div>
          <div className="player-flat" style={{ background: pal.c1 }} />
          <div className="player-scrim" />
        </div>

        {/* top bar */}
        <header className="player-topbar">
          <button className="player-close" aria-label="Close player" onClick={() => setExpanded(false)}>
            <Icon name="close" size={18} />
          </button>
          <div className="player-nowplaying">
            <span className="np-eyebrow">Now playing</span>
            <span className="np-album">{track.album ?? track.author}</span>
          </div>
          <div className="player-topbar-actions">
            {hasLyrics && (
              <button
                className={`ctl ctl-dim player-topbar-btn ${lyricsOpen ? 'is-accent' : ''}`}
                aria-label={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                aria-pressed={lyricsOpen}
                title={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                onClick={toggleLyrics}
              >
                <Icon name="lyrics" size={19} />
              </button>
            )}
            <button
              className="player-queue-full ctl ctl-dim player-topbar-btn"
              aria-label="Queue"
              aria-expanded={fullQueueOpen}
              title="Queue"
              onClick={() => setFullQueueOpen((v) => !v)}
            >
              <Icon name="queue" size={19} />
            </button>
            <TrackMenu track={track} label="More options for this song" buttonClassName="player-more-btn player-topbar-more" />
          </div>
        </header>

        {/* body */}
        <div className="player-body">
          <div className="player-left">
            {expanded && <SmartArt track={track} className="player-art" layoutId="wavy-art" />}
            <div className="player-meta">
              <div className="player-meta-text" onContextMenu={openCurrentMenu}>
                <span className="player-title">{track.title}</span>
                <span className="player-author">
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
                    track.author
                  )}
                  {track.album && track.albumId && (
                    <>
                      <span className="row-dot"> · </span>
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
                    </>
                  )}
                </span>
              </div>
              <div className="player-meta-actions">
                <button className={`ctl ${liked ? 'is-accent' : ''}`} aria-label="Like" onClick={toggleLike}>
                  <Icon name="heart" size={19} />
                </button>
              </div>
            </div>

            <div className="player-seek">
              <input
                type="range"
                min={0}
                max={dur}
                step={1}
                value={time}
                aria-label="Position"
                style={{ '--fill': `${fill}%` } as React.CSSProperties}
                onChange={(e) => seek(Number(e.target.value))}
              />
              <div className="player-seek-row">
                <span className="fp-time">{fmtTime(time)}</span>
                <span className="chip">{loading ? 'loading…' : qualityLabel}</span>
                <span className="fp-time">-{fmtTime(Math.max(0, dur - time))}</span>
              </div>
            </div>

            <div className="player-controls">
              <button
                className={`ctl ctl-dim ${shuffle ? 'is-accent' : ''}`}
                aria-label="Shuffle"
                onClick={toggleShuffle}
              >
                <Icon name="shuffle" size={20} />
              </button>
              <button className="ctl" aria-label="Previous" onClick={prev}>
                <Icon name="prev" size={26} />
              </button>
              <button className="ctl ctl-main" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
                <Icon name={playing ? 'pause' : 'play'} size={28} />
              </button>
              <button className="ctl" aria-label="Next" onClick={next}>
                <Icon name="next" size={26} />
              </button>
              <button
                className={`ctl ctl-dim ${repeat !== 'off' ? 'is-accent' : ''}`}
                aria-label={`Repeat: ${repeat}`}
                onClick={cycleRepeat}
              >
                <Icon name={repeat === 'one' ? 'repeatOne' : 'repeat'} size={20} />
              </button>
            </div>

            <div className="player-vol">
              <Icon name="volume" size={16} />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                aria-label="Volume"
                style={{ '--vfill': `${volume * 100}%` } as React.CSSProperties}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
              <span className="fp-time">{Math.round(volume * 100)}%</span>
            </div>
          </div>

          <div className="player-lyrics">
            <LyricsSourcePicker />
            <Lyrics />
          </div>
        </div>
      </motion.div>

      {/* the queue sheet is a sibling of the player, never a child: the player
          animates with transforms, and a transformed ancestor becomes the
          containing block for position: fixed — that is what clipped the
          drawer to a strip inside the top bar. */}
      <AnimatePresence>
        {expanded && fullQueueOpen && (
          <motion.div
            key="queue-backdrop"
            className="queue-sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setFullQueueOpen(false)}
          />
        )}
        {expanded && fullQueueOpen && (
          <motion.div
            key="queue-sheet"
            className="queue-sheet"
            initial={{ x: '104%' }}
            animate={{ x: 0 }}
            exit={{ x: '104%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 34, mass: 0.9 }}
          >
            <QueuePanel onClose={() => setFullQueueOpen(false)} className="queue-drawer" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
