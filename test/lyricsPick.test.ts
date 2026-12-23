import { describe, expect, it } from 'vitest';
import { pickAutoLyrics, pickWordResult } from '../src/main/providers/lyricsUtil';
import type { LyricLine } from '../src/shared/types';

const wordTimed: LyricLine[] = [
  { time: 0, text: 'a', words: [{ text: 'a', start: 0, end: 100 }] }
];
const lineTimed: LyricLine[] = [{ time: 1, text: 'line' }];
const plain: LyricLine[] = [{ time: -1, text: 'plain' }];

describe('pickWordResult', () => {
  it('returns the first candidate with word timing in order', () => {
    const got = pickWordResult([
      { id: 'a', lines: null },
      { id: 'b', lines: lineTimed },
      { id: 'c', lines: wordTimed },
      { id: 'd', lines: wordTimed }
    ]);
    expect(got?.from).toBe('c');
    expect(got?.lines).toBe(wordTimed);
  });

  it('returns null when nothing carries words', () => {
    expect(pickWordResult([{ id: 'a', lines: lineTimed }, { id: 'b', lines: plain }])).toBeNull();
  });
});

describe('pickAutoLyrics', () => {
  it('prefers word timing over any line answer', () => {
    const got = pickAutoLyrics([{ id: 'w', lines: wordTimed }], [{ id: 'l', lines: lineTimed }]);
    expect(got.from).toBe('w');
  });

  it('prefers a timed line-tier answer over a finer source fallback', () => {
    const got = pickAutoLyrics([{ id: 'f', lines: lineTimed }], [{ id: 'l', lines: lineTimed }]);
    expect(got.from).toBe('l');
  });

  it('falls back to a finer timed answer when line-tier only has plain text', () => {
    const got = pickAutoLyrics([{ id: 'f', lines: lineTimed }], [{ id: 'l', lines: plain }]);
    expect(got.from).toBe('f');
  });

  it('uses plain text only when nothing is timed, in source order', () => {
    const got = pickAutoLyrics([{ id: 'f', lines: plain }], [{ id: 'l', lines: plain }]);
    expect(got.from).toBe('f');
  });

  it('returns empty when no source answered', () => {
    expect(pickAutoLyrics([{ id: 'a', lines: null }], [{ id: 'b', lines: [] }])).toEqual({
      lines: null,
      from: ''
    });
  });
});
