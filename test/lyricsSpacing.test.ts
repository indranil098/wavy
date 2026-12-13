import { describe, expect, it } from 'vitest';
import { ensureWordSpacing, parseTtml } from '../src/main/providers/lyricsUtil';
import type { LyricLine } from '../src/shared/types';

function line(tokens: Array<[string, number, number]>, text: string): LyricLine {
  return {
    time: tokens[0]?.[1] ?? 0,
    text,
    words: tokens.map(([t, start, end]) => ({ text: t, start, end }))
  };
}

describe('ensureWordSpacing', () => {
  it('spaces bare word tokens at every boundary', () => {
    const [out] = ensureWordSpacing([
      line(
        [
          ['power', 0, 300],
          ['load', 300, 600],
          ['rising', 600, 900]
        ],
        'powerloadrising'
      )
    ]);
    expect(out.text).toBe('power load rising');
  });

  it('does not shred syllable tokens into fake words', () => {
    // Apple-style syllable spans: back-to-back fragments of single words,
    // with a breath gap only where a real word ends.
    const [out] = ensureWordSpacing([
      line(
        [
          ["I'm", 0, 200],
          ['a', 260, 340],
          ['pow', 400, 520],
          ['er', 520, 640],
          ['load', 760, 1000]
        ],
        "I'mapowerload"
      )
    ]);
    expect(out.text).not.toContain('pow er');
    expect(out.text).toContain('power');
  });

  it('keeps hyphenated continuations glued', () => {
    const [out] = ensureWordSpacing([
      line(
        [
          ['well-', 0, 200],
          ['known', 200, 450],
          ['star', 450, 700]
        ],
        'well-knownstar'
      )
    ]);
    expect(out.text).toContain('well-known');
  });

  it('leaves already-spaced and CJK lines untouched', () => {
    const spaced = line(
      [
        ['hello ', 0, 300],
        ['world', 300, 600]
      ],
      'hello world'
    );
    expect(ensureWordSpacing([spaced])[0]).toBe(spaced);
    const cjk = line(
      [
        ['你好', 0, 300],
        ['世界', 300, 600]
      ],
      '你好世界'
    );
    expect(ensureWordSpacing([cjk])[0]).toBe(cjk);
  });
});

describe('parseTtml word separators', () => {
  it('keeps the whitespace between spans so words do not fuse', () => {
    const ttml =
      '<tt><body><div><p begin="1.000" end="3.000">' +
      '<span begin="1.000" end="1.500">Hello</span> <span begin="1.500" end="2.000">there</span>' +
      '</p></div></body></tt>';
    const [line] = parseTtml(ttml);
    expect(line.text).toBe('Hello there');
    expect(line.words?.map((w) => w.text)).toEqual(['Hello ', 'there']);
  });
});
