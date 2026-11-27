import { describe, expect, it } from 'vitest';
import { artistOverlap, matchKey } from '../src/main/providers/lyricsUtil';
import { MIN_CONFIDENCE, scoreCandidate } from '../src/main/providers/streamSources';

describe('matchKey', () => {
  it('strips parenthesised noise and casing', () => {
    expect(matchKey('Song Name (Official Video)')).toBe('song name');
    expect(matchKey('Song  Name [HD]')).toBe('song name');
  });

  it('drops featured-artist tails', () => {
    expect(matchKey('Song feat. Someone')).toBe('song');
    expect(matchKey('Song (feat. Someone)')).toBe('song');
  });
});

describe('artistOverlap', () => {
  it('full overlap → 1', () => {
    expect(artistOverlap('Daft Punk', 'Daft Punk')).toBe(1);
    expect(artistOverlap('Daft Punk, Pharrell', 'Daft Punk & Pharrell')).toBe(1);
  });

  it('partial overlap is fractional', () => {
    const v = artistOverlap('Daft Punk, Pharrell', 'Pharrell Williams');
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
  });

  it('missing data is neutral (null), not a penalty', () => {
    expect(artistOverlap('', 'Daft Punk')).toBeNull();
    expect(artistOverlap('Daft Punk', '')).toBeNull();
  });
});

describe('scoreCandidate', () => {
  const want = { title: 'One More Time', author: 'Daft Punk', duration: 320 };

  it('ISRC match short-circuits to confidence 1', () => {
    const r = scoreCandidate(
      { title: 'something else entirely', artists: 'nobody', duration: 10, isrc: 'GBDUW0000059' },
      { ...want, isrc: 'gbduw0000059' }
    );
    expect(r?.confidence).toBe(1);
  });

  it('rejects recordings with a duration gap beyond the cap', () => {
    expect(scoreCandidate({ title: 'One More Time', artists: 'Daft Punk', duration: 400 }, want)).toBeNull();
  });

  it('accepts the correct recording confidently', () => {
    const r = scoreCandidate({ title: 'One More Time', artists: 'Daft Punk', duration: 321 }, want);
    expect(r).not.toBeNull();
    expect(r!.confidence).toBeGreaterThanOrEqual(MIN_CONFIDENCE);
  });

  it('rejects a different song with a similar duration', () => {
    const r = scoreCandidate({ title: 'Aerodynamic', artists: 'Daft Punk', duration: 322 }, want);
    expect(r).not.toBeNull();
    expect(r!.confidence).toBeLessThan(MIN_CONFIDENCE);
  });

  it('rejects a cover by the wrong artist', () => {
    const r = scoreCandidate({ title: 'One More Time', artists: 'Some Cover Band', duration: 320 }, want);
    expect(r).not.toBeNull();
    expect(r!.confidence).toBeLessThan(MIN_CONFIDENCE);
  });

  it('renormalises weights when duration is unknown', () => {
    const r = scoreCandidate({ title: 'One More Time', artists: 'Daft Punk' }, { ...want, duration: undefined });
    expect(r).not.toBeNull();
    expect(r!.confidence).toBeGreaterThanOrEqual(MIN_CONFIDENCE);
  });
});
