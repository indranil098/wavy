import type { Track, QualityInfo } from '../../shared/types';
import type { FeedItem, FeedSection } from '../../shared/feed';
import { pickKind, textOf } from '../../shared/feed';
import { upscaleThumb, widestThumb, type ThumbLike } from '../../shared/thumbs';

/**
 * Pure parse/format helpers for the YouTube Music provider. Kept free of
 * Electron and youtubei.js so the InnerTube shape mapping can be unit-tested
 * directly against fixture payloads.
 */
// Search returns MusicShelf nodes; the actual songs are one level deeper.
function flattenSongs(result: {
  contents?: Array<{ type?: string; contents?: unknown[] }>;
}): unknown[] {
  const out: unknown[] = [];
  for (const shelf of result.contents ?? []) {
    if (shelf.type === 'MusicShelf' && Array.isArray(shelf.contents)) {
      out.push(...shelf.contents);
    }
  }
  return out;
}

/** Every section of a full search — ItemSection (flat list), MusicShelf, MusicCardShelf. */
export function flattenShelves(result: {
  contents?: Array<{ type?: string; title?: unknown; contents?: unknown[] }>;
}): Array<{ type: string; title: string; contents: unknown[] }> {
  const out: Array<{ type: string; title: string; contents: unknown[] }> = [];
  for (const shelf of result.contents ?? []) {
    const type = String(shelf.type ?? '');
    if (type === 'MusicShelf' || type === 'ItemSection' || type === 'MusicCardShelf') {
      out.push({
        type,
        title: textOf(shelf.title).trim(),
        contents: Array.isArray(shelf.contents) ? shelf.contents : []
      });
    }
  }
  return out;
}

/** The kind of a search row from its item_type; videos and podcasts never map. */
function searchKindOf(itemType: unknown): SearchItem['kind'] | null {
  const t = String(itemType ?? '').trim().toLowerCase();
  // YouTube types plenty of ordinary songs as 'video'; the view-count check
  // in mapSearchItem is what really separates a music video from a song.
  if (t === 'song' || t === 'video') return 'song';
  if (t === 'album') return 'album';
  if (t === 'artist' || t === 'library_artist') return 'artist';
  if (t === 'playlist' || t === 'mix') return 'playlist';
  // podcasts never enter an audio-only app
  return null;
}

/** A search row as a typed item — audio-only: videos never map. */
export function mapSearchItem(raw: unknown): { kind: SearchItem['kind']; item: SearchItem } | null {
  const t = raw as {
    id?: string;
    title?: unknown;
    name?: string;
    subtitle?: unknown;
    item_type?: unknown;
    views?: unknown;
    artists?: Array<{ name?: string; channel_id?: string }>;
    author?: unknown;
    album?: { name?: string; id?: string } | null;
    duration?: { seconds?: number };
    thumbnail?: { contents?: Array<{ url: string; width?: number }> } | Array<{ url: string; width?: number }>;
    thumbnails?: Array<{ url: string; width?: number }>;
  };
  const id = t.id;
  // Artist rows leave title empty and put the channel name in `name`.
  const title =
    (typeof t.title === 'string' ? t.title.trim() : textOf(t.title).trim()) ||
    (typeof t.name === 'string' ? t.name.trim() : '');
  if (!id || !title) return null;
  const kind = searchKindOf(t.item_type);
  if (!kind) return null;
  if (typeof t.views === 'string' && t.views.trim() !== '') return null;
  const author = t.artists?.[0]?.name ?? (kind === 'artist' ? title : (typeof t.author === 'string' ? t.author : '') ?? '');
  // artist rows subtitle is "Profile • @handle", not an artist name
  const subtitle = kind === 'artist' ? textOf(t.subtitle).trim() || author : author;
  const thumbList = Array.isArray(t.thumbnail) ? t.thumbnail : (t.thumbnail?.contents ?? t.thumbnails);
  const thumb = widestThumb(thumbList);
  return {
    kind,
    item: {
      id: kind === 'playlist' ? id.replace(/^VL/, '') : id,
      kind,
      title,
      subtitle,
      thumb: thumb ? upscaleThumb(thumb) : undefined,
      author,
      authorId: t.artists?.find((a) => a.channel_id)?.channel_id,
      duration: t.duration?.seconds,
      album: t.album?.name,
      albumId: t.album?.id
    }
  };
}

