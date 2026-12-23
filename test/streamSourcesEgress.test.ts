import { describe, expect, it } from 'vitest';
import { endpointFromEntry, monoPoolFromRegistry } from '../src/main/providers/streamSources';

describe('stream registry egress policy', () => {
  it('accepts public https bases', () => {
    expect(endpointFromEntry({ type: 'hifi-api', base: 'https://pool.example.test' })).toEqual({
      base: 'https://pool.example.test',
      dialect: 'hifi'
    });
    expect(endpointFromEntry({ type: 'monochrome', base: 'https://tracks.monochrome.st' })).toEqual({
      base: 'https://tracks.monochrome.st',
      dialect: 'monochrome'
    });
  });

  it('drops loopback, private, mapped-IPv6, trailing-dot and plain-http bases', () => {
    for (const base of [
      'http://127.0.0.1:3000',
      'https://localhost',
      'https://localhost.',
      'https://[::ffff:127.0.0.1]',
      'https://[::ffff:a9fe:a9fe]',
      'http://pool.example.test',
      'https://pool.example.test:8443'
    ]) {
      expect(endpointFromEntry({ type: 'hifi-api', base }), base).toBeNull();
    }
  });

  it('still honours the blocked-domain list', () => {
    expect(endpointFromEntry({ type: 'hifi-api', base: 'https://x.squid.wtf' })).toBeNull();
  });

  it('filters registry pools through the same policy', () => {
    const pool = monoPoolFromRegistry({
      sources: [
        { type: 'monochrome', base: 'https://ok.example.test' },
        { type: 'hifi-api', base: 'https://localhost.' },
        { type: 'hifi-api', base: 'http://192.168.1.9:3000' }
      ]
    });
    expect(pool.map((p) => p.base)).toEqual(['https://ok.example.test']);
  });
});
