import type { ReactNode } from 'react';
import { trackThumb } from '../../../../shared/thumbs';
import type { FeedSection } from '../../store';
import { useStore } from '../../store';
import { Artwork } from '../Artwork';
import { ShelfScroller } from '../ShelfScroller';
import { useFeedItemActions } from '../FeedShelf';

/** The equaliser BitChord paints over a card that is currently playing. */
export function PlayingBars({ playing }: { playing: boolean }) {
  return (
    <span className={`hf-bars ${playing ? '' : 'is-paused'}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

/** Whether [id] is the track the player is on, and whether it is still running. */
export function useNowPlaying(id?: string, author?: string) {
  const current = useStore((s) => s.queue[s.index]);
  const playing = useStore((s) => s.playing);
  const isCurrent = !!id && !!current && (current.videoId === id || (!!author && current.title === id && current.author === author));
  return { isCurrent, playing: isCurrent && playing };
}

/**
 * A shelf's heading: the title (20/700), an optional second line, and either
 * a See-all link or a single trailing action. Shared by every block on Home.
 */
export function SectionHead({
  title,
  subtitle,
  action,
  onAction
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  onAction?: () => void;
}) {
  return (
    <div className="hf-head">
      <div className="hf-head-copy">
        <h2 className="hf-head-title">{title}</h2>
        {subtitle ? <p className="hf-head-sub">{subtitle}</p> : null}
      </div>
      {action ?? (onAction ? <button className="hf-head-action" onClick={onAction}>Show all</button> : null)}
    </div>
  );
}

/** A 150px shelf card: square sleeve, title, subtitle — BitChord's ShelfCard. */
export function ShelfCard({ item }: { item: FeedSection['items'][number] }) {
  const actions = useFeedItemActions(item);
  const { isCurrent, playing } = useNowPlaying(item.id);
  return (
    <button className="hf-card" title={item.title} {...actions}>
      <span className="hf-card-art">
        <Artwork
          src={trackThumb({ videoId: item.kind === 'song' ? item.id : '', thumb: item.thumb })}
          displayWidth={150}
        />
        {isCurrent ? <PlayingBars playing={playing} /> : null}
      </span>
      <span className="hf-card-title">{item.title}</span>
      <span className="hf-card-sub">{item.subtitle}</span>
    </button>
  );
}

/** One card row of the feed, as BitChord lays a shelf out. */
export function ShelfBlock({ section }: { section: FeedSection }) {
  return (
    <section className="hf-block">
      <SectionHead title={section.title} />
      <ShelfScroller rowClassName="hf-row">
        {section.items.slice(0, 20).map((item, i) => (
          <ShelfCard key={`${item.id}-${i}`} item={item} />
        ))}
      </ShelfScroller>
    </section>
  );
}

/** A shelf that has not arrived yet, at the exact size the real one takes. */
export function ShelfSkeleton({ heading = true }: { heading?: boolean }) {
  return (
    <section className="hf-block" aria-busy="true">
      {heading ? <div className="hf-skel hf-skel-head" /> : null}
      <div className="shelf-viewport hf-row" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div className="hf-skel-card" key={i}>
            <div className="hf-skel hf-skel-art" />
            <div className="hf-skel hf-skel-title" />
            <div className="hf-skel hf-skel-sub" />
          </div>
        ))}
      </div>
    </section>
  );
}
