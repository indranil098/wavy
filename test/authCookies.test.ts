import { describe, expect, it } from 'vitest';
import {
  cookieHeaderFor,
  filterAuthCookies,
  hasYouTubeSession,
  isYouTubeDomain
} from '../src/main/providers/authCookies';

const cookie = (name: string, domain: string, value = 'x') => ({ name, value, domain });

describe('filterAuthCookies', () => {
  it('keeps the youtube copy when a name exists on both domains', () => {
    const filtered = filterAuthCookies([
      cookie('SAPISID', '.google.com', 'google'),
      cookie('SAPISID', '.youtube.com', 'youtube'),
      cookie('SID', '.youtube.com', 'sid')
    ]);
    expect(filtered).toEqual([
      cookie('SAPISID', '.youtube.com', 'youtube'),
      cookie('SID', '.youtube.com', 'sid')
    ]);
  });

  it('drops unrelated domains and keeps the google/www copies', () => {
    const filtered = filterAuthCookies([
      cookie('evil', '.example.com'),
      cookie('SAPISID', 'accounts.google.com'),
      cookie('SID', 'www.youtube.com')
    ]);
    expect(filtered.map((c) => c.name)).toEqual(['SAPISID', 'SID']);
  });
});

describe('hasYouTubeSession', () => {
  it('rejects the SAPISID Google writes before the YouTube redirect', () => {
    expect(hasYouTubeSession([cookie('SAPISID', '.google.com')])).toBe(false);
    expect(hasYouTubeSession([cookie('SAPISID', 'accounts.google.com')])).toBe(false);
  });

  it('accepts a YouTube-domain session cookie', () => {
    expect(hasYouTubeSession([cookie('SAPISID', '.youtube.com')])).toBe(true);
    expect(hasYouTubeSession([cookie('__Secure-3PAPISID', '.youtube.com')])).toBe(true);
    expect(hasYouTubeSession([cookie('SAPISID', 'music.youtube.com')])).toBe(true);
  });

  it('is false when only unrelated cookies exist', () => {
    expect(hasYouTubeSession([cookie('SID', '.google.com'), cookie('PREF', '.youtube.com')])).toBe(
      false
    );
  });
});

describe('isYouTubeDomain', () => {
  it('matches youtube hosts but not lookalikes', () => {
    expect(isYouTubeDomain('.youtube.com')).toBe(true);
    expect(isYouTubeDomain('www.youtube.com')).toBe(true);
    expect(isYouTubeDomain('notyoutube.com')).toBe(false);
    expect(isYouTubeDomain(undefined)).toBe(false);
  });
});

describe('cookieHeaderFor', () => {
  it('joins name=value pairs', () => {
    expect(cookieHeaderFor([cookie('SID', '.youtube.com', 'a'), cookie('HSID', '.youtube.com', 'b')])).toBe(
      'SID=a; HSID=b'
    );
  });
});
