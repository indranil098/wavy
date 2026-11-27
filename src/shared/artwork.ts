/**
 * The artwork CDN pipeline, ported from BitChord's measured system
 * (web/app/src/lib/artwork.ts):
 *
 * googleusercontent resizes on demand and answers bursts of uncached sizes
 * with 429 per Referer (measured there: 68 of 73 artwork requests on a page
 * refused when each asked for its exact displayed size). Snapping to the
 * square sizes YouTube Music's own pages request keeps requests on cached
 * variants; dropping the Referer avoids the throttle entirely.
 */

const SQUARE_SIZES = [60, 120, 226, 544, 1200];

const RESIZABLE = /googleusercontent\.com|ggpht\.com/;

/** A square artwork at an exact pixel size. */
export function artworkAtPixels(url: string, px: number): string {
  if (!RESIZABLE.test(url)) return url;
  return `${url.replace(/=[^/=]*$/, '')}=w${px}-h${px}-l90-rj`;
}

/**
 * Asks the CDN for a size close to what's displayed: the smallest standard
 * size at least as large as the rendered pixels (DPR-aware, capped ×3).
 * Non-square artwork and i.ytimg.com thumbnails are fixed sizes and pass
 * through unchanged.
 */
export function sizedArtwork(url: string, cssPx: number, aspect = 1): string {
  if (!RESIZABLE.test(url) || Math.abs(aspect - 1) > 0.01) return url;
  const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
  const needed = Math.ceil(cssPx * dpr);
  const size = SQUARE_SIZES.find((s) => s >= needed) ?? SQUARE_SIZES[SQUARE_SIZES.length - 1];
  return artworkAtPixels(url, size);
}
