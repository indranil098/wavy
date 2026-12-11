// lyrics.mjs — synced lyrics from LRCLIB (no key), cached to disk.
// Falls back to plain lyrics, then to nothing (pane shows a graceful empty).

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'WavyTerminal/0.1 (personal player)', accept: 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

export function parseLrc(text) {
  const lines = [];
  for (const raw of (text || '').split(/\r?\n/)) {
    const m = raw.match(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)/);
    if (m) lines.push({ t: Number(m[1]) * 60 + Number(m[2]) + Number(m[3] || 0) / 100, text: m[4].trim() });
  }
  return lines.filter((l) => l.text).sort((a, b) => a.t - b.t);
}

export async function fetchLyrics(cache, track) {
  const key = track.id;
  const file = path.join(cache.lyricsDir, `${key}.json`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const q = new URLSearchParams({
    track_name: track.title || '',
    artist_name: (track.artist || '').split(/,|&|feat/i)[0].trim(),
    ...(track.duration ? { duration: String(Math.round(track.duration)) } : {})
  });
  try {
    const j = await getJson(`https://lrclib.net/api/get?${q}`);
    const synced = parseLrc(j.syncedLyrics || '');
    const result = {
      synced,
      plain: (j.plainLyrics || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    };
    try { fs.writeFileSync(file, JSON.stringify(result)); } catch {}
    return result;
  } catch {
    return { synced: [], plain: [] };
  }
}

export function currentLineIndex(synced, t) {
  let idx = -1;
  for (let i = 0; i < synced.length; i++) {
    if (synced[i].t <= t) idx = i; else break;
  }
  return idx;
}
