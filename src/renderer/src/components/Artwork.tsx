import { useState } from 'react';
import { sizedArtwork } from '../../../shared/artwork';

/**
 * Artwork, ported from BitChord's Artwork.tsx on top of our blur-up reveal:
 * - the CDN is asked for the displayed size (snapped to cached variants)
 * - `referrerPolicy="no-referrer"` — googleusercontent 429s bursts of
 *   hotlinked images by Referer (the broken search thumbnails)
 * - a failed load retries once after a pause, then falls back to the
 *   original URL
 * - a blurred plate until the image decodes, then our blur-up sharpen
 */
export function Artwork({
  src,
  displayWidth,
  className,
  eager
}: {
  src: string;
  /** the CSS pixel width it renders at, so the CDN is asked for that size */
  displayWidth: number;
  className?: string;
  eager?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const sized = sizedArtwork(src, displayWidth);
  const url = attempt >= 2 || sized === src ? src : sized;
  return (
    <img
      key={`${url}#${attempt}`}
      className={`${className} blurup ${loaded ? 'loaded' : ''}`}
      src={url}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => {
        if (attempt === 0) setTimeout(() => setAttempt(1), 1500);
        else if (attempt === 1 && url !== src) setAttempt(2);
      }}
    />
  );
}
