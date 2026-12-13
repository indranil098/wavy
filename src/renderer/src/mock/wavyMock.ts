/**
 * Dev-only `window.wavy` stub for the /mock.html browser harness.
 * Deterministic local data (SVG-gradient thumbs), no network, no playback —
 * `resolve` returns null so pressing play shows the error state, which is
 * enough for UI/design work in a plain browser.
 */
import type { LyricLine, Track } from '../../../shared/types';

const PAIRS: Array<[string, string]> = [
  ['#ff5e62', '#ff9966'],
  ['#6a11cb', '#2575fc'],
  ['#11998e', '#38ef7d'],
  ['#fc4a1a', '#f7b733'],
  ['#4776e6', '#8e54e9'],
  ['#ee0979', '#ff6a00'],
  ['#0f3443', '#34e89e'],
  ['#c31432', '#240b36'],
  ['#1f4037', '#99f2c8'],
  ['#41295a', '#2f0743'],
  ['#e96443', '#904e95'],
  ['#00b4db', '#0083b0']
];

function thumb(i: number): string {
  const [a, b] = PAIRS[i % PAIRS.length];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${a}'/><stop offset='1' stop-color='${b}'/></linearGradient></defs><rect width='300' height='300' fill='url(#g)'/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const TITLES = [
  ['Neon Boulevard', 'Vaporline'],
  ['Slow Static', 'Moth Radio'],
  ['Gold Hour', 'Cassette Fever'],
  ['Undertow', 'Sea of Wires'],
  ['Midnight Transit', 'Loop Theory'],
  ['Paper Planes', 'Hollow Pines'],
  ['Chrome Sunset', 'Vaporline'],
  ['Every Ghost I Know', 'Sea of Wires'],
  ['Bright Static', 'Moth Radio'],
  ['Half Awake', 'Loop Theory'],
  ['Signal Fade', 'Cassette Fever'],
  ['Long Way Down', 'Hollow Pines'],
  ['Low Tide', 'Moth Radio'],
  ['Glass Highway', 'Vaporline'],
  ['Static Bloom', 'Sea of Wires'],
  ['Afterglow', 'Cassette Fever'],
  ['Northbound', 'Loop Theory'],
  ['Velvet Noise', 'Hollow Pines'],
  ['Still Life', 'Vaporline'],
  ['Nightcall', 'Moth Radio'],
  ['Drift', 'Sea of Wires'],
  ['Echo Park', 'Loop Theory'],
  ['Blue Room', 'Cassette Fever'],
  ['Daybreak', 'Hollow Pines'],
  ['Fever Dream', 'Vaporline'],
  ['Sundial', 'Moth Radio'],
  ['Wireframe', 'Sea of Wires'],
  ['Slow Motion', 'Loop Theory']
] as const;

function track(i: number): Track {
  const [title, author] = TITLES[i % TITLES.length];
  return {
    videoId: `mock-${i}`,
    title,
    author,
    duration: 180 + ((i * 37) % 120),
    thumb: thumb(i),
    album: ['Night Drive', 'Analog Heart', 'Field Notes'][i % 3]
  };
}

const all = Array.from({ length: 28 }, (_, i) => track(i));

function shelf(title: string, idx: number, count: number, shape?: 'circle' | 'square') {
  return {
    title,
    items: all.slice(idx, idx + count).map((t) => ({
      id: t.videoId,
      kind: 'song' as const,
      shape,
      title: t.title,
      subtitle: t.author,
      thumb: t.thumb,
      author: t.author,
      duration: t.duration
    }))
  };
}

const discoverMix = {
  id: 'RDmock_discover',
  kind: 'playlist' as const,
  title: 'Discover Mix',
  subtitle: 'Playlist · made for you',
  thumb: thumb(3)
};

const MOODS = [
  ['Chill', 'mood-chill'],
  ['Romance', 'mood-romance'],
  ['Party', 'mood-party'],
  ['Feel good', 'mood-feelgood'],
  ['Energize', 'mood-energize'],
  ['Workout', 'mood-workout'],
  ['Focus', 'mood-focus'],
  ['Sleep', 'mood-sleep'],
  ['Sad', 'mood-sad'],
  ['Commute', 'mood-commute'],
  ['Gaming', 'mood-gaming'],
  ['Monsoon', 'mood-monsoon']
] as const;

function release(i: number) {
  const t = all[i];
  return {
    id: `album-${i}`,
    kind: 'album' as const,
    title: t.album ?? 'Album',
    subtitle: t.author,
    thumb: t.thumb,
    author: t.author
  };
}

function artistCard(i: number) {
  const t = all[i];
  return {
    id: `artist-${i}`,
    kind: 'artist' as const,
    shape: 'circle' as const,
    title: t.author,
    subtitle: 'Artist',
    thumb: t.thumb,
    author: t.author
  };
}

const LYRIC_LINES = [
  'City lights bleed through the blinds',
  'I keep your voice on the dashboard',
  'Every exit sign says your name',
  'And the radio plays it back',
  'We were driving with the windows down',
  'Chasing static through the dark',
  'If the morning finds us here',
  'I will learn the long way home',
  'Hold the wheel and hold the line',
  'Nothing else has ever felt this far',
  'So keep the headlights on the road',
  'And let the night decide the rest'
];

/** Word-timed fixture: each line is split evenly across its own words. */
function mockLyrics(): LyricLine[] {
  return LYRIC_LINES.map((text, i) => {
    const at = 9 + i * 4.2 + (i >= 4 ? 9 : 0);
    const parts = text.split(' ');
    const step = 3.8 / parts.length;
    return {
      time: at,
      text,
      words: parts.map((w, j) => ({
        text: j === parts.length - 1 ? w : w + ' ',
        start: Math.round((at + j * step) * 1000),
        end: Math.round((at + (j + 1) * step) * 1000)
      }))
    };
  });
}

const FEED = [
  shelf('Listen again', 0, 20),
  {
    title: 'Your daily discover',
    items: [discoverMix, ...shelf('', 4, 8).items]
  },
  shelf('Made for you', 8, 10),
  { title: 'New releases', items: [12, 13, 14, 15, 16, 17].map(release) },
  shelf('Start radio', 16, 6, 'circle'),
  { title: 'Artists for you', items: [3, 7, 11, 19].map(artistCard) }
];

function searchItem(t: Track, kind: 'song' | 'album' | 'artist' | 'playlist') {
  return {
    id: t.videoId,
    kind,
    title: kind === 'song' ? t.title : kind === 'album' ? t.album ?? 'Album' : t.author,
    subtitle: kind === 'song' ? t.author : `${6 + (t.duration ?? 200) % 7} tracks`,
    thumb: t.thumb,
    author: t.author,
    duration: t.duration,
    album: t.album
  };
}

export function installMockWavy(): void {
  (window as unknown as { wavy: unknown }).wavy = {
    async homefeed() {
      return FEED;
    },
    async homefeedMore() {
      return { shelves: [shelf('Charts', 9, 3)], hasMore: false };
    },
    async homefeedRefresh() {
      return FEED;
    },
    async search(q: string) {
      const ql = q.toLowerCase();
      const hits = all.filter((t) => t.title.toLowerCase().includes(ql) || t.author.toLowerCase().includes(ql));
      const songs = (hits.length ? hits : all).map((t) => searchItem(t, 'song'));
      return {
        top: songs.slice(0, 1),
        songs,
        albums: all.slice(0, 3).map((t) => searchItem(t, 'album')),
        artists: all.slice(4, 7).map((t) => searchItem(t, 'artist')),
        playlists: all.slice(8, 10).map((t) => searchItem(t, 'playlist'))
      };
    },
    async suggestions(q: string) {
      return all.slice(0, 4).map((t) => `${q} ${t.title}`.trim());
    },
    async radio() {
      return all;
    },
    async playlist() {
      return all;
    },
    async playlistPreview() {
      return all.slice(0, 16);
    },
    async moods() {
      return MOODS.map(([title, key]) => ({
        title,
        browseId: `FEmusic_moods_and_genres_category-${key}`,
        params: `mock-${key}`
      }));
    },
    async moodPlaylist(_browseId: string, _params: string) {
      return {
        id: 'PLmock-mood',
        kind: 'playlist' as const,
        title: 'Mood Mix',
        subtitle: 'Playlist',
        thumb: thumb(5)
      };
    },
    async collection() {
      return {
        id: 'mock',
        kind: 'playlist' as const,
        title: 'Mock Collection',
        subtitle: 'Playlist',
        description: 'Local harness data — open any album or artist card to see this page.',
        thumb: thumb(3),
        tracks: all,
        sections: [
          {
            title: 'More like this',
            items: all.slice(2, 8).map((t) => ({
              id: t.videoId,
              kind: 'song' as const,
              title: t.title,
              subtitle: t.author,
              thumb: t.thumb,
              author: t.author
            }))
          }
        ]
      };
    },
    async accountPlaylists() {
      return [
        { id: 'PLmock1', kind: 'playlist' as const, title: 'Late night', subtitle: 'Playlist', thumb: thumb(1) },
        { id: 'PLmock2', kind: 'playlist' as const, title: 'Drive', subtitle: 'Playlist', thumb: thumb(2) }
      ];
    },
    async accountLiked() {
      return [all[2], all[7], all[11]];
    },
    async accountLike() {
      return false;
    },
    async accountPlaylistAdd() {
      return false;
    },
    onMediaAction() {},
    reportMediaState() {},
  setNowPlaying() {},
    async resolve() {
      return null;
    },
    async lyrics() {
      return mockLyrics();
    },
    async providers() {
      return [{ id: 'mock', name: 'Mock', wordLevel: false, note: 'browser harness' }];
    },
    async authStatus() {
      return { authed: true, account: { name: 'Wavy Listener', email: 'listener@wavy.local', thumb: thumb(9) } };
    },
    async authConnect() {
      return { authed: true, account: { name: 'Wavy Listener', email: 'listener@wavy.local', thumb: thumb(9) } };
    },
    async authDisconnect() {
      return { authed: false, account: null };
    },
    onAuthChanged() {},
    onQuality() {},
    async appVersion() {
      return '0.0.0';
    },
    async updaterCheck() {
      return { skipped: true };
    },
    updaterInstall() {},
    onUpdater() {},
    async analyze() {
      return null;
    },
    async getAnalysis() {
      return null;
    },
    async opusUrl() {
      return null;
    },
    async opusBytes() {
      return null;
    },
    async libraryGet() {
      return {
        recents: all.slice(0, 24),
        likes: { 'mock-2': true, 'mock-7': true, 'mock-11': true },
        likedTracks: [all[2], all[7], all[11]],
        session: { queue: all.slice(0, 6), index: 0 },
        settings: {}
      };
    },
    async libraryPatch() {},
    async importAdd() {
      throw new Error('Imports need the desktop app.');
    },
    async importDownload() {
      return { started: false, pending: 0 };
    },
    async importDownloadCancel() {
      return false;
    },
    async importRemove() {
      return [];
    },
    async importOpenFolder() {
      return '';
    },
    onImportProgress() {
      return () => {};
    },
    async addonProbe() {
      return { ok: false, error: 'Add-ons need the desktop app.' } as const;
    },
    async atmosStatus() {
      return {
        platform: 'win32',
        decodable: false,
        receiver: false,
        outputs: [],
        reason: 'Atmos needs the desktop app.'
      };
    },
    async imgdata(url: string) {
      return url;
    },
    // The browser harness cannot make a native window; the button stays inert
    // instead of claiming an always-on-top card that does not exist.
    async pipOpen() {
      return false;
    },
    pipClose() {},
    pipSetPinned() {},
    pipState() {},
    pipAction() {},
    pipResize() {},
    async pipHello() {
      return { pinned: true, state: null };
    },
    onPipState() {
      return () => undefined;
    },
    onPipAction() {
      return () => undefined;
    },
    onPipVisibility() {
      return () => undefined;
    },
    onPipPin() {
      return () => undefined;
    },
    window() {}
  };
}
