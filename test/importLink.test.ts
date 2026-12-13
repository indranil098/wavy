import { describe, expect, it } from 'vitest';
import { parseImportLink } from '../src/shared/importLink';

describe('parseImportLink — YouTube Music / YouTube', () => {
  it('reads a playlist link with a tracking param', () => {
    expect(
      parseImportLink('https://music.youtube.com/playlist?list=PLabc123_-XYZ&si=share123')
    ).toEqual({
      source: 'youtube',
      kind: 'playlist',
      id: 'PLabc123_-XYZ',
      url: 'https://music.youtube.com/playlist?list=PLabc123_-XYZ&si=share123'
    });
  });

  it('reads the playlist hiding in a watch link', () => {
    const link = parseImportLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=VLPLrAXtmErw-sgCaPtFpyPc8K7-s2uRrV');
    expect(link).toMatchObject({ source: 'youtube', kind: 'playlist', id: 'VLPLrAXtmErw-sgCaPtFpyPc8K7-s2uRrV' });
  });

  it('reads an album browse id as an album', () => {
    expect(parseImportLink('https://music.youtube.com/browse/MPREbAbC123xYz')).toMatchObject({
      source: 'youtube',
      kind: 'album',
      id: 'MPREbAbC123xYz'
    });
  });

  it('reads a bare song link as a track', () => {
    expect(parseImportLink('https://youtu.be/dQw4w9WgXcQ?si=xyz')).toMatchObject({
      source: 'youtube',
      kind: 'track',
      id: 'dQw4w9WgXcQ'
    });
  });

  it('reads bare ids people paste from the address bar', () => {
    expect(parseImportLink('PLrAXtmErw-sgCaPtFpyPc8K7-s2uRrV')).toMatchObject({ kind: 'playlist' });
    expect(parseImportLink('MPREbAbC123xYz')).toMatchObject({ kind: 'album' });
  });
});

describe('parseImportLink — Spotify', () => {
  it('reads a public playlist link (the live test link)', () => {
    expect(parseImportLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')).toMatchObject({
      source: 'spotify',
      kind: 'playlist',
      id: '37i9dQZF1DXcBWIGoYBM5M'
    });
  });

  it('reads locale-prefixed and embed links', () => {
    expect(parseImportLink('https://open.spotify.com/intl-en/album/4aawyAB2KsxgPUsMhiLJuZ')).toMatchObject({
      source: 'spotify',
      kind: 'album',
      id: '4aawyAB2KsxgPUsMhiLJuZ'
    });
    expect(parseImportLink('https://open.spotify.com/embed/track/0KZi2EIPlUGzm75Mcp9MGo')).toMatchObject({
      source: 'spotify',
      kind: 'track'
    });
  });

  it('reads spotify: URIs and remembers share short-links for a redirect hop', () => {
    expect(parseImportLink('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M')).toMatchObject({
      source: 'spotify',
      kind: 'playlist',
      id: '37i9dQZF1DXcBWIGoYBM5M'
    });
    expect(parseImportLink('https://spotify.link/AbC123')).toMatchObject({ source: 'spotify', kind: 'short' });
  });
});

describe('parseImportLink — rejects', () => {
  it('returns null for anything that is not a music link', () => {
    expect(parseImportLink('')).toBeNull();
    expect(parseImportLink('just some words')).toBeNull();
    expect(parseImportLink('https://example.com/playlist?list=PLabc123')).toBeNull();
    expect(parseImportLink('https://music.youtube.com/')).toBeNull();
    expect(parseImportLink('https://open.spotify.com/playlist/not-an-id')).toBeNull();
  });
});
