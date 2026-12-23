import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedReplyUrl, isLocalOrPrivateHost, normaliseEgressBase } from '../src/main/egress';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isLocalOrPrivateHost', () => {
  it('flags loopback, private, link-local and CGNAT hosts', () => {
    for (const h of [
      'localhost',
      'app.localhost',
      '127.0.0.1',
      '127.5.0.9',
      '10.0.0.4',
      '172.16.8.1',
      '172.31.255.1',
      '192.168.1.20',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fd00::1'
    ]) {
      expect(isLocalOrPrivateHost(h), h).toBe(true);
    }
  });

  it('leaves public hosts alone', () => {
    for (const h of ['example.com', '8.8.8.8', '172.32.0.1', '100.128.0.1', 'monochrome.example.test']) {
      expect(isLocalOrPrivateHost(h), h).toBe(false);
    }
  });

  it('catches trailing-dot hostnames and IPv4-mapped IPv6 literals', () => {
    for (const h of [
      'localhost.',
      'app.localhost.',
      '127.0.0.1.',
      '::ffff:7f00:1',
      '::ffff:127.0.0.1',
      '::ffff:a9fe:a9fe',
      '::ffff:c0a8:10a',
      '64:ff9b::7f00:1',
      'fe80::1.',
      'ff02::1'
    ]) {
      expect(isLocalOrPrivateHost(h), h).toBe(true);
    }
    // A mapped public address is still public, and a failed parse fails closed.
    expect(isLocalOrPrivateHost('::ffff:808:808')).toBe(false);
    expect(isLocalOrPrivateHost('not:an:ipv6:zz')).toBe(true);
  });
});

describe('normaliseEgressBase', () => {
  it('accepts public https bases and strips trailing slashes', () => {
    expect(normaliseEgressBase('https://pool.example.test/')).toBe('https://pool.example.test');
    expect(normaliseEgressBase('https://pool.example.test')).toBe('https://pool.example.test');
  });

  it('refuses loopback/private targets, credentials, odd ports and http', () => {
    expect(normaliseEgressBase('http://127.0.0.1:9222')).toBeNull();
    expect(normaliseEgressBase('http://192.168.1.5:3011')).toBeNull();
    expect(normaliseEgressBase('https://localhost')).toBeNull();
    expect(normaliseEgressBase('http://pool.example.test')).toBeNull();
    expect(normaliseEgressBase('https://user:pass@pool.example.test')).toBeNull();
    expect(normaliseEgressBase('https://pool.example.test:8443')).toBeNull();
    expect(normaliseEgressBase('file:///etc/hosts')).toBeNull();
    expect(normaliseEgressBase('not a url')).toBeNull();
    expect(normaliseEgressBase(undefined)).toBeNull();
    expect(normaliseEgressBase(42)).toBeNull();
  });

  it('refuses trailing-dot hosts and IPv4-mapped IPv6', () => {
    expect(normaliseEgressBase('https://localhost./')).toBeNull();
    expect(normaliseEgressBase('https://app.localhost./')).toBeNull();
    expect(normaliseEgressBase('https://[::ffff:127.0.0.1]/')).toBeNull();
    expect(normaliseEgressBase('https://[::ffff:a9fe:a9fe]/')).toBeNull();
    expect(normaliseEgressBase('https://[::ffff:192.168.1.10]/')).toBeNull();
    expect(isAllowedReplyUrl('https://[::ffff:127.0.0.1]/audio')).toBe(false);
    expect(isAllowedReplyUrl('https://localhost./audio')).toBe(false);
  });

  it('allows http loopback only under the explicit dev opt-in', () => {
    vi.stubEnv('WAVY_ALLOW_LOCAL_SOURCES', '1');
    expect(normaliseEgressBase('http://localhost:3011')).toBe('http://localhost:3011');
    expect(isAllowedReplyUrl('http://127.0.0.1:3011/stream/1')).toBe(true);
  });
});

describe('isAllowedReplyUrl', () => {
  it('gates remote-supplied stream urls', () => {
    expect(isAllowedReplyUrl('https://cdn.example.test/audio.flac')).toBe(true);
    expect(isAllowedReplyUrl('http://127.0.0.1:9222/json/version')).toBe(false);
    expect(isAllowedReplyUrl('http://cdn.example.test/audio.flac')).toBe(false);
    expect(isAllowedReplyUrl('')).toBe(false);
    expect(isAllowedReplyUrl(null)).toBe(false);
  });
});
