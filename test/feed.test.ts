import { describe, expect, it } from 'vitest';
import { daySeed, dedupeSections, feedErrorMessage, pickKind, pickMoods, seededShuffle, textOf } from '../src/shared/feed';
import type { FeedSection } from '../src/shared/feed';

describe('textOf', () => {
  it('treats youtubei.js empty-text ("N/A") as missing', () => {
    expect(textOf('N/A')).toBe('');
    expect(textOf({ toString: () => 'N/A' })).toBe('');
  });

  it('reads asString / runs / nested title wrappers', () => {
    expect(textOf({ asString: 'Listen again' })).toBe('Listen again');
    expect(textOf({ runs: [{ text: 'Quick ' }, { text: 'picks' }] })).toBe('Quick picks');
    expect(textOf({ title: { toString: () => 'Mixed for you' } })).toBe('Mixed for you');
  });

  it('returns plain strings and rejects object garbage', () => {
    expect(textOf('Hello')).toBe('Hello');
    expect(textOf({})).toBe('');
    expect(textOf(null)).toBe('');
    expect(textOf(undefined)).toBe('');
  });
});

describe('pickKind', () => {
  it('item_type wins when present', () => {
    expect(pickKind({ item_type: 'SONG' })).toBe('song');
    expect(pickKind({ item_type: 'VIDEO' })).toBe('song');
    expect(pickKind({ item_type: 'ALBUM' })).toBe('album');
    expect(pickKind({ item_type: 'ARTIST' })).toBe('artist');
    expect(pickKind({ item_type: 'PLAYLIST' })).toBe('playlist');
  });

  it('falls back to the id prefix when item_type is missing', () => {
    expect(pickKind({ id: 'MPREb_abc' })).toBe('album');
    expect(pickKind({ id: 'UCabc' })).toBe('artist');
    expect(pickKind({ id: 'VLPLabc' })).toBe('playlist');
    expect(pickKind({ id: 'RDCLAKabc' })).toBe('playlist');
  });

  it('falls back to the node class', () => {
    expect(pickKind({ type: 'MusicResponsiveListItem' })).toBe('song');
    expect(pickKind({ type: 'MusicTwoRowItem' })).toBe('playlist');
    expect(pickKind({})).toBe('playlist');
  });
});

describe('dedupeSections', () => {
  it('merges same-titled shelves and drops duplicate items', () => {
    const sections: FeedSection[] = [
      {
        title: 'Villain Mode',
        items: [
          { id: 'a', kind: 'song', title: 'Track A', subtitle: '' },
          { id: 'b', kind: 'song', title: 'Track B', subtitle: '' }
        ]
      },
      {
        title: 'Villain Mode',
        items: [
          { id: 'b', kind: 'song', title: 'Track B', subtitle: '' },
          { id: 'c', kind: 'song', title: 'Track C', subtitle: '' }
        ]
      }
    ];
    const out = dedupeSections(sections);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('Villain Mode');
    expect(out[0].items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('drops headerless/empty sections and caps the shelf count', () => {
    const many: FeedSection[] = Array.from({ length: 20 }, (_, i) => ({
      title: `Shelf ${i}`,
      items: [{ id: `id-${i}`, kind: 'song', title: `T${i}`, subtitle: '' }]
    }));
    const out = dedupeSections(many, 12);
    expect(out).toHaveLength(12);
    expect(out[11].title).toBe('Shelf 11');
  });

  it('keeps sections distinct when titles differ', () => {
    const out = dedupeSections([
      { title: 'A', items: [{ id: '1', kind: 'song', title: 'x', subtitle: '' }] },
      { title: 'B', items: [{ id: '2', kind: 'song', title: 'y', subtitle: '' }] }
    ]);
    expect(out.map((s) => s.title)).toEqual(['A', 'B']);
  });
});
describe('seededShuffle / daySeed', () => {
  it('is stable for the same day and seed', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const seed = daySeed(new Date(2026, 4, 12));
    expect(seededShuffle(items, seed)).toEqual(seededShuffle(items, seed));
    expect(seededShuffle(items, seed).sort()).toEqual([...items].sort());
    expect(daySeed(new Date(2026, 4, 12))).toBe(seed);
    expect(daySeed(new Date(2026, 4, 13))).not.toBe(seed);
  });

  it('usually changes the order across seeds', () => {
    const items = Array.from({ length: 12 }, (_, i) => `i${i}`);
    expect(seededShuffle(items, 1)).not.toEqual(seededShuffle(items, 2));
  });
});

describe('pickMoods', () => {
  const item = (title: string) => ({ title, browseId: `b-${title}`, params: `p-${title}` });

  it('puts the broad moods first, in a human order', () => {
    const all = ['Gaming', 'Workout', 'Chill', 'Romance', 'Party', 'Sleep'].map(item);
    expect(pickMoods(all, 12).map((m) => m.title)).toEqual(['Chill', 'Romance', 'Party', 'Workout', 'Sleep', 'Gaming']);
  });

  it('fills the remaining slots with the account order and caps the row', () => {
    const all = [item('Chill'), item('Romance'), item('Party'), ...Array.from({ length: 10 }, (_, i) => item(`Known ${i}`))];
    const out = pickMoods(all, 6);
    expect(out).toHaveLength(6);
    expect(out.map((m) => m.title)).toEqual(['Chill', 'Romance', 'Party', 'Known 0', 'Known 1', 'Known 2']);
    expect(pickMoods(all, 2).map((m) => m.title)).toEqual(['Chill', 'Romance']);
  });
});

describe('feedErrorMessage', () => {
  it('strips Electron IPC wrappers and explains a network failure', () => {
    const err = new Error(
      "Error invoking remote method 'wavy:homefeed': Error: net::ERR_INTERNET_DISCONNECTED"
    );
    expect(feedErrorMessage(err)).toBe(
      "Couldn't reach YouTube. Check your internet connection and try again."
    );
  });

  it('names a timeout as a timeout', () => {
    expect(feedErrorMessage(new Error('feed timeout'))).toMatch(/timed out/);
  });

  it('keeps an actionable server reason and drops generic noise', () => {
    expect(feedErrorMessage(new Error('HTTP 500'))).toBe('The home feed failed to load: HTTP 500');
    expect(feedErrorMessage(null)).toMatch(/failed to load/);
  });
});
