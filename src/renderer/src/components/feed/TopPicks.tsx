import { useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore, type FeedItem, type FeedSection } from '../../store';
import type { MoodItem } from '../../../../shared/feed';
import { trackThumb } from '../../../../shared/thumbs';
import { ArtistCollageArt, DiscoveryStationArt, MoodArt, PersonalStationArt, moodStyle } from './art';
import { SectionHead } from './Shelf';
import { ShelfScroller } from '../ShelfScroller';
import { Artwork } from '../Artwork';
import logoMark from '../../assets/logo.png';

/** One of the wide cards at the top of Home, as BitChord builds them. */
type Pick = {
  key: 'station' | 'discover' | 'release' | 'artist' | 'mood';
  eyebrow: string;
  /** branded cards carry their own tint, photo cards sit on white */
  eyebrowColor: string;
  title: string;
  subtitle: string;
  art: ReactNode;
  logo?: boolean;
};

function findMix(sections: FeedSection[]): FeedItem | null {
  for (const section of sections) {
    const hit = section.items.find((i) => i.kind === 'playlist' && /discover mix/i.test(i.title));
    if (hit) return hit;
  }
  return null;
}

/** The first item of one of [kinds], preferring the rows that name [match]. */
function firstWhere(sections: FeedSection[], kinds: FeedItem['kind'][], match?: RegExp): FeedItem | null {
  const items = sections.flatMap((s) => s.items);
  const named = match
    ? sections.filter((s) => match.test(s.title)).flatMap((s) => s.items).find((i) => kinds.includes(i.kind))
    : undefined;
  return named ?? items.find((i) => kinds.includes(i.kind) && (!match || match.test(i.title))) ?? null;
}

/**
 * "Top Picks for You": the one row on Home whose cards are composed rather
 * than scraped — a personal station, the Discover Mix, a new release, an
 * artist to follow and a mood. Each kind is drawn the way BitChord draws it:
 * the stations are vector art, a release is its sleeve over its own blurred
 * edge, an artist is a collage, a mood is a flat card.
 */
export function TopPicksShelf({ onOpenMood }: { onOpenMood: (mood: MoodItem) => void }) {
  const sections = useStore((s) => s.homeFeed);
  const recents = useStore((s) => s.recents);
  const moods = useStore((s) => s.moods);
  const auth = useStore((s) => s.auth);
  const daily = useStore((s) => s.dailyDiscovery);
  const startRadio = useStore((s) => s.startRadio);
  const openCollection = useStore((s) => s.openCollection);
  const name = auth.account?.name?.split(' ')[0];

  const picks = useMemo<Pick[]>(() => {
    const out: Pick[] = [];
    const seed = recents[0];
    if (seed) {
      out.push({
        key: 'station',
        eyebrow: 'Made for you',
        eyebrowColor: 'rgba(255,255,255,0.86)',
        title: name ? `${name}'s Station` : 'Your Station',
        subtitle: 'Songs you keep coming back to',
        art: <PersonalStationArt />,
        logo: true
      });
    }
    const mix = findMix(sections);
    if (mix || daily.length) {
      out.push({
        key: 'discover',
        eyebrow: 'Made for you',
        eyebrowColor: 'rgba(255,255,255,0.86)',
        title: mix?.title ?? 'Discover Mix',
        subtitle: 'A mix that learns as you listen',
        art: <DiscoveryStationArt />,
        logo: true
      });
    }
    const release = firstWhere(sections, ['album'], /new|release|latest/i);
    if (release) {
      const cover = trackThumb({ videoId: '', thumb: release.thumb });
      out.push({
        key: 'release',
        eyebrow: `New from ${release.author || release.subtitle || 'an artist you follow'}`,
        eyebrowColor: 'rgba(255,255,255,0.62)',
        title: release.title,
        subtitle: release.subtitle,
        art: (
          <div className="hf-release" style={{ '--cover': `url("${cover}")` } as CSSProperties}>
            <Artwork src={cover} displayWidth={300} className="hf-release-sleeve" />
          </div>
        )
      });
    }
    const artist = firstWhere(sections, ['artist']);
    if (artist) {
      const others = sections
        .flatMap((s) => s.items)
        .filter((i) => i.kind === 'artist' && i.id !== artist.id)
        .slice(0, 2)
        .map((i) => trackThumb({ videoId: '', thumb: i.thumb }));
      out.push({
        key: 'artist',
        eyebrow: 'Featuring',
        eyebrowColor: 'rgba(255,255,255,0.62)',
        title: artist.title,
        subtitle: 'Artist',
        art: (
          <ArtistCollageArt
            name={artist.title}
            images={[trackThumb({ videoId: '', thumb: artist.thumb }), ...others].filter(Boolean)}
          />
        )
      });
    }
    const mood = moods[0];
    if (auth.authed && mood) {
      const style = moodStyle(mood.title);
      out.push({
        key: 'mood',
        eyebrow: 'Mood',
        eyebrowColor: style.eyebrow,
        title: mood.title,
        subtitle: 'Playlist',
        art: (
          <div style={{ position: 'absolute', inset: 0, background: style.background }}>
            <MoodArt style={style} />
          </div>
        ),
        logo: true
      });
    }
    return out;
  }, [sections, recents, moods, auth.authed, daily, name]);

  if (!picks.length) return null;

  const open = (pick: Pick) => {
    if (pick.key === 'station') {
      if (recents[0]) startRadio(recents[0]);
      return;
    }
    if (pick.key === 'discover') {
      const mix = findMix(sections);
      if (mix) openCollection(mix);
      else if (daily.length) useStore.getState().playFeedSong(daily[0]);
      return;
    }
    if (pick.key === 'release') {
      const release = firstWhere(sections, ['album'], /new|release|latest/i);
      if (release) openCollection(release);
      return;
    }
    if (pick.key === 'artist') {
      const artist = firstWhere(sections, ['artist']);
      if (artist) openCollection(artist);
      return;
    }
    if (moods[0]) onOpenMood(moods[0]);
  };

  return (
    <section className="hf-block">
      <SectionHead title="Top Picks for You" />
      <ShelfScroller rowClassName="hf-row">
        {picks.map((pick) => (
          <button key={pick.key} className="hf-pick" onClick={() => open(pick)} title={pick.title}>
            <span className="hf-pick-art">{pick.art}</span>
            <span className="hf-pick-scrim" aria-hidden="true" />
            {pick.logo ? <img className="hf-pick-logo" src={logoMark} alt="" /> : null}
            <span className="hf-pick-cap">
              <span className="hf-pick-eyebrow" style={{ color: pick.eyebrowColor }}>{pick.eyebrow}</span>
              <span className="hf-pick-title">{pick.title}</span>
              <span className="hf-pick-sub">{pick.subtitle}</span>
            </span>
          </button>
        ))}
      </ShelfScroller>
    </section>
  );
}
