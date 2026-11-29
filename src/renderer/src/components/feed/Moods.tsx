import { useState } from 'react';
import { useStore } from '../../store';
import type { MoodItem } from '../../../../shared/feed';
import { MoodArt, moodStyle } from './art';
import { SectionHead } from './Shelf';
import { ShelfScroller } from '../ShelfScroller';
import { Icon } from '../Icons';
import logoMark from '../../assets/logo.png';

/**
 * A mood is a playlist on YouTube Music, discovered by browse id + params —
 * opening one costs a round trip, so it reports progress and failure rather
 * than silently doing nothing.
 */
export function useMoodOpener() {
  const openCollection = useStore((s) => s.openCollection);
  const [pending, setPending] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const openMood = async (mood: MoodItem) => {
    if (pending) return;
    setNote('');
    setPending(mood.title);
    try {
      const item = await window.wavy.moodPlaylist(mood.browseId, mood.params);
      if (!item) {
        setNote(`No playlist found for ${mood.title} yet.`);
        return;
      }
      openCollection(item);
    } catch {
      setNote(`Couldn't open ${mood.title}. Try another mood.`);
    } finally {
      setPending(null);
    }
  };

  return { openMood, pending, note, setNote };
}

/** One square mood card: flat colour, pale emblem, name underneath. */
export function MoodTile({ mood, busy, onClick }: { mood: MoodItem; busy?: boolean; onClick: () => void }) {
  const style = moodStyle(mood.title);
  return (
    <button className="hf-mood" onClick={onClick} disabled={busy} title={mood.title}>
      <span className="hf-mood-art" style={{ background: style.background }}>
        <MoodArt style={style} />
        <img className="hf-mood-logo" src={logoMark} alt="" />
      </span>
      <span className="hf-mood-name">{mood.title}</span>
    </button>
  );
}

/** "Find your mood": the row of mood cards, with a Show all page behind it. */
export function MoodShelf({
  onShowAll,
  openMood,
  pending
}: {
  onShowAll: () => void;
  openMood: (mood: MoodItem) => void;
  pending: string | null;
}) {
  const moods = useStore((s) => s.moods);
  const auth = useStore((s) => s.auth);

  if (!auth.authed || !moods.length) return null;

  return (
    <section className="hf-block">
      <SectionHead title="Find your mood" onAction={onShowAll} />
      <ShelfScroller rowClassName="hf-row">
        {moods.map((mood) => (
          <MoodTile key={mood.browseId} mood={mood} busy={pending === mood.title} onClick={() => void openMood(mood)} />
        ))}
      </ShelfScroller>
    </section>
  );
}

/** The Show all page: every mood the account's Explore page offers, in a grid. */
export function MoodGridPage({
  onBack,
  openMood,
  pending
}: {
  onBack: () => void;
  openMood: (mood: MoodItem) => void;
  pending: string | null;
}) {
  const moods = useStore((s) => s.moods);
  return (
    <div className="hf-block">
      <div className="hf-subpage-head">
        <button className="hf-back" onClick={onBack}>
          <Icon name="chevronLeft" size={16} />
          Back
        </button>
        <h2 className="hf-head-title">Find your mood</h2>
      </div>
      <div className="hf-mood-grid">
        {moods.map((mood) => (
          <MoodTile key={mood.browseId} mood={mood} busy={pending === mood.title} onClick={() => void openMood(mood)} />
        ))}
      </div>
    </div>
  );
}
