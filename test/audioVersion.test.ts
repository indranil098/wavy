import { describe, expect, it } from 'vitest';
import { bestVersion, coreTitle, scoreVersion, sharesArtist, versionMarkers, versionQueries } from '../src/shared/audioVersion';

const song = { videoId: 'atv1', title: 'Kesariya', artist: 'Arijit Singh, Pritam', duration: 268 };

describe('coreTitle', () => {
  it('drops the packaging a video title carries', () => {
    expect(coreTitle('Kesariya (Official Video)')).toBe('kesariya');
    expect(coreTitle('Kesariya [Lyrical] | Brahmastra')).toBe('kesariya brahmastra');
    expect(coreTitle('Kesariya (From "Brahmastra")')).toBe('kesariya');
  });

  it('drops featured credits but keeps the title proper', () => {
    expect(coreTitle('Ice Cream feat. Palak Muchhal')).toBe('ice cream');
    expect(coreTitle('Hum Pyaar Karne Wale (feat. Qveen Herby)')).toBe('hum pyaar karne wale');
  });
});

describe('versionMarkers', () => {
  it('is empty for the ordinary album cut', () => {
    expect(versionMarkers('Kesariya (Official Video)')).toEqual([]);
  });

  it('names a different take', () => {
    expect(versionMarkers('Kesariya (Live)')).toEqual(['live']);
    expect(versionMarkers('Kesariya - Remix')).toEqual(['remix']);
    expect(versionMarkers('Kesariya (Slowed + Reverb)')).toEqual(['slowed']);
  });
});

describe('sharesArtist', () => {
  it('matches across credit formats', () => {
    expect(sharesArtist('Arijit Singh, Pritam', 'Pritam & Arijit Singh')).toBe(true);
    expect(sharesArtist('Arijit Singh', 'Arijit Singh - Topic')).toBe(true);
  });

  it('does not invent a shared credit', () => {
    expect(sharesArtist('Arijit Singh', 'Daft Punk')).toBe(false);
    expect(sharesArtist('', 'Daft Punk')).toBe(false);
  });
});

describe('scoreVersion', () => {
  it('accepts the catalogue release of a video, runtime drift and all', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh', duration: 300 };
    expect(scoreVersion(song, video)).not.toBeNull();
  });

  it('refuses a different take', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh' };
    const live = { ...song, videoId: 'live1', title: 'Kesariya (Live)' };
    const remix = { ...song, videoId: 'rmx1', title: 'Kesariya - Remix' };
    expect(scoreVersion(live, video)).toBeNull();
    expect(scoreVersion(remix, video)).toBeNull();
  });

  it('refuses a different song by the same artist', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh' };
    const other = { ...song, title: 'Tum Hi Ho' };
    expect(scoreVersion(other, video)).toBeNull();
  });

  it('allows a hard-to-credit catalogue row only on an exact runtime', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh', duration: 268 };
    const composer = { ...song, artist: 'Pritam' };
    expect(scoreVersion({ ...composer, duration: 268 }, video)).not.toBeNull();
    expect(scoreVersion({ ...composer, duration: 240 }, video)).toBeNull();
  });
});

describe('bestVersion', () => {
  it('prefers the credited, runtime-closest candidate over search order', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh', duration: 300 };
    const candidates = [
      { videoId: 'wrong', title: 'Kesariya (Cover)', artist: 'Somebody', duration: 300 },
      { videoId: 'far', title: 'Kesariya', artist: 'Arijit Singh', duration: 200 },
      { videoId: 'right', title: 'Kesariya', artist: 'Arijit Singh, Pritam', duration: 268 }
    ];
    expect(bestVersion(candidates, video)?.videoId).toBe('right');
  });

  it('returns null rather than guess', () => {
    const video = { videoId: 'omv', title: 'Kesariya (Official Video)', artist: 'Arijit Singh' };
    expect(bestVersion([{ videoId: 'x', title: 'Tum Hi Ho', artist: 'Arijit Singh' }], video)).toBeNull();
  });
});

describe('versionQueries', () => {
  it('asks the catalogue with the packaging stripped', () => {
    expect(versionQueries({ title: 'Kesariya (Official Video)', artist: 'Arijit Singh, Pritam' })).toEqual([
      'kesariya arijit singh',
      'kesariya'
    ]);
  });

  it('also asks for a song that only exists as one segment of the title', () => {
    const queries = versionQueries({
      title: 'Hasan Raheem - Wishes ft Talwiinder | Prod by Umair (Official Lyric Video)',
      artist: 'Hasan Raheem'
    });
    expect(queries).toContain('wishes hasan raheem');
    expect(queries.length).toBeLessThanOrEqual(5);
  });
});
