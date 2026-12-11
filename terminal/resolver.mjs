// resolver.mjs — find mpv/yt-dlp/ffmpeg wherever they live, and use yt-dlp
// for search + stream resolution + cache downloads. URL layer of the cache
// lives here; audio bytes are managed by cache.mjs.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.platform === 'win32' ? '.exe' : '';

function onPath(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, name + EXE);
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return null;
}
function globExe(root, exeName) {
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const p = path.join(root, entry.name, exeName);
      if (fs.existsSync(p)) return p;
      const deep = globExe(path.join(root, entry.name), exeName);
      if (deep) return deep;
    }
  } catch {}
  return null;
}

/** Locate a bundled/system binary: env override → terminal/bin → PATH → known Windows spots. */
export function findBin(name) {
  const envKey = `WAVY_TUI_${name.toUpperCase().replace('-', '_')}`;
  if (process.env[envKey]) return process.env[envKey];
  const bundled = path.join(here, 'bin', name + EXE);
  if (fs.existsSync(bundled)) return bundled;
  const inPath = onPath(name);
  if (inPath) return inPath;
  if (process.platform === 'win32') {
    const candidates = [
      name === 'mpv' ? 'C:\\Program Files\\MPV Player\\mpv.exe' : null,
      path.join(os.homedir(), 'scoop', 'shims', name + EXE),
      path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', name + EXE)
    ].filter(Boolean);
    for (const c of candidates) if (fs.existsSync(c)) return c;
    const pkgRoot = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages');
    const hit = globExe(pkgRoot, name + EXE);
    if (hit) return hit;
  }
  return null;
}

export function binVersion(bin, args = ['--version']) {
  if (!bin) return null;
  try {
    const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 10000 });
    return (r.stdout || '').split(/\r?\n/)[0]?.trim() || null;
  } catch { return null; }
}

/** Run a command, collect stdout (capped), reject on non-zero with stderr tail. */
export function run(bin, args, { timeoutMs = 60000, maxOut = 32 * 1024 * 1024, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let out = '', err = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; child.kill(); reject(new Error(`${path.basename(bin)} timed out`)); } }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (out.length > maxOut) { child.kill(); } });
    child.stderr.on('data', (d) => { err += d; onStderr?.(d.toString()); });
    child.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    child.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${path.basename(bin)} exited ${code}: ${err.split(/\r?\n/).filter(Boolean).slice(-3).join(' | ')}`));
    });
  });
}

const watchUrl = (id) => `https://music.youtube.com/watch?v=${id}`;
export const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

function parseArtistTitle(title, fallback) {
  const m = title.match(/^(.{1,60}?)\s+-\s+(.+)$/);
  // "Artist - Title" pattern only when it really looks like one:
  // no parens in the artist half, title half not starting with "feat.",
  // and the head isn't a parenthetical suffix of a song title.
  if (m && !m[1].includes('(') && !/^feat\.?\b/i.test(m[2]) && !/official|video|audio|lyric/i.test(m[2].slice(0, 24))) {
    return { artist: m[1].trim(), title: m[2].trim() };
  }
  return { artist: fallback || '', title };
}

/**
 * Search YouTube Music. Primary: music.youtube.com search (clean song titles).
 * Fallback: ytsearch. Normalizes to {id,title,artist,duration,thumb}.
 */
