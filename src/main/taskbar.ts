/**
 * Windows taskbar thumbnail buttons — the little previous / play-pause / next
 * row that appears under the window preview when you hover the taskbar.
 *
 * The buttons hold no playback state of their own. A click is forwarded to the
 * renderer as a `wavy:media-action` event, where the page runs the same store
 * action its own controls run; the page then reports the resulting play state
 * back so the middle glyph can flip between play and pause.
 */
import { nativeImage, type BrowserWindow, type NativeImage } from 'electron';
import { mainLog } from './log';

type Shape = (x: number, y: number) => boolean;

const SIZE = 32; // drawn at 2x; Windows scales it down for the 16px bar

const rect =
  (x0: number, y0: number, x1: number, y1: number): Shape =>
  (x, y) =>
    x >= x0 && x <= x1 && y >= y0 && y <= y1;

/** Point-in-triangle by the sign of the edge cross products. */
const triangle =
  (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): Shape =>
  (x, y) => {
    const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
    const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
    const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  };

/**
 * Render shapes to a BGRA bitmap (Windows' native `createFromBitmap` order).
 * Each pixel is sampled 3x3 so edges come out smooth rather than jagged — at
 * 32px a hard staircase is very visible on the taskbar.
 */
function draw(shapes: Shape[]): NativeImage {
  const buffer = Buffer.alloc(SIZE * SIZE * 4);
  const SUB = 3;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let hits = 0;
      for (let sy = 0; sy < SUB; sy++) {
        for (let sx = 0; sx < SUB; sx++) {
          const px = x + (sx + 0.5) / SUB;
          const py = y + (sy + 0.5) / SUB;
          if (shapes.some((inside) => inside(px, py))) hits++;
        }
      }
      const alpha = Math.round((hits / (SUB * SUB)) * 255);
      const i = (y * SIZE + x) * 4;
      buffer[i] = 0xff; // B
      buffer[i + 1] = 0xff; // G
      buffer[i + 2] = 0xff; // R
      buffer[i + 3] = alpha;
    }
  }
  // BGRA, drawn above with a premultiplied-by-alpha colour channel of white;
  // nativeImage expects straight alpha, which white keeps equivalent
  return nativeImage.createFromBuffer(buffer, { width: SIZE, height: SIZE, scaleFactor: 2 });
}

const GLYPHS = {
  prev: () => draw([triangle(22, 4, 22, 28, 8, 16), rect(5, 4, 8, 28)]),
  next: () => draw([triangle(10, 4, 10, 28, 24, 16), rect(24, 4, 27, 28)]),
  play: () => draw([triangle(10, 4, 10, 28, 26, 16)]),
  pause: () => draw([rect(9, 4, 14, 28), rect(18, 4, 23, 28)])
};

export type MediaAction = 'prev' | 'toggle' | 'next';

let rebuild: ((playing: boolean) => void) | null = null;

/**
 * Attach the bar to [win]. No-op outside Windows — `setThumbarButtons` is a
 * win32-only API, and the taskbar preview itself is a Windows shell feature.
 */
export function installThumbnailToolbar(win: BrowserWindow): void {
  if (process.platform !== 'win32') return;

  const icons: Record<keyof typeof GLYPHS, NativeImage> = {
    prev: GLYPHS.prev(),
    next: GLYPHS.next(),
    play: GLYPHS.play(),
    pause: GLYPHS.pause()
  };

  const send = (action: MediaAction) => {
    if (!win.isDestroyed()) win.webContents.send('wavy:media-action', action);
  };

  const build = (playing: boolean) => {
    if (win.isDestroyed()) return;
    const ok = win.setThumbarButtons([
      { tooltip: 'Previous', icon: icons.prev, click: () => send('prev') },
      {
        tooltip: playing ? 'Pause' : 'Play',
        icon: playing ? icons.pause : icons.play,
        click: () => send('toggle')
      },
      { tooltip: 'Next', icon: icons.next, click: () => send('next') }
    ]);
    // a false here means the shell refused the toolbar — worth knowing about,
    // because otherwise the buttons just never appear and nothing explains it
    mainLog('taskbar', `buttons ${ok ? 'registered' : 'REJECTED'} (playing=${playing})`);
  };

  build(false);
  rebuild = build;
  win.on('closed', () => {
    rebuild = null;
  });
}

/** Redraw the bar when the renderer reports that playback started or stopped. */
export function setMediaToolbarState(playing: boolean): void {
  rebuild?.(playing);
}
