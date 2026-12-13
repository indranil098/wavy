import { describe, expect, it } from 'vitest';
import {
  audioExtensionForCodec,
  downloadFileName,
  mimeForAudioExtension,
  parseContentRange,
  sanitiseImportedPlaylists
} from '../src/shared/imported';

describe('sanitiseImportedPlaylists', () => {
  it('keeps a well-formed import with its download records', () => {
    const out = sanitiseImportedPlaylists([
      {
        id: 'imp_abc',
        source: 'spotify',
        sourceId: '37i9dQZF1DXcBWIGoYBM5M',
        sourceUrl: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        title: "Today's Top Hits",
        tracks: [{ videoId: 'dQw4w9WgXcQ', title: 'VOGUE', author: 'Don Toliver', duration: 188 }],
        createdAt: 123,
        downloads: {
          dQw4w9WgXcQ: { file: 'Don Toliver — VOGUE [dQw4w9WgXcQ].webm', codec: 'OPUS', bytes: 3000000, downloadedAt: 456 }
        }
      }
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.tracks[0]!.title).toBe('VOGUE');
    expect(out[0]!.downloads.dQw4w9WgXcQ!.bytes).toBe(3000000);
  });

  it('drops malformed entries and path-escaping download files', () => {
    const out = sanitiseImportedPlaylists([
      null,
      { id: 'x', source: 'myspace', sourceId: '1', title: 'Nope', tracks: [{ videoId: 'v', title: 'T' }] },
      {
        id: 'imp_bad',
        source: 'youtube',
        sourceId: 'PL1',
        title: 'Escape attempt',
        tracks: [{ videoId: 'v1', title: 'Song' }],
        downloads: { v1: { file: '../../evil.webm', codec: 'OPUS', bytes: 10 } }
      },
      { id: 'imp_empty', source: 'youtube', sourceId: 'PL2', title: 'Empty', tracks: [] }
    ]);
    expect(out.map((p) => p.id)).toEqual(['imp_bad']);
    expect(out[0]!.downloads).toEqual({});
  });
});

describe('download files', () => {
  it('maps codecs to the extension the container actually is', () => {
    expect(audioExtensionForCodec('OPUS')).toBe('webm');
    expect(audioExtensionForCodec('AAC')).toBe('m4a');
    expect(audioExtensionForCodec('FLAC')).toBe('flac');
    expect(mimeForAudioExtension('webm')).toBe('audio/webm');
    expect(mimeForAudioExtension('.M4A')).toBe('audio/mp4');
  });

  it('parses Content-Range headers for the chunked downloader', () => {
    expect(parseContentRange('bytes 0-8388607/3085807')).toEqual({ start: 0, end: 8388607, total: 3085807 });
    expect(parseContentRange('bytes 100-199/*')).toEqual({ start: 100, end: 199, total: null });
    expect(parseContentRange('bytes */3085807')).toBeNull();
    expect(parseContentRange(null)).toBeNull();
  });

  it('builds a browsable, collision-safe file name', () => {
    expect(downloadFileName({ title: 'VOGUE (feat. X)', author: 'Don Toliver', videoId: 'abc123' }, 'OPUS')).toBe(
      'Don Toliver — VOGUE (feat. X) [abc123].webm'
    );
    expect(downloadFileName({ title: 'a/b: c?', author: 'X/Y', videoId: 'v1' }, 'AAC')).toBe('X Y — a b c [v1].m4a');
  });
});
