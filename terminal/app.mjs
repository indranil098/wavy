// app.mjs — the deck: state machine, keyboard, and the whole visual design.
//
// Design intent (Wavy after-dark): one framed listening deck. Album art as
// living ASCII half-blocks, a real spectrum under it, and a palette extracted
// from the artwork that recolors the entire frame (border, title gradient,
// progress, selection) — crossfaded, never snapped. Everything else stays
// quiet: mono labels, hairline rules, generous negative space.
//
// Motion notes (animate skill): keyboard actions never animate. Palette
// crossfade = preventing a jarring change (ease-out, ~450ms). Spectrum =
// state indication driven by physics (fast attack, slow release). Art reveal
// = first-time delight, 200ms. Reduced motion kills all three.

import {
  ESC, RESET, BOLD, rgb, rgbBg, mix, scale, shade, clamp,
  gradientText, truncate, fit, textWidth, fmtTime, fmtBytes, bar,
  DEFAULT_PALETTE, mixPalette
} from './term.mjs';
import { synthBands, BANDS } from './viz.mjs';
import { proceduralCells } from './art.mjs';
import { currentLineIndex } from './lyrics.mjs';

const EQ_FRAMES = ['▁', '▃', '▅', '▃', '▂'];
const REPEAT_LABELS = ['repeat off', 'repeat all', 'repeat one'];

/* ---------------- pure helpers ---------------- */

function marquee(text, width, clockSec, reduce) {
  if (textWidth(text) <= width || reduce) return truncate(text, width);
  const hold = 2.2; // seconds held at each end
  const total = textWidth(text) + 6;
  const speed = 7; // chars/sec — slow enough to read while coding
  const cycle = hold * 2 + (total / speed);
  const t = clockSec % cycle;
  let off = 0;
  if (t > hold) off = Math.min(textWidth(text), (t - hold) * speed);
  const slice = [...text].slice(Math.floor(off)).join('');
  return truncate(slice, width, '');
}

function shimmerText(text, pal, clockSec, reduce) {
  const chars = [...text];
  if (!chars.length) return '';
  const phase = reduce ? 3 : ((clockSec * 6) % (chars.length + 12)) - 6;
  const dimCol = [110, 118, 135];
  let out = '';
  chars.forEach((ch, i) => {
    const d = Math.abs(i - phase);
    const t = reduce ? 0.25 : clamp(1 - d / 5, 0, 1);
    out += rgb(mix(dimCol, pal.accent, t)) + ch;
  });
  return out + RESET;
}

function artLine(cellsRow, palDeep, dimFactor) {
  let out = '';
  for (const c of cellsRow) {
    const top = dimFactor >= 1 ? c.top : mix(c.top, palDeep, 1 - dimFactor);
    const bot = dimFactor >= 1 ? c.bot : mix(c.bot, palDeep, 1 - dimFactor);
    out += `${rgb(top)}${rgbBg(bot)}▀`;
  }
  return out + RESET;
}

/* ---------------- state ---------------- */

export function createState() {
  return {
    tab: 'search',           // 'search' | 'queue' | 'lyrics'
    typing: true,            // search input focused at boot (keyboard-first)
    query: '',
    results: [],
    sel: 0,
    queue: [],
    qIdx: -1,
    current: null,           // {id,title,artist,duration,thumb,...resolved}
    paused: true,
    resolving: false,
    timePos: 0, duration: 0, volume: 80,
    shuffle: false, repeat: 0, // 0 off 1 all 2 one
    palette: { ...DEFAULT_PALETTE },
    palFrom: null, palTo: null, palT: 1,
    artRows: null, artAt: 0, artReveal: 1,
    bands: Array.from({ length: BANDS }, () => 0.02),
    peaks: Array.from({ length: BANDS }, () => 0),
    rawBands: null,          // latest real tap bands | null => synthesize
    vizLive: false,
    lyrics: { synced: [], plain: [] },
    status: '',
    statusKind: 'info',
    help: false,
    clockSec: 0,
    reduce: false,
    stats: null,             // {cacheBytes,count,capBytes,memSelfMB,memMpvMB,...}
    update: null,            // {state, version, needsRestart}
    downloadPct: null,
    sessionSavedAt: 0
  };
}

/* ---------------- render ---------------- */

