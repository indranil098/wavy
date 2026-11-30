import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Track } from '../shared/types';

/**
 * Shape of the video→song cache. Bump when the matching rules change, so maps
 * built by an older, looser matcher are thrown away instead of being trusted.
 */
const AUDIO_CACHE_VERSION = 2;

export interface LibraryData {
  recents: Track[];
  likes: Record<string, boolean>;
  /** the liked songs themselves, not just their ids — otherwise a song liked
   *  before it was ever played could never appear in the library */
  likedTracks: Track[];
  /** last queue + index for session restore */
  session: { queue: Track[]; index: number } | null;
  /** app settings persisted here so they follow the library file */
  settings: { streamSource?: string; losslessBase?: string };
  /**
   * Music-video id → the catalogue release Liked Music shows in its place.
   *
   * Kept here rather than resolved on every launch: finding the song behind a
   * video is a search, and the answer does not change.
   */
  audioVersions?: Record<string, Track>;
  /** video id → when it was last searched for a song version and none was found */
  audioMisses?: Record<string, number>;
  /** which matcher built the two maps above */
  audioVersionsV?: number;
}

const EMPTY: LibraryData = {
  recents: [],
  likes: {},
  likedTracks: [],
  session: null,
  settings: {},
  audioVersions: {},
  audioMisses: {},
  audioVersionsV: AUDIO_CACHE_VERSION
};

let data: LibraryData = { ...EMPTY };
let saveTimer: NodeJS.Timeout | undefined;
// rapid skipping re-arms the 400ms debounce forever — this cap bounds the loss
let holdTimer: NodeJS.Timeout | undefined;
const DEBOUNCE_MS = 400;
const MAX_HOLD_MS = 2000;

function file(): string {
  return path.join(app.getPath('userData'), 'wavy-library.json');
}

function writeFile(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  if (holdTimer) {
    clearTimeout(holdTimer);
    holdTimer = undefined;
  }
  // write to a sibling temp file and rename — a crash mid-write used to be able
  // to leave a truncated library JSON behind
  const target = file();
  const tmp = `${target}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, target);
  } catch (err) {
    console.error('[wavy] library save failed:', err);
  }
}

function requestSave(): void {
  if (!holdTimer) holdTimer = setTimeout(writeFile, MAX_HOLD_MS);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeFile, DEBOUNCE_MS);
}

export function flushLibrary(): void {
  if (saveTimer || holdTimer) writeFile();
}

export function loadLibrary(): LibraryData {
  try {
    const raw = fs.readFileSync(file(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<LibraryData>;
    const recents = Array.isArray(parsed.recents) ? parsed.recents.slice(0, 100) : [];
    const likes = parsed.likes && typeof parsed.likes === 'object' ? parsed.likes : {};
    // Libraries written before liked track metadata existed can still recover
    // every like that is present in the recent list.
    const seen = new Set<string>();
    const likedSource = Array.isArray(parsed.likedTracks) ? parsed.likedTracks : recents;
    const likedTracks = likedSource
      .filter((t) => {
        if (!t?.videoId || !likes[t.videoId] || seen.has(t.videoId)) return false;
        seen.add(t.videoId);
        return true;
      })
      .slice(0, 500);
    const cacheCurrent = parsed.audioVersionsV === AUDIO_CACHE_VERSION;
    data = {
      recents,
      likes,
      likedTracks,
      audioVersions: cacheCurrent && parsed.audioVersions && typeof parsed.audioVersions === 'object' ? parsed.audioVersions : {},
      audioMisses: cacheCurrent && parsed.audioMisses && typeof parsed.audioMisses === 'object' ? parsed.audioMisses : {},
      audioVersionsV: AUDIO_CACHE_VERSION,
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
      session:
        parsed.session?.queue?.length
          ? { queue: parsed.session.queue, index: Math.max(0, parsed.session.index ?? 0) }
          : null
    };
  } catch {
    data = { ...EMPTY };
  }
  return data;
}

export function getLibrary(): LibraryData {
  return data;
}

export function patchLibrary(patch: Partial<LibraryData>): LibraryData {
  if (patch.recents) data.recents = patch.recents.slice(0, 100);
  if (patch.likes) data.likes = patch.likes;
  if (Array.isArray(patch.likedTracks)) data.likedTracks = patch.likedTracks.slice(0, 500);
  if (patch.settings) data.settings = { ...data.settings, ...patch.settings };
  if (patch.session !== undefined) {
    data.session = patch.session?.queue?.length
      ? { queue: patch.session.queue, index: Math.max(0, patch.session.index ?? 0) }
      : null;
  }
  requestSave();
  return data;
}

/** Remembers which song a liked music video is shown as. */
export function setAudioVersion(videoId: string, track: Track): void {
  if (!videoId || !track?.videoId) return;
  data.audioVersions = { ...data.audioVersions, [videoId]: track };
  requestSave();
}

/** How long "this video has no song" is trusted before it is asked again. */
const AUDIO_MISS_DAYS = 21;

/** Whether this video was already searched for a song and none was found. */
export function audioMissIsFresh(videoId: string, now = Date.now()): boolean {
  const at = data.audioMisses?.[videoId];
  return typeof at === 'number' && now - at < AUDIO_MISS_DAYS * 24 * 60 * 60 * 1000;
}

/** Remembers that no song version of this video turned up. */
export function rememberAudioMiss(videoId: string, now = Date.now()): void {
  if (!videoId) return;
  const misses = { ...data.audioMisses, [videoId]: now };
  // bounded: these are only useful for the likes currently in the library
  const entries = Object.entries(misses).sort((a, b) => b[1] - a[1]).slice(0, 400);
  data.audioMisses = Object.fromEntries(entries);
  requestSave();
}

/** Drops that mapping — the like it described is gone. */
export function forgetAudioVersion(videoId: string): void {
  if (!videoId || !data.audioVersions?.[videoId]) return;
  const next = { ...data.audioVersions };
  delete next[videoId];
  data.audioVersions = next;
  requestSave();
}
