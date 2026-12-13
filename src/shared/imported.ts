import type { Track } from './types';

/**
 * Playlists the user pasted in (Library → Import Your Music), kept as local
 * records in the library file: the track list is stored verbatim so an import
 * reopens instantly, and `downloads` records which songs also live on disk as
 * audio files. Playback of a downloaded song is served from the local file by
 * main's stream protocol; everything else streams as usual.
 */

export type ImportSource = 'youtube' | 'spotify';

export interface ImportedTrackDownload {
  /** file name inside the playlist's folder under userData/imported-music — never a path */
  file: string;
  codec: string;
  bitrate?: number;
  sampleRate?: number;
  bytes: number;
  downloadedAt: number;
}

/** A source track that could not be matched to a YouTube Music song. */
export interface UnmatchedImportTrack {
  title: string;
  artist?: string;
}

export interface ImportedPlaylist {
  /** local id (`imp_…`) — how the renderer opens it; not a YouTube/Spotify id */
  id: string;
  source: ImportSource;
  /** the id on the source service (playlist/album id, or video/track id) */
  sourceId: string;
  sourceUrl: string;
  title: string;
  subtitle?: string;
  thumb?: string;
  tracks: Track[];
  createdAt: number;
  /** videoId → the audio file saved for it, when downloaded for offline */
  downloads: Record<string, ImportedTrackDownload>;
  unmatched?: UnmatchedImportTrack[];
  /** honesty note from the source (e.g. Spotify embed returns the first 100 tracks) */
  note?: string;
}

/** Progress pushed from main while an offline download batch runs. */
export interface ImportProgress {
  playlistId: string;
  videoId?: string;
  state: 'downloading' | 'done' | 'error' | 'cancelled';
  /** 0–100 for the track currently downloading */
  percent?: number;
  bytes?: number;
  totalBytes?: number;
  doneCount?: number;
  totalCount?: number;
  currentTitle?: string;
  error?: string;
  /** the track's download record on a per-track `done` */
  downloads?: Record<string, ImportedTrackDownload>;
  /** the full updated playlist on the final event of a batch */
  playlist?: ImportedPlaylist;
}

export const MAX_IMPORTED_PLAYLISTS = 50;
export const MAX_IMPORTED_TRACKS = 1000;
export const MAX_IMPORTED_UNMATCHED = 200;

/**
 * Playlist ids are minted by main as `imp_<base36>` and later used as a
 * single path segment under userData/imported-music. Anything else — a
 * hand-edited library file, a copied record — must never reach the
 * filesystem as a path, so it is rejected here and again at the folder
 * choke point in main (defence in depth at the use site).
 */
export const IMPORTED_PLAYLIST_ID = /^imp_[A-Za-z0-9]+$/;
export function isImportedPlaylistId(id: unknown): id is string {
  return typeof id === 'string' && IMPORTED_PLAYLIST_ID.test(id);
}

/** YouTube video ids are `[A-Za-z0-9_-]{11}`; anything path-like is dropped. */
export const SAFE_VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;

function str(value: unknown, max = 2000): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function sanitiseTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const videoId = str(t.videoId, 64);
  const title = str(t.title, 500);
  if (!videoId || !title) return null;
  return {
    videoId,
    title,
    author: str(t.author, 300) ?? '',
    authorId: str(t.authorId, 128),
    duration: num(t.duration),
    thumb: str(t.thumb, 2000),
    album: str(t.album, 300),
    albumId: str(t.albumId, 128)
  };
}

function sanitiseDownloads(raw: unknown): Record<string, ImportedTrackDownload> {
  const out: Record<string, ImportedTrackDownload> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [videoId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const d = value as Record<string, unknown>;
    if (!SAFE_VIDEO_ID.test(videoId)) continue;
    const file = str(d.file, 300);
    // the record is written by main from its own file names; a hand-edited
    // library must not be able to aim playback outside the music folder
    if (!file || file.includes('/') || file.includes('\\') || file.includes('..') || file.startsWith('.')) continue;
    const bytes = num(d.bytes);
    if (!bytes) continue;
    out[videoId.slice(0, 64)] = {
      file: file!,
      codec: str(d.codec, 32) ?? 'OPUS',
      bitrate: num(d.bitrate),
      sampleRate: num(d.sampleRate),
      bytes,
      downloadedAt: num(d.downloadedAt) ?? 0
    };
    if (Object.keys(out).length >= MAX_IMPORTED_TRACKS) break;
  }
  return out;
}

