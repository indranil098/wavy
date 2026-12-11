// term.mjs — tiny ANSI toolkit: truecolor, gradients, text metrics, boxes.
// Zero dependencies. Everything renders to plain strings so frames stay
// pure/testable (see --demo-frame in wavy-tui.mjs).

export const ESC = '\x1b';
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/** rgb arrays [r,g,b] 0-255 */
const _r = (v) => clamp(Math.round(Number(v) || 0), 0, 255);
export const rgb = (c) => `${ESC}[38;2;${_r(c?.[0])};${_r(c?.[1])};${_r(c?.[2])}m`;
export const rgbBg = (c) => `${ESC}[48;2;${_r(c?.[0])};${_r(c?.[1])};${_r(c?.[2])}m`;
export const RESET = `${ESC}[0m`;
export const BOLD = `${ESC}[1m`;
export const DIM = `${ESC}[2m`;
export const ITALIC = `${ESC}[3m`;

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgbToHex([r, g, b]) {
  const p = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`;
}
export const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const scale = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
export const shade = (c, amt) => [clamp(c[0] + amt, 0, 255), clamp(c[1] + amt, 0, 255), clamp(c[2] + amt, 0, 255)];

export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}
export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  const f = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [Math.round(f(p, q, h + 1 / 3) * 255), Math.round(f(p, q, h) * 255), Math.round(f(p, q, h - 1 / 3) * 255)];
}

/** Force a color into a UI-friendly lightness band (readable accent). */
export function tuneForUi(color, { sat = 0.72, light = 0.66 } = {}) {
  const [h, s] = rgbToHsl(color);
  return hslToRgb(h, clamp(Math.max(s, sat * 0.55), 0.25, 0.95), light);
}

/** Deterministic palette from any string — fallback when no artwork exists. */
export function paletteFromSeed(seed = 'wavy') {
  let h1 = 0;
  for (const ch of seed) h1 = (h1 * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h1 % 360;
  const accent = hslToRgb(hue, 0.75, 0.66);
  const soft = hslToRgb((hue + 55) % 360, 0.65, 0.74);
  const deep = hslToRgb(hue, 0.55, 0.32);
  return { accent, soft, deep };
}

export const DEFAULT_PALETTE = {
  accent: hexToRgb('#6ee7d8'), // Wavy mint
  soft: hexToRgb('#a78bfa'),
  deep: hexToRgb('#155e56')
};

/** Crossfade palettes with ease-out (used on track change). Returns new palette at t (0..1). */
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export function mixPalette(a, b, t) {
  const e = easeOutCubic(clamp(t, 0, 1));
  return { accent: mix(a.accent, b.accent, e), soft: mix(a.soft, b.soft, e), deep: mix(a.deep, b.deep, e) };
}

/* ---------------- text metrics ---------------- */

const ANSI_RE = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');
export const strip = (s) => s.replace(ANSI_RE, '');

/** Visible width: controls=0, most=1, wide CJK/emoji ranges=2. */
export function textWidth(s) {
  let w = 0;
  for (const ch of strip(s)) {
    const cp = ch.codePointAt(0);
    if (cp === 0) continue;
    if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) continue;
    if (
      (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)
    ) w += 2;
    else w += 1;
  }
  return w;
}

/** Truncate to visible width, append ellipsis if cut. ANSI-aware (drops trailing codes at cut). */
export function truncate(s, maxW, ellipsis = '…') {
  if (maxW <= 0) return '';
  if (textWidth(s) <= maxW) return s;
  const ellW = textWidth(ellipsis);
  let out = '', w = 0, i = 0;
  // Simple path operates on stripped text when styled segments would break;
  // renderers pass pre-styled short strings here only for plain labels.
  const src = strip(s);
  for (const ch of src) {
    const cw = textWidth(ch);
    if (w + cw > maxW - ellW) break;
    out += ch; w += cw; i++;
  }
  return out + ellipsis;
}

/** Pad/truncate a (possibly ANSI) line to exactly w visible cells. */
export function fit(line, w, fill = ' ') {
  const vw = textWidth(line);
  if (vw === w) return line;
  if (vw > w) {
    // walk char by char honoring ANSI sequences
    let out = '', vis = 0, idx = 0;
    while (idx < line.length && vis < w) {
      if (line[idx] === ESC) {
        const m = new RegExp(`^${ESC}\\[[0-9;]*m`).exec(line.slice(idx));
        if (m) { out += m[0]; idx += m[0].length; continue; }
      }
      const ch = String.fromCodePoint(line.codePointAt(idx));
      const cw = textWidth(ch);
      if (vis + cw > w) break;
      out += ch; vis += cw; idx += ch.length;
    }
    return out + RESET;
  }
  return line + fill.repeat(w - vw);
}

/** Gradient text: per-character color walk across stops [(rgb,pos0..1)]. */
export function gradientText(text, stops, { bold = false } = {}) {
  const chars = [...text];
  if (!chars.length) return '';
  let out = bold ? BOLD : '';
  const seg = (t) => {
    for (let i = 0; i < stops.length - 1; i++) {
      const [c1, p1] = stops[i], [c2, p2] = stops[i + 1];
      if (t >= p1 && t <= p2) return rgb(mix(c1, c2, p2 === p1 ? 0 : (t - p1) / (p2 - p1)));
    }
    return rgb(stops[stops.length - 1][0]);
  };
  chars.forEach((ch, i) => { out += seg(chars.length === 1 ? 0 : i / (chars.length - 1)) + ch; });
  return out + RESET;
}

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec == null || sec < 0) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let u = 0;
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u++; }
  return `${u === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)} ${units[u]}`;
}

/** Filled bar: block chars with gradient left->right. */
export function bar(frac, width, colorA, colorB, trackColor) {
  const filled = Math.round(clamp(frac, 0, 1) * width);
  let out = '';
  for (let i = 0; i < width; i++) {
    out += i < filled ? rgb(mix(colorA, colorB, width <= 1 ? 0 : i / (width - 1))) + '█' : rgb(trackColor) + '░';
  }
  return out + RESET;
}