export interface SearchItem {
  id: string;
  kind: 'song' | 'album' | 'artist' | 'playlist';
  title: string;
  subtitle: string;
  thumb?: string;
  author?: string;
  authorId?: string;
  duration?: number;
  album?: string;
  albumId?: string;
}

export interface SearchResults {
  top: SearchItem[];
  songs: SearchItem[];
  albums: SearchItem[];
  artists: SearchItem[];
  playlists: SearchItem[];
}

export interface FeedSession {
  continuation: (() => Promise<unknown>) | null;
  seenIds: Set<string>;
  seenTitles: Set<string>;
}

export function collectFeedSections(
  sections: Array<{ header?: unknown; contents?: Array<Record<string, unknown>> }>,
  out: FeedSection[],
  session: FeedSession
): void {
  for (const section of sections) {
    const title = textOf(section.header).trim();
    if (!title || session.seenTitles.has(title)) continue;
    const items: FeedItem[] = [];
    for (const raw of section.contents ?? []) {
      const item = raw as {
        id?: string;
        title?: unknown;
        subtitle?: unknown;
        item_type?: unknown;
        views?: unknown;
        duration?: { seconds?: number };
        artists?: Array<{ name?: string; channel_id?: string }>;
        album?: { name?: string; id?: string } | null;
        thumbnail?: { contents?: ThumbLike[] } | ThumbLike[];
      };
      const id = item.id;
      const name = textOf(item.title).trim();
      if (!id || !name) continue;
      // audio-only app: YouTube music videos never enter the feed. Video-likes
      // always carry a view count (explicit field or in the subtitle) — songs,
      // playlists and artists never do.
      const subtitle = textOf(item.subtitle);
      const itemType = String(item.item_type ?? '').trim().toUpperCase();
      const looksVideo =
        itemType === 'VIDEO' ||
        (typeof item.views === 'string' && item.views.trim() !== '') ||
        /\d(\.\d+)?[KM]?\+?\s*views/i.test(subtitle);
      if (looksVideo) continue;
      if (session.seenIds.has(id)) continue;
      session.seenIds.add(id);
      // list items wrap thumbnails in .contents; two-row cards are flat arrays
      const thumbRaw = item.thumbnail;
      const list = Array.isArray(thumbRaw) ? thumbRaw : thumbRaw?.contents;
      const thumb = widestThumb(list);
      // "Song • Artist • Album" — the composite string is not an artist name
      const parts = subtitle.split('•').map((p) => p.trim()).filter(Boolean);
      const author =
        item.artists?.map((a) => a.name).filter(Boolean).join(', ') ||
        (parts.length > 1 ? parts.slice(1, -1).join(', ') : '');
      const kind = pickKind(item);
      items.push({
        id: kind === 'song' ? id : id.replace(/^VL/, ''),
        kind,
        shape: itemType === 'ARTIST' ? 'circle' : 'square',
        title: name,
        subtitle,
        thumb: thumb ? upscaleThumb(thumb) : undefined,
        author: author || undefined,
        artistId: kind === 'artist' ? id : item.artists?.find((a) => a.channel_id)?.channel_id,
        duration: item.duration?.seconds,
        album: item.album?.name || undefined,
        albumId: item.album?.id
      });
    }
    if (items.length) {
      session.seenTitles.add(title);
      out.push({ title, items });
    }
  }
}

/** Header fields shared by album / playlist / artist pages (BitChord's HeaderInfo). */
export interface PageHeader {
  title: string;
  subtitle: string;
  description: string;
  thumb?: string;
  /** wide artist header art, kept separately from the square avatar */
  banner?: string;
  artists: Array<{ name: string; id?: string }>;
  audience?: string;
}