export function renderFrame(s, W, H) {
  const pal = s.palette;
  const borderCol = scale(pal.deep, 1.9);
  const dimTxt = [122, 132, 152];
  const faintTxt = [82, 92, 112];
  const panelBg = [13, 17, 24];
  const lines = [];
  const innerW = W - 2;

  // ----- top border with title segments (widths measured on plain text)
  const live = !s.paused && s.current;
  const liveDot = live ? (Math.floor(s.clockSec * 1.6) % 2 ? '●' : '◉') : '○';
  const liveCol = live ? pal.accent : faintTxt;
  const fmtChip = s.current?.formatLabel || '';
  const liveLabel = live ? 'LIVE' : s.current ? 'PAUSED' : 'IDLE';
  const updSeg = s.update?.needsRestart ? ' ⬆ update ready · press u ' : '';
  const leftSeg = `╭─ ${rgb(pal.accent)}${BOLD}◉ WAVY TERMINAL${RESET}`;
  let rightSeg = ` ${rgb(liveCol)}${liveDot} ${liveLabel}${RESET}${rgb(borderCol)}${fmtChip ? ` · ${fmtChip}` : ''}`;
  if (updSeg) rightSeg += `${rgb(pal.soft)}${updSeg}${RESET}${rgb(borderCol)}`;
  rightSeg += ' ╮';
  const dashN = Math.max(2, W - textWidth(leftSeg) - textWidth(rightSeg) - 1);
  const top = leftSeg + rgb(borderCol) + '─'.repeat(dashN) + rightSeg;
  lines.push(fit(top, W));

  const contentH = H - 5; // top border, progress, controls, status, bottom border
  const leftW = clamp(Math.round(W * 0.36), 24, 44);
  const rightW = innerW - leftW - 1;
  const artRowsCount = clamp(contentH - 14, 6, 20); // spectrum(7) + resources(5) + art borders(2)
  const artW = leftW - 2;
  // Mouse hit-map for the frame we are about to draw (0-based cell coords).
  const layout = {
    tabY: 1, tabs: [], searchFirstY: -1, searchStart: 0, queueFirstY: -1, queueStart: 0,
    progY: 1 + contentH, progX: 0, progW: 0, ctrlY: 2 + contentH,
    prev: null, play: null, next: null, vol: null, shuffle: null, repeat: null
  };
  s.layout = layout;

  // idle / loading art
  let artRows = s.artRows;
  if (!artRows || !artRows.length) {
    const drift = s.reduce ? 0 : Math.floor(s.clockSec / 3);
    artRows = proceduralCells(`wavy${drift}`, artW, artRowsCount, pal);
  }
  const revealed = s.reduce ? artRowsCount : Math.max(1, Math.ceil(s.artReveal * artRowsCount));
  const artDim = s.current && s.paused ? 0.82 : 1;

  // ----- left column lines
  const section = (label) => {
    const l = ` ${label} `;
    return rgb(scale(pal.deep, 1.6)) + '├' + rgb(pal.accent) + l + rgb(borderCol) + '─'.repeat(Math.max(0, leftW - textWidth(l) - 2)) + rgb(scale(pal.deep, 1.6)) + '┤' + RESET;
  };
  const left = [];
  left.push(rgb(borderCol) + '┌' + '─'.repeat(leftW - 2) + '┐' + RESET);
  for (let r = 0; r < artRowsCount; r++) {
    const row = artRows[r] || artRows[artRows.length - 1];
    const dimF = r < revealed ? artDim : 0.25;
    left.push(rgb(borderCol) + '│' + RESET + fit(artLine(row, [10, 13, 18], dimF), artW) + rgb(borderCol) + '│' + RESET);
  }
  left.push(rgb(borderCol) + '└' + '─'.repeat(leftW - 2) + '┘' + RESET);
  left.push(section(s.vizLive ? 'SPECTRUM · LIVE TAP' : 'SPECTRUM'));
  const specH = 6;
  for (let row = specH - 1; row >= 0; row--) {
    let line = '';
    const cols = Math.min(BANDS, artW);
    line += ' '.repeat(Math.max(0, Math.floor((artW - cols) / 2)));
    for (let b = 0; b < cols; b++) {
      const lvl = s.bands[b] || 0;
      const peak = s.peaks[b] || 0;
      const cellPos = (row + 1) / specH; // 0..1 bottom->top
      const tCol = mix(mix(pal.deep, pal.accent, clamp(cellPos * 1.5, 0, 1)), pal.soft, clamp((cellPos - 0.55) * 1.4, 0, 1));
      const topRowVar = Math.max(0, Math.ceil(lvl * specH) - 1);
      const peakRowVar = Math.max(0, Math.ceil(peak * specH) - 1);
      if (peak > lvl + 0.03 && row === peakRowVar && peakRowVar >= topRowVar && peakRowVar <= topRowVar + (lvl > 0.3 ? 1 : 0)) {
        line += rgb(shade(pal.soft, 60)) + '▔';
      } else if (lvl >= cellPos) {
        line += rgb(tCol) + '█';
      } else if (lvl >= cellPos - 0.2 && lvl > 0.02) {
        line += rgb(tCol) + '▄';
      } else {
        line += rgb([26, 32, 44]) + '·';
      }
    }
    left.push(rgb(borderCol) + '│' + RESET + fit(line, artW) + rgb(borderCol) + '│' + RESET);
  }
  left.push(section('RESOURCES'));
  const st = s.stats;
  const resLines = [];
  if (st) {
    const cap = st.capBytes || 1;
    resLines.push(`${rgb(dimTxt)}storage ${RESET}${bar(st.cacheFrac ?? (st.cacheBytes / cap), 12, pal.accent, pal.soft, [38, 46, 62])} ${rgb(pal.accent)}${fmtBytes(st.cacheBytes)}${RESET}${rgb(dimTxt)}/${fmtBytes(cap)}${RESET}`);
    resLines.push(`${rgb(faintTxt)}${st.cacheCount} songs cached · ${st.pinnedCount} pinned${RESET}`);
    const totalRam = (st.memSelfMB || 0) + (st.memMpvMB || 0);
    resLines.push(`${rgb(dimTxt)}ram ${RESET}${rgb(pal.accent)}app ${st.memSelfMB}${RESET}${rgb(dimTxt)} · mpv ${st.memMpvMB ?? '—'} · Σ ${totalRam} MB${RESET}`);
    resLines.push(`${rgb(faintTxt)}${st.ytdlpVersion ? 'yt-dlp ' + st.ytdlpVersion : ''}${st.mpvVersion ? ' · mpv ' + st.mpvVersion : ''}${RESET}`);
  } else {
    resLines.push(`${rgb(faintTxt)}measuring…${RESET}`);
  }
  for (const rl of resLines) left.push(rgb(borderCol) + '│' + RESET + fit(' ' + rl, artW) + rgb(borderCol) + '│' + RESET);
  while (left.length < contentH) left.push(rgb(borderCol) + '│' + RESET + ' '.repeat(artW) + rgb(borderCol) + '│' + RESET);

  // ----- right pane
  const right = [];
  const tabDefs = [['search', 'Search'], ['queue', `Queue${s.queue.length ? ` (${s.queue.length})` : ''}`], ['lyrics', 'Lyrics']];
  let tabsLine = '';
  let tx = leftW + 2;
  if (s.typing) { tabsLine += `${rgb(pal.accent)}${BOLD}❯ search_${RESET} `; tx += 10; }
  else { tabsLine += `${rgb(faintTxt)}❯ ${RESET}`; tx += 2; }
  for (const [id, label] of tabDefs) {
    const active = s.tab === id;
    layout.tabs.push({ id, x0: tx, x1: tx + label.length + 2, y: 1 });
    tx += label.length + 3;
    tabsLine += active
      ? `${rgbBg(scale(pal.deep, 1.35))}${rgb(shade(pal.accent, 70))}${BOLD} ${label} ${RESET}${rgbBg(panelBg)} `
      : `${rgb(dimTxt)} ${label} ${RESET} `;
  }
  tabsLine += rgb(faintTxt) + '· / search · 1/2/3 tabs · click = play · ? help' + RESET;
  right.push(fit(tabsLine, rightW));

  const rowsAvail = contentH - 2;
  if (s.tab === 'search') {
    const qLine = s.typing
      ? `${rgb(pal.accent)}❯${RESET} ${fit(s.query, Math.max(4, rightW - 6))}${rgb(pal.accent)}▌${RESET}`
      : `${rgb(dimTxt)}❯ ${s.query || 'type / to search YouTube Music'}${RESET}`;
    right.push(fit(qLine, rightW));
    right.push(rgb(scale(pal.deep, 1.5)) + '─'.repeat(rightW) + RESET);
    if (s.resolving) {
      right.push(fit(' ' + shimmerText('resolving stream…', pal, s.clockSec, s.reduce), rightW));
    } else if (!s.results.length) {
      right.push(fit(`${rgb(faintTxt)} No results yet — type a song, artist or vibe and press Enter.${RESET}`, rightW));
      right.push(fit(`${rgb(faintTxt)} Tip: start the TUI with a query:  wavy-tui play "daft punk"${RESET}`, rightW));
    } else {
      const start = clamp(s.sel - rowsAvail + 4, 0, Math.max(0, s.results.length - rowsAvail + 3));
      layout.searchStart = start; layout.searchFirstY = 1 + right.length;
      for (let i = start; i < s.results.length && right.length < contentH - 1; i++) {
        right.push(fit(trackRow(s, s.results[i], i, i === s.sel, false, rightW), rightW));
      }
    }
  } else if (s.tab === 'queue') {
    right.push(fit(s.queue.length ? '' : `${rgb(faintTxt)} Queue is empty — play something from Search.${RESET}`, rightW));
    const start = clamp(s.qIdx - 2, 0, Math.max(0, s.queue.length - rowsAvail + 1));
    layout.queueStart = start; layout.queueFirstY = 1 + right.length;
    for (let i = start; i < s.queue.length && right.length < contentH - 1; i++) {
      right.push(fit(trackRow(s, s.queue[i], i, i === s.qIdx, true, rightW), rightW));
    }
    if (s.queue.length) right.push(fit(`${rgb(faintTxt)} ${s.queue.length} tracks · ↑↓ move · Enter jump · d pin/unpin download${RESET}`, rightW));
  } else {
    right.push(fit(`${rgb(pal.accent)}♪${RESET} ${rgb(dimTxt)}${s.current ? `${s.current.title} — ${s.current.artist}` : 'nothing playing'}${RESET}`, rightW));
    right.push(rgb(scale(pal.deep, 1.5)) + '─'.repeat(rightW) + RESET);
    const syn = s.lyrics.synced || [];
    if (syn.length) {
      const cur = currentLineIndex(syn, s.timePos);
      const from = clamp(cur - Math.floor(rowsAvail / 2) + 1, 0, Math.max(0, syn.length - rowsAvail + 1));
      for (let i = from; i < syn.length && right.length < contentH - 1; i++) {
        const isCur = i === cur;
        const txt = truncate(syn[i].text, rightW - 4);
        const line = isCur
          ? `${rgb(pal.accent)}▎${RESET}${gradientText(txt, [[pal.accent, 0], [pal.soft, 1]], { bold: true })}`
          : `${rgb(i < cur ? faintTxt : dimTxt)}  ${txt}${RESET}`;
        right.push(fit(line, rightW));
      }
    } else if (s.lyrics.plain.length) {
      const per = s.duration > 0 ? clamp(Math.floor((s.timePos / s.duration) * s.lyrics.plain.length), 0, s.lyrics.plain.length - 1) : 0;
      const from = clamp(per - 4, 0, Math.max(0, s.lyrics.plain.length - rowsAvail + 1));
      for (let i = from; i < s.lyrics.plain.length && right.length < contentH - 1; i++) {
        right.push(fit(`${rgb(i === per ? pal.accent : dimTxt)}  ${truncate(s.lyrics.plain[i], rightW - 3)}${RESET}`, rightW));
      }
    } else {
      right.push(fit(`${rgb(faintTxt)} No lyrics found for this track yet.${RESET}`, rightW));
      right.push(fit(`${rgb(faintTxt)} LRCLIB had nothing — the music doesn't care. Neither do we.${RESET}`, rightW));
    }
  }
  while (right.length < contentH) right.push(' '.repeat(rightW));

  // ----- merge columns
  for (let i = 0; i < contentH; i++) {
    lines.push(rgb(borderCol) + '│' + RESET + fit(left[i] || '', leftW) + rgb(scale(pal.deep, 1.4)) + '│' + RESET + fit(right[i] || '', rightW) + rgb(borderCol) + '│' + RESET);
  }

  // ----- transport
  const dur = s.duration || s.current?.duration || 0;
  const frac = dur > 0 ? clamp(s.timePos / dur, 0, 1) : 0;
  const progW = Math.max(8, innerW - 24);
  const filledCells = Math.round(frac * progW);
  let prog = '';
  for (let i = 0; i < progW; i++) {
    if (i === filledCells && dur > 0) prog += rgb(shade(pal.soft, 50)) + '●';
    else if (i < filledCells) prog += rgb(mix(pal.accent, pal.soft, i / progW)) + '━';
    else prog += rgb([40, 48, 64]) + '━';
  }
  lines.push(rgb(borderCol) + '│' + RESET + fit(`${rgb(dimTxt)} ${fmtTime(s.timePos)} ${RESET}${prog}${RESET} ${rgb(dimTxt)}/${fmtTime(dur)}${RESET}`, innerW) + rgb(borderCol) + '│' + RESET);

  layout.progX = 3 + textWidth(fmtTime(s.timePos));
  layout.progW = progW;
  {
    const pw = s.paused ? 1 : 2;
    let cx = 2;
    layout.prev = [cx, cx + 2]; cx += 3;
    layout.play = [cx, cx + pw]; cx += pw + 1;
    layout.next = [cx, cx + 2]; cx += 2 + 6;
    layout.vol = [cx, cx + 10]; cx += 10 + 1 + String(s.volume).length + 1 + 2;
    layout.shuffle = [cx, cx + 7]; cx += 7 + 2;
    layout.repeat = [cx, cx + REPEAT_LABELS[s.repeat].length];
  }
  const playGlyph = s.paused ? `${rgb(pal.accent)}▶` : `${rgb(pal.soft)}❚❚`;
  const titleText = s.current ? marquee(`${s.current.title} — ${s.current.artist}`, Math.max(10, innerW - 58), s.clockSec, s.reduce) : 'nothing playing — press / and search';
  const controls =
    `${rgb(pal.accent)}◀◀${RESET} ${dimTxtPlay(playGlyph)} ${rgb(pal.accent)}▶▶${RESET}` +
    `${rgb(dimTxt)}  vol ${RESET}${bar(s.volume / 100, 10, pal.accent, pal.soft, [38, 46, 62])} ${rgb(dimTxt)}${s.volume}%${RESET}` +
    `  ${s.shuffle ? rgb(pal.accent) + BOLD : rgb(faintTxt)}shuffle${RESET}` +
    `  ${s.repeat ? rgb(pal.accent) + BOLD : rgb(faintTxt)}${REPEAT_LABELS[s.repeat]}${RESET}` +
    (s.downloadPct != null && s.downloadPct < 1 ? `  ${rgb(pal.soft)}⬇ ${Math.round(s.downloadPct * 100)}%${RESET}` : '') +
    (s.current?.cached ? `  ${rgb(pal.accent)}● cached${RESET}` : '');
  const controlsLine = ` ${controls}  ${rgb(shade(pal.accent, 30))}${BOLD}${titleText}${RESET}`;
  lines.push(rgb(borderCol) + '│' + RESET + fit(controlsLine, innerW) + rgb(borderCol) + '│' + RESET);

  // ----- status
  const statusMsg = s.resolving && !s.status ? shimmerText('resolving…', pal, s.clockSec, s.reduce) : s.status;
  const stats = s.stats;
  const statsTxt = stats ? `${rgb(faintTxt)}cache ${fmtBytes(stats.cacheBytes)}/${fmtBytes(stats.capBytes)} · ram ${stats.memSelfMB}MB${stats.memMpvMB ? '+' + stats.memMpvMB + 'MB' : ''}${RESET}` : '';
  const hint = `${rgb(faintTxt)}space play · n/p next · ←/→ seek · +/- vol · q quit${RESET}`;
  const statusLeft = ` ${statusMsg ? rgb(pal.accent) + statusMsg + RESET : hint}`;
  lines.push(rgb(borderCol) + '│' + RESET + fit(statusLeft, Math.max(5, innerW - textWidth(statsTxt))) + statsTxt + rgb(borderCol) + '│' + RESET);

  lines.push(rgb(borderCol) + '╰' + '─'.repeat(innerW) + '╯' + RESET);

  if (s.help) return overlayHelp(lines, W, H, pal);
  return lines.map((l) => fit(l, W)).join('\r\n');
}

