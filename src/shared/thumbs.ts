/**
 * YouTube image URLs carry a size token (`=w60-h60-l90-rj`, `=s48-c-k`, or a
 * path segment like `/s48-c-k`). youtubei.js sorts thumbnail lists widest-first,
 * so naive `slice(-1)` picks the smallest — the reason covers looked blurry.
 * These helpers are shared by the main-process parsers and the renderer so
 * persisted URLs get normalised at display time too.
 */

export const THUMB_SIZE = 544;

/** Artwork size used for palette extraction — 24px canvas, 96px source is plenty. */
export const THUMB_PALETTE_SIZE = 96;

export interface ThumbLike {
  url?: string;
  width?: number;
}

/** Widest thumbnail from a list (already width-sorted by youtubei.js). */
export function widestThumb(list: ThumbLike[] | undefined | null): string | undefined {
  if (!list?.length) return undefined;
  let best: ThumbLike | undefined;
  for (const t of list) {
    if (!t?.url) continue;
    if (!best || (t.width ?? 0) > (best.width ?? 0)) best = t;
  }
  return best?.url;
}

/** Rewrite every known YouTube size-token shape to the requested size. */
function setSize(url: string, size: number): string {
  // "=w60-h60-l90-rj" — googleusercontent style
  let out = url.replace(/=w\d+-h\d+/, `=w${size}-h${size}`);
  // "=s48-c-k" — token form (modifiers keep working since only the number moves)
  if (out === url) out = url.replace(/=s\d+/, `=s${size}`);
  // "/s48-c-k" — path-segment form (i.ytimg.com avatars, /vi/ paths)
  if (out === url) out = url.replace(/\/s\d+(?=[/-]|$)/, `/s${size}`);
  // "/w120-h120" — path-segment pair
  if (out === url) out = url.replace(/\/w\d+-h\d+/, `/w${size}-h${size}`);
  // "/w120" — bare width segment
  if (out === url) out = url.replace(/\/w\d+(?=\/|$)/, `/w${size}`);
  return out;
}

/** Rewrite a known YouTube image size token to a card-sized variant. */
export function upscaleThumb(url: string | undefined | null): string | undefined {
  return url ? setSize(url, THUMB_SIZE) : undefined;
}

/** Rewrite a size token down to the small variant used for palette work. */
export function paletteThumb(url: string | undefined | null): string | undefined {
  return url ? setSize(url, THUMB_PALETTE_SIZE) : undefined;
}

/**
 * Best-effort artwork for a track: the stored thumb upscaled, else the
 * canonical i.ytimg variant for its videoId (album lists and older persisted
 * sessions can carry no thumb at all).
 */
export function trackThumb(track: { videoId: string; thumb?: string }): string {
  if (track.thumb) return upscaleThumb(track.thumb) ?? track.thumb;
  // no videoId → nothing sensible to show; a quiet plate beats a broken URL
  if (!track.videoId) return 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  return `https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`;
}