/** The row shapes YouTube Music sends in every track list. */
export interface RawRow {
  id?: string;
  title?: unknown;
  name?: unknown;
  item_type?: unknown;
  views?: unknown;
  artists?: Array<{ name?: string; channel_id?: string }>;
  authors?: Array<{ name?: string; channel_id?: string }>;
  album?: { name?: string; id?: string } | null;
  duration?: { seconds?: number; text?: string };
  thumbnails?: ThumbLike[];
  thumbnail?: { contents?: ThumbLike[] } | ThumbLike[];
  flex_columns?: Array<{ title?: { runs?: Array<{ endpoint?: { payload?: { browseId?: string } } }> } }>;
  flexColumns?: Array<{ title?: { runs?: Array<{ endpoint?: { payload?: { browseId?: string } } }> } }>;
}

/**
 * One row → a playable track, keeping the links that make the app navigable:
 * artist channel id (row → artist page) and album browse id (row → album).
 * The only rows dropped are visible music videos — a view count is the
 * reliable signal. `item_type === 'video'` is NOT: YouTube labels plenty of
 * real album songs that way, which used to blank whole album pages.
 */
/** Browse ids hidden in a row's flex column runs (parsed rows often omit artists[].channel_id). */
function rowBrowseIds(raw: RawRow): string[] {
  const columns = (raw.flex_columns ?? raw.flexColumns ?? []) as Array<{
    title?: { runs?: Array<{ endpoint?: { payload?: { browseId?: string } } }> };
  }>;
  const out: string[] = [];
  for (const column of columns) {
    for (const run of column.title?.runs ?? []) {
      const id = run.endpoint?.payload?.browseId;
      if (id) out.push(id);
    }
  }
  return out;
}

export function trackFromRow(
  raw: RawRow,
  fallback: { album?: string; albumId?: string; art?: string; artist?: string } = {}
): Track | null {
  const videoId = raw.id;
  const title = textOf(raw.title).trim();
  if (!videoId || !title) return null;
  if (typeof raw.views === 'string' && raw.views.trim() !== '') return null;
  const links = raw.artists?.length ? raw.artists : (raw.authors ?? []);
  const named = links.find((a) => (a.name ?? '').trim());
  const linked = links.find((a) => a.channel_id);
  const browseIds = rowBrowseIds(raw);
  const list = Array.isArray(raw.thumbnail) ? raw.thumbnail : raw.thumbnail?.contents;
  const ownArt = widestThumb(raw.thumbnails) ?? widestThumb(list);
  return {
    videoId,
    title,
    // Album rows frequently carry no artists[] at all — the page header is the
    // only place the artist exists, and dropping it left the player byline blank
    // while the same song showed its artist everywhere else.
    author: named?.name?.trim() || fallback.artist?.trim() || '',
    authorId: linked?.channel_id ?? browseIds.find((id) => id.startsWith('UC')),
    duration: raw.duration?.seconds ?? parseClock(raw.duration?.text),
    // an album page's rows all wear the album cover, not their video stills
    thumb: upscaleThumb(fallback.art ?? ownArt),
    album: raw.album?.name || fallback.album,
    albumId: raw.album?.id || browseIds.find((id) => id.startsWith('MPREb')) || fallback.albumId
  };
}

/** Title, subtitle, description, art and artist links of any page header. */
export function headerFrom(rawInput: unknown): PageHeader {
  const raw = (rawInput ?? {}) as Record<string, unknown>;
  // editable playlists wrap the real responsive header one level down
  const unwrapped = raw.header;
  const node = (unwrapped && typeof unwrapped === 'object' ? unwrapped : raw) as Record<string, any>;
  const strapline = node.strapline_text_one ?? node.strapline;
  const runs: Array<{ text?: string; endpoint?: { payload?: { browseId?: string } } }> =
    strapline?.runs ?? [];
  const artists = runs
    .map((run) => ({ name: (run.text ?? '').trim(), id: run.endpoint?.payload?.browseId }))
    .filter((a) => a.name && /^[•,&]$/.test(a.name) === false)
    .filter((a) => !!a.id && a.id.startsWith('UC'));
  const title = textOf(node.title).trim() || textOf(node.name).trim();
  const subtitle = textOf(node.subtitle).trim() || textOf(node.second_subtitle).trim();
  const description = textOf(node.description?.description ?? node.description).trim();
  // Prefer the header's own art: menus nested under the header can carry a
  // small square profile image that would otherwise win the depth-first walk.
  const thumb =
    widestThumb(firstThumbList(node.thumbnail)) ??
    widestThumb(firstThumbList(node.thumbnails)) ??
    widestThumb(firstThumbList(node));
  const audience = textOf(node.subscription_button?.subscriber_count).trim();
  return {
    title,
    subtitle,
    description,
    thumb: upscaleThumb(thumb),
    banner: thumb,
    artists,
    audience: audience || undefined
  };
}

