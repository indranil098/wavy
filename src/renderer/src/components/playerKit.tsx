import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import * as SliderPrimitive from '@radix-ui/react-slider';
import type { Track } from '../../../shared/types';
import { upscaleThumb } from '../../../shared/thumbs';
import { frontDeck } from '../audio/decks';

/** The house spring: every motion in the player shares these numbers. */
export const SPRING = { type: 'spring', stiffness: 300, damping: 20 } as const;

export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Artwork with a fallback chain — yt3 thumb → i.ytimg variants.
 * `variant` picks a size appropriate to how the image is actually seen:
 * blurred backdrop/bloom copies don't need maxres (decode cost nobody can
 * see under 64px of blur), the mini pill only needs ~2x its 44px box.
 */
export function SmartArt({
  track,
  className,
  variant = 'full'
}: {
  track: Track;
  className: string;
  variant?: 'full' | 'bg' | 'mini';
}) {
  const srcs = useMemo(() => {
    const id = track.videoId;
    const chain =
      variant === 'bg'
        ? [`https://i.ytimg.com/vi/${id}/sddefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, `https://i.ytimg.com/vi/${id}/mqdefault.jpg`]
        : variant === 'mini'
          ? [upscaleThumb(track.thumb), `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`]
          : [
              upscaleThumb(track.thumb),
              `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
              `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
              `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
            ];
    return chain.filter(Boolean) as string[];
  }, [track.videoId, track.thumb, variant]);
  const [idx, setIdx] = useState(0);
  useEffect(() => setIdx(0), [srcs]);
  return (
    <img
      className={className}
      src={srcs[Math.min(idx, srcs.length - 1)]}
      onError={() => setIdx((v) => v + 1)}
      draggable={false}
      alt=""
      decoding="async"
      fetchPriority={variant === 'bg' ? 'low' : variant === 'mini' ? 'auto' : 'high'}
    />
  );
}

/**
 * The scrubbing slider itself, without the labels — shared by the full player's
 * SeekBar, the mini pill and the picture-in-picture card so a drag behaves
 * identically in all three. A drag holds a local draft and only commits on
 * release; keyboard steps commit live.
 */
export function SliderCore({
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
  // The store clock ticks at ~4Hz (`timeupdate`). While playing, read the
  // front deck's own clock on rAF so the fill glides at display rate — this
  // component is a leaf, so its 60fps re-render is cheap, unlike the whole
  // player tree the store tick used to drag along with it.
  const [smooth, setSmooth] = useState<number | null>(null);
  useEffect(() => {
    if (duration <= 0) return;
    let raf = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const el = frontDeck().el;
      if (!draggingRef.current && !el.paused && el.duration > 0) {
        const v = el.currentTime;
        setSmooth((prev) => (prev !== null && Math.abs(prev - v) < 0.001 ? prev : v));
      } else if (!draggingRef.current) {
        setSmooth((prev) => (prev === null ? prev : null));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [duration]);
  const value = Math.min(Math.max(draft ?? smooth ?? time, 0), max);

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