function dimTxtPlay(g) { return g; }

function trackRow(s, t, i, selected, isQueue, width = 70) {
  const pal = s.palette;
  const isCurrent = isQueue && i === s.qIdx;
  const cached = t.cached || s.depsCacheHas?.(t.id);
  const eq = isCurrent && !s.paused && !s.reduce ? EQ_FRAMES[Math.floor(s.clockSec * 5) % EQ_FRAMES.length] : isCurrent ? '▶' : ' ';
  const marker = `${rgb(isCurrent ? pal.accent : selected ? pal.soft : [60, 68, 84])}${eq}${RESET}`;
  const durTxt = t.duration ? fmtTime(t.duration) : '';
  const cacheDot = cached ? `${rgb(pal.accent)}⬇${RESET}` : `${rgb([50, 58, 74])}○${RESET}`;
  const right = `${cacheDot} ${rgb([96, 106, 126])}${durTxt}${RESET}`;
  const avail = Math.max(16, width - 4 - textWidth(right));
  const titleMax = Math.min(42, Math.floor(avail * 0.58));
  const artistMax = Math.max(6, avail - titleMax - 2);
  const title = truncate(t.title || 'unknown', titleMax);
  const artist = truncate(t.artist || '', artistMax);
  const body = `${marker} ${selected && !isCurrent ? rgb(shade(pal.accent, 80)) + BOLD : isCurrent ? rgb(shade(pal.accent, 60)) + BOLD : rgb([196, 205, 220])}${title}${RESET}${rgb([70, 80, 98])} — ${RESET}${rgb([122, 132, 152])}${artist}${RESET}`;
  const pad = Math.max(1, width - 2 - textWidth(body) - textWidth(right));
  return ` ${body}${' '.repeat(pad)}${right}`;
}

