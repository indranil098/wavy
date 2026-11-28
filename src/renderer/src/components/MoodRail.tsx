import { useState } from 'react';
import { useStore } from '../store';
import type { MoodItem } from '../../../shared/feed';
import { Icon } from './Icons';
import { ShelfScroller } from './ShelfScroller';

export function MoodRail() {
  const auth = useStore((s) => s.auth);
  const moods = useStore((s) => s.moods);
  const openCollection = useStore((s) => s.openCollection);
  const [pending, setPending] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // The Explore page is account-scoped; signed-out home has no mood row.
  if (!auth.authed || !moods.length) return null;

  const open = async (mood: MoodItem) => {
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

  return (
    <section className="mood-section" aria-labelledby="moods-title">
      <div className="rail-head">
        <h2 id="moods-title" className="section-title section-rule">Moods</h2>
        <span className="rail-meta">What do you feel like?</span>
      </div>
      <ShelfScroller rowClassName="mood-row">
        {moods.map((mood) => (
          <button
            key={mood.title}
            type="button"
            className={`mood-card ${pending === mood.title ? 'is-loading' : ''}`}
            onClick={() => void open(mood)}
            disabled={pending !== null}
            title={`Open ${mood.title}`}
          >
            <span className="mood-orb" aria-hidden="true" />
            <span className="mood-kicker">Mood</span>
            <span className="mood-name">{mood.title}</span>
            <span className="mood-arrow" aria-hidden="true">
              <Icon name={pending === mood.title ? 'wave' : 'arrowRight'} size={15} />
            </span>
          </button>
        ))}
      </ShelfScroller>
      {note && (
        <p className="mood-note" role="alert">
          {note}
        </p>
      )}
    </section>
  );
}
