import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

export function Settings() {
  const providers = useStore((s) => s.providers);
  const provider = useStore((s) => s.lyricsProvider);
  const setProvider = useStore((s) => s.setLyricsProvider);
  const streamSource = useStore((s) => s.streamSource);
  const setStreamSource = useStore((s) => s.setStreamSource);
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const [busy, setBusy] = useState(false);
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);

  useEffect(() => {
    if (providers.length) return;
    void window.wavy.providers().then((list) => useStore.setState({ providers: list }));
  }, [providers.length]);

  return (
    <div className="page">
      <h1 className="hero-title">Settings</h1>
      <p className="hero-sub">Tuned to your machine, stored on your machine.</p>

      <section className="settings-section">
        <h2 className="section-title">Account</h2>
        <div className="settings-row">
          <div className="settings-label">
            <span>{auth.authed ? auth.account?.name ?? 'YouTube Music' : 'Not connected'}</span>
            <small>
              {auth.authed
                ? 'Your feed, history and mixes come from this account.'
                : 'Connect to get your YouTube Music home feed, history and mixes.'}
            </small>
          </div>
          {auth.authed ? (
            <button
              className="ghost-btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setAuth(await window.wavy.authDisconnect());
                } finally {
                  setBusy(false);
                }
              }}
            >
              Disconnect
            </button>
          ) : (
            <button
              className="ghost-btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setAuth(await window.wavy.authConnect());
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Icon name="play" size={12} /> Connect YouTube Music
            </button>
          )}
        </div>
      </section>

      <section className="settings-section">
        <h2 className="section-title">Lyrics</h2>
        <div className="settings-row">
          <div className="settings-label">
            <span>Provider</span>
            <small>Auto hunts letter-level first, then word, then line.</small>
          </div>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="auto">Auto (all sources)</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.wordLevel ? ' · word' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="settings-attrib">
          <small>
            Lyric data from{' '}
            {providers.map((p, i) => (
              <span key={p.id}>
                {p.name}
                {i < providers.length - 1 ? ', ' : ''}
              </span>
            ))}
            . Thanks to the LRC.red family, LRCLIB, KuGou and the open synced-lyrics community.
          </small>
        </div>
      </section>

      <section className="settings-section">
        <h2 className="section-title">Audio</h2>
        <div className="settings-row">
          <div className="settings-label">
            <span>Streaming source</span>
            <small>Auto tries lossless FLAC first, then 320 kbps AAC, then YouTube opus.</small>
          </div>
          <select value={streamSource} onChange={(e) => setStreamSource(e.target.value)}>
            <option value="auto">Auto (best available)</option>
            <option value="monochrome">Monochrome · lossless FLAC</option>
            <option value="jiosaavn">JioSaavn · 320 kbps AAC</option>
            <option value="youtube">YouTube Music · opus</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-label">
            <span>Default volume</span>
            <small>Applied when Wavy starts.</small>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            onChange={(e) => setVolume(Number(e.target.value) / 100)}
          />
        </div>
        <div className="settings-row">
          <div className="settings-label">
            <span>Lossless (FLAC / ALAC)</span>
            <small>Needs a YouTube Music Premium account. Arriving with the sign-in phase.</small>
          </div>
          <input type="checkbox" disabled aria-label="Lossless (requires Premium sign-in)" />
        </div>
      </section>

      <section className="settings-section">
        <h2 className="section-title">About</h2>
        <div className="settings-about">
          <small>
            Wavy 0.1.0 — an independent YouTube Music client. Streams and metadata come from YouTube
            Music; lyrics from the community sources above. All playback stays local.
          </small>
        </div>
      </section>
    </div>
  );
}