function overlayHelp(lines, W, H, pal) {
  const help = [
    '',
    `  ${gradientText('WAVY TERMINAL — keys', [[pal.accent, 0], [pal.soft, 1]], { bold: true })}`,
    '',
    '  /            search YouTube Music',
    '  Enter        search, then play selected',
    '  j / k / ↑ ↓  move in list',
    '  space        play / pause',
    '  n / p        next / previous',
    '  ← / →        seek ∓5s (shift: 30s)',
    '  + / -        volume',
    '  s / r        shuffle · repeat off/all/one',
    '  1 2 3 / Tab  search · queue · lyrics',
    '  d            download & pin current track',
    '  u            restart after update',
    '  q / Ctrl+C   quit (music stops with the TUI)',
    '  mouse        click a track to play · tabs · seek bar · volume · wheel moves',
    '',
    `  ${rgb([122, 132, 152])}cache: ~/.wavy-terminal · storage & RAM stay visible bottom-left${RESET}`,
    ''
  ];
  const boxW = Math.min(64, W - 8);
  const boxH = help.length + 2;
  const x = Math.max(0, Math.floor((W - boxW) / 2));
  const y = Math.max(0, Math.floor((H - boxH) / 2));
  const out = lines;
  const top = '╭' + '─'.repeat(boxW - 2) + '╮';
  const bot = '╰' + '─'.repeat(boxW - 2) + '╯';
  const rendered = [fit(top, boxW), ...help.map((h) => fit(`│${fit(h, boxW - 2)}│`, boxW)), fit(bot, boxW)];
  const plain = Array.isArray(out) ? [...out] : out.split('\r\n');
  for (let r = 0; r < rendered.length && y + r < plain.length; r++) {
    const line = plain[y + r];
    plain[y + r] = fit(line, x) + rendered[r] + fit('', Math.max(0, W - x - boxW));
  }
  return plain.join('\r\n');
}

/* ---------------- demo state (for --demo-frame snapshots) ---------------- */

