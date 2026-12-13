import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { CACHE_VERSION, type TrackAnalysis } from './core';

export type { TrackAnalysis } from './core';

const CACHE_MAX = 600;
const RETRY_FAILED_MS = 60_000;
const WORKER_TIMEOUT_MS = 45_000;

const results = new Map<string, TrackAnalysis>();
const failedAt = new Map<string, number>();
const running = new Map<string, Promise<TrackAnalysis | null>>();

/**
 * One reusable worker. Essentia's rhythm extractor blocks for as long as it
 * runs (~40 ms of wasm per second of audio), and this process is also the one
 * serving the wavy-stream audio protocol — running it inline froze playback.
 */
let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<
  number,
  { videoId: string; resolve: (a: TrackAnalysis | null) => void; timer: NodeJS.Timeout }
>();

function workerPath(): string {
  // built as out/main/analysis-worker.js by electron.vite.config.ts
  return join(import.meta.dirname, 'analysis-worker.js');
}

function failAll(reason: string): void {
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    console.error(`[wavy] analysis ${reason} for ${p.videoId}`);
    failedAt.set(p.videoId, Date.now());
    p.resolve(null);
  }
  pending.clear();
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(workerPath());
  w.on(
    'message',
    (msg: { id?: number; type: string; videoId: string; result?: TrackAnalysis; message?: string }) => {
      if (msg.id === undefined) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.type === 'analysis' && msg.result) {
        entry.resolve(msg.result);
      } else {
        console.error(`[wavy] worker analysis failed for ${msg.videoId}: ${msg.message ?? 'unknown'}`);
        failedAt.set(msg.videoId, Date.now());
        entry.resolve(null);
      }
    }
  );
  w.on('error', (err) => {
    console.error('[wavy] analysis worker error:', err);
    worker = null;
    failAll('worker error');
  });
  w.on('exit', () => {
    worker = null;
  });
  worker = w;
  return w;
}

/** Ask the worker for an analysis; resolves null on failure or timeout. */
function analyzeInWorker(input: {
  videoId: string;
  pcm: Float32Array;
  sampleRate: number;
  durationSec: number;
}): Promise<TrackAnalysis | null> {
  const w = ensureWorker();
  const id = ++nextId;
  return new Promise<TrackAnalysis | null>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      console.error(`[wavy] analysis timed out for ${input.videoId}`);
      failedAt.set(input.videoId, Date.now());
      resolve(null);
    }, WORKER_TIMEOUT_MS);
    pending.set(id, { videoId: input.videoId, resolve, timer });
    w.postMessage({ ...input, id });
  });
}

export function shutdownAnalysis(): void {
  if (worker) void worker.terminate();
  worker = null;
}

function dir(): string {
  return path.join(app.getPath('userData'), 'analysis');
}

/** Video ids are `[A-Za-z0-9_-]{11}`; a renderer-supplied id must never be
 * able to walk the cache path out of the analysis folder. */
const SAFE_VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;

function fileFor(videoId: string): string | null {
  if (!SAFE_VIDEO_ID.test(videoId)) return null;
  return join(dir(), `${videoId}.json`);
}

function readCache(videoId: string): TrackAnalysis | null {
  const file = fileFor(videoId);
  if (!file) return null;
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as TrackAnalysis & { version?: number };
    if (parsed.version !== CACHE_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(analysis: TrackAnalysis): void {
  const file = fileFor(analysis.videoId);
  if (!file) return;
  try {
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ ...analysis, version: CACHE_VERSION }),
      'utf8'
    );
    const files = fs
      .readdirSync(dir())
      .map((f) => ({ f, t: fs.statSync(join(dir(), f)).mtimeMs }))
      .sort((a, b) => a.t - b.t);
    while (files.length > CACHE_MAX) {
      const oldest = files.shift();
      if (oldest) fs.rmSync(join(dir(), oldest.f), { force: true });
    }
  } catch (err) {
    console.error('[wavy] analysis cache write failed:', err);
  }
}

/**
 * Analysis for [videoId], off the main thread. The renderer ships mono PCM
 * decoded from the small opus stream (3–5 MB, never the lossless file the user
 * is hearing), so this is a one-time cost per track and then a disk hit.
 */
export async function runAnalysis(
  videoId: string,
  pcm: Float32Array,
  sampleRate: number,
  durationSec: number
): Promise<TrackAnalysis | null> {
  const cached = results.get(videoId) ?? readCache(videoId);
  if (cached) {
    results.set(videoId, cached);
    return cached;
  }
  // concurrent requests for the same track share one run
  const inflight = running.get(videoId);
  if (inflight) return inflight;

  const job = analyzeInWorker({ videoId, pcm, sampleRate, durationSec })
    .then((result) => {
      if (result) {
        results.set(videoId, result);
        writeCache(result);
      }
      return result;
    })
    .catch((err) => {
      console.error(`[wavy] analysis failed for ${videoId}:`, String(err).slice(0, 200));
      failedAt.set(videoId, Date.now());
      return null;
    })
    .finally(() => {
      running.delete(videoId);
    });

  running.set(videoId, job);
  return job;
}

export function getAnalysis(videoId: string): TrackAnalysis | null {
  if (results.has(videoId)) return results.get(videoId) ?? null;
  return readCache(videoId);
}

export function hasFailedRecently(videoId: string): boolean {
  return Date.now() - (failedAt.get(videoId) ?? 0) < RETRY_FAILED_MS;
}
