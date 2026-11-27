import { describe, expect, it } from 'vitest';
import {
  artistSet,
  extendStation,
  isSameRecording,
  normalisedTitle,
  PER_ARTIST_LIMIT
} from '../src/shared/queueBuilder';
import type { Candidate, StationTrack } from '../src/shared/queueBuilder';

const track = (videoId: string, title: string, author: string): StationTrack => ({
  videoId,
  title,
  author
});

describe('normalisedTitle', () => {
  it('strips official-video noise and casing', () => {
    expect(normalisedTitle('One More Time (Official Video)')).toBe('one more time');
    expect(normalisedTitle('Kesariya (From "Brahmastra") | Official Video')).toBe('kesariya');
    expect(normalisedTitle('Song [HD 4K]')).toBe('song');
  });

  it('keeps remix and cover markers (they are different recordings)', () => {
    expect(normalisedTitle('Song (Benno Blome Remix)')).toBe('song benno blome remix');
  });
});

describe('artistSet', () => {
  it('splits credits regardless of billing order', () => {
    const left = artistSet('Daft Punk, Pharrell');
    const right = artistSet('Pharrell & Daft Punk');
    expect([...left].some((n) => right.has(n))).toBe(true);
  });

  it('strips the -topic suffix', () => {
    expect(artistSet('Daft Punk - Topic')).toContain('daft punk');
  });
});

describe('isSameRecording', () => {
  it('matches the audio and video cuts across different ids', () => {
    expect(isSameRecording(track('a1', 'Song (Official Video)', 'Artist'), track('b2', 'Song', 'Artist'))).toBe(true);
  });

  it('does not match different songs by the same artist', () => {
    expect(isSameRecording(track('a1', 'Song One', 'Artist'), track('b2', 'Song Two', 'Artist'))).toBe(false);
  });
});

describe('extendStation', () => {
  const seed = track('seed', 'Seed Song', 'Seed Artist');

  it('appends up to the limit, skipping queued recordings', () => {
    const candidates: Candidate[] = [
      { track: track('c1', 'New Song A', 'Artist A'), isVideo: false },
      { track: track('c2', 'New Song B', 'Artist B'), isVideo: false },
      { track: track('seed', 'Seed Song (Video)', 'Seed Artist'), isVideo: true }
    ];
    const out = extendStation([seed], candidates, 10);
    expect(out.map((t) => t.videoId)).toEqual(['c1', 'c2']);
  });

  it('caps per-artist batches (2) and gives the seed artist more room (4)', () => {
    const candidates: Candidate[] = Array.from({ length: 5 }, (_, i) => ({
      track: track(`x${i}`, `Song ${i}`, 'One Artist'),
      isVideo: false
    }));
    const out = extendStation([seed], candidates, 10);
    expect(out).toHaveLength(PER_ARTIST_LIMIT);

    const seedCandidates: Candidate[] = Array.from({ length: 6 }, (_, i) => ({
      track: track(`s${i}`, `Seed Song ${i}`, 'Seed Artist'),
      isVideo: false
    }));
    expect(extendStation([seed], seedCandidates, 10)).toHaveLength(4);
  });

  it('prefers catalogue cuts over music videos, video only as stand-in', () => {
    const candidates: Candidate[] = [
      { track: track('v1', 'Song X (Official Video)', 'Artist X'), isVideo: true },
      { track: track('a1', 'Song A', 'Artist A'), isVideo: false }
    ];
    const out = extendStation([seed], candidates, 10, false);
    expect(out[0].videoId).toBe('a1');
    // audio-only: when only video cuts remain, the station still extends…
    const onlyVideos = extendStation([seed], [candidates[0]], 10, false);
    expect(onlyVideos[0].videoId).toBe('v1');
  });
});