export function makeDemoState(clockSec = 12.4, artW = 38, artRowsN = 15) {
  const s = createState();
  s.typing = false;
  s.tab = 'queue';
  s.clockSec = clockSec;
  s.paused = false;
  s.vizLive = true;
  s.palette = { accent: [94, 234, 212], soft: [167, 139, 250], deep: [21, 94, 86] };
  s.current = { id: 'Rgrt_8mXrK8', title: 'Get Lucky (Radio Edit)', artist: 'Daft Punk feat. Pharrell Williams', duration: 248, formatLabel: 'Opus 160k', cached: true };
  s.timePos = 96; s.duration = 248; s.volume = 72; s.repeat = 1;
  s.queue = [
    { id: 'Rgrt_8mXrK8', title: 'Get Lucky (Radio Edit)', artist: 'Daft Punk', duration: 248, cached: true },
    { id: 'a', title: 'Around the World', artist: 'Daft Punk', duration: 428, cached: true },
    { id: 'b', title: 'Harder, Better, Faster, Stronger', artist: 'Daft Punk', duration: 224, cached: false },
    { id: 'c', title: 'One More Time', artist: 'Daft Punk', duration: 320, cached: true },
    { id: 'd', title: 'Starboy', artist: 'The Weeknd', duration: 231, cached: false },
    { id: 'e', title: 'Levitating', artist: 'Dua Lipa', duration: 203, cached: false }
  ];
  s.qIdx = 0;
  s.query = 'daft punk get lucky';
  s.results = s.queue;
  s.sel = 1;
  s.artRows = proceduralCells('Rgrt_8mXrK8', artW, artRowsN, s.palette);
  s.bands = synthBands('Rgrt_8mXrK8', clockSec, false);
  s.peaks = s.bands.map((b) => Math.min(1, b + 0.08));
  s.lyrics = { synced: [
    { t: 0, text: 'Like the legend of the Phoenix' }, { t: 8, text: 'All ends with beginnings' },
    { t: 16, text: 'What keeps the planet spinning' }, { t: 96, text: 'We\'re up all night to get lucky' },
    { t: 112, text: 'We\'re up all night to get lucky' }
  ], plain: [] };
  s.status = '♪ cached · playing from disk';
  s.stats = { cacheBytes: 328_914_944, cacheCount: 79, pinnedCount: 3, capBytes: 1024 ** 3, cacheFrac: 0.31, memSelfMB: 46, memMpvMB: 61, ytdlpVersion: '2026.12.06', mpvVersion: '0.42.0' };
  return s;
}

/* ---------------- keyboard parsing ---------------- */

export function parseKeys(buf) {
  const keys = [];
  let str = buf;
  while (str.length) {
    // SGR mouse reporting: ESC[<button;x;yM (press) / m (release). Must be
    // parsed BEFORE generic CSI, or clicks degrade into garbage keystrokes.
    if (str.startsWith(ESC + '[<')) {
      const mm = str.match(new RegExp(`^${ESC}\\[<([0-9]+);([0-9]+);([0-9]+)([Mm])`));
      if (mm) {
        const b = Number(mm[1]), x = Number(mm[2]), y = Number(mm[3]);
        if (b === 64 || b === 65) keys.push({ name: 'mouse', wheel: b === 64 ? -1 : 1, x, y, button: 0, action: 'press' });
        else if (mm[4] === 'M') keys.push({ name: 'mouse', x, y, button: b & 3, action: 'press' });
        else keys.push({ name: 'mouse', x, y, button: b & 3, action: 'release' });
        str = str.slice(mm[0].length); continue;
      }
    }
    if (str.startsWith(ESC + '[')) {
      const m = str.match(new RegExp(`^${ESC}\\[([0-9;]*)([A-Za-z~])`));
      if (m) {
        const code = m[2], params = m[1];
        if (code === 'A') keys.push({ name: 'up', shift: params.includes('2') || params.includes('3') });
        else if (code === 'B') keys.push({ name: 'down' });
        else if (code === 'C') keys.push({ name: 'right', shift: params.includes('2') });
        else if (code === 'D') keys.push({ name: 'left', shift: params.includes('2') });
        else if (code === 'Z') keys.push({ name: 'tab', shift: true });
        str = str.slice(m[0].length); continue;
      }
    }
    const ch = str[0];
    if (ch === '\x1b') { keys.push({ name: 'esc' }); str = str.slice(1); continue; }
    if (ch === '\r' || ch === '\n') { keys.push({ name: 'enter' }); str = str.slice(1); continue; }
    if (ch === '\t') { keys.push({ name: 'tab' }); str = str.slice(1); continue; }
    if (ch === '\x7f' || ch === '\b') { keys.push({ name: 'backspace' }); str = str.slice(1); continue; }
    if (ch === '\x03') { keys.push({ name: 'ctrlc' }); str = str.slice(1); continue; }
    const cp = String.fromCodePoint(str.codePointAt(0));
    keys.push({ name: 'char', char: cp });
    str = str.slice(cp.length);
  }
  return keys;
}

/* ---------------- the App ---------------- */

export class App {
  constructor(deps) {
    this.d = deps;
    this.s = createState();
    this.s.reduce = !!deps.reduce;
    this.s.depsCacheHas = (id) => deps.cache?.has(id);
    this.s.artReveal = 1;
    this.running = false;
    this._tick = null;
    this._lastStats = 0;
    this._downloadChain = Promise.resolve();
    this._palStart = 0;
    const mpv = deps.mpv;
    if (mpv) {
      mpv.on('event', (ev) => { if (ev === 'end-file') this.onEnded(); });
      mpv.on('property', (name, data) => {
        if (name === 'time-pos' && data != null) this.s.timePos = data;
        if (name === 'duration' && data != null) this.s.duration = data;
        if (name === 'pause' && data != null) this.s.paused = data;
        if (name === 'volume' && data != null) this.s.volume = data;
      });
    }
    this._vizAtMs = 0;
    this._tapTries = 0;
    this._tapRetryAt = 0;
    if (deps.viz) {
      this._vizCb = ({ bands }) => { this.s.rawBands = bands; this.s.vizLive = true; this._vizAtMs = Date.now(); };
    }
  }

  setStatus(msg) { this.s.status = msg; }

  setPalette(to) {
    this.s.palFrom = { ...this.s.palette };
    this.s.palTo = to;
    this.s.palT = this.s.reduce ? 1 : 0;
    this._palStart = this.s.clockSec;
  }

