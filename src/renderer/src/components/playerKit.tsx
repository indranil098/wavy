import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import * as SliderPrimitive from '@radix-ui/react-slider';
import type { Track } from '../../../shared/types';
import { upscaleThumb } from '../../../shared/thumbs';

/** The house spring: every motion in the player shares these numbers. */
export const SPRING = { type: 'spring', stiffness: 300, damping: 20 } as const;

export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Artwork with a fallback chain — yt3 thumb → i.ytimg variants. */
export function SmartArt({ track, className }: { track: Track; className: string }) {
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
