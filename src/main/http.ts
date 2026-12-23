import { isAllowedReplyUrl } from './egress';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MAX_REDIRECTS = 3;

/**
 * `fetch` with the app's egress policy enforced on the initial URL and on
 * every redirect hop. A plain fetch follows redirects wherever they point, so
 * an add-on or source host answering `302 -> http://127.0.0.1/...` would turn
 * an already-checked URL into an unchecked request.
 */
export async function fetchChecked(
  url: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = fetch,
  maxRedirects = MAX_REDIRECTS
): Promise<Response> {
  let current = String(url ?? '');
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isAllowedReplyUrl(current)) throw new Error('egress: url not allowed');
    const res = await fetchImpl(current, { ...init, redirect: 'manual' });
    if (res.status < 300 || res.status >= 400) return res;
    const location = res.headers.get('location');
    await res.body?.cancel().catch(() => undefined);
    if (!location) throw new Error('egress: redirect without location');
    if (hop === maxRedirects) throw new Error('egress: too many redirects');
    let next: string;
    try {
      next = new URL(location, current).href;
    } catch {
      throw new Error('egress: bad redirect');
    }
    if (!isAllowedReplyUrl(next)) throw new Error('egress: redirect not allowed');
    current = next;
  }
  throw new Error('egress: too many redirects');
}

/** Read a whole response body, refusing anything above [maxBytes]. */
export async function readBytesCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('response too large');
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.length) continue;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('response too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  return Buffer.from(await readBytesCapped(res, maxBytes)).toString('utf8');
}

export async function readJsonCapped<T = unknown>(res: Response, maxBytes: number): Promise<T> {
  return JSON.parse(await readTextCapped(res, maxBytes)) as T;
}

/** Read at most [maxBytes] from the start of a body, then stop downloading. */
export async function readPrefix(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      const room = maxBytes - total;
      const slice = value.length > room ? value.subarray(0, room) : value;
      chunks.push(slice);
      total += slice.length;
      if (value.length > room) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks, total);
}
