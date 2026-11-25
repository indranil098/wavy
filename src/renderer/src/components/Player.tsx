import { FastAverageColor } from 'fast-average-color';
import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import { audio, useStore } from '../store';
import type { Track } from '../../../shared/types';
import { Icon } from './Icons';

const fac = new FastAverageColor();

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

/** rgb → hsl → rgb helpers for deriving the second tone */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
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

/**
 * Album-art palette, following pear-desktop's album-color-theme approach:
 * fast-average-color for extraction, then darken + luminosity-clamp so the
 * color always works on a dark player, and derive a second tone by hue shift.
 * Degrades to a neutral fallback on any failure.
 */
async function extractPalette(src?: string): Promise<Palette> {
  if (!src) return FALLBACK;
  try {
    const result = await fac.getColorAsync(src, { crossOrigin: 'anonymous' });
    if (result.error) return FALLBACK;
    let [r, g, b] = [result.rgb[0], result.rgb[1], result.rgb[2]];

    // clamp luminosity (pear darkens until luminosity <= 0.5)
    for (let i = 0; i < 20; i++) {
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (lum <= 0.42) break;
      r *= 0.88; g *= 0.88; b *= 0.88;
    }

    const [h, s, l] = rgbToHsl(r, g, b);
    const [r2, g2, b2] = hslToRgb((h + 45) % 360, Math.min(1, s * 1.1), Math.max(0.12, l * 0.75));
    return { c1: css(r, g, b), c2: css(r2, g2, b2) };
  } catch {
    return FALLBACK;
  }
}

/**
 * Artwork with a fallback chain — the search thumbnail (yt3) can 404 for some
 * releases, so we fall through to the ever-available i.ytimg.com variants.
 */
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

/**
 * The player. ONE always-mounted component with two presentation states
 * (mini pill / full screen) — no shared-element morphs, no mount/unmount
 * races. Presentation is pure CSS transitions; state lives in the store.
 * This is the same shape mature desktop players use for expandable players.
 */
export function Player() {
  const expanded = useStore((s) => s.expanded);
  const track = useStore((s) => s.queue[s.index]);
  const playing = useStore((s) => s.playing);
  const loading = useStore((s) => s.loading);
  const time = useStore((s) => s.time);
  const duration = useStore((s) => s.duration);
  const quality = useStore((s) => s.quality);
  const volume = useStore((s) => s.volume);
  const toggle = useStore((s) => s.toggle);
  const next = useStore((s) => s.next);
  const prev = useStore((s) => s.prev);
  const seek = useStore((s) => s.seek);
  const setVolume = useStore((s) => s.setVolume);
  const setExpanded = useStore((s) => s.setExpanded);

  const [pal, setPal] = useState<Palette>(FALLBACK);
  const thumb = track?.thumb;

  useEffect(() => {
    let alive = true;
    extractPalette(thumb).then((p) => {
      if (alive) setPal(p);
    });
    return () => {
      alive = false;
    };
  }, [thumb]);

  // volume is always authoritative from the store — never drifts after track changes
  useEffect(() => {
    audio.volume = volume;
  }, [volume, track?.videoId]);

  if (!track) return null;

  const dur = duration || track.duration || 0;
  const fill = dur ? Math.min(100, (time / dur) * 100) : 0;

  return (
    <div
      className={`player ${expanded ? 'is-full' : 'is-mini'}`}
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
      </div>

      {/* full presentation */}
      <div className="player-full">
        <div className="player-backdrop" aria-hidden="true">
          <div className="player-aurora">
            <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
            <i style={{ background: `radial-gradient(closest-side, ${pal.c2}, transparent 70%)` }} />
            <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
          </div>
          <div className="player-blur" style={{ backgroundImage: `url(${thumb})` }} />
          <div className="player-scrim" />
        </div>

        <button
          className="player-close"
          aria-label="Back"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(false);
          }}
        >
          <Icon name="chevronDown" size={22} />
        </button>

        <SmartArt track={track} className="player-art" />

        <div className="player-content">
          <div className="player-meta">
            <span className="player-title">{track.title}</span>
            <span className="player-author">{track.author}</span>
            <span className="chip chip-lg">
              {loading
                ? 'loading…'
                : quality
                  ? `${quality.codec} · ${(quality.sampleRate / 1000).toFixed(1)} kHz · ${quality.bitrate} kbps`
                  : '—'}
            </span>
          </div>

          <div className="player-seek">
            <span className="fp-time">{fmtTime(time)}</span>
            <input
              type="range"
              min={0}
              max={dur}
              step={1}
              value={time}
              style={{ '--fill': `${fill}%` } as React.CSSProperties}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <span className="fp-time">{fmtTime(dur)}</span>
          </div>

          <div className="player-controls">
            <button className="ctl" aria-label="Previous" onClick={prev}>
              <Icon name="prev" size={26} />
            </button>
            <button className="ctl ctl-main" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
              <Icon name={playing ? 'pause' : 'play'} size={26} />
            </button>
            <button className="ctl" aria-label="Next" onClick={next}>
              <Icon name="next" size={26} />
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
      </div>
    </div>
  );
}