/**
 * The library file is user-editable data: drop anything malformed instead of
 * trusting it. Same discipline as `sanitiseAddons` in main/library.ts.
 */
export function sanitiseImportedPlaylists(input: unknown): ImportedPlaylist[] {
  if (!Array.isArray(input)) return [];
  const out: ImportedPlaylist[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const id = str(p.id, 128);
    const title = str(p.title, 500);
    const sourceId = str(p.sourceId, 256);
    if (!id || !isImportedPlaylistId(id) || !title || !sourceId || seen.has(id)) continue;
    if (p.source !== 'youtube' && p.source !== 'spotify') continue;
    const tracks = (Array.isArray(p.tracks) ? p.tracks : [])
      .map(sanitiseTrack)
      .filter((t): t is Track => !!t)
      .slice(0, MAX_IMPORTED_TRACKS);
    if (!tracks.length) continue;
    seen.add(id);
    const unmatched = (Array.isArray(p.unmatched) ? p.unmatched : [])
      .flatMap((u) => {
        if (!u || typeof u !== 'object') return [];
        const t = u as Record<string, unknown>;
        const tTitle = str(t.title, 500);
        return tTitle ? [{ title: tTitle, artist: str(t.artist, 300) }] : [];
      })
      .slice(0, MAX_IMPORTED_UNMATCHED);
    out.push({
      id,
      source: p.source,
      sourceId,
      sourceUrl: str(p.sourceUrl, 2000) ?? '',
      title,
      subtitle: str(p.subtitle, 500),
      thumb: str(p.thumb, 2000),
      tracks,
      createdAt: num(p.createdAt) ?? 0,
      downloads: sanitiseDownloads(p.downloads),
      unmatched: unmatched.length ? unmatched : undefined,
      note: str(p.note, 500)
    });
    if (out.length >= MAX_IMPORTED_PLAYLISTS) break;
  }
  return out;
}

/** File extension for a downloaded audio stream, by its resolved codec. */
export function audioExtensionForCodec(codec?: string | null): string {
  switch ((codec ?? '').toUpperCase()) {
    case 'AAC':
      return 'm4a';
    case 'FLAC':
      return 'flac';
    case 'MP3':
      return 'mp3';
    // YouTube's Opus lives in a WebM container; that name is what Chromium
    // (and every tagger) expects for the bytes we actually save.
    default:
      return 'webm';
  }
}

/**
 * Parse a `Content-Range: bytes <start>-<end>/<total>` header (total may be
 * `*` → null). The offline downloader walks a file in ranged chunks —
 * YouTube throttles a plain full-file GET to a crawl, while ranged requests
 * (the same shape playback makes) come back at full speed.
 */
export function parseContentRange(header: string | null | undefined): { start: number; end: number; total: number | null } | null {
  const m = (header ?? '').trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? null : Number(m[3])
  };
}

const MIME_BY_EXT: Record<string, string> = {
  webm: 'audio/webm',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg'
};

export function mimeForAudioExtension(ext: string): string {
  return MIME_BY_EXT[ext.replace(/^\./, '').toLowerCase()] ?? 'application/octet-stream';
}

// oxlint-disable-next-line no-control-regex -- intentional: control chars are stripped from file names
const UNSAFE_FILENAME = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * A browsable file name for a downloaded song: `Artist — Title [videoId].webm`.
 * The videoId rides along so two different recordings never collide, and so
 * the download record can be matched back to its track by eye.
 */
export function downloadFileName(
  track: Pick<Track, 'title' | 'author' | 'videoId'>,
  codec?: string | null
): string {
  const clean = (s: string) => s.replace(UNSAFE_FILENAME, ' ').replace(/\s+/g, ' ').trim();
  const bits = [clean(track.author ?? ''), clean(track.title)]
    .filter(Boolean)
    .join(' — ')
    .slice(0, 140)
    .trim();
  // the bracketed id is cosmetic, but it lands in a file name — never let a
  // malformed id smuggle a separator into it
  const safeId = SAFE_VIDEO_ID.test(track.videoId) ? track.videoId : 'track';
  return `${bits || safeId} [${safeId}].${audioExtensionForCodec(codec)}`;
}