/** Carousel shelves on an album / artist page → the same shelf model as Home. */
export function sectionsFrom(rawSections: readonly unknown[] | undefined): FeedSection[] {
  const session: FeedSession = { continuation: null, seenIds: new Set(), seenTitles: new Set() };
  const out: FeedSection[] = [];
  const adapted = (rawSections ?? [])
    .map((raw) => raw as { type?: string; title?: unknown; header?: unknown; contents?: Array<Record<string, unknown>> })
    // MusicShelf keeps its title bare; carousels carry it in the basic header
    .map((s) => ({
      header: s.type === 'MusicShelf' ? s.title : (s.header ?? s.title),
      contents: s.contents ?? []
    }));
  collectFeedSections(adapted, out, session);
  return out;
}

/**
 * First `thumbnails` array found anywhere under [node] — album art or row art
 * lives at different depths per layout, but it is always the first list.
 */
export function firstThumbList(node: unknown): ThumbLike[] | undefined {
  // artist headers wrap their art in MusicThumbnail { contents: [...] }
  const asList = (value: unknown): ThumbLike[] | undefined => {
    if (Array.isArray(value) && value.length && (value[0] as ThumbLike)?.url) return value as ThumbLike[];
    if (value && typeof value === 'object') {
      const contents = (value as { contents?: unknown }).contents;
      if (Array.isArray(contents)) return asList(contents);
    }
    return undefined;
  };
  const walk = (n: unknown): ThumbLike[] | undefined => {
    if (Array.isArray(n)) {
      for (const x of n) {
        const r = walk(x);
        if (r) return r;
      }
      return undefined;
    }
    if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      const t = asList(o.thumbnail) ?? asList(o.thumbnails);
      if (t) return t;
      for (const k of Object.keys(o)) {
        if (k === 'thumbnails' || k === 'thumbnail') continue; // already checked above
        const r = walk(o[k]);
        if (r) return r;
      }
    }
    return undefined;
  };
  return walk(node);
}

