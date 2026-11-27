import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Track } from '../shared/types';

export interface LibraryData {
  recents: Track[];
  likes: Record<string, boolean>;
  /** the liked songs themselves, not just their ids — otherwise a song liked
   *  before it was ever played could never appear in the library */
  likedTracks: Track[];
  /** last queue + index for session restore */
  session: { queue: Track[]; index: number } | null;
  /** app settings persisted here so they follow the library file */
  settings: { streamSource?: string };
}

const EMPTY: LibraryData = { recents: [], likes: {}, likedTracks: [], session: null, settings: {} };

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
    data = {
      recents,
      likes,
      likedTracks,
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
  if (!holdTimer) holdTimer = setTimeout(writeFile, MAX_HOLD_MS);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeFile, DEBOUNCE_MS);
  return data;
}
