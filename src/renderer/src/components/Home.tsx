import { useStore, type FeedSection } from '../store';
import { Icon } from './Icons';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Late night waves.';
  if (h < 12) return 'Good morning.';
  if (h < 18) return 'Good afternoon.';
  return 'Good evening.';
}

function FeedCard({ item }: { item: FeedSection['items'][number] }) {
  const playFeedSong = useStore((s) => s.playFeedSong);
  const openPlaylist = useStore((s) => s.openPlaylist);

  const onClick = () => {
    if (item.kind === 'song') playFeedSong(item);
    else void openPlaylist(item.id, item.title);
  };

  return (
    <button className="feed-card" onClick={onClick} title={item.title}>
      <div className="feed-art">
        <img
          className="feed-thumb"
          src={item.thumb ?? 'data:image/gif;base64,R0lGODlhAQABAAAAACw='}
          alt=""
          draggable={false}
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

function Shelf({ section }: { section: FeedSection }) {
  return (
    <section className="feed-section">
      <h2 className="section-title">{section.title}</h2>
      <div className="feed-row">
        {section.items.slice(0, 16).map((item, i) => (
          <FeedCard key={`${item.id}-${i}`} item={item} />
        ))}
      </div>
    </section>
  );
}

export function Home() {
  const homeFeed = useStore((s) => s.homeFeed);
  const homeState = useStore((s) => s.homeState);
  const recents = useStore((s) => s.recents);
  const auth = useStore((s) => s.auth);
  const setView = useStore((s) => s.setView);
  const goToSearch = () => setView('search');

  return (
    <div className="page">
      <h1 className="hero-title">{greeting()}</h1>
      <p className="hero-sub">
        {auth.authed ? `Signed in${auth.account?.name ? ` as ${auth.account.name}` : ''}` : 'What are you listening to?'}
      </p>

      {!auth.authed && recents.length > 0 && (
        <section className="feed-section">
          <h2 className="section-title">Recently played</h2>
          <div className="feed-row">
            {recents.slice(0, 8).map((t) => (
              <FeedCard
                key={t.videoId}
                item={{ id: t.videoId, kind: 'song', title: t.title, subtitle: t.author, thumb: t.thumb }}
              />
            ))}
          </div>
        </section>
      )}

      {homeState === 'loading' && <div className="hint">Loading your feed…</div>}

      {homeFeed.map((section) => (
        <Shelf key={section.title} section={section} />
      ))}

      {homeState === 'ready' && homeFeed.length === 0 && recents.length === 0 && (
        <div className="home-hints">
          <div className="hint-card">
            <span className="hint-kbd">▸</span>
            <p>Your YouTube Music feed lands here — quick picks, listen again and your mixes.</p>
            <button className="ghost-btn" onClick={goToSearch}>
              Search something
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
