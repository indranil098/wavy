import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Agent, setGlobalDispatcher } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installFetchLimits, MAX_RESPONSE_HEADER_BYTES } from '../src/main/net';

// YouTube Music's bootstrap answer carries ~16.7 KB of headers. undici — the
// engine behind Node's and Electron's global fetch — refuses anything past
// 16 KiB with UND_ERR_HEADERS_OVERFLOW, which reaches the app as a bare
// `TypeError: fetch failed` and used to be blamed on the listener's Wi-Fi.
const PADDING = 'x'.repeat(20 * 1024);

let server: Server;
let url = '';

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.setHeader('x-wavy-padding', PADDING);
    res.setHeader('content-type', 'text/plain');
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/`;
});

afterAll(() => {
  server.close();
});

describe('installFetchLimits', () => {
  it('defaults would have discarded the response', async () => {
    // Same ceiling undici ships with, pinned rather than assumed.
    setGlobalDispatcher(new Agent({ maxHeaderSize: 16 * 1024 }));
    await expect(fetch(url)).rejects.toThrow();
  });

  it('accepts headers larger than undici\'s 16 KiB default', async () => {
    expect(MAX_RESPONSE_HEADER_BYTES).toBeGreaterThan(PADDING.length);
    installFetchLimits();
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-wavy-padding')).toHaveLength(PADDING.length);
  });
});
