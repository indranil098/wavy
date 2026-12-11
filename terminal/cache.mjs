// cache.mjs — the three-layer cache from docs/terminal-player-research.md:
//   1. metadata (search results / lyrics JSON on disk)
//   2. resolved stream URLs (persisted, ~5h TTL — Google URLs die ~6h)
//   3. audio bytes (LRU disk cache, size-capped, atomic .part -> rename)
// Plus full transparency: stats() reports exact bytes/counts for the UI.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const URL_TTL_MS = 5 * 60 * 60 * 1000;
export const NEGATIVE_TTL_MS = 60 * 1000;
export const DEFAULT_CAP_BYTES = 1024 * 1024 * 1024; // 1 GB

export function cacheHome() {
  return process.env.WAVY_TUI_HOME || path.join(os.homedir(), '.wavy-terminal');
}

export class Cache {
  constructor(home = cacheHome(), capBytes = Number(process.env.WAVY_TUI_CACHE_MB || 1024) * 1024 * 1024) {
    this.home = home;
    this.capBytes = capBytes || DEFAULT_CAP_BYTES;
    this.audioDir = path.join(home, 'audio');
    this.artDir = path.join(home, 'art');
    this.metaDir = path.join(home, 'meta');
    this.lyricsDir = path.join(home, 'lyrics');
    for (const d of [home, this.audioDir, this.artDir, this.metaDir, this.lyricsDir]) {
      fs.mkdirSync(d, { recursive: true });
    }
    this.index = this.#load(path.join(home, 'index.json'), { entries: {} });
    this.urls = this.#load(path.join(home, 'urls.json'), { urls: {}, failed: {} });
    this.searches = this.#load(path.join(home, 'searches.json'), { searches: {} });
    this._saveTimer = null;
  }

  #load(file, fallback) {
    try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; }
    catch { return structuredClone(fallback); }
  }
  #saveSoon() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.flush(), 250);
    this._saveTimer.unref?.();
  }
  flush() {
    const write = (name, data) => {
      const f = path.join(this.home, name);
      const tmp = `${f}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, f);
    };
    try { write('index.json', this.index); } catch {}
    try { write('urls.json', this.urls); } catch {}
    try { write('searches.json', this.searches); } catch {}
  }

  /* -------- layer 1: metadata -------- */
  getSearch(q) {
    const hit = this.searches.searches[q.toLowerCase().trim()];
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.results;
    return null;
  }
  putSearch(q, results) {
    this.searches.searches[q.toLowerCase().trim()] = { ts: Date.now(), results };
    // keep the file small: last 30 searches
    const keys = Object.keys(this.searches.searches);
    if (keys.length > 30) for (const k of keys.slice(0, keys.length - 30)) delete this.searches.searches[k];
    this.#saveSoon();
  }
  metaGet(key) {
    try { return JSON.parse(fs.readFileSync(path.join(this.metaDir, `${key}.json`), 'utf8')); } catch { return null; }
  }
  metaPut(key, val) {
    try { fs.writeFileSync(path.join(this.metaDir, `${key}.json`), JSON.stringify(val)); } catch {}
  }

  /* -------- layer 2: resolved URLs -------- */
  getUrl(id) {
    const hit = this.urls.urls[id];
    if (hit && Date.now() - hit.ts < URL_TTL_MS) return hit;
    return null;
  }
  putUrl(id, entry) {
    this.urls.urls[id] = { ...entry, ts: Date.now() };
    delete this.urls.failed[id];
    const keys = Object.keys(this.urls.urls);
    if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete this.urls.urls[k];
    this.#saveSoon();
  }
  urlRecentlyFailed(id) {
    const t = this.urls.failed[id];
    return t != null && Date.now() - t < NEGATIVE_TTL_MS;
  }
  noteUrlFailure(id) { this.urls.failed[id] = Date.now(); this.#saveSoon(); }
  invalidateUrl(id) { delete this.urls.urls[id]; this.#saveSoon(); }

  /* -------- layer 3: audio bytes (LRU) -------- */
  audioPath(id, ext = 'webm') { return path.join(this.audioDir, `${id}.${ext}`); }
  getEntry(id) { return this.index.entries[id] || null; }
  has(id) {
    const e = this.getEntry(id);
    return !!(e && fs.existsSync(e.path));
  }
  touch(id) {
    const e = this.getEntry(id);
    if (e) { e.lastAccess = Date.now(); this.#saveSoon(); }
  }
  add(id, filePath, meta = {}) {
    let size = 0;
    try { size = fs.statSync(filePath).size; } catch { return null; }
    const now = Date.now();
    this.index.entries[id] = {
      path: filePath, size, addedAt: this.index.entries[id]?.addedAt || now,
      lastAccess: now, pinned: meta.pinned || false,
      title: meta.title || '', artist: meta.artist || '', format: meta.format || ''
    };
    this.#saveSoon();
    this.evict(id);
    return this.index.entries[id];
  }
  setPinned(id, pinned) {
    const e = this.getEntry(id);
    if (e) { e.pinned = pinned; this.#saveSoon(); }
  }
  remove(id) {
    const e = this.getEntry(id);
    if (!e) return;
    try { fs.unlinkSync(e.path); } catch {}
    delete this.index.entries[id];
    this.#saveSoon();
  }
  /** Evict least-recently-used (never pinned, never `keepId`) until under cap. */
  evict(keepId = null) {
    let { bytes } = this.stats();
    if (bytes <= this.capBytes) return;
    const sorted = Object.entries(this.index.entries)
      .filter(([id, e]) => id !== keepId && !e.pinned)
      .sort((a, b) => (a[1].lastAccess || 0) - (b[1].lastAccess || 0));
    for (const [id, e] of sorted) {
      if (bytes <= this.capBytes) break;
      try { fs.unlinkSync(e.path); } catch {}
      delete this.index.entries[id];
      bytes -= e.size || 0;
    }
    this.#saveSoon();
  }
  clear() {
    for (const e of Object.values(this.index.entries)) { try { fs.unlinkSync(e.path); } catch {} }
    this.index.entries = {};
    this.flush();
  }
  /** Exact transparency numbers for the UI + `cache status`. */
  stats() {
    const entries = Object.values(this.index.entries);
    const bytes = entries.reduce((s, e) => s + (e.size || 0), 0);
    // + other cache dirs actually on disk (art/meta/lyrics/json)
    let otherBytes = 0, fileCount = entries.length;
    const walk = (dir) => {
      try {
        for (const name of fs.readdirSync(dir)) {
          const p = path.join(dir, name);
          const st = fs.statSync(p);
          if (st.isDirectory()) walk(p);
          else if (!p.includes(this.audioDir)) { otherBytes += st.size; fileCount++; }
        }
      } catch {}
    };
    walk(this.home);
    return {
      audioBytes: bytes, otherBytes, totalBytes: bytes + otherBytes,
      count: entries.length, fileCount,
      capBytes: this.capBytes, frac: this.capBytes ? bytes / this.capBytes : 0,
      home: this.home
    };
  }
}
