/**
 * What the user pasted → which service, which kind of thing, which id.
 *
 * Pure and forgiving on purpose: Library accepts one link per line, pasted
 * from YouTube Music, YouTube, or Spotify, and the mistakes people actually
 * make (trailing `?si=…` share params, `VL` browse prefixes, `youtu.be`
 * short links, an `intl-en/` locale segment) must not bounce the import.
 */

export type ImportLink =
  | { source: 'youtube'; kind: 'playlist' | 'album' | 'track'; id: string; url: string }
  | { source: 'spotify'; kind: 'playlist' | 'album' | 'track' | 'short'; id: string; url: string };

const SPOTIFY_URI = /^spotify:(playlist|album|track):([A-Za-z0-9]+)$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const YT_LIST_ID = /^[A-Za-z0-9_-]{6,64}$/;
const YT_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set([
  'music.youtube.com',
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'youtu.be'
]);

function youtubeLink(kind: 'playlist' | 'album' | 'track', id: string, url: string): ImportLink {
  return { source: 'youtube', kind, id, url };
}

/** First URL-ish token in the pasted text (a whole line is the normal case). */
function firstToken(raw: string): string {
  const trimmed = raw.trim().replace(/^<|>$/g, '');
  const urlMatch = trimmed.match(/https?:\/\/\S+/i);
  return (urlMatch?.[0] ?? trimmed.split(/\s+/)[0] ?? '').replace(/["')\]]+$/, '');
}

export function parseImportLink(rawInput: string): ImportLink | null {
  const raw = firstToken(String(rawInput ?? ''));
  if (!raw) return null;

  const uri = raw.match(SPOTIFY_URI);
  if (uri) return { source: 'spotify', kind: uri[1] as 'playlist', id: uri[2]!, url: raw };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return parseBareId(raw);
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'spotify.link' || host.endsWith('.spotify.link')) {
    return { source: 'spotify', kind: 'short', id: raw, url: raw };
  }
  if (host === 'open.spotify.com' || host.endsWith('.spotify.com')) {
    const at = segments.findIndex((s) => s === 'playlist' || s === 'album' || s === 'track');
    const id = at >= 0 ? segments[at + 1] : undefined;
    if (at >= 0 && id && SPOTIFY_ID.test(id)) {
      return { source: 'spotify', kind: segments[at] as 'playlist', id, url: raw };
    }
    return null;
  }

  if (YT_HOSTS.has(host)) {
    const list = url.searchParams.get('list');
    if (list && YT_LIST_ID.test(list)) {
      const kind = list.startsWith('MPREb') || list.startsWith('MPR') ? 'album' : 'playlist';
      return youtubeLink(kind, list, raw);
    }
    const browseAt = segments.indexOf('browse');
    const browseId = browseAt >= 0 ? segments[browseAt + 1] : undefined;
    if (browseId && YT_LIST_ID.test(browseId)) {
      const kind = browseId.startsWith('MPREb') || browseId.startsWith('MPR') ? 'album' : 'playlist';
      return youtubeLink(kind, browseId, raw);
    }
    if (host === 'youtu.be' && segments[0] && YT_VIDEO_ID.test(segments[0])) {
      return youtubeLink('track', segments[0], raw);
    }
    const video = url.searchParams.get('v');
    if (video && YT_VIDEO_ID.test(video)) return youtubeLink('track', video, raw);
    return null;
  }

  return null;
}

function parseBareId(raw: string): ImportLink | null {
  if (SPOTIFY_ID.test(raw)) return null; // ambiguous bare words need a lick of context
  if (/^(MPREb|MPR)[A-Za-z0-9_-]+$/.test(raw)) return youtubeLink('album', raw, raw);
  if (/^(PL|VL|RD|OLAK|UU)[A-Za-z0-9_-]+$/.test(raw)) return youtubeLink('playlist', raw, raw);
  if (YT_VIDEO_ID.test(raw)) return youtubeLink('track', raw, raw);
  return null;
}
