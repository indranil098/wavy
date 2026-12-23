import { parseImportLink } from '../../shared/importLink';
import { fetchChecked, readTextCapped } from '../http';

/**
 * Reading a public Spotify playlist/album/track without Spotify credentials.
 *
 * The embed page (`/embed/<kind>/<id>`) is server-rendered JSON: the entity
 * carries the title, artwork and up to 100 tracks with duration + credits —
 * everything the YouTube matcher needs. It is a web page, not an API, so the
 * parse is defensive: any shape change becomes a clear sentence in the UI,
 * never a stack trace or a half-empty playlist presented as complete.
 * Playlists longer than the embed's 100 tracks import their opening stretch
 * and say so (`truncated`).
 */

export interface SpotifyTrackMeta {
  spotifyId?: string;
  title: string;
  /** every credited artist, as one `A, B & C` string */
  artist: string;
  /** seconds */
  duration?: number;
  album?: string;
}

export interface SpotifyCollection {
  kind: 'playlist' | 'album' | 'track';
  id: string;
  title: string;
  subtitle?: string;
  thumb?: string;
  tracks: SpotifyTrackMeta[];
  truncated?: boolean;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 20_000;
/** The embed entity stops at 100 tracks (verified against live playlists). */
const EMBED_TRACK_CAP = 100;
/** The embed page is ~90 KB; cap what a changed page can make main buffer. */
const EMBED_MAX_BYTES = 2 * 1024 * 1024;

type Raw = Record<string, unknown>;

function record(value: unknown): Raw | null {
  return value && typeof value === 'object' ? (value as Raw) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function widestArt(entity: Raw): string | undefined {
  const sources = record(entity.coverArt)?.sources;
  if (!Array.isArray(sources)) return undefined;
  let best: { url: string; width: number } | undefined;
  for (const raw of sources) {
    const s = record(raw);
    const url = text(s?.url);
    if (!url) continue;
    const width = typeof s?.width === 'number' ? s.width : 0;
    if (!best || width > best.width) best = { url, width };
  }
  return best?.url;
}

function spotifyTrackMeta(raw: unknown): SpotifyTrackMeta | null {
  const t = record(raw);
  const title = text(t?.title) || text(t?.name);
  if (!t || !title) return null;
  const uri = text(t.uri);
  const idFromUri = uri.startsWith('spotify:track:') ? uri.slice('spotify:track:'.length) : undefined;
  const durationMs = typeof t.duration === 'number' ? t.duration : null;
  const album = text(record(t.album)?.name) || undefined;
  const meta: SpotifyTrackMeta = {
    spotifyId: idFromUri || (typeof t.id === 'string' ? t.id : undefined),
    title,
    artist: text(t.subtitle),
    album
  };
  if (durationMs !== null && durationMs > 0) meta.duration = Math.round(durationMs / 1000);
  return meta;
}

/**
 * The collection inside an embed page's `__NEXT_DATA__` JSON, or a thrown
 * sentence the Library can show as-is. Pure over the HTML so tests can pin
 * the shape without the network.
 */
export function parseSpotifyEmbed(html: string, kind: SpotifyCollection['kind'], id: string): SpotifyCollection {
  const match = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match?.[1]) {
    throw new Error("Spotify didn't return that page — the link may be private or no longer exist.");
  }
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    throw new Error("Spotify's page came back in a shape Wavy couldn't read. Try again in a bit.");
  }
  const props = record(record(data)?.props);
  const pageProps = record(props?.pageProps);
  const state = record(pageProps?.state);
  const found = record(record(state?.data)?.entity) ?? record(pageProps?.entity);
  if (!found || (!text(found.title) && !text(found.name))) {
    throw new Error("Spotify didn't return that page — the link may be private or no longer exist.");
  }
  const title = text(found.title) || text(found.name);
  const subtitle = text(found.subtitle) || undefined;

  if (Array.isArray(found.trackList)) {
    const tracks = found.trackList
      .map(spotifyTrackMeta)
      .filter((t): t is SpotifyTrackMeta => !!t);
    return {
      kind,
      id,
      title,
      subtitle,
      thumb: widestArt(found),
      tracks,
      truncated: tracks.length >= EMBED_TRACK_CAP || undefined
    };
  }

  // A single-track embed: the entity *is* the track.
  const single = spotifyTrackMeta(found);
  if (!single) {
    throw new Error("Spotify didn't return any playable tracks for that link.");
  }
  return { kind: 'track', id: single.spotifyId ?? id, title, subtitle, thumb: widestArt(found), tracks: [single] };
}

async function fetchEmbed(url: string): Promise<string> {
  const res = await fetchChecked(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? "Spotify couldn't find that playlist — check the link, or the playlist may be private."
        : `Spotify answered HTTP ${res.status} for that link.`
    );
  }
  return readTextCapped(res, EMBED_MAX_BYTES);
}

/**
 * Resolve a Spotify link (embed id, or a `spotify.link` share that redirects
 * to one) to its track list. Short links are followed one hop by hand so the
 * redirect target can be handed back to the same parser as a pasted URL.
 */
export async function fetchSpotifyCollection(
  kind: 'playlist' | 'album' | 'track' | 'short',
  id: string
): Promise<SpotifyCollection> {
  if (kind === 'short') {
    const head = await fetch(id, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    }).catch(() => null);
    const location = head?.headers.get('location');
    const link = location ? parseImportLink(location) : null;
    if (!link || link.source !== 'spotify' || link.kind === 'short') {
      throw new Error("That Spotify share link didn't lead to a playlist, album or song Wavy can read.");
    }
    return fetchSpotifyCollection(link.kind, link.id);
  }
  const html = await fetchEmbed(`https://open.spotify.com/embed/${kind}/${id}`);
  const collection = parseSpotifyEmbed(html, kind, id);
  if (!collection.tracks.length) {
    throw new Error('That Spotify playlist came back empty — no songs to import.');
  }
  return collection;
}
