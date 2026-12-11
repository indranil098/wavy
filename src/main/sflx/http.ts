import { execFileSync } from 'node:child_process';
import type { HttpReply } from './runtime';

/**
 * `http.get` in a package is synchronous: the original host used a native
 * bridge. A worker thread cannot await, so each call is one short-lived Node
 * process (Electron itself with ELECTRON_RUN_AS_NODE). That keeps the main
 * thread responsive and costs a process spawn per request — two or three per
 * resolved track, which is a fair trade for running real packages unmodified.
 */
const HELPER = [
 'const req = JSON.parse(process.argv[1]);',
 'const ctrl = new AbortController();',
 'const timer = setTimeout(() => ctrl.abort(), req.timeoutMs || 12000);',
 'fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: ctrl.signal })',
 ' .then(async (r) => {',
 '  const body = await r.text();',
 '  process.stdout.write(JSON.stringify({ ok: r.ok, statusCode: r.status, body }));',
 ' })',
 ' .catch((e) => process.stdout.write(JSON.stringify({ ok: false, statusCode: 0, body: "", error: String(e).slice(0, 200) })))',
 ' .finally(() => clearTimeout(timer));'
].join('\n');

export function syncHttp(
 method: 'GET' | 'POST',
 url: string,
 headers: Record<string, string>,
 body?: string
): HttpReply {
 try {
  const out = execFileSync(
   process.execPath,
   ['-e', HELPER, JSON.stringify({ method, url, headers, body, timeoutMs: 12_000 })],
   {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20_000,
    windowsHide: true
   }
  );
  const parsed = JSON.parse(out) as HttpReply;
  return { ok: Boolean(parsed.ok), statusCode: Number(parsed.statusCode) || 0, body: String(parsed.body ?? ''), error: parsed.error };
 } catch (err) {
  return { ok: false, statusCode: 0, body: '', error: String(err).slice(0, 200) };
 }
}
