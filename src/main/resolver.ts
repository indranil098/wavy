import { BrowserWindow } from 'electron';
import type { QualityInfo, StreamInfo, Track } from '../shared/types';
import { MIN_CONFIDENCE, resolveFromSource } from './providers/streamSources';
import { cacheStream, resolveStream, streamCache, lookupVideoMetadata } from './providers/youtube';
import { invalidateMime } from './mimeCache';
import { getLibrary, loadLibrary } from './library';
import type { AddonRef } from '../shared/addons';

type StreamTrack = {
  videoId: string;
  title: string;
  author: string;
  album?: string;
  duration?: number;
  isrc?: string;
};

type PremiumSource = 'addon' | 'monochrome' | 'jiosaavn';

/**
 * The order an auto play upgrades through, best first. The user's own add-ons
 * lead: they are the only lossless sources the user chose explicitly, and one
 * that answers is usually the fastest of the three.
 */
const UPGRADE_ORDER: PremiumSource[] = ['addon', 'monochrome', 'jiosaavn'];

/**
 * The user's own lossless host, if they configured one. Read here rather than in
 * the provider so streamSources stays free of electron and testable on its own.
 */
let libraryLoaded = false;
function losslessOpts(): { losslessBase?: string; addons?: AddonRef[] } {
  if (!libraryLoaded) {
    loadLibrary();
    libraryLoaded = true;
  }
  const { losslessBase, addons } = getLibrary().settings;
  return {
    ...(losslessBase ? { losslessBase } : {}),
    ...(addons?.length ? { addons } : {})
  };
}

type QualityEvent = {
  videoId: string;
  quality?: QualityInfo;
  /** a better source was found and is now cached under this id */
  upgraded?: boolean;
  /** the search for a better source started (or gave up with `upgraded: false`) */
  upgrading?: PremiumSource;
};

function announceQuality(event: QualityEvent): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('wavy:quality', event);
  }
}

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
 * Look for a lossless/high-bitrate release while the track is already playing
 * off YouTube.
 *
 * A source only wins when its match is confident; a wrong song is worse than
 * a lower bitrate, so an uncertain match falls through. When one does win, the
 * main process swaps the cache entry and tells the renderer to re-open the same
 * stream at the current position — that is the audible upgrade.
 */
/**
 * Per-load failure memory — the circuit breaker that stops the reroute
 * ping-pong. Without it, a dead FLAC host rerouted to a dead AAC host,
 * which rerouted straight back to the same dead FLAC, forever: the chip
 * flipped FLAC↔AAC and the renderer restarted the song at 0:00 on every
 * lap (dev logs showed one track rerouting 5+ times in a row). Failed
 * sources are excluded for the rest of this load; `resolveForPlayback`
 * (a fresh user-initiated play of the track) clears the slate.
 */
const failedSourcesByVideo = new Map<string, Set<string>>();
const reroutesByVideo = new Map<string, number>();
/** Reroutes allowed per load before the protocol handler gives up cleanly. */
const MAX_REROUTES = 3;

function noteSourceFailure(videoId: string, source?: string): Set<string> {
  let set = failedSourcesByVideo.get(videoId);
  if (!set) {
    set = new Set();
    failedSourcesByVideo.set(videoId, set);
  }
  if (source) set.add(source);
  return set;
}

/** A fresh play of the track starts with a clean failure slate. */
export function clearPlaybackFailures(videoId: string): void {
  failedSourcesByVideo.delete(videoId);
  reroutesByVideo.delete(videoId);
}

const upgradesInFlight = new Set<string>();

async function upgradeInBackground(videoId: string, track: StreamTrack): Promise<void> {
  // one upgrade search per track at a time — repeated load() calls (seeks,
  // deck flips) used to stack concurrent searches that swapped sources
  // under each other
  if (upgradesInFlight.has(videoId)) return;
  upgradesInFlight.add(videoId);
  try {
    await upgradeSearch(videoId, track);
  } finally {
    upgradesInFlight.delete(videoId);
  }
}

