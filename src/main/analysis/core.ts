/**
 * Pure analysis maths, shared by the worker (Essentia calls) and main (types).
 *
 * Kept free of any Electron/essentia imports so it can be unit tested and so
 * the main bundle never pulls in the 2.5 MB wasm.
 */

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

/** Bump when the maths change — cached files from an older version are refetched. */
export const CACHE_VERSION = 2;

/**
 * Essentia's rhythm extractor costs ~40 ms per second of audio (measured:
 * 1.8 s for 30 s, 9.5 s for 240 s). A 90 s window is the accuracy/cost knee
 * and keeps the worker well under a second-per-second-of-track.
 */
export const ANALYSIS_WINDOW_SEC = 90;

/** Start the window a fifth in, so a long ambient intro can't set the tempo. */
export const ANALYSIS_WINDOW_OFFSET = 0.2;

export const MIN_BPM = 70;
export const MAX_BPM = 180;

const CAMELOT: Record<string, number> = {
  'Ab minor': 1, 'A minor': 8, 'A# minor': 3, 'B minor': 10, 'C minor': 5,
  'C# minor': 12, 'D minor': 7, 'D# minor': 2, 'E minor': 9, 'F minor': 4,
  'F# minor': 11, 'G minor': 6,
  'A major': 11, 'A# major': 6, 'B major': 1, 'C major': 8, 'C# major': 3,
  'D major': 10, 'D# major': 5, 'E major': 12, 'F major': 7, 'F# major': 2,
  'G major': 9, 'G# major': 4
};

export function toCamelot(key: string, scale: string): { code: number; name: string } | null {
  const name = `${key} ${scale}`;
  const code = CAMELOT[name];
  return code ? { code, name } : null;
}

/** RMS over 250 ms windows, normalised to the loudest window. */
export function rmsCurve(pcm: Float32Array, sampleRate: number): number[] {
  const win = Math.max(1, Math.round(sampleRate / 4));
  const curve: number[] = [];
  for (let i = 0; i < pcm.length; i += win) {
    let sum = 0;
    const end = Math.min(pcm.length, i + win);
    for (let j = i; j < end; j++) sum += pcm[j] * pcm[j];
    curve.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  let max = 0;
  for (const v of curve) if (v > max) max = v;
  max = max || 0.0001;
  return curve.map((v) => Math.min(1, v / max));
}

/**
 * Intro = first sustained rise past the median energy; outro = the last.
 * The 250 ms frame size means the frame index * 0.25 is already seconds — the
 * old code divided by an unrelated constant and returned 4× off values.
 */
export function boundaries(curve: number[]): { introEnd: number; outroStart: number } {
  if (!curve.length) return { introEnd: 0, outroStart: 0 };
  const sorted = [...curve].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0.4;
  const threshold = median * 1.15;
  let introEnd = 0;
  for (let i = 0; i < curve.length; i++) {
    if (curve[i] >= threshold) { introEnd = i; break; }
  }
  let outroStart = curve.length - 1;
  for (let i = curve.length - 1; i >= 0; i--) {
    if (curve[i] >= threshold) { outroStart = i; break; }
  }
  return { introEnd: introEnd * 0.25, outroStart: outroStart * 0.25 };
}

/**
 * Beat-grid confidence from inter-beat-interval consistency, and a beat length
 * taken from the median IBI rather than the reported BPM (the median ignores
 * one-off outliers that the mean smears in).
 */
export function gridFrom(beats: number[], bpm: number | null): { beatSec: number | null; gridConfidence: number } {
  let beatSec: number | null = bpm ? 60 / bpm : null;
  if (beats.length < 9) return { beatSec, gridConfidence: 0 };
  const ibis: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const d = beats[i] - beats[i - 1];
    if (d > 0.05 && d < 2) ibis.push(d);
  }
  if (ibis.length < 5) return { beatSec, gridConfidence: 0 };
  ibis.sort((a, b) => a - b);
  const median = ibis[Math.floor(ibis.length / 2)];
  const mean = ibis.reduce((s, v) => s + v, 0) / ibis.length;
  const dev = ibis.reduce((s, v) => s + Math.abs(v - mean), 0) / ibis.length;
  const confidence = Math.max(0, Math.min(1, 1 - (dev / mean) * 3));
  return { beatSec: median, gridConfidence: confidence };
}

/** The slice of a track worth sending to the rhythm/key extractors. */
export function analysisWindow(
  durationSec: number
): { startSec: number; endSec: number } {
  if (durationSec <= ANALYSIS_WINDOW_SEC) return { startSec: 0, endSec: durationSec };
  const startSec = durationSec * ANALYSIS_WINDOW_OFFSET;
  return { startSec, endSec: Math.min(durationSec, startSec + ANALYSIS_WINDOW_SEC) };
}
