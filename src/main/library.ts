import electron from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Track } from '../shared/types';

const { app } = electron;

export interface LibraryData {
  recents: Track[];
  likes: Record<string, boolean>;
  /** last queue + index for session restore */
  session: { queue: Track[]; index: number } | null;
  /** app settings persisted here so they follow the library file */
  settings: { streamSource?: string };
}

const EMPTY: LibraryData = { recents: [], likes: {}, session: null, settings: {} };

let data: LibraryData = { ...EMPTY };
let saveTimer: NodeJS.Timeout | undefined;

function file(): string {
  return path.join(app.getPath('userData'), 'wavy-library.json');
}

export function loadLibrary(): LibraryData {
  try {
    const raw = fs.readFileSync(file(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<LibraryData>;
    data = {
      recents: Array.isArray(parsed.recents) ? parsed.recents.slice(0, 100) : [],
      likes: parsed.likes && typeof parsed.likes === 'object' ? parsed.likes : {},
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
  if (patch.settings) data.settings = { ...data.settings, ...patch.settings };
  if (patch.session !== undefined) {
    data.session = patch.session?.queue?.length
      ? { queue: patch.session.queue, index: Math.max(0, patch.session.index ?? 0) }
      : null;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(file(), JSON.stringify(data), 'utf8');
    } catch (err) {
      console.error('[wavy] library save failed:', err);
    }
  }, 400);
  return data;
}