async function upgradeSearch(videoId: string, track: StreamTrack): Promise<void> {
  const wanted = await enrich(track).catch(() => track);
  for (const s of UPGRADE_ORDER) {
    if (streamCache.get(videoId)?.source === s) return;
    // this source already died under this play — don't resurrect it
    if (failedSourcesByVideo.get(videoId)?.has(s)) continue;
    announceQuality({ videoId, upgrading: s });
    const t0 = Date.now();
    const r = await resolveFromSource(s, wanted, losslessOpts()).catch((err) => {
      console.error(`[wavy] ${s} upgrade error:`, String(err).slice(0, 120));
      return null;
    });
    if (r && r.confidence >= MIN_CONFIDENCE) {
      console.log(
        `[wavy] upgrade ${s} conf=${r.confidence.toFixed(2)} → ${r.quality.codec} ${r.quality.bitrate}k vid=${videoId} (${Date.now() - t0}ms)`
      );
      cacheStream(videoId, {
        url: r.url,
        quality: r.quality,
        source: s,
        track: wanted,
        confidence: r.confidence
      });
      invalidateMime(videoId);
      announceQuality({ videoId, quality: r.quality, upgraded: true });
      return;
    }
    console.log(
      `[wavy] upgrade ${s} ${r ? `rejected conf=${r.confidence.toFixed(2)}` : 'miss'} vid=${videoId} (${Date.now() - t0}ms)`
    );
  }
  announceQuality({ videoId, upgraded: false });
}

/**
 * Resolve a stream from the configured source chain.
 *
 * auto: YouTube (opus) right away so the click makes a sound, then Monochrome
 * (lossless FLAC) → JioSaavn (320 AAC) in the background, swapping the stream
 * under the running track if a confident match turns up.
 * A source only wins when its match is confident; a wrong song is worse than
 * a lower bitrate, so an uncertain match falls through.
 */
export async function resolveForPlayback(
  videoId: string,
  track: StreamTrack | null,
  source: string
): Promise<StreamInfo | null> {
  // a fresh play gets a clean slate (see failedSourcesByVideo)
  clearPlaybackFailures(videoId);
  if (source === 'youtube' || !track?.title) return resolveStream(videoId);

  if (source === 'auto') {
    // The click has to make a sound before the search does. YouTube answers in
    // a few hundred ms; a Monochrome lookup is a search plus a match, which is
    // what used to leave the previous track playing and the new one silent.
    const fast = await resolveStream(videoId).catch(() => null);
    if (fast) {
      void upgradeInBackground(videoId, track);
      return fast;
    }
    console.log(`[wavy] youtube miss for ${videoId} — trying the premium sources first`);
  }

  const wanted = await enrich(track);
  const order: PremiumSource[] =
    source === 'auto' ? UPGRADE_ORDER : [source as PremiumSource];
  for (const s of order) {
    const t0 = Date.now();
    const r = await resolveFromSource(s, wanted, losslessOpts()).catch((err) => {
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
      // this resolve *is* the playback start — nothing left to upgrade into
      if (source === 'auto') announceQuality({ videoId, upgraded: false });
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
  if (source === 'auto') announceQuality({ videoId, upgraded: false });
  return resolveStream(videoId);
}

/** Re-resolve when a cached source turns out to be dead/rate-limited. */
export async function rerouteOnFailure(videoId: string, failedSource?: string): Promise<StreamInfo | null> {
  const cached = streamCache.get(videoId);
  const track: StreamTrack | null = cached?.track ?? null;
  streamCache.delete(videoId);
  invalidateMime(videoId);
  // circuit breaker: remember who just died and never offer it again this
  // load. Order is best-first by quality, minus the graveyard.
  const failed = noteSourceFailure(videoId, failedSource ?? cached?.source);
  const reroutes = (reroutesByVideo.get(videoId) ?? 0) + 1;
  reroutesByVideo.set(videoId, reroutes);
  if (reroutes > MAX_REROUTES) {
    console.error(
      `[wavy] reroute budget spent for ${videoId} (${reroutes}) — sources tried: ${[...failed].join(', ')}`
    );
    return null;
  }
  // try the remaining sources, then YouTube as the final safety net
  if (track) {
    const order = UPGRADE_ORDER.filter((s) => !failed.has(s));
    for (const s of order) {
      const r = await resolveFromSource(s, track, losslessOpts()).catch(() => null);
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
  // YouTube is the last net — but if it already died this load, a fresh
  // resolve is the same corpse; let the handler fail cleanly instead.
  if (failed.has('youtube') && reroutes >= 2) return null;
  return resolveStream(videoId);
}

export type { Track };