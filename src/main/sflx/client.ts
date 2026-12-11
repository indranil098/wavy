import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import type { SflxTrack } from './runtime';

const REQUEST_TIMEOUT_MS = 25_000;

type Reply =
 | { id: number; type: 'opened'; signed: boolean }
 | { id: number; type: 'hits'; hits: SflxTrack[] }
 | { id: number; type: 'url'; url: string | null }
 | { id: number; type: 'log'; line: string }
 | { id: number; type: 'error'; message: string };

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, { resolve: (value: Reply | null) => void; timer: NodeJS.Timeout }>();

function failAll(reason: string): void {
 for (const [, entry] of pending) {
  clearTimeout(entry.timer);
  entry.resolve(null);
 }
 pending.clear();
 console.error(`[wavy] sflx ${reason}`);
}

/**
 * Packages run in a worker: their HTTP client is synchronous by design, so
 * running them on the main thread would freeze playback while they search.
 */
function ensureWorker(): Worker {
 if (worker) return worker;
 const w = new Worker(join(import.meta.dirname, 'sflx-worker.js'));
 w.on('message', (msg: Reply) => {
  if (msg.type === 'log') {
   console.log(`[wavy] sflx ${msg.line}`);
   return;
  }
  const entry = pending.get(msg.id);
  if (!entry) return;
  clearTimeout(entry.timer);
  pending.delete(msg.id);
  if (msg.type === 'error') console.error(`[wavy] sflx ${msg.message}`);
  entry.resolve(msg);
 });
 w.on('error', (err) => {
  console.error('[wavy] sflx worker error:', err);
  worker = null;
  failAll('worker error');
 });
 w.on('exit', () => {
  worker = null;
 });
 worker = w;
 return w;
}

function request(message: Record<string, unknown>): Promise<Reply | null> {
 const w = ensureWorker();
 const id = ++nextId;
 return new Promise((resolve) => {
  const timer = setTimeout(() => {
   pending.delete(id);
   resolve(null);
  }, REQUEST_TIMEOUT_MS);
  pending.set(id, { resolve, timer });
  w.postMessage({ ...message, id });
 });
}

export async function searchPackage(file: string, query: string, limit: number): Promise<SflxTrack[]> {
 const reply = await request({ type: 'search', path: file, query, limit });
 return reply && reply.type === 'hits' ? reply.hits : [];
}

export async function resolvePackageUrl(file: string, trackId: string, quality: string): Promise<string | null> {
 const reply = await request({ type: 'url', path: file, trackId, quality });
 return reply && reply.type === 'url' ? reply.url : null;
}

/**
 * Quality ids a package might accept, best first. The names are the ones the
 * Mornye packages use for their download-provider id (jiosaavn, tidal, qobuz,
 * deezer); anything unknown still gets a short list, because a package that
 * rejects an id answers null and the next one costs one call.
 */
export function qualityCandidates(providerId: string, override?: string): string[] {
 if (override) return [override];
 const id = providerId.toLowerCase();
 if (id.includes('jiosaavn')) return ['AAC_320', 'AAC_160'];
 if (id.includes('tidal')) return ['LOSSLESS', 'HI_RES_LOSSLESS'];
 if (id.includes('qobuz')) return ['27', '6'];
 if (id.includes('deezer')) return ['flac', '320'];
 if (id.includes('soundcloud')) return ['mp3'];
 return ['AAC_320', 'LOSSLESS', '320'];
}

export function shutdownSflx(): void {
 if (worker) void worker.terminate();
 worker = null;
}
