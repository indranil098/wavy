import { net } from 'electron';
import { Readable } from 'node:stream';
import { isAllowedReplyUrl } from './egress';

const MAX_REDIRECTS = 3;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/**
 * Chromium-stack fetch (net.request) with the egress policy enforced on the
 * initial URL and on every redirect hop.
 *
 * Electron's net.fetch cannot do this with `redirect: 'manual'`: the 3xx
 * response is never surfaced — ClientRequest cancels the redirect unless
 * `followRedirect()` is called synchronously from its `redirect` event. That
 * event is the hook used here: a hop is followed only when the target passes
 * `isAllowedReplyUrl`, and anything else fails the request.
 */
export function safeNetFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const start = String(url ?? '');
    if (!isAllowedReplyUrl(start)) {
      reject(new Error('egress: url not allowed'));
      return;
    }
    if (init.body != null) {
      reject(new Error('safeNetFetch: request bodies are not supported'));
      return;
    }
    const method = (init.method ?? 'GET').toUpperCase();
    const signal: AbortSignal | undefined = init.signal ?? undefined;
    const headers: Record<string, string> = {};
    if (init.headers) {
      for (const [name, value] of new Headers(init.headers)) headers[name] = value;
    }
    if (!headers.accept) headers.accept = '*/*';

    let req: ReturnType<typeof net.request>;
    try {
      req = net.request({ method, url: start, redirect: 'manual', headers });
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let hops = 0;
    let blocked: string | null = null;
    const detach = (): void => signal?.removeEventListener('abort', onAbort);

    const onAbort = (): void => {
      try {
        req.abort();
      } catch {
        /* already finished */
      }
      if (!settled) {
        settled = true;
        detach();
        reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      }
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('redirect', (_statusCode, _method, redirectUrl) => {
      hops += 1;
      if (hops > MAX_REDIRECTS) {
        blocked = 'egress: too many redirects';
        return;
      }
      if (!isAllowedReplyUrl(redirectUrl)) {
        blocked = 'egress: redirect not allowed';
        return;
      }
      try {
        req.followRedirect();
      } catch {
        blocked = 'egress: redirect could not be followed';
      }
    });

    req.on('response', (resp) => {
      const outHeaders = new Headers();
      for (const [name, value] of Object.entries(resp.headers ?? {})) {
        if (Array.isArray(value)) {
          for (const item of value) outHeaders.append(name, String(item));
        } else if (typeof value === 'string') {
          outHeaders.set(name, value);
        }
      }
      // Electron's IncomingMessage is a Node Readable at runtime (see
      // Electron's own lib/browser/api/net-fetch.ts) — its typings just do not
      // declare the Readable surface.
      const nodeResp = resp as unknown as Readable;
      const noBody = NULL_BODY_STATUS.has(resp.statusCode) || method === 'HEAD';
      const body = noBody ? null : (Readable.toWeb(nodeResp) as unknown as ReadableStream<Uint8Array>);
      const response = new Response(body, {
        status: resp.statusCode,
        statusText: resp.statusMessage ?? '',
        headers: outHeaders
      });
      if (noBody) {
        nodeResp.resume();
        nodeResp.once('end', detach);
      } else {
        nodeResp.once('close', detach);
      }
      if (!settled) {
        settled = true;
        resolve(response);
      }
    });

    req.on('error', (err) => {
      detach();
      if (!settled) {
        settled = true;
        reject(blocked ? new Error(blocked) : err);
      }
    });

    req.end();
  });
}