  async init() {
    if (this._inited) return;
    this._inited = true;
    // session resume: last query/queue/volume (must run before input attaches,
    // or early keystrokes would be overwritten by the restored query)
    try {
      const saved = this.d.cache.metaGet('session');
      if (saved) {
        this.s.query = saved.query || '';
        this.s.queue = saved.queue || [];
        this.s.results = saved.results || [];
        this.s.volume = saved.volume ?? 80;
      }
    } catch {}
    this.refreshStats(true);
  }

  saveSession() {
    const now = Date.now();
    if (now - this.s.sessionSavedAt < 1500) return;
    this.s.sessionSavedAt = now;
    this.d.cache.metaPut('session', {
      query: this.s.query, queue: this.s.queue.slice(0, 100),
      results: this.s.results.slice(0, 50), volume: this.s.volume
    });
  }

  refreshStats(force = false) {
    const now = Date.now();
    if (!force && now - this._lastStats < 800) return;
    this._lastStats = now;
    try {
      const st = this.d.cache.stats();
      const mem = this.d.getMem?.() || {};
      this.s.stats = {
        cacheBytes: st.audioBytes, cacheCount: st.count,
        pinnedCount: Object.values(this.d.cache.index.entries).filter((e) => e.pinned).length,
        capBytes: st.capBytes, cacheFrac: st.frac,
        memSelfMB: mem.selfMB ?? Math.round(process.memoryUsage().rss / 1048576),
        memMpvMB: mem.mpvMB ?? null,
        ytdlpVersion: this.d.ytdlpVersion || null,
        mpvVersion: this.d.mpvVersion || null
      };
    } catch {}
  }

  async doSearch(q) {
    if (!q.trim()) return;
    this.s.resolving = true;
    this.setStatus(`searching “${q}”…`);
    try {
      const results = await this.d.searchFn(q, 24);
      this.s.results = results;
      this.s.sel = 0;
      this.s.tab = 'search';
      this.setStatus(`${results.length} results for “${q}”`);
    } catch (e) {
      this.setStatus(`search failed: ${String(e.message || e).slice(0, 90)}`);
    } finally {
      this.s.resolving = false;
      this.saveSession();
    }
  }

  async playIndex(i, { seekQueue = true } = {}) {
    const track = seekQueue ? this.s.queue[i] : this.s.results[i];
    if (!track) return;
    if (seekQueue) this.s.qIdx = i;
    await this.playTrack(track);
  }

  async playTrack(track) {
    const s = this.s;
    if (s.resolving && this._playInFlight) return;
    this._playInFlight = true;
    s.resolving = true;
    this.setStatus(`resolving ${track.title}…`);
    try {
      let resolved = null;
      let playSource = null;
      const cachedEntry = this.d.cache.getEntry(track.id);
      if (cachedEntry && this.d.cache.has(track.id)) {
        playSource = cachedEntry.path;
        s.current = { ...track, cached: true, formatLabel: cachedEntry.format || 'cached audio' };
        this.d.cache.touch(track.id);
      } else {
        resolved = await this.d.resolveFn(track.id);
        playSource = resolved.url;
        s.current = {
          ...track, title: resolved.title || track.title, artist: resolved.artist || track.artist,
          album: resolved.album, duration: resolved.duration || track.duration,
          thumb: resolved.thumb || track.thumb, formatLabel: resolved.formatLabel, cached: false
        };
      }
      s.timePos = 0; s.duration = s.current.duration || 0;
      await this.d.mpv.load(playSource);
      await this.d.mpv.setPause(false);
      s.paused = false;
      // visualizer tap on the real stream/file
      s._playSource = playSource;
      s.rawBands = null;
      this._tapTries = 0;
      if (this.d.viz) this.d.viz.start(playSource, this._vizCb);
      this.setStatus(cachedEntry ? '♪ playing from cache' : '♪ streaming — caching in background');
      this.loadArtAndLyrics(s.current);
      this.pumpDownloads(s.current, resolved);
      if (this.d.mpv) this.d.mpv.setVolume(s.volume);
    } catch (e) {
      this.setStatus(`couldn't play: ${String(e.message || e).slice(0, 100)}`);
    } finally {
      s.resolving = false;
      this._playInFlight = false;
      this.saveSession();
    }
  }

  async loadArtAndLyrics(track) {
    const artW = clamp(Math.round((process.stdout.columns || 120) * 0.36), 24, 44) - 2;
    const contentH = Math.max(18, (process.stdout.rows || 36) - 5);
    const artRowsCount = clamp(contentH - 14, 6, 20);
    try {
      const art = await this.d.loadArtFn({ id: track.id, thumb: track.thumb, w: artW, rows: artRowsCount, seedTitle: track.title });
      if (this.s.current?.id !== track.id) return;
      this.s.artRows = art.rows;
      this.s.artReveal = this.s.reduce ? 1 : 0;
      if (art.palette) this.setPalette(art.palette);
    } catch {}
    try {
      const lyr = await this.d.fetchLyricsFn(track);
      if (this.s.current?.id === track.id) this.s.lyrics = lyr;
    } catch {}
  }

  /** Background: download current (always) then next queue item into layer-3 cache. */
  pumpDownloads(current, resolved) {
    const jobs = [];
    if (current && !this.d.cache.has(current.id)) jobs.push({ track: current, resolved });
    const nxt = this.s.queue[this.s.qIdx + 1];
    if (nxt && !this.d.cache.has(nxt.id)) jobs.push({ track: nxt, resolved: null });
    for (const job of jobs) this.enqueueDownload(job.track, job.resolved);
    // prefetch next URL only (cheap) so skip is instant even before bytes land
    if (nxt && !this.d.cache.getUrl(nxt.id)) {
      this.d.resolveFn(nxt.id).catch(() => {});
    }
  }

  enqueueDownload(track, resolvedHint) {
    this._downloadChain = this._downloadChain.then(async () => {
      if (this.d.cache.has(track.id)) return;
      try {
        resolvedHint = resolvedHint || await this.d.resolveFn(track.id);
        const dest = this.d.cache.audioPath(track.id, resolvedHint.ext || 'webm');
        await this.d.downloadFn(track.id, dest, {
          onProgress: (f) => { if (this.s.current?.id === track.id) this.s.downloadPct = f; }
        });
        this.d.cache.add(track.id, dest, { title: track.title, artist: track.artist, format: resolvedHint.formatLabel });
        if (this.s.current?.id === track.id) { this.s.current.cached = true; this.s.downloadPct = null; this.setStatus('♪ cached for offline replay'); }
        this.refreshStats(true);
      } catch { this.s.downloadPct = null; }
    }).catch(() => {});
  }

