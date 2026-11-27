/**
 * Sniffed/derived MIME types per videoId, owned by one module so every writer
 * (protocol handler, resolver reroutes, YouTube re-resolves) agrees on when a
 * cached answer stops being true. Unbounded Maps here used to serve a stale
 * FLAC label on an AAC body → "Format error" from the media pipeline.
 */

const CAP = 500;
const TTL = 60 * 60 * 1000; // a sniffed type only has to survive the playback session

const cache = new Map<string, { mime: string; ts: number }>();

export function getMime(videoId: string): string | null {
  const hit = cache.get(videoId);
  if (!hit) return null;
  if (Date.now() - hit.ts > TTL) {
    cache.delete(videoId);
    return null;
  }
  // re-insert for LRU ordering
  cache.delete(videoId);
  cache.set(videoId, hit);
  return hit.mime;
}

export function setMime(videoId: string, mime: string): void {
  cache.delete(videoId);
  cache.set(videoId, { mime, ts: Date.now() });
  while (cache.size > CAP) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Call whenever the cached stream for a videoId changes — the old sniff is void. */
export function invalidateMime(videoId: string): void {
  cache.delete(videoId);
}
