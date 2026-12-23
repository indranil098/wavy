import { app, BrowserWindow, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Track } from '../shared/types';
import {
  downloadFileName,
  isImportedPlaylistId,
  parseContentRange,
  type ImportedPlaylist,
  type ImportProgress,
  type ImportedTrackDownload
} from '../shared/imported';
import { ensureLibraryLoaded, getLibrary, patchLibrary } from './library';
import { findImportedPlaylist } from './importService';
import { getStream } from './providers/youtube';
import { safeNetFetch } from './safeNet';
import { mainLog } from './log';

/**
 * Phase 2 of Import Your Music: the audio files themselves.
 *
 * One batch at a time per playlist, tracks saved sequentially (stream URLs
 * are resolved just-in-time per track — they expire within hours, so a queue
 * that pre-resolves a 100-song playlist would hand main a pile of dead URLs).
 * Each file lands as `<name>.part` and is renamed on completion, so a cancel
 * or a dropped connection never leaves a playable-looking half song; the
 * download record is written only for finished files.
 *
 * Only the audio stream is ever fetched (`getStream` picks audio-only
 * formats), so what lands on disk is exactly what playback would have heard.
 */

interface Job {
  controller: AbortController;
}

const jobs = new Map<string, Job>();

export function importedMusicDir(playlistId?: string): string {
  const root = path.join(app.getPath('userData'), 'imported-music');
  if (!playlistId) return root;
  // The id becomes a path segment here and an `rm -rf` target on removal —
  // only main-minted `imp_…` ids may ever reach the filesystem. This is the
  // choke point every caller (download, serve, delete, open-folder) shares.
  if (!isImportedPlaylistId(playlistId)) throw new Error('invalid imported playlist id');
  return path.join(root, playlistId);
}

/**
 * The on-disk file for a song, if one was downloaded — main's stream protocol
 * serves it ahead of any network source, which is what makes a downloaded
 * playlist play offline. The record's `file` is a bare name by construction
 * (sanitised on load); the existence check is the last line of defence.
 */
export function findDownloadedFilePath(videoId: string): string | null {
  ensureLibraryLoaded();
  for (const playlist of getLibrary().importedPlaylists ?? []) {
    if (!isImportedPlaylistId(playlist.id)) continue;
    const record = playlist.downloads[videoId];
    if (!record?.file || record.file.includes('/') || record.file.includes('\\')) continue;
    const full = path.join(importedMusicDir(playlist.id), record.file);
    try {
      if (fs.statSync(full).isFile()) return full;
    } catch {
      /* record outlived its file — stream it instead */
    }
  }
  return null;
}

function broadcast(event: ImportProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('wavy:import-progress', event);
  }
}

/** Persist one finished download onto its playlist record. Returns the record. */
function recordDownload(playlistId: string, videoId: string, record: ImportedTrackDownload): ImportedPlaylist | undefined {
  ensureLibraryLoaded();
  const playlists = (getLibrary().importedPlaylists ?? []).map((p) =>
    p.id === playlistId ? { ...p, downloads: { ...p.downloads, [videoId]: record } } : p
  );
  patchLibrary({ importedPlaylists: playlists });
  return playlists.find((p) => p.id === playlistId);
}

async function downloadTrack(
  playlist: ImportedPlaylist,
  track: Track,
  job: Job,
  emit: (patch: Partial<ImportProgress>) => void
): Promise<ImportedTrackDownload> {
  // Fresh resolve per track: a cached URL may be hours old or point at a
  // playback source that was only meant to be heard, not kept.
  const stream = await getStream(track.videoId, true);
  if (!stream?.url) throw new Error('no playable audio stream for this song');
  const file = downloadFileName(track, stream.quality?.codec);
  const dir = importedMusicDir(playlist.id);
  await fs.promises.mkdir(dir, { recursive: true });
  const finalPath = path.join(dir, file);
  const partPath = `${finalPath}.part`;

  // Ranged chunks, like playback makes: a plain full-file GET is throttled
  // by YouTube to ~30 KB/s (measured: 2 MB in 61s) while ranged requests
  // run at full speed (same 2 MB in ~5s). The stream URL is fresh (above),
  // so these ranges stay valid for the life of this one download.
  const CHUNK_BYTES = 8 * 1024 * 1024;
  // A single song is a few MB; 512 MB is far beyond any real audio stream
  // and stops a lying source from filling the disk.
  const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;
  const fd = fs.openSync(partPath, 'w');
  let received = 0;
  let totalBytes =
    stream.quality.bitrate && track.duration
      ? Math.round((stream.quality.bitrate * 1000 * track.duration) / 8)
      : 0;
  let lastEmit = 0;
  const emitProgress = () => {
    const now = Date.now();
    if (now - lastEmit < 300) return;
    lastEmit = now;
    emit({
      percent: totalBytes ? Math.min(100, Math.round((received / totalBytes) * 100)) : undefined,
      bytes: received,
      totalBytes: totalBytes || undefined
    });
  };
  try {
    for (;;) {
      const startAt = received;
      const res = await safeNetFetch(stream.url, {
        headers: { Range: `bytes=${startAt}-${startAt + CHUNK_BYTES - 1}` },
        signal: job.controller.signal
      });
      if (!res.body) throw new Error(`audio source answered HTTP ${res.status}`);
      if (res.status === 200 && startAt === 0) {
        // Server ignored the range (small file / non-YouTube source): this
        // one response is the whole file.
        const len = Number(res.headers.get('content-length'));
        if (Number.isFinite(len) && len > 0) totalBytes = len;
      } else if (res.status !== 206) {
        throw new Error(`audio source answered HTTP ${res.status}`);
      }
      const range = parseContentRange(res.headers.get('content-range'));
      if (range?.total) totalBytes = range.total;
      const chunkStart = received;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.length) continue;
        if (received + value.length > MAX_DOWNLOAD_BYTES) {
          throw new Error('audio file exceeds the 512 MB download limit');
        }
        fs.writeSync(fd, value);
        received += value.length;
        emitProgress();
      }
      const chunkBytes = received - chunkStart;
      emitProgress();
      if (res.status === 200 || chunkBytes === 0) break;
      if (totalBytes && received >= totalBytes) break;
      if (!totalBytes && chunkBytes < CHUNK_BYTES) break;
    }
    // The server told us the exact size (Content-Length / Content-Range
    // total): a short or over-long body is a truncated file, not a song —
    // refuse to rename it into the library folder.
    if (totalBytes && received !== totalBytes) {
      throw new Error(`download incomplete (${received} of ${totalBytes} bytes)`);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (job.controller.signal.aborted) throw new DOMException('cancelled', 'AbortError');
  await fs.promises.rename(partPath, finalPath);
  return {
    file,
    codec: stream.quality.codec,
    bitrate: stream.quality.bitrate || undefined,
    sampleRate: stream.quality.sampleRate || undefined,
    bytes: received,
    downloadedAt: Date.now()
  };
}

