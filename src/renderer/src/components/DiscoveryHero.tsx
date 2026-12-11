import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useStore, type FeedItem } from '../store';
import { feedTrack } from '../../../shared/feed';
import { trackThumb } from '../../../shared/thumbs';
import { Artwork } from './Artwork';
import { Icon } from './Icons';
import { anchorFromEvent, openTrackMenu } from './ContextMenu';

function dayLabel(): string {
  return new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/**
 * Daily Discovery: one wide stage for the account's Discover Mix. The wash,
 * the edge blur and the copy all crossfade separately, so changing pick feels
 * like the room changing light rather than a slide being swapped.
 */
export function DiscoveryHero({ items, loading }: { items: FeedItem[]; loading?: boolean }) {
  const playFeedSong = useStore((s) => s.playFeedSong);
  const startRadio = useStore((s) => s.startRadio);
  const play = useStore((s) => s.play);
  const toggle = useStore((s) => s.toggle);
  const currentId = useStore((s) => s.queue[s.index]?.videoId);
  const playing = useStore((s) => s.playing);
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [timerKey, setTimerKey] = useState(0);

  useEffect(() => {
    if (index < items.length) return;
    setIndex(0);
  }, [index, items.length]);

  useEffect(() => {
    if (items.length < 2 || paused || reduced) return;
    const timer = window.setInterval(() => {
      setIndex((i) => (i + 1) % items.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [items.length, paused, reduced, timerKey]);

  if (!items.length) return null;
  const item = items[index] ?? items[0];
  const art = trackThumb({ videoId: item.id, thumb: item.thumb });
  const isCurrent = item.id === currentId;
  const goTo = (next: number) => {
    setIndex((next + items.length) % items.length);
    setTimerKey((k) => k + 1);
  };
  const onPlay = () => {
    if (isCurrent) toggle();
    else playFeedSong(item);
  };
  const swap = reduced ? 0 : 0.55;

  return (
    <section className="discovery-section" aria-labelledby="daily-discovery-title" aria-busy={loading}>
      <div className="rail-head discovery-head">
        <h2 id="daily-discovery-title" className="section-title section-rule">Daily Discovery</h2>
        <div className="discovery-head-actions">
          <span className="rail-meta">{dayLabel()}</span>
          <button
            type="button"
            className="ghost-btn discovery-playall"
            onClick={() => play(items.map(feedTrack), 0, 'Daily Discovery')}
          >
            <Icon name="play" size={13} />
            Play all
          </button>
        </div>
      </div>
      <div
        className={`discovery-hero ${loading ? 'is-loading' : ''}`}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={(e) => {
          const next = e.relatedTarget;
          if (!(next instanceof Node) || !e.currentTarget.contains(next)) setPaused(false);
        }}
      >
        <AnimatePresence initial={false}>
          <motion.div
            key={`wash-${item.id}`}
            className="discovery-wash"
            style={{ backgroundImage: `url(${art})` }}
            initial={{ opacity: 0, scale: 1.06 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.02 }}
            transition={{ duration: reduced ? 0 : 0.9, ease: [0.22, 1, 0.36, 1] }}
            aria-hidden="true"
          />
        </AnimatePresence>
        <div className="discovery-scrim" />
        <div className="discovery-progressive-blur" aria-hidden="true">
          <span className="discovery-blur discovery-blur-top-1" />
          <span className="discovery-blur discovery-blur-top-2" />
          <span className="discovery-blur discovery-blur-top-3" />
          <span className="discovery-blur discovery-blur-bottom-1" />
          <span className="discovery-blur discovery-blur-bottom-2" />
          <span className="discovery-blur discovery-blur-bottom-3" />
        </div>

        <AnimatePresence initial={false}>
          <motion.div
            key={item.id}
            className="discovery-slide"
            initial={{ opacity: 0, y: reduced ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : -8 }}
            transition={{ duration: swap, ease: [0.22, 1, 0.36, 1] }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openTrackMenu(feedTrack(item), anchorFromEvent(e));
            }}
          >
            <div className="discovery-body">
              <button
                type="button"
                className={`discovery-art ${isCurrent && playing ? 'is-playing' : ''}`}
                onClick={onPlay}
                aria-label={`Play ${item.title}`}
              >
                <Artwork displayWidth={240} className="discovery-img" src={art} eager />
                <span className="discovery-art-play" aria-hidden="true">
                  <Icon name={isCurrent && playing ? 'pause' : 'play'} size={22} />
                </span>
              </button>
              <div className="discovery-copy">
                <span className="discovery-kicker">
                  <span className="discovery-live-dot" />
                  Today's pick · {String(index + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}
                </span>
                <h3 className="discovery-title">{item.title}</h3>
                <p className="discovery-sub">{item.author || item.subtitle || 'YouTube Music'}</p>
                <div className="discovery-tags">
                  <span>{item.album || 'Song'}</span>
                  <span>Made for you</span>
                </div>
                <div className="discovery-cta">
                  <button type="button" className="btn-primary discovery-cta-play" onClick={onPlay}>
                    <Icon name={isCurrent && playing ? 'pause' : 'play'} size={14} />
                    {isCurrent && playing ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn discovery-cta-more"
                    onClick={() => startRadio(feedTrack(item))}
                  >
                    <Icon name="radio" size={14} />
                    Start radio
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>

        {items.length > 1 && (
          <>
            <button
              type="button"
              className="discovery-arrow discovery-arrow-start"
              onClick={() => goTo(index - 1)}
              aria-label="Previous daily pick"
            >
              <Icon name="prev" size={17} />
            </button>
            <button
              type="button"
              className="discovery-arrow discovery-arrow-end"
              onClick={() => goTo(index + 1)}
              aria-label="Next daily pick"
            >
              <Icon name="next" size={17} />
            </button>
            <div className="discovery-dots" aria-label="Daily picks">
              {items.map((pick, i) => (
                <button
                  key={`${pick.id}-${i}`}
                  type="button"
                  aria-pressed={i === index}
                  aria-label={`Show ${pick.title}`}
                  className={`discovery-dot ${i === index ? 'is-on' : ''}`}
                  onClick={() => goTo(i)}
                >
                  {i === index && !reduced && (
                    <span
                      key={`${timerKey}-${index}`}
                      className="discovery-dot-fill"
                      style={{ animationPlayState: paused ? 'paused' : 'running' }}
                    />
                  )}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
