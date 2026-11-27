export interface TrackAnalysis {
  videoId: string;
  durationSec: number;
  bpm: number | null;
  beatSec: number | null;
  firstBeatSec: number | null;
  gridConfidence: number;
  camelot: number | null;
  keyName: string | null;
  keyConfidence: number;
  energy: number;
  energyCurve: number[];
  introEndSec: number | null;
  outroStartSec: number | null;
}

type Status = 'pending' | 'analyzing' | 'done' | 'error';

/** After a failure the track is retried once the gate cools off, not never. */
const RETRY_AFTER_MS = 60_000;

const status = new Map<string, Status>();
const failedAt = new Map<string, number>();
const results = new Map<string, TrackAnalysis>();
const durations = new Map<string, number>();
const listeners = new Set<() => void>();

function setStatus(videoId: string, s: Status): void {
  status.set(videoId, s);
  for (const l of listeners) l();
}

export function analysisStatus(videoId: string): Status | null {
  return status.get(videoId) ?? null;
}

export function analysisOf(videoId: string): TrackAnalysis | null {
  const a = results.get(videoId);
  if (!a) return null;
  const dur = durations.get(videoId);
  return dur !== undefined ? { ...a, durationSec: dur } : a;
}

export function onAnalysisUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Downloads the small YouTube opus stream (~3-5 MB) instead of the lossless
 * file (15-30 MB) that the user is listening to. Main fetches the bytes
 * (no CORS restrictions), the renderer decodes them.
 */
async function monoPcm(videoId: string): Promise<{ pcm: Float32Array; sampleRate: number; durationSec: number }> {
  const bytes = await window.wavy.opusBytes(videoId);
  if (!bytes || !bytes.byteLength) throw new Error('no opus bytes');
  const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: 44100 });
  const buffer = await ctx.decodeAudioData(bytes);
  const pcm = buffer.getChannelData(0);
  return { pcm, sampleRate: buffer.sampleRate, durationSec: buffer.duration };
}

/**
 * Ensures [track] has an analysis: asks main for the disk cache first, then
 * downloads the small opus stream via main, decodes it here (Chromium handles
 * every codec) and ships mono PCM back to main for Essentia. Resolves with
 * the result or null on failure.
 */
export async function ensureAnalysis(track: { videoId: string; title: string; author: string }): Promise<TrackAnalysis | null> {
  const known = analysisStatus(track.videoId);
  if (known === 'done') return results.get(track.videoId) ?? null;
  if (known === 'pending' || known === 'analyzing') return null;
  if (known === 'error') {
    // a transient failure (stale stream URL, network blip) used to disable the
    // track for the whole session — retry once the cooldown passes
    const failed = failedAt.get(track.videoId) ?? 0;
    if (Date.now() - failed < RETRY_AFTER_MS) return null;
    status.delete(track.videoId);
  }
  setStatus(track.videoId, 'pending');
  try {
    // check the disk cache first — main has the analysis if it ran before
    const cached = await window.wavy.getAnalysis(track.videoId);
    if (cached) {
      results.set(track.videoId, cached);
      durations.set(track.videoId, cached.durationSec);
      setStatus(track.videoId, 'done');
      return cached;
    }
    const { pcm, sampleRate, durationSec } = await monoPcm(track.videoId);
    durations.set(track.videoId, durationSec);
    setStatus(track.videoId, 'analyzing');
    const result = await window.wavy.analyze({
      videoId: track.videoId,
      pcm,
      sampleRate,
      durationSec
    });
    if (result) {
      results.set(track.videoId, { ...result, durationSec });
      setStatus(track.videoId, 'done');
      return results.get(track.videoId) ?? null;
    }
    failedAt.set(track.videoId, Date.now());
    setStatus(track.videoId, 'error');
    return null;
  } catch (err) {
    console.error('[wavy] analysis failed:', String(err).slice(0, 120));
    failedAt.set(track.videoId, Date.now());
    setStatus(track.videoId, 'error');
    return null;
  }
}
