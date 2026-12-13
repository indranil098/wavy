import { parseImportLink } from '../shared/importLink';
import {
  MAX_IMPORTED_PLAYLISTS,
  type ImportedPlaylist
} from '../shared/imported';
import { ensureLibraryLoaded, getLibrary, patchLibrary } from './library';
import { importYoutubeCollection } from './providers/youtube';
import { fetchSpotifyCollection } from './providers/spotifyEmbed';
import { matchSpotifyTracks } from './providers/spotify';
import { mainLog } from './log';

/**
 * One pasted link → one stored playlist in the Library.
 *
 * YouTube links resolve straight to playable tracks (music-video rows already
 * re-read as their songs). Spotify links resolve to a track list first, then
 * every track is matched to its YouTube Music recording — the unmatched are
 * kept on the record so the UI can say so instead of hiding them.
 *
 * Re-importing a link that is already in the library returns the stored
 * playlist: matching a Spotify playlist is a search per song, and asking
 * twice should not pay twice.
 */

function newLocalId(): string {
  return `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function findImportedPlaylist(id: string): ImportedPlaylist | undefined {
  ensureLibraryLoaded();
  return getLibrary().importedPlaylists?.find((p) => p.id === id);
}

export function listImportedPlaylists(): ImportedPlaylist[] {
  ensureLibraryLoaded();
  return getLibrary().importedPlaylists ?? [];
}

function storePlaylist(playlist: ImportedPlaylist): ImportedPlaylist {
  const existing = getLibrary().importedPlaylists ?? [];
  patchLibrary({
    importedPlaylists: [playlist, ...existing].slice(0, MAX_IMPORTED_PLAYLISTS)
  });
  return playlist;
}

export async function resolveImportLink(raw: string): Promise<ImportedPlaylist> {
  const link = parseImportLink(raw);
  if (!link) {
    throw new Error(
      'Paste a YouTube Music or Spotify playlist, album, or song link — that didn\'t look like one.'
    );
  }
  ensureLibraryLoaded();
  const known = (getLibrary().importedPlaylists ?? []).find(
    (p) =>
      p.source === link.source &&
      (link.kind === 'short'
        ? p.sourceUrl === link.url
        : p.sourceId === link.id.replace(/^VL/, '') || p.sourceId === link.id)
  );
  if (known) return known;

  const base = {
    id: newLocalId(),
    source: link.source,
    sourceId: link.source === 'youtube' ? link.id.replace(/^VL/, '') : link.id,
    sourceUrl: link.url,
    createdAt: Date.now(),
    downloads: {}
  } as const;

  if (link.source === 'youtube') {
    const collection = await importYoutubeCollection({ kind: link.kind, id: link.id });
    const playlist: ImportedPlaylist = {
      ...base,
      title: collection.title,
      subtitle: collection.subtitle ?? 'YouTube Music',
      thumb: collection.thumb,
      tracks: collection.tracks
    };
    mainLog('import', `youtube ${collection.kind} ${playlist.sourceId}: ${playlist.tracks.length} track(s)`);
    return storePlaylist(playlist);
  }

  const collection = await fetchSpotifyCollection(link.kind, link.id);
  const { tracks, unmatched } = await matchSpotifyTracks(collection.tracks);
  if (!tracks.length) {
    throw new Error(
      `None of “${collection.title}”'s ${collection.tracks.length} songs could be matched on YouTube Music — nothing was imported.`
    );
  }
  const notes: string[] = [];
  if (collection.truncated) notes.push('Spotify returned the first 100 tracks of this playlist.');
  if (unmatched.length)
    notes.push(`${unmatched.length} of ${collection.tracks.length} songs couldn't be matched on YouTube Music.`);
  const playlist: ImportedPlaylist = {
    ...base,
    sourceId: collection.id,
    title: collection.title,
    subtitle: collection.subtitle ?? 'Spotify',
    thumb: collection.thumb,
    tracks,
    unmatched: unmatched.length ? unmatched : undefined,
    note: notes.join(' ') || undefined
  };
  mainLog('import', `spotify ${collection.kind} ${collection.id}: ${tracks.length} track(s) imported`);
  return storePlaylist(playlist);
}

/** Drop an imported playlist from the library (its files are removed by the caller). */
export function removeImportedPlaylist(id: string): ImportedPlaylist[] {
  ensureLibraryLoaded();
  const next = (getLibrary().importedPlaylists ?? []).filter((p) => p.id !== id);
  patchLibrary({ importedPlaylists: next });
  return next;
}
