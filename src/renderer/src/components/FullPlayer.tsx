import { motion } from 'framer-motion';
import type React from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function FullPlayer() {
  const queue = useStore((s) => s.queue);
  const index = useStore((s) => s.index);
  const playing = useStore((s) => s.playing);
  const loading = useStore((s) => s.loading);
  const time = useStore((s) => s.time);
  const duration = useStore((s) => s.duration);
  const quality = useStore((s) => s.quality);
  const toggle = useStore((s) => s.toggle);
  const next = useStore((s) => s.next);
  const prev = useStore((s) => s.prev);
  const seek = useStore((s) => s.seek);
  const setExpanded = useStore((s) => s.setExpanded);

  const track = queue[index];
  if (!track) return null;

  const dur = duration || track.duration || 0;
  const fill = dur ? Math.min(100, (time / dur) * 100) : 0;

  return (
    <motion.div
      layoutId="player-shell"
      className="fullplayer"
      transition={{ type: 'spring', damping: 24, stiffness: 260 }}
    >
      <div className="fp-bg" style={{ backgroundImage: `url(${track.thumb})` }} />
      <div className="fp-scrim" />

      <button className="fp-close" aria-label="Back" onClick={() => setExpanded(false)}>
        <Icon name="chevronDown" size={22} />
      </button>

      <motion.img
        layoutId="artwork"
        className="fp-art"
        src={track.thumb}
        alt=""
        draggable={false}
        transition={{ type: 'spring', damping: 24, stiffness: 260 }}
      />

      <div className="fp-meta">
        <span className="fp-title">{track.title}</span>
        <span className="fp-author">{track.author}</span>
        <span className="chip chip-lg">
          {loading ? 'loading…' : quality ? `${quality.codec} · ${(quality.sampleRate / 1000).toFixed(1)} kHz · ${quality.bitrate} kbps` : '—'}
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
    </motion.div>
  );
}
