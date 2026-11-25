import type { StreamInfo, Track } from '../shared/types';
import { resolveFromSource } from './providers/streamSources';
import { resolveStream, streamCache } from './providers/youtube';

type StreamTrack = { videoId: string; title: string; author: string; album?: string; duration?: number };

/**
 * Resolve a stream from the configured source chain.
 * auto: Monochrome (lossless FLAC) → JioSaavn (320 AAC) → YouTube (opus).
 * Explicit sources still fall through to YouTube when they miss.
 */
export async function resolveForPlayback(
  videoId: string,
  track: StreamTrack | null,
  source: string
): Promise<StreamInfo | null> {
  if (source === 'youtube' || !track?.title) return resolveStream(videoId);

  const order: Array<'monochrome' | 'jiosaavn'> =
    source === 'auto' ? ['monochrome', 'jiosaavn'] : [source as 'monochrome' | 'jiosaavn'];
  for (const s of order) {
    const t0 = Date.now();
    const r = await resolveFromSource(s, track).catch((err) => {
      console.error(`[wavy] ${s} resolve error:`, String(err).slice(0, 120));
      return null;
    });
    if (r) {
      console.log(`[wavy] source=${s} → ${r.quality.codec} ${r.quality.bitrate}k vid=${videoId} (${Date.now() - t0}ms)`);
      streamCache.set(videoId, { url: r.url, quality: r.quality, ts: Date.now(), source: s, track });
      return { videoId, quality: r.quality };
    }
    console.log(`[wavy] source=${s} miss vid=${videoId} (${Date.now() - t0}ms)`);
  }
  return resolveStream(videoId);
}

/** Re-resolve when a cached source turns out to be dead/rate-limited. */
export async function rerouteOnFailure(videoId: string, failedSource?: string): Promise<StreamInfo | null> {
  const cached = streamCache.get(videoId);
  const track: StreamTrack | null = cached?.track ?? null;
  streamCache.delete(videoId);
  // try the remaining sources, then YouTube as the final safety net
  if (track) {
    const order: Array<'monochrome' | 'jiosaavn'> = failedSource
      ? (['monochrome', 'jiosaavn'].filter((s) => s !== failedSource) as Array<'monochrome' | 'jiosaavn'>)
      : ['jiosaavn', 'monochrome'];
    for (const s of order) {
      const r = await resolveFromSource(s, track).catch(() => null);
      if (r) {
        console.log(`[wavy] reroute → ${s} ${r.quality.codec}`);
        streamCache.set(videoId, { url: r.url, quality: r.quality, ts: Date.now(), source: s, track });
        return { videoId, quality: r.quality };
      }
    }
  }
  return resolveStream(videoId);
}

export type { Track };