  async onEnded() {
    const s = this.s;
    if (s.repeat === 2) { await this.d.mpv.seek(0, 'absolute'); await this.d.mpv.setPause(false); return; }
    await this.next(true);
  }

  async next(auto = false) {
    const s = this.s;
    if (!s.queue.length) return;
    let idx;
    if (s.shuffle) {
      do { idx = Math.floor(Math.random() * s.queue.length); } while (s.queue.length > 1 && idx === s.qIdx);
    } else {
      idx = s.qIdx + 1;
      if (idx >= s.queue.length) {
        if (s.repeat === 1 || !auto && s.repeat === 1) idx = 0;
        else if (auto) { this.setStatus('queue finished — press / to search more'); s.paused = true; return; }
        else idx = 0;
      }
    }
    s.qIdx = idx;
    await this.playTrack(s.queue[idx]);
  }

  async prev() {
    const s = this.s;
    if (s.timePos > 4) { await this.d.mpv.seek(-s.timePos, 'absolute'); return; }
    if (!s.queue.length) return;
    s.qIdx = s.qIdx <= 0 ? s.queue.length - 1 : s.qIdx - 1;
    await this.playTrack(s.queue[s.qIdx]);
  }

  async togglePause() {
    if (!this.s.current) return;
    await this.d.mpv.setPause(!this.s.paused);
    this.s.paused = !this.s.paused;
  }

  async handleKey(k) {
    const s = this.s;
    if (k.name === 'ctrlc') { this.d.onQuit?.(); return; }
    if (k.name === 'esc') {
      if (s.help) { s.help = false; return; }
      if (s.typing) { s.typing = false; return; }
      return;
    }
    if (s.help && k.name !== 'char') { s.help = false; return; }

    if (s.typing) {
      if (k.name === 'char') {
        if (k.char === '/' && !s.query) return; // leading '/' is the focus gesture, not text
        s.query += k.char; return;
      }
      if (k.name === 'backspace') { s.query = [...s.query].slice(0, -1).join(''); return; }
      if (k.name === 'enter') {
        if (s.resolving) return; // search/play already in flight — keys stay responsive
        if (s.results.length && s.query === s._searchedFor) {
          s.typing = false;
          const t = s.results[s.sel];
          if (t) { this.s.queue = [...s.results]; this.s.qIdx = s.sel; void this.playTrack(t); }
        } else {
          s._searchedFor = s.query;
          void this.doSearch(s.query);
        }
        return;
      }
      if (k.name === 'down') { s.typing = false; s.sel = Math.min(s.results.length - 1, s.sel + 1); return; }
      if (k.name === 'tab') { s.typing = false; return; }
      return;
    }

    if (k.name === 'char') {
      const c = k.char;
      if (c === '/') { s.typing = true; s.tab = 'search'; return; }
      if (c === '?') { s.help = !s.help; return; }
      if (c === 'q') { this.d.onQuit?.(); return; }
      if (c === ' ') { await this.togglePause(); return; }
      if (c === 'n') { await this.next(false); return; }
      if (c === 'p') { await this.prev(); return; }
      if (c === 's') { s.shuffle = !s.shuffle; this.setStatus(s.shuffle ? 'shuffle on' : 'shuffle off'); return; }
      if (c === 'r') { s.repeat = (s.repeat + 1) % 3; this.setStatus(REPEAT_LABELS[s.repeat]); return; }
      if (c === '+' || c === '=') { s.volume = clamp(s.volume + 5, 0, 100); await this.d.mpv.setVolume(s.volume); this.saveSession(); return; }
      if (c === '-' || c === '_') { s.volume = clamp(s.volume - 5, 0, 100); await this.d.mpv.setVolume(s.volume); this.saveSession(); return; }
      if (c === '1') { s.tab = 'search'; return; }
      if (c === '2') { s.tab = 'queue'; return; }
      if (c === '3') { s.tab = 'lyrics'; return; }
      if (c === 'j') { this.move(1); return; }
      if (c === 'k') { this.move(-1); return; }
      if (c === 'd') { await this.pinCurrent(); return; }
      if (c === 'u' && s.update?.needsRestart) { this.d.onRestart?.(); return; }
      return;
    }
    if (k.name === 'tab') {
      const tabs = ['search', 'queue', 'lyrics'];
      const i = tabs.indexOf(s.tab);
      s.tab = tabs[(i + (k.shift ? 2 : 1)) % 3];
      return;
    }
    if (k.name === 'up') { this.move(-1); return; }
    if (k.name === 'down') { this.move(1); return; }
    if (k.name === 'left') { await this.d.mpv.seek(k.shift ? -30 : -5); return; }
    if (k.name === 'right') { await this.d.mpv.seek(k.shift ? 30 : 5); return; }
    if (k.name === 'enter') {
      if (s.resolving) return;
      if (s.tab === 'search' && s.results[s.sel]) {
        s.queue = [...s.results]; s.qIdx = s.sel;
        void this.playTrack(s.results[s.sel]);
      } else if (s.tab === 'queue' && s.queue[s.sel] !== undefined) {
        s.qIdx = s.selQueue ?? s.qIdx;
        void this.playTrack(s.queue[s.qIdx]);
      }
      return;
    }
  }

