import { describe, expect, it } from 'vitest';
import {
  collectFeedSections,
  firstThumbList,
  headerFrom,
  mapSearchItem,
  mapSongRows,
  panelCandidate,
  parseClock,
  pickBestAudio,
  qualityFrom,
  trackFromRow
} from '../src/main/providers/youtubeParse';
import type { FeedSection } from '../src/shared/feed';

describe('mapSearchItem', () => {
  it('maps a song row with artist, album, duration and links', () => {
    const mapped = mapSearchItem({
      id: 'abc12345678',
      title: 'Song',
      item_type: 'song',
      artists: [{ name: 'Artist', channel_id: 'UC123' }],
      album: { name: 'Album', id: 'MPREb1' },
      duration: { seconds: 210 },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/abc/hq.jpg', width: 120 }]
    });
    expect(mapped?.kind).toBe('song');
    expect(mapped?.item).toMatchObject({
      id: 'abc12345678',
      title: 'Song',
      subtitle: 'Artist',
      author: 'Artist',
      authorId: 'UC123',
      duration: 210,
      album: 'Album',
      albumId: 'MPREb1'
    });
  });

  it('drops videos with view counts, podcasts and unknown types', () => {
    expect(mapSearchItem({ id: 'x', title: 'Music video', item_type: 'video', views: '1.2M views' })).toBeNull();
    expect(mapSearchItem({ id: 'p', title: 'Episode', item_type: 'podcast_episode' })).toBeNull();
    expect(mapSearchItem({ id: 'q', title: 'Thing', item_type: 'something_else' })).toBeNull();
    expect(mapSearchItem({ id: '', title: 'No id', item_type: 'song' })).toBeNull();
  });

  it('strips the VL playlist prefix and falls back to `name` for artists', () => {
    const playlist = mapSearchItem({ id: 'VLPL123', title: 'Mix', item_type: 'playlist' });
    expect(playlist?.item.id).toBe('PL123');
    expect(playlist?.kind).toBe('playlist');
    const artist = mapSearchItem({ id: 'UC1', name: 'Channel', item_type: 'artist' });
    expect(artist?.kind).toBe('artist');
    expect(artist?.item.title).toBe('Channel');
    expect(artist?.item.author).toBe('Channel');
  });
});

describe('collectFeedSections', () => {
  it('keeps songs/artists, drops videos, splits the composite artist and dedupes shelves', () => {
    const out: FeedSection[] = [];
    const session = {
      continuation: null,
      seenIds: new Set<string>(),
      seenTitles: new Set<string>()
    };
    collectFeedSections(
      [
        {
          header: 'Row',
          contents: [
            { id: 's1', title: 'Song One', subtitle: 'Song • Artist One • Album', item_type: 'SONG', duration: { seconds: 200 } },
            { id: 'v1', title: 'Video', subtitle: '1.2M views', item_type: 'VIDEO', views: '1.2M' },
            { id: 'a1', title: 'Artist', subtitle: 'Artist', item_type: 'ARTIST' }
          ]
        },
        {
          header: 'Row',
          contents: [{ id: 's2', title: 'Dup', subtitle: 'Song', item_type: 'SONG' }]
        }
      ],
      out,
      session
    );
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('Row');
    expect(out[0].items.map((i) => i.id)).toEqual(['s1', 'a1']);
    expect(out[0].items[0]).toMatchObject({ title: 'Song One', author: 'Artist One', duration: 200 });
    expect(out[0].items[1]).toMatchObject({ kind: 'artist', shape: 'circle' });
  });
});

describe('trackFromRow', () => {
  it('builds a track with fallbacks and parsed clock duration', () => {
    const track = trackFromRow(
      {
        id: 'vid12345678',
        title: { runs: [{ text: 'Track' }] },
        artists: [{ name: 'A', channel_id: 'UC9' }],
        duration: { text: '3:42' }
      },
      { album: 'Alb', albumId: 'MPREb9', art: 'https://i.ytimg.com/vi/x/hq.jpg', artist: 'Fallback' }
    );
    expect(track).toMatchObject({
      videoId: 'vid12345678',
      title: 'Track',
      author: 'A',
      authorId: 'UC9',
      album: 'Alb',
      albumId: 'MPREb9',
      duration: 222
    });
  });

  it('drops video rows that carry a view count', () => {
    expect(trackFromRow({ id: 'x', title: 'T', views: '12K views' })).toBeNull();
  });
});

