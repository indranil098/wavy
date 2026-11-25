import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import type React from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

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

const FALLBACK: Palette = { c1: '#6c5ce7', c2: '#3b3175' };

function hueOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const rgbCss = (r: number, g: number, b: number) =>
  `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

/**
 * Apple Music-style ambience: pull two dominant, saturated colors straight
 * out of the album art (tiny canvas, no deps) to drive the aurora backdrop.
 */
function extractPalette(src?: string): Promise<Palette> {
  return new Promise((resolve) => {
    if (!src) return resolve(FALLBACK);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        const buckets = new Map<number, { r: number; g: number; b: number; n: number; sat: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          if (max < 28 || max - min < 18) continue; // skip near-black & gray
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          const e = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0, sat: 0 };
          e.r += r; e.g += g; e.b += b; e.n += 1; e.sat += (max - min) / max;
          buckets.set(key, e);
        }

        const colors = [...buckets.values()]
          .map((e) => ({
            r: e.r / e.n, g: e.g / e.n, b: e.b / e.n,
            weight: (e.sat / e.n) * Math.log(e.n + 1),
            hue: hueOf(e.r / e.n, e.g / e.n, e.b / e.n)
          }))
          .sort((a, b) => b.weight - a.weight);

        if (!colors.length) return resolve(FALLBACK);
        const c1 = colors[0];
        const c2 =
          colors.find((c) => Math.abs(c.hue - c1.hue) > 40) ?? colors[colors.length - 1] ?? c1;
        resolve({ c1: rgbCss(c1.r, c1.g, c1.b), c2: rgbCss(c2.r, c2.g, c2.b) });
      } catch {
        resolve(FALLBACK);
      }
    };
    img.onerror = () => resolve(FALLBACK);
    img.src = src;
  });
}

export function FullPlayer() {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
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

  const track = queue[index];
  const thumb = track?.thumb;
  const [pal, setPal] = useState<Palette>(FALLBACK);

  useEffect(() => {
    let alive = true;
    extractPalette(thumb).then((p) => {
      if (alive) setPal(p);
    });
    return () => {
      alive = false;
    };
  }, [thumb]);

  if (!track) return null;

  const dur = duration || track.duration || 0;
  const fill = dur ? Math.min(100, (time / dur) * 100) : 0;

  return (
    <motion.div
      layoutId="player-shell"
      className="fullplayer"
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      transition={{ type: 'spring', damping: 24, stiffness: 260 }}
    >
      {/* living backdrop: art-derived aurora + blurred artwork + scrim */}
      <div className="fp-aurora" aria-hidden="true">
        <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
        <i style={{ background: `radial-gradient(closest-side, ${pal.c2}, transparent 70%)` }} />
        <i style={{ background: `radial-gradient(closest-side, ${pal.c1}, transparent 70%)` }} />
      </div>
      <div className="fp-bg" style={{ backgroundImage: `url(${thumb})` }} />
      <div className="fp-scrim" />

      <button className="fp-close" aria-label="Back" onClick={() => setExpanded(false)}>
        <Icon name="chevronDown" size={22} />
      </button>

      <motion.img
        layoutId="artwork"
        className="fp-art"
        src={thumb}
        alt=""
        draggable={false}
        transition={{ type: 'spring', damping: 24, stiffness: 260 }}
      />

      <div className="fp-meta">
        <span className="fp-title">{track.title}</span>
        <span className="fp-author">{track.author}</span>
        <span className="chip chip-lg">
          {loading
            ? 'loading…'
            : quality
              ? `${quality.codec} · ${(quality.sampleRate / 1000).toFixed(1)} kHz · ${quality.bitrate} kbps`
              : '—'}
        </span>
      </div>

      <div className="fp-seek">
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

      <div className="fp-controls">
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

      <div className="fp-vol">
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
    </motion.div>
  );
}
