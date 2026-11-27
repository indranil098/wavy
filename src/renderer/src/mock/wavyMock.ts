/**
 * Dev-only `window.wavy` stub for the /mock.html browser harness.
 * Deterministic local data (SVG-gradient thumbs), no network, no playback —
 * `resolve` returns null so pressing play shows the error state, which is
 * enough for UI/design work in a plain browser.
 */
import type { Track } from '../../../shared/types';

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
  ['Long Way Down', 'Hollow Pines']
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

const all = Array.from({ length: 12 }, (_, i) => track(i));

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

const FEED = [
  shelf('Start radio', 0, 6, 'circle'),
  shelf('Made for you', 6, 6),
  shelf('New releases', 3, 6)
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
      return null;
    },
    async accountLike() {
      return false;
    },
    async accountPlaylistAdd() {
      return false;
    },
    onMediaAction() {},
    reportMediaState() {},
    async resolve() {
      return null;
    },
    async lyrics() {
      return null;
    },
    async providers() {
      return [{ id: 'mock', name: 'Mock', wordLevel: false, note: 'browser harness' }];
    },
    async authStatus() {
      return { authed: false, account: null };
    },
    async authConnect() {
      return { authed: false, account: null };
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
        recents: all.slice(0, 5),
        likes: { 'mock-2': true, 'mock-7': true },
        likedTracks: [all[2], all[7]],
        session: { queue: all.slice(0, 6), index: 0 },
        settings: {}
      };
    },
    async libraryPatch() {},
    async imgdata(url: string) {
      return url;
    },
    window() {}
  };
}