describe('parseClock / firstThumbList / headerFrom', () => {
  it('parses clock durations and ignores junk', () => {
    expect(parseClock('3:42')).toBe(222);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock(undefined)).toBeUndefined();
    expect(parseClock('nope')).toBeUndefined();
  });

  it('finds the first thumbnail list at any depth', () => {
    const list = firstThumbList({ a: { thumbnail: { contents: [{ url: 'u', width: 5 }] } } });
    expect(list?.[0].url).toBe('u');
  });

  it('reads header title, subtitle, thumbnail and artist links', () => {
    const header = headerFrom({
      title: 'Alb',
      subtitle: '2024',
      strapline_text_one: {
        runs: [{ text: 'Artist', endpoint: { payload: { browseId: 'UC1' } } }]
      },
      thumbnail: [{ url: 'https://i.ytimg.com/a.jpg', width: 100 }]
    });
    expect(header.title).toBe('Alb');
    expect(header.subtitle).toBe('2024');
    expect(header.artists).toEqual([{ name: 'Artist', id: 'UC1' }]);
    expect(header.thumb).toBeTruthy();
  });
});

describe('mapSongRows', () => {
  it('maps song rows and drops video and podcast rows', () => {
    const rows = mapSongRows({
      contents: [
        {
          type: 'MusicShelf',
          contents: [
            { id: 'aaa', title: 'Good', item_type: 'song', artists: [{ name: 'Art' }], duration: { seconds: 180 } },
            { id: 'bbb', title: 'Vid', item_type: 'video', views: '2M views' },
            { id: 'ccc', title: 'Pod', item_type: 'podcast_episode' }
          ]
        }
      ]
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ videoId: 'aaa', title: 'Good', author: 'Art', duration: 180 });
  });
});

describe('panelCandidate (radio rows)', () => {
  const base = {
    type: 'PlaylistPanelVideo',
    title: { toString: () => 'Song' },
    artists: [{ name: 'A' }],
    duration: { seconds: 123 },
    thumbnail: [{ url: 'https://i.ytimg.com/x.jpg', width: 120 }]
  };
  const withType = (videoId: string, musicVideoType: string) => ({
    ...base,
    video_id: videoId,
    endpoint: {
      payload: { watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType } } }
    }
  });

  it('prefers the ATV catalogue cut of a wrapped pair', () => {
    const omv = withType('omv1', 'MUSIC_VIDEO_TYPE_OMV');
    const atv = withType('atv1', 'MUSIC_VIDEO_TYPE_ATV');
    const wrapped = panelCandidate({ type: 'PlaylistPanelVideoWrapper', primary: omv, counterpart: [atv] });
    expect(wrapped?.track.videoId).toBe('atv1');
    expect(wrapped?.isVideo).toBe(false);
  });

  it('reports a lone music-video row as video', () => {
    const cand = panelCandidate(withType('v1', 'MUSIC_VIDEO_TYPE_OMV'));
    expect(cand?.isVideo).toBe(true);
    expect(cand?.track).toMatchObject({ videoId: 'v1', title: 'Song', author: 'A', duration: 123 });
  });
});

describe('quality helpers', () => {
  it('maps codec/bitrate to a quality tag and picks the best audio-only format', () => {
    expect(
      qualityFrom({ mime_type: 'audio/webm; codecs="opus"', bitrate: 136544, audio_sample_rate: 48000 })
    ).toEqual({ codec: 'OPUS', sampleRate: 48000, bitrate: 137, kind: 'high' });
    expect(qualityFrom({ mime_type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 130677 })).toMatchObject({
      codec: 'AAC',
      bitrate: 131
    });
    const best = pickBestAudio([
      { has_audio: true, has_video: true, bitrate: 900000 },
      { has_audio: true, has_video: false, bitrate: 64000 },
      { has_audio: true, has_video: false, bitrate: 136544 }
    ]);
    expect(best?.bitrate).toBe(136544);
  });
});
