import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { needsSignedSession, type SflxManifest } from './archive';

/**
 * The host API a SpotiFLAC package expects: a *synchronous* HTTP client, sync
 * storage, a Mornye-shaped `utils`, and an attested `session`. The HTTP client
 * is injected because the real one blocks, and blocking is only acceptable in
 * the worker thread that runs the package — never on Electron's main thread.
 */
export interface HttpReply {
 ok: boolean;
 statusCode: number;
 body: string;
 error?: string;
}

export interface SflxIo {
 httpGet: (url: string, headers: Record<string, string>) => HttpReply;
 httpPost: (url: string, body: string, headers: Record<string, string>) => HttpReply;
 log: (line: string) => void;
}

export interface SflxTrack {
 id: string;
 title: string;
 artist: string;
 album?: string;
 durationMs?: number;
 isrc?: string;
}

export interface SflxInstance {
 manifest: SflxManifest;
 /** True when the package cannot reach its CDN without Mornye's attested session. */
 signed: boolean;
 search: (query: string, limit: number) => SflxTrack[];
 /** First quality id the package accepts, or null. */
 resolveUrl: (trackId: string, qualityId: string) => string | null;
}

const CALL_TIMEOUT_MS = 15_000;
const NETWORK_TIMEOUT_MS = 12_000;

/** `*.example.com` matches subdomains only; `example.com` matches the host. */
function permittedHost(host: string, allowed: string[]): boolean {
 if (!allowed.length) return false;
 return allowed.some((pattern) => {
  const rule = pattern.trim().toLowerCase();
  if (!rule) return false;
  if (rule === '*' || rule === '*:*') return true;
  const bare = rule.replace(/^\*\./, '').replace(/:\d+$/, '');
  const h = host.toLowerCase().split(':')[0];
  if (rule.startsWith('*.')) return h.endsWith(`.${bare}`);
  return h === bare;
 });
}

function hostOf(url: string): string {
 try {
  return new URL(url).host;
 } catch {
  return '';
 }
}

/** Every call into package code goes through one guard so a throw cannot escape. */
function attempt<T>(fn: () => T, fallback: T, label: string, log: SflxIo['log']): T {
 try {
  return fn();
 } catch (err) {
  log(`${label} failed: ${String(err).slice(0, 200)}`);
  return fallback;
 }
}

/**
 * Load `index.js` into a fresh V8 context. There is no Node, no Electron and no
 * `require` inside: the package gets exactly the objects passed to it here.
 *
 * A package that needs `session` still loads — its search works, its downloads
 * throw — so the caller can report that the package is installed but cannot
 * stream lossless audio without Mornye's attested gateway.
 */
export function openSflx(manifest: SflxManifest, code: string, io: SflxIo): SflxInstance {
 const allowedHosts = manifest.permissions?.network ?? [];
 const signed = needsSignedSession(manifest);
 const store = new Map<string, string>();
 let api: Record<string, unknown> | null = null;

 const checkHost = (url: string): void => {
  const host = hostOf(url);
  if (!host) throw new Error(`blocked malformed url`);
  if (!permittedHost(host, allowedHosts)) throw new Error(`network access to ${host} is not permitted`);
 };

 const guard = (fn: () => HttpReply, url: string): HttpReply => {
  checkHost(url);
  return fn();
 };

 const sleepCell = new Int32Array(new SharedArrayBuffer(4));
 const noSession = (): never => {
  throw new Error('this package needs the host signed session, which Wavy does not provide');
 };

 const sandbox: Record<string, unknown> = {
  registerExtension: (value: Record<string, unknown>) => {
   api = value;
  },
  log: {
   debug: (...a: unknown[]) => io.log(`debug ${a.join(' ')}`),
   info: (...a: unknown[]) => io.log(`info ${a.join(' ')}`),
   warn: (...a: unknown[]) => io.log(`warn ${a.join(' ')}`),
   error: (...a: unknown[]) => io.log(`error ${a.join(' ')}`),
  },
  storage: {
   get: (key: string) => (store.has(String(key)) ? (store.get(String(key)) as string) : null),
   set: (key: string, value: string) => {
    store.set(String(key), String(value));
    return true;
   },
   remove: (key: string) => store.delete(String(key)),
  },
  http: {
   get: (url: string, headers?: Record<string, string>) =>
    guard(() => io.httpGet(String(url), headers ?? {}), String(url)),
   post: (url: string, body?: string, headers?: Record<string, string>) =>
    guard(() => io.httpPost(String(url), body ?? '', headers ?? {}), String(url)),
  },
  utils: {
   isDownloadCancelled: () => false,
   sleep: (ms: number) => Atomics.wait(sleepCell, 0, 0, Math.min(Number(ms) || 0, 5000)),
   md5: (value: string) => createHash('md5').update(String(value)).digest('hex'),
   sha256: (value: string) => createHash('sha256').update(String(value)).digest('hex'),
   randomUserAgent: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
   appUserAgent: () => 'Wavy/0.4.8',
   appVersion: () => '0.4.8',
   base64Decode: (value: string) => Buffer.from(String(value), 'base64').toString('binary'),
   getResolutionRemainingMs: () => CALL_TIMEOUT_MS,
  },
  session: {
   signedFetch: noSession,
   signedJSON: noSession,
   completeGrant: noSession,
  },
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, Math.min(Number(ms) || 0, NETWORK_TIMEOUT_MS)),
  clearTimeout,
  URL,
  TextDecoder,
  TextEncoder,
  atob: (value: string) => Buffer.from(String(value), 'base64').toString('binary'),
  btoa: (value: string) => Buffer.from(String(value), 'binary').toString('base64'),
 };

 const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
 vm.runInContext(code, context, { filename: `${manifest.id ?? 'sflx'}/index.js`, timeout: CALL_TIMEOUT_MS });

 const extension = api as Record<string, (...args: unknown[]) => unknown> | null;
 if (!extension) throw new Error('package did not register an extension');

 const call = <T>(name: string, args: unknown[], fallback: T): T => {
  const fn = extension[name];
  if (typeof fn !== 'function') return fallback;
  return attempt(() => fn.apply(extension, args) as T, fallback, name, io.log);
 };

 call('initialize', [{}], undefined);

 const toTrack = (raw: unknown): SflxTrack | null => {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = String(row.id ?? row.track_id ?? '').trim();
  if (!id) return null;
  const artists = row.artists ?? row.artist ?? row.album_artist ?? '';
  return {
   id,
   title: String(row.name ?? row.title ?? '').trim(),
   artist: String(artists).trim(),
   album: row.album_name ? String(row.album_name) : undefined,
   durationMs: Number(row.duration_ms) || undefined,
   isrc: row.isrc ? String(row.isrc) : undefined,
  };
 };

 return {
  manifest,
  signed,
  search(query: string, limit: number): SflxTrack[] {
   const hits = call<unknown>('searchTracks', [query, limit], []);
   if (!Array.isArray(hits)) return [];
   return hits.map(toTrack).filter((t): t is SflxTrack => Boolean(t)).slice(0, limit);
  },
  resolveUrl(trackId: string, qualityId: string): string | null {
   if (signed) return null;
   const reply = call<Record<string, unknown> | null>('getDownloadUrl', [trackId, qualityId, {}], null);
   if (!reply || reply.success === false) return null;
   const url = String(reply.url ?? reply.download_url ?? reply.downloadUrl ?? '');
   return /^https?:\/\//i.test(url) ? url : null;
  },
 };
}
