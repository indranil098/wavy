import type { StreamInfo, Track } from '../shared/types';
import { MIN_CONFIDENCE, resolveFromSource } from './providers/streamSources';
import { cacheStream, resolveStream, streamCache, lookupVideoMetadata } from './providers/youtube';
import { invalidateMime } from './mimeCache';

type StreamTrack = {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
  isrc?: string;
};

/**
 * Fill in the identifiers the matcher depends on. Feed plays arrive with only a
 * title and a composite subtitle, which used to leave the duration check off
 * entirely and let a wrong Monochrome/JioSaavn match through.
 */
async function enrich(track: StreamTrack): Promise<StreamTrack> {
  if (track.duration && track.author && track.album) return track;
  const meta = await lookupVideoMetadata(track.videoId).catch(() => null);
  if (!meta) return track;
  return {
    ...track,
    title: track.title || meta.title,
    author: meta.author || track.author,
    album: track.album ?? meta.album,
    duration: track.duration ?? meta.duration
  };
}

/**
 * Resolve a stream from the configured source chain.
 * auto: Monochrome (lossless FLAC) → JioSaavn (320 AAC) → YouTube (opus).
 * A source only wins when its match is confident; a wrong song is worse than
 * a lower bitrate, so an uncertain match falls through.
 */
export async function resolveForPlayback(
  videoId: string,
  track: StreamTrack | null,
  source: string
): Promise<StreamInfo | null> {
  if (source === 'youtube' || !track?.title) return resolveStream(videoId);

  const wanted = await enrich(track);
  const order: Array<'monochrome' | 'jiosaavn'> =
    source === 'auto' ? ['monochrome', 'jiosaavn'] : [source as 'monochrome' | 'jiosaavn'];
  for (const s of order) {
    const t0 = Date.now();
    const r = await resolveFromSource(s, wanted).catch((err) => {
      console.error(`[wavy] ${s} resolve error:`, String(err).slice(0, 120));
      return null;
    });
    if (r && r.confidence >= MIN_CONFIDENCE) {
      console.log(
        `[wavy] source=${s} conf=${r.confidence.toFixed(2)} Δdur=${
          r.durationDelta ?? '?'
        }s → ${r.quality.codec} ${r.quality.bitrate}k vid=${videoId} (${Date.now() - t0}ms)`
      );
      cacheStream(videoId, {
        url: r.url,
        quality: r.quality,
        source: s,
        track: wanted,
        confidence: r.confidence
      });
      invalidateMime(videoId);
      return { videoId, quality: r.quality };
    }
    if (r) {
      console.log(
        `[wavy] source=${s} rejected conf=${r.confidence.toFixed(2)} vid=${videoId} (${Date.now() - t0}ms)`
      );
    } else {
      console.log(`[wavy] source=${s} miss vid=${videoId} (${Date.now() - t0}ms)`);
    }
  }
  return resolveStream(videoId);
}

/** Re-resolve when a cached source turns out to be dead/rate-limited. */
export async function rerouteOnFailure(videoId: string, failedSource?: string): Promise<StreamInfo | null> {
  const cached = streamCache.get(videoId);
  const track: StreamTrack | null = cached?.track ?? null;
  streamCache.delete(videoId);
  invalidateMime(videoId);
  // try the remaining sources, then YouTube as the final safety net
  if (track) {
    const order: Array<'monochrome' | 'jiosaavn'> = failedSource
      ? (['monochrome', 'jiosaavn'].filter((s) => s !== failedSource) as Array<'monochrome' | 'jiosaavn'>)
      : ['jiosaavn', 'monochrome'];
    for (const s of order) {
      const r = await resolveFromSource(s, track).catch(() => null);
      if (r && r.confidence >= MIN_CONFIDENCE) {
        console.log(`[wavy] reroute → ${s} ${r.quality.codec} conf=${r.confidence.toFixed(2)}`);
        cacheStream(videoId, {
          url: r.url,
          quality: r.quality,
          source: s,
          track,
          confidence: r.confidence
        });
        invalidateMime(videoId);
        return { videoId, quality: r.quality };
      }
    }
  }
  return resolveStream(videoId);
}

export type { Track };
