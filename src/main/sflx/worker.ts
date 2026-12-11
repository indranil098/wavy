import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { readSflx } from './archive';
import { syncHttp } from './http';
import { openSflx, type SflxInstance } from './runtime';

interface Request {
 id: number;
 type: 'open' | 'search' | 'url';
 path: string;
 query?: string;
 limit?: number;
 trackId?: string;
 quality?: string;
}

const open = new Map<string, SflxInstance>();
const MAX_OPEN = 4;

function instance(file: string): SflxInstance {
 const cached = open.get(file);
 if (cached) return cached;
 const { manifest, code } = readSflx(fs.readFileSync(file));
 const loaded = openSflx(manifest, code, {
  httpGet: (url, headers) => syncHttp('GET', url, headers),
  httpPost: (url, body, headers) => syncHttp('POST', url, headers, body),
  log: (line) => parentPort?.postMessage({ type: 'log', line })
 });
 open.set(file, loaded);
 if (open.size > MAX_OPEN) {
  const oldest = open.keys().next().value;
  if (oldest && oldest !== file) open.delete(oldest);
 }
 return loaded;
}

parentPort?.on('message', (req: Request) => {
 try {
  const pkg = instance(req.path);
  if (req.type === 'open') {
   parentPort?.postMessage({
    id: req.id,
    type: 'opened',
    manifest: { id: pkg.manifest.id, name: pkg.manifest.name, version: pkg.manifest.version },
    signed: pkg.signed
   });
   return;
  }
  if (req.type === 'search') {
   parentPort?.postMessage({ id: req.id, type: 'hits', hits: pkg.search(req.query ?? '', req.limit ?? 10) });
   return;
  }
  const url = pkg.resolveUrl(req.trackId ?? '', req.quality ?? '');
  parentPort?.postMessage({ id: req.id, type: 'url', url });
 } catch (err) {
  parentPort?.postMessage({ id: req.id, type: 'error', message: String(err).slice(0, 300) });
 }
});
