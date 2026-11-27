import { describe, expect, it } from 'vitest';
import { widestThumb, paletteThumb, upscaleThumb } from '../src/shared/thumbs';

describe('widestThumb', () => {
  it('picks the widest entry', () => {
    const list = [
      { url: 'https://i.ytimg.com/s60', width: 60 },
      { url: 'https://i.ytimg.com/s544', width: 544 },
      { url: 'https://i.ytimg.com/s120', width: 120 }
    ];
    expect(widestThumb(list)).toBe('https://i.ytimg.com/s544');
  });

  it('skips entries without a url and handles empty lists', () => {
    expect(widestThumb([{ width: 60 }, { url: 'https://x/1', width: 10 }])).toBe('https://x/1');
    expect(widestThumb([])).toBeUndefined();
    expect(widestThumb(undefined)).toBeUndefined();
  });
});

describe('upscaleThumb', () => {
  it('rewrites the w-h token', () => {
    expect(upscaleThumb('https://lh3.googleusercontent.com/a=w60-h60-l90-rj')).toBe(
      'https://lh3.googleusercontent.com/a=w544-h544-l90-rj'
    );
  });

  it('rewrites the s-token with modifiers', () => {
    expect(upscaleThumb('https://i.ytimg.com/s48-c-k')).toBe('https://i.ytimg.com/s544-c-k');
  });

  it('rewrites a bare w-token', () => {
    expect(upscaleThumb('https://i.ytimg.com/vi/x/w120')).toBe('https://i.ytimg.com/vi/x/w544');
  });

  it('leaves already-correct urls untouched and handles missing input', () => {
    expect(upscaleThumb('https://i.ytimg.com/s544-c-k')).toBe('https://i.ytimg.com/s544-c-k');
    expect(upscaleThumb(undefined)).toBeUndefined();
    expect(upscaleThumb(null)).toBeUndefined();
  });
});

describe('paletteThumb', () => {
  it('downsizes to the palette variant', () => {
    expect(paletteThumb('https://lh3.googleusercontent.com/a=w544-h544-l90-rj')).toBe(
      'https://lh3.googleusercontent.com/a=w96-h96-l90-rj'
    );
    expect(paletteThumb('https://i.ytimg.com/s544-c-k')).toBe('https://i.ytimg.com/s96-c-k');
  });
});
