import { describe, expect, it } from 'vitest';
import { parseSpotifyEmbed } from '../src/main/providers/spotifyEmbed';

/** The shape the live embed page returns (trimmed), pinned so a redesign fails here first. */
function embedPage(entity: unknown): string {
  const data = { props: { pageProps: { state: { data: { entity } } } } };
  return `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
}

const playlistEntity = {
  type: 'playlist',
  name: 'Today’s Top Hits',
  subtitle: 'Spotify',
  coverArt: {
    sources: [
      { url: 'https://i.scdn.co/image/small', width: 300 },
      { url: 'https://i.scdn.co/image/large', width: 640 }
    ]
  },
  trackList: [
    {
      uri: 'spotify:track:0KZi2EIPlUGzm75Mcp9MGo',
      title: 'VOGUE (feat. Tame Impala & FKA Twigs)',
      subtitle: 'Don Toliver, Tame Impala, FKA twigs',
      duration: 187906,
      isPlayable: true
    },
    {
      uri: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC',
      title: 'Housewife',
      subtitle: 'Tate McRae',
      duration: 209000
    }
  ]
};

describe('parseSpotifyEmbed', () => {
  it('reads title, widest art and the track list with durations in seconds', () => {
    const parsed = parseSpotifyEmbed(embedPage(playlistEntity), 'playlist', '37i9dQZF1DXcBWIGoYBM5M');
    expect(parsed.title).toBe('Today’s Top Hits');
    expect(parsed.thumb).toBe('https://i.scdn.co/image/large');
    expect(parsed.tracks).toEqual([
      {
        spotifyId: '0KZi2EIPlUGzm75Mcp9MGo',
        title: 'VOGUE (feat. Tame Impala & FKA Twigs)',
        artist: 'Don Toliver, Tame Impala, FKA twigs',
        duration: 188
      },
      {
        spotifyId: '4uLU6hMCjMI75M1A2tKUQC',
        title: 'Housewife',
        artist: 'Tate McRae',
        duration: 209
      }
    ]);
  });

  it('reads a single-track entity as a one-song collection', () => {
    const parsed = parseSpotifyEmbed(
      embedPage({ type: 'track', title: 'VOGUE', subtitle: 'Don Toliver', duration: 187000 }),
      'track',
      '0KZi2EIPlUGzm75Mcp9MGo'
    );
    expect(parsed.kind).toBe('track');
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.tracks[0]).toMatchObject({ title: 'VOGUE', artist: 'Don Toliver', duration: 187 });
  });

  it('flags the embed cap so the UI can say the import is partial', () => {
    const many = {
      ...playlistEntity,
      trackList: Array.from({ length: 100 }, (_, i) => ({
        uri: `spotify:track:id${i}`,
        title: `Song ${i}`,
        subtitle: 'Someone',
        duration: 1000
      }))
    };
    expect(parseSpotifyEmbed(embedPage(many), 'playlist', 'x'.repeat(22)).truncated).toBe(true);
  });

  it('throws a readable sentence when Spotify returns no entity', () => {
    expect(() => parseSpotifyEmbed('<html>nothing here</html>', 'playlist', 'x'.repeat(22))).toThrow(/Spotify/);
    expect(() => parseSpotifyEmbed(embedPage({}), 'playlist', 'x'.repeat(22))).toThrow(
      /private or no longer exist/
    );
  });
});
