import { describe, expect, it } from 'vitest';
import { fetchChecked, readJsonCapped, readPrefix, readTextCapped } from '../src/main/http';

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

function body(text: string, status = 200): Response {
  return new Response(text, { status, headers: { 'content-type': 'text/plain' } });
}

describe('fetchChecked', () => {
  it('refuses a disallowed initial url without calling fetch', async () => {
    let calls = 0;
    const fetchImpl = async (): Promise<Response> => {
      calls++;
      return body('x');
    };
    await expect(fetchChecked('http://127.0.0.1/', {}, fetchImpl)).rejects.toThrow(/not allowed/);
    expect(calls).toBe(0);
  });

  it('follows a redirect to another public https url and returns the final response', async () => {
    const seen: string[] = [];
    const fetchImpl = async (url: string): Promise<Response> => {
      seen.push(url);
      if (url === 'https://a.example.test/start') return redirect('https://b.example.test/final');
      return body('ok');
    };
    const res = await fetchChecked('https://a.example.test/start', {}, fetchImpl);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(seen).toEqual(['https://a.example.test/start', 'https://b.example.test/final']);
  });

  it('resolves relative redirect locations against the current url', async () => {
    const seen: string[] = [];
    const fetchImpl = async (url: string): Promise<Response> => {
      seen.push(url);
      if (url === 'https://a.example.test/one') return redirect('/two');
      return body('done');
    };
    const res = await fetchChecked('https://a.example.test/one', {}, fetchImpl);
    expect(await res.text()).toBe('done');
    expect(seen).toEqual(['https://a.example.test/one', 'https://a.example.test/two']);
  });

  it('refuses a redirect to a private destination', async () => {
    const fetchImpl = async (url: string): Promise<Response> =>
      url.endsWith('/start') ? redirect('http://127.0.0.1/secret') : body('should not happen');
    await expect(fetchChecked('https://a.example.test/start', {}, fetchImpl)).rejects.toThrow(
      /redirect not allowed/
    );
  });

  it('refuses a redirect to an IPv4-mapped IPv6 literal or trailing-dot host', async () => {
    for (const target of ['https://[::ffff:127.0.0.1]/secret', 'https://localhost./secret']) {
      const fetchImpl = async (): Promise<Response> => redirect(target);
      await expect(fetchChecked('https://a.example.test/start', {}, fetchImpl)).rejects.toThrow(
        /redirect not allowed/
      );
    }
  });

  it('stops after the hop limit', async () => {
    const fetchImpl = async (url: string): Promise<Response> => redirect(`${url}x`);
    await expect(fetchChecked('https://a.example.test/a', {}, fetchImpl, 2)).rejects.toThrow(
      /too many redirects/
    );
  });
});

describe('capped readers', () => {
  it('reads bodies within the cap', async () => {
    expect(await readTextCapped(body('hello'), 10)).toBe('hello');
    expect(await readJsonCapped<{ a: number }>(body('{"a":1}'), 100)).toEqual({ a: 1 });
  });

  it('rejects bodies over the cap, declared or streamed', async () => {
    await expect(readTextCapped(body('x'.repeat(50)), 10)).rejects.toThrow(/too large/);
    const stream = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('123456789012345'));
          controller.close();
        }
      })
    );
    await expect(readTextCapped(stream, 10)).rejects.toThrow(/too large/);
  });

  it('reads only the requested prefix of a body', async () => {
    const bytes = await readPrefix(body('0123456789'), 4);
    expect(Buffer.from(bytes).toString()).toBe('0123');
  });
});
