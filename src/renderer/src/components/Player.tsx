import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { audio, useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';
import { QueuePanel } from './QueuePanel';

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

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h /= 360;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}

const css = (r: number, g: number, b: number) => `rgb(${r | 0}, ${g | 0}, ${b | 0})`;

function hueOf(r: number, g: number, b: number): number {
  const [h] = rgbToHsl(r, g, b);
  return h;
}

/**
 * Album-art palette: dominant-color bucketing on a tiny canvas (keeps distinct
 * hues instead of averaging busy covers into mud), then pear-desktop's
 * luminosity clamp. Second tone via hue shift. Neutral fallback on failure.
 */
async function extractPalette(src: string | undefined, videoId?: string): Promise<Palette> {
  // images are proxied as data-URLs through main — canvas can never be tainted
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
    ...(src ? [src] : []),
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
      return { c1: css(r1, g1, b1), c2: css(r2, g2, b2) };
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
        track.thumb,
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
  const toggle = useStore((s) => s.toggle);
  const next = useStore((s) => s.next);
  const prev = useStore((s) => s.prev);
  const seek = useStore((s) => s.seek);
  const setVolume = useStore((s) => s.setVolume);
  const toggleShuffle = useStore((s) => s.toggleShuffle);
  const cycleRepeat = useStore((s) => s.cycleRepeat);
  const toggleLike = useStore((s) => s.toggleLike);
  const setExpanded = useStore((s) => s.setExpanded);
  const [queueOpen, setQueueOpen] = useState(false);

  const [pal, setPal] = useState<Palette>(FALLBACK);
  const thumb = track?.thumb;
  const videoId = track?.videoId;

  useEffect(() => {
    let alive = true;
    extractPalette(thumb, videoId).then((p) => {
      if (alive) setPal(p);
    });
    return () => {
      alive = false;
    };
  }, [thumb, videoId]);

  useEffect(() => {
    audio.volume = volume;
  }, [volume, track?.videoId]);

  if (!track) return null;

  const dur = duration || track.duration || 0;
  const fill = dur ? Math.min(100, (time / dur) * 100) : 0;
  const hasLyrics = useStore.getState().lyricsState === 'ready';

  const qualityLabel = !quality
    ? '—'
    : quality.kind === 'lossless'
      ? `FLAC · lossless`
      : `${quality.codec} · ${quality.bitrate ? `${quality.bitrate} kbps` : `${(quality.sampleRate / 1000).toFixed(1)} kHz`}`;

  return (
    <div
      className={`player ${expanded ? 'is-full' : 'is-mini'} ${hasLyrics ? 'has-lyrics' : ''}`}
      onClick={!expanded ? () => setExpanded(true) : undefined}
    >
      {/* mini presentation */}
      <div className="player-mini">
        <SmartArt track={track} className="player-mini-art" />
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
          aria-label="Up next"
          onClick={(e) => {
            e.stopPropagation();
            setQueueOpen((v) => !v);
          }}
        >
          <Icon name="library" size={17} />
        </button>
        {queueOpen && (
          <div className="queue-anchor">
            <QueuePanel onClose={() => setQueueOpen(false)} className="queue-pop" />
          </div>
        )}
      </div>

      {/* full presentation — Apple Music full-screen layout */}
      <div className="player-full">
        {/* living backdrop, tinted by the artwork */}
        <div className="player-backdrop" aria-hidden="true">
          <div
            className="player-wash"
            style={{ background: `linear-gradient(160deg, ${pal.c1} 0%, ${pal.c2} 55%, #0b0b0f 130%)` }}
          />
          <div className="player-aurora">
            <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
            <i style={{ background: `radial-gradient(closest-side, ${pal.c2}, transparent 70%)` }} />
            <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
            <i style={{ background: `radial-gradient(closest-side, ${pal.c2}, transparent 70%)` }} />
          </div>
          <div className="player-scrim" />
        </div>

        {/* top bar */}
        <header className="player-topbar">
          <button className="player-close" aria-label="Back" onClick={() => setExpanded(false)}>
            <Icon name="chevronDown" size={22} />
          </button>
          <div className="player-nowplaying">
            <span className="np-eyebrow">Now playing</span>
            <span className="np-album">{track.album ?? track.author}</span>
          </div>
          <div className="player-topbar-spacer" />
          <button
            className="player-queue-full ctl ctl-dim"
            aria-label="Up next"
            onClick={() => setQueueOpen((v) => !v)}
          >
            <Icon name="library" size={20} />
          </button>
          {queueOpen && <QueuePanel onClose={() => setQueueOpen(false)} className="queue-drawer" />}
        </header>

        {/* body */}
        <div className="player-body">
          <div className="player-left">
            <SmartArt track={track} className="player-art" />
            <div className="player-meta">
              <div className="player-meta-text">
                <span className="player-title">{track.title}</span>
                <span className="player-author">
                  {track.album ? `${track.album} · ${track.author}` : track.author}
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
      </div>
    </div>
  );
}
