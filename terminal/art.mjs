// art.mjs — album art as terminal ASCII/block art + palette extraction.
// Thumbnail -> ffmpeg scales to raw RGB -> rows of half-block cells (▀ with
// fg=top pixel, bg=bottom pixel). Palette = dominant/vibrant colors from the
// same pixels, tuned for UI. Procedural fallback art if ffmpeg/thumb is gone.

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { rgbToHsl, hslToRgb, tuneForUi, paletteFromSeed, clamp } from './term.mjs';

export function fetchThumb(url, dest) {
  return new Promise((resolve, reject) => {
    const get = (u, redirects = 0) => {
      https.get(u, { headers: { 'user-agent': 'Mozilla/5.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 4) {
          res.resume(); return get(res.headers.location, redirects + 1);
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`thumb ${res.statusCode}`)); }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          try { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, buf); } catch {}
          resolve(buf);
        });
      }).on('error', reject);
    };
    get(url);
  });
}

/** Decode any image file to raw RGB at w x (2*rows), center-cropped square-ish. */
export function decodeImage(ffmpeg, imgPath, w, pxH) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-v', 'error', '-i', imgPath,
      // Fit the WHOLE image inside the box (letterbox), never crop/stretch it:
      // decrease keeps aspect, pad centers it on the panel color.
      '-vf', `scale=${w}:${pxH}:force_original_aspect_ratio=decrease,pad=${w}:${pxH}:(ow-iw)/2:(oh-ih)/2:color=0x0d1118`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'
    ], { windowsHide: true });
    const chunks = [];
    let err = '';
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', reject);
    child.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length < w * pxH * 3) return reject(new Error(`ffmpeg decode failed: ${err.slice(0, 200)}`));
      resolve(buf);
    });
  });
}

/** RGB buffer -> half-block cells: rows[y][x] = {top:[r,g,b], bot:[r,g,b]} */
export function rgbToCells(buf, w, rows) {
  const out = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const t = ((2 * y) * w + x) * 3;
      const b = ((2 * y + 1) * w + x) * 3;
      row.push({
        top: [buf[t], buf[t + 1], buf[t + 2]],
        bot: [buf[b], buf[b + 1], buf[b + 2]]
      });
    }
    out.push(row);
  }
  return out;
}

/** Dominant + vibrant palette from raw RGB pixels (quantized bins). */
export function paletteFromRgb(buf, ignorePad = false) {
  const bins = new Map();
  for (let i = 0; i + 2 < buf.length; i += 3 * 7) { // sample stride
    if (ignorePad && buf[i] === 13 && buf[i + 1] === 17 && buf[i + 2] === 24) continue; // letterbox matte
    const r = buf[i] >> 5, g = buf[i + 1] >> 5, b = buf[i + 2] >> 5;
    const key = `${r},${g},${b}`;
    const e = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += buf[i]; e.g += buf[i + 1]; e.b += buf[i + 2];
    bins.set(key, e);
  }
  const entries = [...bins.values()].map((e) => ({
    n: e.n, color: [e.r / e.n, e.g / e.n, e.b / e.n]
  })).sort((a, b) => b.n - a.n);
  if (!entries.length) return null;
  const dominant = entries[0].color;
  // vibrant: saturated & not-too-dark among reasonably frequent colors
  let vibrant = null, best = -1;
  for (const e of entries.slice(0, 40)) {
    const [, s, l] = rgbToHsl(e.color);
    const score = s * e.n * (l > 0.12 && l < 0.85 ? 1 : 0.3);
    if (score > best) { best = score; vibrant = e.color; }
  }
  vibrant = vibrant || dominant;
  const [dh] = rgbToHsl(dominant);
  const accent = tuneForUi(vibrant, { light: 0.66 });
  const soft = hslToRgb((dh + 50) % 360, 0.62, 0.74);
  const deep = hslToRgb(rgbToHsl(vibrant)[0], 0.55, 0.3);
  return { accent, soft, deep, dominant };
}

/** Seeded procedural cover: gradient field + sine bands + vinyl rings motif. */
export function proceduralCells(seed, w, rows, palette) {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) % 10000) / 10000; };
  const phase = rand() * 6.28, hueShift = rand() * 40 - 20;
  const baseHue = rgbToHsl(palette.accent)[0];
  const pxH = rows * 2;
  const out = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const cell = [0, 0];
      for (let sub = 0; sub < 2; sub++) {
        const py = 2 * y + sub;
        const u = w <= 1 ? 0 : x / (w - 1), v = pxH <= 1 ? 0 : py / (pxH - 1);
        const dx = u - 0.5, dy = v - 0.5;
        const ring = Math.sin(Math.sqrt(dx * dx + dy * dy) * 13 + phase) * 0.5 + 0.5; // vinyl grooves (coarse: fine rings alias into stripes)
        const wave = Math.sin((u + v) * 9 + phase + Math.sin(u * 6 - v * 4) * 1.8) * 0.5 + 0.5;
        const glow = Math.exp(-((dx * dx) * 3.2 + (dy * dy) * 5));
        const blob = Math.exp(-(((u - 0.78) ** 2) * 9 + ((v - 0.3) ** 2) * 14)); // second aurora blob
        const t = clamp(0.1 + glow * 0.58 + blob * 0.34 + ring * 0.13 + wave * 0.2 - v * 0.06 + Math.sin(u * 24 - v * 17 + phase) * 0.07, 0, 1);
        cell[sub] = hslToRgb(baseHue + hueShift + t * 60, 0.7, 0.13 + t * 0.52);
      }
      row.push({ top: cell[0], bot: cell[1] });
    }
    out.push(row);
  }
  return out;
}

/** Full pipeline with disk caching in cache.artDir. Returns {rows, palette}. */
export async function loadArt({ ffmpeg, id, thumb, cache, w, rows, seedTitle }) {
  const paletteFallback = paletteFromSeed(seedTitle || id || 'wavy');
  if (!ffmpeg || !id) return { rows: proceduralCells(seedTitle || id || 'wavy', w, rows, paletteFallback), palette: paletteFallback, procedural: true };
  const imgPath = path.join(cache.artDir, `${id}.jpg`);
  const artMetaPath = path.join(cache.artDir, `${id}.${w}x${rows}.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(artMetaPath, 'utf8'));
    if (cached.rows && cached.palette) return { rows: cached.rows, palette: cached.palette, procedural: false };
  } catch {}
  try {
    if (!fs.existsSync(imgPath)) await fetchThumb(thumb, imgPath);
    const buf = await decodeImage(ffmpeg, imgPath, w, rows * 2);
    const palette = paletteFromRgb(buf, true) || paletteFallback;
    const cells = rgbToCells(buf, w, rows);
    try { fs.writeFileSync(artMetaPath, JSON.stringify({ rows: cells, palette: { accent: palette.accent, soft: palette.soft, deep: palette.deep } })); } catch {}
    return { rows: cells, palette, procedural: false };
  } catch {
    return { rows: proceduralCells(seedTitle || id || 'wavy', w, rows, paletteFallback), palette: paletteFallback, procedural: true };
  }
}