/** "3:42" / "1:02:03" → seconds. */
export function parseClock(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parts = raw.trim().split(':').map((p) => Number(p));
  if (parts.some((p) => !Number.isFinite(p))) return undefined;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function mapSongRows(res: unknown): Track[] {
  const items: Track[] = [];
  for (const raw of flattenSongs(res as never)) {
    const t = raw as {
      id?: string;
      title?: string;
      item_type?: string;
      views?: unknown;
      artists?: Array<{ name?: string }>;
      author?: unknown;
      album?: { name?: string };
      duration?: { seconds?: number };
      thumbnails?: Array<{ url: string; width?: number }>;
    };
    const videoId = t.id;
    const title = t.title;
    if (!videoId || !title) continue;
    // audio-only app: drop YouTube music videos from search results
    if (t.item_type === 'video' || t.item_type === 'podcast_show' || t.item_type === 'podcast_episode') {
      continue;
    }
    // video-likes carry a view count; songs never do
    if (typeof t.views === 'string' && t.views.trim() !== '') continue;
    const author = t.artists?.[0]?.name ?? (typeof t.author === 'string' ? t.author : '') ?? '';
    const thumb = widestThumb(t.thumbnails);
    items.push({
      videoId,
      title,
      author,
      album: t.album?.name || undefined,
      duration: t.duration?.seconds,
      thumb: thumb ? upscaleThumb(thumb) : undefined
    });
  }
  return items;
}

type Raw = Record<string, unknown>;

/**
 * A watch-queue row's cuts. A wrapper pairs the two uploads of one track (the
 * catalogue song and its music video), with either as its primary.
 */
function panelCuts(raw: Raw): Array<Record<string, unknown>> {
  const cuts =
    raw.type === 'PlaylistPanelVideoWrapper'
      ? [raw.primary, ...((raw.counterpart as unknown[] | undefined) ?? [])]
      : [raw];
  return cuts.filter(
    (c): c is Record<string, unknown> => !!c && (c as { type?: string }).type === 'PlaylistPanelVideo'
  );
}

export interface MusicVideoConfigs {
  watchEndpointMusicConfig?: { musicVideoType?: string };
}

/**
 * YouTube's music-video flag for a watch row (ATV = catalogue song,
 * OMV/UGC = a video). It sits one level deeper than it used to:
 * endpoint.payload.watchEndpointMusicSupportedConfigs.
 */
function isMusicVideo(item: Raw): boolean {
  const endpoint = item.endpoint as
    | {
        payload?: { watchEndpointMusicSupportedConfigs?: MusicVideoConfigs };
        watchEndpointMusicSupportedConfigs?: MusicVideoConfigs;
      }
    | undefined;
  const type =
    endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType ??
    endpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
  // Unknown is treated as playable: one missing flag must never empty the queue.
  return type !== undefined && type !== 'MUSIC_VIDEO_TYPE_ATV';
}

export function panelCandidate(raw: unknown): { track: Track; isVideo: boolean } | null {
  const cuts = panelCuts(raw as Raw);
  // Prefer the catalogue (ATV) cut of a wrapped pair; otherwise play what the
  // panel gives us. Wavy resolves audio for video ids too, so dropping every
  // OMV row (as this used to) left autoplay with nothing at all.
  const item = (cuts.find((c) => !isMusicVideo(c)) ?? cuts[0]) as
    | {
        video_id?: string;
        title?: { toString(): string };
        artists?: Array<{ name?: string }>;
        album?: { name?: string; id?: string };
        duration?: { seconds?: number };
        thumbnail?: Array<{ url: string; width?: number }>;
        badges?: unknown[];
      }
    | undefined;
  if (!item?.video_id) return null;
  const isVideo = isMusicVideo(item);
  const thumbs = [...(item.thumbnail ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  const thumb = widestThumb(thumbs);
  return {
    track: {
      videoId: item.video_id,
      title: item.title?.toString() ?? '',
      author: (item.artists ?? []).map((a) => a.name).join(', '),
      album: item.album?.name,
      duration: item.duration?.seconds,
      thumb: thumb ? upscaleThumb(thumb) : undefined
    },
    isVideo
  };
}

function kindOf(codec: string, bitrateKbps: number): QualityInfo['kind'] {
  if (codec === 'FLAC') return 'lossless';
  if (bitrateKbps >= 128) return 'high';
  return 'standard';
}

export function qualityFrom(format: { mime_type?: string; bitrate?: number; audio_sample_rate?: number }): QualityInfo {
  const mime = format.mime_type ?? '';
  const codec = mime.includes('opus') ? 'OPUS' : mime.includes('mp4a') ? 'AAC' : mime.toUpperCase();
  const bitrate = Math.round((format.bitrate ?? 0) / 1000);
  const sampleRate = format.audio_sample_rate ?? 44100;
  return { codec, sampleRate, bitrate, kind: kindOf(codec, bitrate) };
}

export interface AudioFormat {
  has_audio?: boolean;
  has_video?: boolean;
  bitrate?: number;
  mime_type?: string;
  audio_sample_rate?: number;
  url?: string;
  decipher?: (player: unknown) => Promise<string>;
}

export function pickBestAudio(formats: AudioFormat[]): AudioFormat | undefined {
  return formats
    .filter((f) => f.has_audio && !f.has_video)
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}