export async function search(ytdlp, query, count = 20, cache = null) {
  if (cache) { const hit = cache.getSearch(query); if (hit) return hit; }
  const attempts = [
    // music search mixes songs/albums/channels — full flat page, filter to songs.
    // (NOTE: --playlist-items on a music search URL returned 0 entries in testing.)
    { target: `https://music.youtube.com/search?q=${encodeURIComponent(query)}`, items: null },
    { target: `ytsearch${count}:${query}`, items: null } // ytsearchN encodes count; --playlist-items broke it in testing
  ];
  // Run both attempts in parallel: ytsearch is fast, music search is cleaner.
  // Merge in attempt order, dedupe by id.
  const perAttempt = await Promise.allSettled(attempts.map(async ({ target, items }) => {
    const cliArgs = ['--flat-playlist', '--no-warnings', '--dump-single-json'];
    if (items) cliArgs.push('--playlist-items', String(items));
    cliArgs.push(target);
    const out = await run(ytdlp, cliArgs, { timeoutMs: 60000 });
    const j = JSON.parse(out);
    return (j.entries || [])
      .filter((e) => e && e.id && e.title && Number(e.duration) > 0 && /^[A-Za-z0-9_-]{11}$/.test(e.id))
      .map((e) => {
        const parsed = parseArtistTitle(e.title, e.uploader || e.channel || '');
        return {
          id: e.id,
          title: parsed.title,
          artist: parsed.artist,
          duration: Number(e.duration) || 0,
          thumb: e.thumbnails?.[e.thumbnails.length - 1]?.url || thumbUrl(e.id)
        };
      });
  }));
  const byId = new Map();
  let lastErr = null;
  for (const r of perAttempt) {
    if (r.status === 'fulfilled') for (const t of r.value) if (!byId.has(t.id)) byId.set(t.id, t);
    else lastErr = r.reason;
  }
  const results = [...byId.values()].slice(0, count);
  if (!results.length) throw lastErr || new Error('no results');
  cache?.putSearch(query, results);
  return results;
}

/** Pick the best audio-only format from a yt-dlp -j payload. */
export function pickAudioFormat(formats = []) {
  const audio = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none') && f.url);
  if (!audio.length) return null;
  const opus = audio.find((f) => String(f.format_id) === '251');
  if (opus) return opus;
  return audio.sort((a, b) => ((b.abr || b.tbr || 0) - (a.abr || a.tbr || 0)))[0];
}

/**
 * Resolve a playable direct URL + real metadata. Persisted in URL cache (5h).
 * force=true bypasses the cache (e.g. after a 403).
 */
export async function resolve(ytdlp, id, cache = null, { force = false } = {}) {
  if (!force && cache) {
    const hit = cache.getUrl(id);
    if (hit) return hit;
    if (cache.urlRecentlyFailed(id)) throw new Error('recent resolve failure (will retry soon)');
  }
  let meta;
  try {
    const out = await run(ytdlp, ['--no-warnings', '--dump-single-json', '--no-playlist', watchUrl(id)], { timeoutMs: 60000 });
    meta = JSON.parse(out);
  } catch (e) {
    cache?.noteUrlFailure(id);
    throw e;
  }
  const fmt = pickAudioFormat(meta.formats);
  if (!fmt) { cache?.noteUrlFailure(id); throw new Error('no audio format found'); }
  const parsed = parseArtistTitle(meta.title || '', meta.uploader || meta.channel || '');
  const entry = {
    id,
    url: fmt.url,
    formatId: String(fmt.format_id),
    ext: fmt.ext || 'webm',
    abr: Math.round(fmt.abr || fmt.tbr || 0),
    title: parsed.title,
    artist: parsed.artist,
    album: meta.album || '',
    duration: Number(meta.duration) || 0,
    thumb: meta.thumbnails?.[meta.thumbnails.length - 1]?.url || thumbUrl(id)
  };
  entry.formatLabel = `${fmt.acodec?.includes('opus') ? 'Opus' : (fmt.acodec || 'Audio').toUpperCase()} ${entry.abr ? entry.abr + 'k' : ''}`.trim();
  cache?.putUrl(id, entry);
  return entry;
}

/** Download best audio to destPath (via .part + atomic rename). onProgress(frac|null). */
export async function download(ytdlp, id, destPath, { onProgress } = {}) {
  const part = `${destPath}.part`;
  try { fs.unlinkSync(part); } catch {}
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  await run(ytdlp, ['--no-warnings', '--no-playlist', '-f', '251/bestaudio/best', '-o', part, watchUrl(id)], {
    timeoutMs: 10 * 60 * 1000,
    onStderr: (chunk) => {
      const m = chunk.match(/(\d+(?:\.\d+)?)%/g);
      if (m && onProgress) onProgress(parseFloat(m[m.length - 1]) / 100);
    }
  });
  fs.renameSync(part, destPath);
  return destPath;
}
