// viz.mjs — REAL spectrum from the actual audio: a second ffmpeg decodes the
// same stream/file in parallel (-ac 1 -ar 11025 f32le) and we Goertzel-scan
// 24 log-spaced bands. When ffmpeg is unavailable the app falls back to a
// seeded synthetic spectrum so the deck never looks dead.

import { spawn } from 'node:child_process';

export const BANDS = 24;
const SR = 11025;
const WIN = 2048;      // ~186ms window
const HOP = 1024;      // ~93ms between updates
const MIN_F = 50, MAX_F = 5200;

const bandFreqs = Array.from({ length: BANDS }, (_, i) =>
  Math.exp(Math.log(MIN_F) + (Math.log(MAX_F) - Math.log(MIN_F)) * (i / (BANDS - 1)))
);

function goertzel(samples, freq) {
  const w = (2 * Math.PI * freq) / SR;
  const coeff = 2 * Math.cos(w);
  let s0 = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < samples.length; i++) {
    s0 = samples[i] + coeff * s1 - s2;
    s2 = s1; s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(power, 0)) / (samples.length / 2);
}

export function bandsFromSamples(samples) {
  const out = Array.from({ length: BANDS }, () => 0);
  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
  const rms = Math.sqrt(energy / Math.max(samples.length, 1));
  if (rms < 0.004) return { bands: out, rms };
  for (let i = 0; i < BANDS; i++) {
    const mag = goertzel(samples, bandFreqs[i]);
    // log compression: musical peaks ~0.05-0.6 magnitude
    out[i] = Math.min(1, Math.max(0, (Math.log10(mag + 1e-5) + 2.1) / 1.7));
  }
  // gentle smoothing across neighbors so adjacent bars flow together
  const sm = out.map((v, i) => (v + (out[i - 1] || v) + (out[i + 1] || v)) / 3);
  return { bands: sm, rms };
}

export class VizTap {
  constructor(ffmpeg) {
    this.ffmpeg = ffmpeg;
    this.child = null;
    this.buf = new Float32Array(0);
    this.onBands = null;
    this.source = null;
    this._carried = Buffer.alloc(0);
    this._peak = 0.25;
  }
  get live() { return !!this.child; }

  start(source, onBands) {
    this.stop();
    if (!this.ffmpeg || !source) return false;
    this.source = source;
    this.onBands = onBands;
    this.buf = new Float32Array(0);
    this._carried = Buffer.alloc(0);
    this._peak = 0.25;
    try {
      // -readrate 1 paces decoding to realtime: without it ffmpeg sprints
      // through the whole stream in seconds and the spectrum races ahead of
      // the audio, then dies flat. -user_agent avoids googlevideo 403s.
      const args = ['-v', 'error', '-readrate', '1'];
      if (/^https?:\/\//i.test(source)) args.push('-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36');
      args.push('-i', source, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-');
      this.child = spawn(this.ffmpeg, args, { windowsHide: true });
    } catch { return false; }
    this.child.stdout.on('data', (chunk) => this.#push(chunk));
    this.child.stderr.on('data', () => {});
    this.child.on('error', () => { this.child = null; });
    this.child.on('close', () => { this.child = null; });
    return true;
  }

  #push(chunk) {
    // f32le mono: reassemble partial trailing bytes
    let buf = this._carried.length ? Buffer.concat([this._carried, chunk]) : chunk;
    const usable = buf.length - (buf.length % 4);
    this._carried = buf.subarray(usable);
    buf = buf.subarray(0, usable);
    const f = new Float32Array(usable / 4);
    for (let i = 0; i < f.length; i++) f[i] = buf.readFloatLE(i * 4);
    const merged = new Float32Array(this.buf.length + f.length);
    merged.set(this.buf); merged.set(f, this.buf.length);
    this.buf = merged;
    while (this.buf.length >= WIN) {
      const window = this.buf.subarray(0, WIN);
      try {
        const res = bandsFromSamples(window);
        // AGC: boost quiet passages so the bars always move (never attenuate).
        const m = Math.max(...res.bands);
        this._peak = Math.max(m, this._peak * 0.985, 0.06);
        const gain = Math.min(4, 0.92 / this._peak);
        if (gain > 1.02) res.bands = res.bands.map((v) => Math.min(1, v * gain));
        this.onBands?.(res);
      } catch {}
      this.buf = this.buf.subarray(HOP);
    }
  }

  stop() {
    if (this.child) { try { this.child.kill(); } catch {} this.child = null; }
    this.buf = new Float32Array(0);
  }
}

/** Synthetic spectrum fallback: seeded random-walk bands with a beat pulse. */
export function synthBands(seed, tSec, paused) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const bpm = 102 + ((h >>> 0) % 28);
  const beat = (tSec * bpm) / 60;
  const beatPulse = Math.pow(1 - (beat % 1), 2.4);
  const out = [];
  for (let i = 0; i < BANDS; i++) {
    const p1 = Math.sin(tSec * (1.7 + (i % 5) * 0.37) + i * 1.71 + (h % 7));
    const p2 = Math.sin(tSec * 0.53 + i * 0.62);
    const falloff = 1 - i / (BANDS * 1.6);
    let v = (0.55 + 0.3 * p1 + 0.18 * p2) * falloff + beatPulse * 0.4 * Math.exp(-i / 6);
    out.push(Math.max(0.12, Math.min(1, v * 1.18)) * (paused ? 0.12 : 1));
  }
  return out;
}
