import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './Icons';

interface AudioOutput {
  deviceId: string;
  label: string;
}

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
  const motionSpeed = useStore((s) => s.motionSpeed);
  const setMotionSpeed = useStore((s) => s.setMotionSpeed);
  const blurEffects = useStore((s) => s.blurEffects);
  const setBlurEffects = useStore((s) => s.setBlurEffects);
  // the real version, so the About line never goes stale again
  const appVersion = useStore((s) => s.appVersion);
  const transitionMode = useStore((s) => s.transitionMode);
  const setTransitionMode = useStore((s) => s.setTransitionMode);
  const crossfadeSec = useStore((s) => s.crossfadeSec);
  const setCrossfadeSec = useStore((s) => s.setCrossfadeSec);
  const fadeNote =
    crossfadeSec === 0
      ? 'No fade - the next track starts when this one ends.'
      : crossfadeSec + ' seconds of overlap before the track ends.';
  const [outputs, setOutputs] = useState<AudioOutput[]>([]);
  const [sinkId, setSinkId] = useState('default');

  // enumerate audio output devices — a user gesture or a playing track is
  // needed first for Chromium to expose labels
  useEffect(() => {
    const refresh = () => {
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((all) => {
          const outs = all
            .filter((d) => d.kind === 'audiooutput')
            .map((d) => ({ deviceId: d.deviceId, label: d.label || `Output ${d.deviceId.slice(0, 8)}` }));
          setOutputs(outs);
        })
        .catch(() => {});
    };
    refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
  }, []);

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
            <span>
              {auth.authed
                ? auth.account?.name && auth.account.name !== 'YouTube Music account'
                  ? auth.account.name
                  : 'YouTube Music'
                : 'Not connected'}
            </span>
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
        <h2 className="section-title">Interface</h2>
        <div className="settings-row">
          <div className="settings-label">
            <span>Animation speed</span>
            <small>Mochy rule: motion is a user setting — springs get faster, nothing gets skipped.</small>
          </div>
          <select
            value={motionSpeed}
            onChange={(e) => setMotionSpeed(Number(e.target.value))}
            aria-label="Animation speed"
          >
            <option value={0.5}>0.5× — relaxed</option>
            <option value={1}>1× — default</option>
            <option value={1.5}>1.5× — quick</option>
            <option value={2}>2× — snappy</option>
          </select>
        </div>
        <div className="settings-row">
          <div className="settings-label">
            <span>Blur effects</span>
            <small>
              Frosted glass, artwork blur-up and the soft focus on shelves. Turn this off for
              the smoothest scrolling on high-refresh displays.
            </small>
          </div>
          <button
            type="button"
            className="settings-toggle"
            role="switch"
            aria-checked={blurEffects}
            aria-label="Blur effects"
            onClick={() => setBlurEffects(!blurEffects)}
          >
            <span className={blurEffects ? 'switch is-on' : 'switch'} aria-hidden="true">
              <i />
            </span>
          </button>
        </div>
        <div className="settings-row">
          <div className="settings-label">
            <span>Audio output</span>
            <small>Where the sound goes — speakers, headphones, whatever you pick.</small>
          </div>
          <select
            value={sinkId}
            onChange={(e) => {
              setSinkId(e.target.value);
              for (const d of [0, 1]) {
                const el = document.querySelectorAll('audio')[d] as HTMLAudioElement | undefined;
                if (el && 'setSinkId' in el) (el as HTMLAudioElement & { setSinkId(s: string): Promise<void> }).setSinkId(e.target.value).catch(() => {});
              }
            }}
            aria-label="Audio output device"
          >
            <option value="default">System default</option>
            {outputs.map((o) => (
              <option key={o.deviceId} value={o.deviceId}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="settings-section">
        <h2 className="section-title">Transitions</h2>
        <div className="settings-row">
          <div className="settings-label">
            <span>Between tracks</span>
            <small>
              Both are off by default. Crossfade is a plain equal-power fade.
              AutoMix beat-matches the outgoing and incoming tracks.
            </small>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Transition between tracks">
            {(['off', 'crossfade', 'automix'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={transitionMode === mode}
                className={transitionMode === mode ? 'segmented-btn is-on' : 'segmented-btn'}
                onClick={() => setTransitionMode(mode)}
              >
                {mode === 'off' ? 'Off' : mode === 'crossfade' ? 'Crossfade' : 'AutoMix'}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-label">
            <span>Crossfade length</span>
            <small>{fadeNote}</small>
          </div>
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={crossfadeSec}
              disabled={transitionMode !== 'crossfade'}
              onChange={(e) => setCrossfadeSec(Number(e.target.value))}
              aria-label="Crossfade length in seconds"
            />
            <span className="slider-value">{crossfadeSec}s</span>
          </div>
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
            . Thanks to the LRC.red family, LRCLIB, KuGou and the open synced-lyrics community;
            YouTube Music supplies its own official lyrics.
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
            Wavy {appVersion} — an independent YouTube Music client. Streams and metadata come from
            YouTube Music; lyrics from the community sources above. All playback stays local.
          </small>
        </div>
      </section>
    </div>
  );
}
