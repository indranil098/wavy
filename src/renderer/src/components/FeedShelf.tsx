import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { prefetchCollection, useStore, type FeedItem, type FeedSection } from '../store';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { ShelfScroller } from './ShelfScroller';
import { feedTrack } from '../../../shared/feed';
import { anchorFromEvent, openCollectionMenu, openTrackMenu } from './ContextMenu';

/** Fires once when the element scrolls into view — shelves reveal on scroll. */
export function useInViewOnce<T extends HTMLElement>(rootMargin = '220px') {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, rootMargin]);
  return { ref, shown };
}

/**
 * What a feed card does when it is clicked, hovered and right-clicked: songs
 * start playing, everything else opens its page, and the menu is the same
 * track/collection menu the rest of the app uses. Shared so Home's cards and
 * the album/artist shelves behave identically.
 */
export function useFeedItemActions(item: FeedItem) {
  const playFeedSong = useStore((s) => s.playFeedSong);
  const openCollection = useStore((s) => s.openCollection);
  return {
    onClick: () => {
      if (item.kind === 'song') playFeedSong(item);
      else openCollection(item);
    },
    onPointerEnter: () => {
      if (item.kind !== 'song') prefetchCollection(item.id);
    },
    onFocus: () => {
      if (item.kind !== 'song') prefetchCollection(item.id);
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.kind === 'song') {
        openTrackMenu(feedTrack(item), anchorFromEvent(e));
      } else {
        prefetchCollection(item.id);
        openCollectionMenu(
          {
            id: item.id,
            kind: item.kind,
            title: item.title,
            subtitle: item.subtitle,
            thumb: item.thumb,
            artistId: item.artistId,
            artistName: item.author
          },
          anchorFromEvent(e)
        );
      }
    }
  };
}

/**
 * One feed card: songs start a station, everything else opens its page.
 * Shared by Home and the album/artist shelves so a card behaves the same
 * wherever it appears.
 */
export function FeedCard({ item, index = -1 }: { item: FeedItem; index?: number }) {
  const actions = useFeedItemActions(item);

  return (
    <button
      className={`feed-card ${item.shape === 'circle' || item.kind === 'artist' ? 'is-circle' : ''}`}
      title={item.title}
      {...actions}
      style={{ '--i': index } as React.CSSProperties}
    >
      <div className="feed-art">
        <Artwork
          displayWidth={224} className="feed-thumb"
          src={trackThumb({ videoId: item.kind === 'song' ? item.id : '', thumb: item.thumb })}
        />
        <span className="feed-play" aria-hidden="true">
          <Icon name="play" size={20} />
        </span>
      </div>
      <span className="feed-title">{item.title}</span>
      <span className="feed-sub">{item.subtitle}</span>
    </button>
  );
}

export function Shelf({ section }: { section: FeedSection }) {
  // progressive reveal: the shelf waits (as a quiet plate) until it scrolls in
  const { ref: inViewRef, shown } = useInViewOnce<HTMLDivElement>();
  return (
    <section className="feed-section">
      <h2 className="section-title section-rule">{section.title}</h2>
      <ShelfScroller rowClassName={`shelf ${shown ? 'in' : ''}`}>
        <div ref={inViewRef} className="shelf-anchor" aria-hidden="true" />
        {section.items.slice(0, 20).map((item, i) => (
          <FeedCard key={`${item.id}-${i}`} item={item} index={shown ? i : -1} />
        ))}
      </ShelfScroller>
    </section>
  );
}