/**
 * Start (or report) the offline batch for a playlist. `videoIds` scopes it to
 * those songs; omitted means every song that isn't saved yet.
 */
export function startImportDownload(
  playlistId: string,
  videoIds?: string[]
): { started: boolean; pending: number } {
  const playlist = findImportedPlaylist(playlistId);
  if (!playlist) return { started: false, pending: 0 };
  const wanted = videoIds?.length ? new Set(videoIds) : null;
  const dir = importedMusicDir(playlist.id);
  const pending = playlist.tracks.filter((t) => {
    if (wanted && !wanted.has(t.videoId)) return false;
    const record = playlist.downloads[t.videoId];
    return !(record && fs.existsSync(path.join(dir, record.file)));
  });
  if (jobs.has(playlistId) || !pending.length) return { started: false, pending: pending.length };

  const job: Job = { controller: new AbortController() };
  jobs.set(playlistId, job);
  void runBatch(playlistId, pending, job);
  return { started: true, pending: pending.length };
}

async function runBatch(playlistId: string, pending: Track[], job: Job): Promise<void> {
  let doneCount = 0;
  let cancelled = false;
  const emit = (videoId: string, track: Track, patch: Partial<ImportProgress>) =>
    broadcast({
      playlistId,
      videoId,
      currentTitle: track.title,
      doneCount,
      totalCount: pending.length,
      state: 'downloading',
      ...patch
    } as ImportProgress);
  try {
    for (const track of pending) {
      if (job.controller.signal.aborted) {
        cancelled = true;
        break;
      }
      emit(track.videoId, track, { state: 'downloading', percent: 0 });
      try {
        const record = await downloadTrack(findImportedPlaylist(playlistId) ?? ({} as ImportedPlaylist), track, job, (patch) =>
          emit(track.videoId, track, { state: 'downloading', ...patch })
        );
        doneCount++;
        const updated = recordDownload(playlistId, track.videoId, record);
        broadcast({
          playlistId,
          videoId: track.videoId,
          currentTitle: track.title,
          state: 'done',
          doneCount,
          totalCount: pending.length,
          downloads: updated?.downloads
        });
        mainLog('import', `downloaded ${track.videoId} (${record.bytes} bytes, ${record.codec})`);
      } catch (err) {
        const aborted =
          job.controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError');
        if (aborted) {
          cancelled = true;
          // clear the half-written file for this track
          try {
            const dir = importedMusicDir(playlistId);
            for (const name of await fs.promises.readdir(dir).catch(() => [])) {
              if (name.endsWith('.part')) await fs.promises.unlink(path.join(dir, name)).catch(() => {});
            }
          } catch {
            /* best effort */
          }
          break;
        }
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[wavy] import download ${track.videoId} failed:`, message);
        emit(track.videoId, track, { state: 'error', error: message });
      }
    }
  } finally {
    jobs.delete(playlistId);
    broadcast({
      playlistId,
      state: cancelled ? 'cancelled' : 'done',
      doneCount,
      totalCount: pending.length,
      playlist: findImportedPlaylist(playlistId)
    });
  }
}

export function cancelImportDownload(playlistId: string): boolean {
  const job = jobs.get(playlistId);
  if (!job) return false;
  job.controller.abort();
  return true;
}

export function isImportDownloading(playlistId: string): boolean {
  return jobs.has(playlistId);
}

/** Remove a playlist's downloaded folder (called when the import is removed). */
export async function removeImportedFiles(playlistId: string): Promise<void> {
  if (!isImportedPlaylistId(playlistId)) return;
  cancelImportDownload(playlistId);
  await fs.promises.rm(importedMusicDir(playlistId), { recursive: true, force: true }).catch(() => {});
}

export async function openImportedFolder(playlistId: string): Promise<string> {
  if (!isImportedPlaylistId(playlistId)) return 'invalid playlist id';
  const dir = importedMusicDir(playlistId);
  // Open only a folder that already exists (a downloaded playlist's);
  // never mint directories from a caller-supplied id.
  try {
    if (!(await fs.promises.stat(dir)).isDirectory()) return 'folder not found';
  } catch {
    return 'folder not found';
  }
  return shell.openPath(dir);
}
