import { parentPort } from 'node:worker_threads';
import {
  MAX_BPM,
  MIN_BPM,
  analysisWindow,
  boundaries,
  gridFrom,
  rmsCurve,
  toCamelot,
  type TrackAnalysis
} from './core';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const wasm = require('essentia.js/dist/essentia-wasm.umd.js');
// essentia.js-core.umd.js exports the Essentia class ITSELF — not `.Essentia`.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Essentia = require('essentia.js/dist/essentia.js-core.umd.js');

export interface AnalyzeRequest {
  id: number;
  videoId: string;
  pcm: Float32Array;
  sampleRate: number;
  durationSec: number;
}

let engine: InstanceType<typeof Essentia> | null = null;
function getEngine() {
  if (!engine) engine = new Essentia(wasm);
  return engine;
}

/**
 * Essentia runs here, never on the main thread: the rhythm extractor costs
 * ~40 ms per second of audio, and main also serves the audio protocol — a
 * 10 s synchronous block there stutters playback.
 */
function analyze(req: AnalyzeRequest): TrackAnalysis {
  const e = getEngine();
  const { pcm, sampleRate, durationSec, videoId } = req;

  // the full-track energy curve is cheap and drives intro/outro detection
  const curve = rmsCurve(pcm, sampleRate);
  const avg = curve.reduce((s, v) => s + v, 0) / Math.max(1, curve.length);
  const bounds = boundaries(curve);

  // rhythm + key only need a representative slice — a full 4-minute track is
  // ~10 s of wasm for the same answer
  const win = analysisWindow(durationSec);
  const start = Math.floor(win.startSec * sampleRate);
  const end = Math.min(pcm.length, Math.floor(win.endSec * sampleRate));
  const slice = pcm.subarray(start, Math.max(start + 1, end));

  const vec = e.arrayToVector(slice);
  let bpm: number | null = null;
  let beats: number[] = [];
  let keyName: string | null = null;
  let keyConfidence = 0;
  let camelot: number | null = null;
  let beatSec: number | null = null;
  let gridConfidence = 0;
  let firstBeatSec: number | null = null;

  try {
    // (signal, maxTempo, method, minTempo) — positional, NOT an options object
    const rhythm = e.RhythmExtractor2013(vec, MAX_BPM, 'multifeature', MIN_BPM);
    bpm = Number(rhythm.bpm) || null;
    beats = (wasm.vectorToArray(rhythm.ticks) ?? []) as number[];
    ({ beatSec, gridConfidence } = gridFrom(beats, bpm));
    // ticks are relative to the analysed window — shift them onto the track
    firstBeatSec = beats.length ? beats[0] + win.startSec : null;

    // KeyExtractor takes the sample rate as its 11th positional argument
    const key = e.KeyExtractor(
      vec,
      true,
      4096,
      4096,
      12,
      3500,
      60,
      25,
      0.2,
      'bgate',
      sampleRate,
      0.0001,
      440
    );
    const mapped = toCamelot(String(key.key), String(key.scale));
    camelot = mapped?.code ?? null;
    keyName = mapped?.name ?? `${key.key} ${key.scale}`;
    keyConfidence = Number(key.strength) || 0;
  } finally {
    vec.delete();
  }

  return {
    videoId,
    durationSec,
    bpm,
    beatSec,
    firstBeatSec,
    gridConfidence,
    camelot,
    keyName,
    keyConfidence,
    energy: avg,
    // 1 s resolution for the renderer; the full curve stays in this process
    energyCurve: curve.filter((_, i) => i % 4 === 0),
    introEndSec: bounds.introEnd,
    outroStartSec: bounds.outroStart
  };
}

parentPort?.on('message', (req: AnalyzeRequest) => {
  try {
    parentPort?.postMessage({ id: req.id, type: 'analysis', videoId: req.videoId, result: analyze(req) });
  } catch (err) {
    parentPort?.postMessage({
      id: req.id,
      type: 'error',
      videoId: req.videoId,
      message: String(err).slice(0, 300)
    });
  }
});
