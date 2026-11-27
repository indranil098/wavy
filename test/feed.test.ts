import { describe, expect, it } from 'vitest';
import { dedupeSections, pickKind, textOf } from '../src/shared/feed';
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
