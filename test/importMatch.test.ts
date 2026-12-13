import { describe, expect, it } from 'vitest';
import { bestImportMatch, scoreImportCandidate } from '../src/shared/importMatch';

const spotifyVogue = {
  title: 'VOGUE (feat. Tame Impala & FKA Twigs)',
  artist: 'Don Toliver, Tame Impala, FKA twigs',
  duration: 188
};

describe('scoreImportCandidate', () => {
  it('accepts the same song with the feat. credits kept by Spotify', () => {
    const candidate = { videoId: 'yt1', title: 'VOGUE (feat. Tame Impala & FKA Twigs)', artist: 'Don Toliver', duration: 188 };
    expect(scoreImportCandidate(candidate, spotifyVogue)).not.toBeNull();
  });

  it('accepts a cross-service runtime drift when the credit agrees', () => {
    const candidate = { videoId: 'yt2', title: 'Housewife', artist: 'Tate McRae', duration: 214 };
    expect(
      scoreImportCandidate(candidate, { title: 'Housewife', artist: 'Tate McRae', duration: 209 })
    ).not.toBeNull();
  });

  it('refuses a different take, even under the right name', () => {
    const candidate = { videoId: 'yt3', title: 'Housewife (Live)', artist: 'Tate McRae', duration: 209 };
    expect(scoreImportCandidate(candidate, { title: 'Housewife', artist: 'Tate McRae', duration: 209 })).toBeNull();
  });

  it('refuses a same-titled song by somebody else', () => {
    const candidate = { videoId: 'yt4', title: 'Housewife', artist: 'A Cover Band', duration: 209 };
    expect(scoreImportCandidate(candidate, { title: 'Housewife', artist: 'Tate McRae', duration: 209 })).toBeNull();
  });

  it('refuses a remix standing in for the album cut', () => {
    const candidate = { videoId: 'yt5', title: 'VOGUE (Remix)', artist: 'Don Toliver', duration: 188 };
    expect(scoreImportCandidate(candidate, spotifyVogue)).toBeNull();
  });
});

describe('bestImportMatch', () => {
  it('picks the confident recording out of a search page', () => {
    const rows = [
      { videoId: 'wrong', title: 'VOGUE', artist: 'Someone Else', duration: 188 },
      { videoId: 'live', title: 'VOGUE (Live)', artist: 'Don Toliver', duration: 190 },
      { videoId: 'right', title: 'VOGUE (feat. Tame Impala & FKA Twigs)', artist: 'Don Toliver', duration: 188 }
    ];
    expect(bestImportMatch(rows, spotifyVogue)?.videoId).toBe('right');
  });

  it('returns null when nothing on the page is the song', () => {
    const rows = [{ videoId: 'x', title: 'Completely Different', artist: 'Nope', duration: 100 }];
    expect(bestImportMatch(rows, spotifyVogue)).toBeNull();
  });
});