  async handleMouse(m) {
    const s = this.s;
    const L = s.layout;
    if (!L) return;
    const x = m.x - 1, y = m.y - 1; // terminal mouse coords are 1-based
    if (m.wheel) {
      const dir = m.wheel > 0 ? 1 : -1;
      if (s.tab === 'search') { s.typing = false; s.sel = clamp(s.sel + dir, 0, Math.max(0, s.results.length - 1)); }
      else if (s.tab === 'queue') { s.selQueue = clamp((s.selQueue ?? s.qIdx ?? 0) + dir, 0, Math.max(0, s.queue.length - 1)); s.sel = s.selQueue; }
      return;
    }
    if (m.action !== 'press' || m.button !== 0) return;
    if (s.help) { s.help = false; return; }
    if (y === L.tabY) {
      for (const t of L.tabs) {
        if (x >= t.x0 && x < t.x1) {
          s.tab = t.id;
          s.typing = t.id === 'search';
          return;
        }
      }
    }
    // click a search result → play it (the mouse-first path)
    if (s.tab === 'search' && s.results.length && L.searchFirstY >= 0 && y >= L.searchFirstY) {
      const idx = L.searchStart + (y - L.searchFirstY);
      if (idx >= 0 && idx < s.results.length) {
        s.sel = idx;
        s.typing = false;
        if (!s.resolving) {
          s.queue = [...s.results];
          s.qIdx = idx;
          void this.playTrack(s.results[idx]);
        }
        return;
      }
    }
    // click a queue row → jump straight to that track
    if (s.tab === 'queue' && s.queue.length && L.queueFirstY >= 0 && y >= L.queueFirstY) {
      const idx = L.queueStart + (y - L.queueFirstY);
      if (idx >= 0 && idx < s.queue.length) {
        s.selQueue = idx;
        s.sel = idx;
        s.qIdx = idx;
        if (!s.resolving) void this.playTrack(s.queue[idx]);
        return;
      }
    }
    // click the search box → focus it
    if (s.tab === 'search' && y === 2) { s.typing = true; return; }
    // click the seek bar → jump there
    if (y === L.progY && s.duration > 0 && x >= L.progX && x < L.progX + L.progW) {
      const frac = clamp((x - L.progX + 0.5) / L.progW, 0, 1);
      await this.d.mpv.seek(frac * s.duration, 'absolute');
      return;
    }
    if (y !== L.ctrlY) return;
    const inRect = (r) => !!r && x >= r[0] && x < r[1];
    if (inRect(L.prev)) { await this.prev(); return; }
    if (inRect(L.play)) { await this.togglePause(); return; }
    if (inRect(L.next)) { await this.next(false); return; }
    if (inRect(L.vol)) {
      s.volume = clamp(Math.round(((x - L.vol[0] + 0.5) / 10) * 100), 0, 100);
      await this.d.mpv.setVolume(s.volume);
      this.saveSession();
      return;
    }
    if (inRect(L.shuffle)) { s.shuffle = !s.shuffle; this.setStatus(s.shuffle ? 'shuffle on' : 'shuffle off'); return; }
    if (inRect(L.repeat)) { s.repeat = (s.repeat + 1) % 3; this.setStatus(REPEAT_LABELS[s.repeat]); return; }
  }

  move(dir) {
    const s = this.s;
    if (s.tab === 'search') s.sel = clamp(s.sel + dir, 0, Math.max(0, s.results.length - 1));
    else if (s.tab === 'queue') {
      s.selQueue = clamp((s.selQueue ?? s.qIdx) + dir, 0, Math.max(0, s.queue.length - 1));
      s.sel = s.selQueue;
    }
  }

  async pinCurrent() {
    const t = this.s.current;
    if (!t) return;
    const entry = this.d.cache.getEntry(t.id);
    if (entry && entry.pinned) {
      this.d.cache.setPinned(t.id, false);
      this.setStatus('unpinned — eligible for LRU eviction');
    } else {
      if (!this.d.cache.has(t.id)) this.enqueueDownload(t, null);
      this.d.cache.setPinned(t.id, true);
      this.setStatus('pinned — kept in cache even when full');
    }
    this.refreshStats(true);
  }

  tick(dtMs) {
    const s = this.s;
    s.clockSec += dtMs / 1000;
    // mirrored mpv clock (property events are primary; this keeps motion alive)
    if (this.d.mpv?.props) {
      if (this.d.mpv.props['time-pos'] != null) s.timePos = this.d.mpv.props['time-pos'];
      if (this.d.mpv.props.duration != null) s.duration = this.d.mpv.props.duration;
    }
    // palette crossfade
    if (s.palT < 1 && s.palTo) {
      s.palT = clamp((s.clockSec - this._palStart) / 0.45, 0, 1);
      s.palette = mixPalette(s.palFrom || s.palTo, s.palTo, s.palT);
      if (s.palT >= 1) { s.palette = s.palTo; s.palFrom = null; }
    }
    // art reveal
    if (s.artReveal < 1) s.artReveal = clamp(s.artReveal + dtMs / 220, 0, 1);
    // spectrum targets — the tap must be FRESH: a dead tap's last bands would
    // freeze the bars forever, so fall back to synth and respawn the tap.
    const vizFresh = !!s.rawBands && (Date.now() - this._vizAtMs < 700);
    s.vizLive = vizFresh;
    let targets;
    if (vizFresh && !s.paused) targets = s.rawBands;
    else if (vizFresh && s.paused) targets = s.rawBands.map((v) => v * 0.15);
    else targets = synthBands(s.current?.id || 'idle', s.current ? s.timePos : s.clockSec, s.paused || !s.current);
    if (this.d.viz && s.current && !s.paused && s._playSource && !this.d.viz.live && this._tapTries < 3 && Date.now() - this._tapRetryAt > 2000) {
      this._tapRetryAt = Date.now();
      this._tapTries++;
      s.rawBands = null;
      this.d.viz.start(s._playSource, this._vizCb);
    }
    for (let i = 0; i < BANDS; i++) {
      const t = targets[i] ?? 0;
      const cur = s.bands[i];
      s.bands[i] = t > cur ? cur + (t - cur) * 0.55 : cur + (t - cur) * 0.16; // fast attack, slow release
      s.peaks[i] = Math.max(t, (s.peaks[i] || 0) - 0.004);
    }
    this.refreshStats();
  }

  render() {
    const W = process.stdout.columns || 120;
    const H = process.stdout.rows || 36;
    return renderFrame(this.s, W, H);
  }

  async run() {
    this.running = true;
    await this.init();
    let last = performance.now();
    this._tick = setInterval(() => {
      try {
        const now = performance.now();
        const dt = Math.min(now - last, 100); last = now;
        this.tick(dt);
        process.stdout.write(`${ESC}[H${this.render()}`);
      } catch (e) {
        if (process.env.WAVY_TUI_DEBUG) console.error('[wavy-tui tick]', e);
      }
    }, 33);
  }

  destroy() {
    this.running = false;
    clearInterval(this._tick);
    this.d.viz?.stop();
    this.saveSession();
    this.d.cache.flush();
  }
}
