import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useStore } from '../store';
import { useRoom } from '../room/engine';
import { Icon } from './Icons';
import { OutputSettings } from './OutputSettings';
import { AccountAvatar } from './Account';
import { getAudioOutput, subscribeAudioOutput } from '../audio/output';
import type { AtmosStatus } from '../../../shared/atmos';

const SETTINGS_SECTIONS = [
  {
    id: 'account',
    label: 'Account',
    icon: 'person',
    group: 'General',
    blurb: 'The YouTube Music account behind your feed, history and mixes.',
  },
  {
    id: 'interface',
    label: 'Interface',
    icon: 'settings',
    group: 'General',
    blurb: 'How Wavy moves, and how much glass sits over the artwork.',
  },
  {
    id: 'connections',
    label: 'Connections',
    icon: 'link',
    group: 'General',
    blurb: 'Discord Rich Presence — show what is playing on your Discord profile.',
  },
  {
    id: 'output',
    label: 'Audio output',
    icon: 'volume',
    group: 'Sound',
    blurb: 'The endpoint Wavy plays through, and how much of the signal path it owns.',
  },
  {
    id: 'playback',
    label: 'Playback',
    icon: 'wave',
    group: 'Sound',
    blurb: 'Where the stream comes from, and how loud Wavy starts.',
  },
  {
    id: 'transitions',
    label: 'Transitions',
    icon: 'repeat',
    group: 'Sound',
    blurb: 'What happens between two tracks, and how long the handoff takes.',
  },
  {
    id: 'lyrics',
    label: 'Lyrics',
    icon: 'lyrics',
    group: 'Sound',
    blurb: 'Which lyric source Wavy reaches for first.',
  },
  {
    id: 'about',
    label: 'About',
    icon: 'disc',
    group: 'System',
    blurb: 'Version, licence and where your listening data stays.',
  },
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];
const SETTINGS_GROUPS = ['General', 'Sound', 'System'] as const;

export function Settings() {
  const roomLive = useRoom((s) => s.phase === 'live');
  const providers = useStore((s) => s.providers);
  const provider = useStore((s) => s.lyricsProvider);
  const setProvider = useStore((s) => s.setLyricsProvider);
  const lyricsApiKey = useStore((s) => s.lyricsApiKey);
  const setLyricsApiKey = useStore((s) => s.setLyricsApiKey);
  const streamSource = useStore((s) => s.streamSource);
  const setStreamSource = useStore((s) => s.setStreamSource);
  const losslessBase = useStore((s) => s.losslessBase);
  const setLosslessBase = useStore((s) => s.setLosslessBase);
  const addons = useStore((s) => s.addons);
  const addAddon = useStore((s) => s.addAddon);
  const removeAddon = useStore((s) => s.removeAddon);
  const setAddonEnabled = useStore((s) => s.setAddonEnabled);
  const setAddonSetting = useStore((s) => s.setAddonSetting);
  const [addonAddress, setAddonAddress] = useState('');
  const [addonNote, setAddonNote] = useState<string | null>(null);
  const [addonBusy, setAddonBusy] = useState(false);
  const [atmos, setAtmos] = useState<AtmosStatus | null>(null);
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<SettingsSectionId>('account');
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);
  const quality = useStore((s) => s.quality);
  const output = useSyncExternalStore(subscribeAudioOutput, getAudioOutput, getAudioOutput);
  const directOutput = output.mode === 'direct';
  const motionSpeed = useStore((s) => s.motionSpeed);
  const setMotionSpeed = useStore((s) => s.setMotionSpeed);
  const blurEffects = useStore((s) => s.blurEffects);
  const setBlurEffects = useStore((s) => s.setBlurEffects);
  const pipIslandPosition = useStore((s) => s.pipIslandPosition);
  const setPipIslandPosition = useStore((s) => s.setPipIslandPosition);
  const pipIslandMode = useStore((s) => s.pipIslandMode);
  const setPipIslandMode = useStore((s) => s.setPipIslandMode);
  const pipPinned = useStore((s) => s.pipPinned);
  const setPipPinned = useStore((s) => s.setPipPinned);
  const discordPresence = useStore((s) => s.discordPresence);
  const setDiscordPresence = useStore((s) => s.setDiscordPresence);
  const discordStatus = useStore((s) => s.discordStatus);
  const discordStatusDetail = useStore((s) => s.discordStatusDetail);
  const discordAuth = useStore((s) => s.discordAuth);
  const discordUsername = useStore((s) => s.discordUsername);
  const discordBuiltInSecret = useStore((s) => s.discordBuiltInSecret);
  const discordAuthDetail = useStore((s) => s.discordAuthDetail);
  const signInDiscord = useStore((s) => s.signInDiscord);
  const signOutDiscord = useStore((s) => s.signOutDiscord);
  const discordStatusText = !discordPresence
    ? 'Off — friends see nothing. Discord desktop must be running while you listen.'
    : discordStatus === 'connected'
      ? 'Connected — your Discord profile shows what is playing.'
      : discordStatus === 'connecting'
        ? 'Looking for Discord…'
        : discordStatus === 'not-found'
          ? 'Discord desktop not detected yet. Open Discord and Wavy connects on its own.'
          : discordStatus === 'error'
            ? discordStatusDetail || 'Could not connect to Discord.'
            : '…';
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
  const accountName = auth.authed
    ? auth.account?.name && auth.account.name !== 'YouTube Music account'
      ? auth.account.name
      : 'YouTube Music'
    : 'YouTube Music';
  const accountInitial = auth.authed ? accountName.trim().charAt(0).toUpperCase() || 'W' : 'W';
  const activeIndex = SETTINGS_SECTIONS.findIndex((item) => item.id === section);
  const active = SETTINGS_SECTIONS[activeIndex] ?? SETTINGS_SECTIONS[0];
  const panelNumber = String(activeIndex + 1).padStart(2, '0');
  useEffect(() => {
    if (providers.length) return;
    void window.wavy.providers().then((list) => useStore.setState({ providers: list }));
  }, [providers.length]);

  useEffect(() => {
    let live = true;
    void window.wavy
      .atmosStatus()
      .then((status) => live && setAtmos(status))
      .catch(() => live && setAtmos(null));
    return () => {
      live = false;
    };
  }, []);

  async function installAddon(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const address = addonAddress.trim();
    if (!address || addonBusy) return;
    setAddonBusy(true);
    setAddonNote(null);
    const error = await addAddon(address);
    setAddonBusy(false);
    if (error) {
      setAddonNote(error);
      return;
    }
    setAddonAddress('');
    setAddonNote('Added. Auto asks it before the shared lossless pool.');
  }

  return (
    <div className="page settings-page">
      <header className="settings-head">
        <p className="settings-eyebrow">Preferences</p>
        <h1 className="hero-title">Settings</h1>
        <p className="hero-sub">Tuned to your machine, stored on your machine.</p>
      </header>

      <div className="settings-shell">
        <aside className="settings-rail">
          <div className="settings-rail__head">
            <span className="settings-rail__kicker">All settings</span>
            <span className="settings-rail__count">{SETTINGS_SECTIONS.length}</span>
          </div>

          <nav className="settings-nav" aria-label="Settings sections">
            {SETTINGS_GROUPS.map((group) => (
              <div className="settings-nav__group" key={group}>
                <span className="settings-nav__label">{group}</span>
                <div className="settings-nav__list">
                  {SETTINGS_SECTIONS.filter((item) => item.group === group).map((item) => {
                    const selected = item.id === section;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`settings-nav__item${selected ? ' is-on' : ''}`}
                        aria-current={selected ? 'page' : undefined}
                        onClick={() => setSection(item.id)}
                      >
                        <span className="settings-nav__icon">
                          <Icon name={item.icon} size={16} />
                        </span>
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="settings-rail__foot">
            <span className="settings-rail__dot" aria-hidden="true" />
            <span>Saved on this device</span>
            <span className="settings-rail__ver">v{appVersion}</span>
          </div>
        </aside>

        <section className="settings-panel" aria-labelledby="settings-panel-title">
          <header className="settings-panel__head">
            <span className="settings-panel__num">{panelNumber}</span>
            <div className="settings-panel__copy">
              <div className="settings-panel__titleline">
                <h2 id="settings-panel-title">{active.label}</h2>
                {section === 'output' && (
                  <span className={`output-badge is-${output.mode}`}>
                    {output.mode === 'direct' ? 'Direct' : 'Normal'}
                  </span>
                )}
              </div>
              <p>{active.blurb}</p>
            </div>
          </header>

          <div className="settings-panel__body" key={section}>
            {section === 'account' && (
              <>
                <div className="settings-account">
                  <AccountAvatar
                    thumb={auth.authed ? auth.account?.thumb : undefined}
                    initial={accountName}
                    className="settings-account__avatar"
                    fallback={<span className="settings-account__avatar">{accountInitial}</span>}
                  />
                  <div className="settings-account__copy">
                    <b>{auth.authed ? accountName : 'Not connected'}</b>
                    <small>
                      {auth.authed
                        ? 'Your feed, history and mixes come from this account.'
                        : 'Connect to get your YouTube Music home feed, history and mixes.'}
                    </small>
                  </div>
                  <div className="settings-account__end">
                    <span className={`settings-status${auth.authed ? ' is-on' : ''}`}>
                      {auth.authed ? 'Connected' : 'Offline'}
                    </span>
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
                </div>
                <div className="settings-facts">
                  <div className="settings-fact">
                    <span>Service</span>
                    <b>YouTube Music</b>
                  </div>
                  <div className="settings-fact">
                    <span>Session</span>
                    <b>{auth.authed ? 'Active' : 'Not connected'}</b>
                  </div>
                  <div className="settings-fact">
                    <span>Storage</span>
                    <b>On this device</b>
                  </div>
                </div>
              </>
            )}

            {section === 'interface' && (
              <>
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
                      Frosted glass, artwork blur-up and the soft focus on shelves. Turn this off for the smoothest
                      scrolling on high-refresh displays.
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
                    <span>Picture-in-picture position</span>
                    <small>Where the picture-in-picture Dynamic Island lives. This does not move the in-app mini player, which stays at the bottom.</small>
                  </div>
                  <select
                    value={pipIslandPosition}
                    onChange={(e) => setPipIslandPosition(e.target.value as typeof pipIslandPosition)}
                    aria-label="Picture-in-picture position"
                  >
                    <option value="top-center">Top centre — Dynamic Island</option>
                    <option value="top-left">Top left</option>
                    <option value="top-right">Top right</option>
                    <option value="bottom-center">Bottom centre — classic pill</option>
                    <option value="bottom-right">Bottom right</option>
                  </select>
                </div>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Picture-in-picture style</span>
                    <small>Applies only to picture-in-picture. Dynamic Island morphs from compact to full on hover or click; Expanded always shows every control; Compact never grows.</small>
                  </div>
                  <select
                    value={pipIslandMode}
                    onChange={(e) => setPipIslandMode(e.target.value as typeof pipIslandMode)}
                    aria-label="Picture-in-picture style"
                  >
                    <option value="dynamic">Dynamic Island — morphs</option>
                    <option value="expanded">Always expanded</option>
                    <option value="compact">Always compact</option>
                  </select>
                </div>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Keep picture-in-picture pinned</span>
                    <small>
                      The small player stays above every other window while it is open. Unpin it here or from the card
                      to let other apps come forward.
                    </small>
                  </div>
                  <button
                    type="button"
                    className="settings-toggle"
                    role="switch"
                    aria-checked={pipPinned}
                    aria-label="Keep picture-in-picture pinned"
                    onClick={() => setPipPinned(!pipPinned)}
                  >
                    <span className={pipPinned ? 'switch is-on' : 'switch'} aria-hidden="true">
                      <i />
                    </span>
                  </button>
                </div>
                <p className="settings-fineprint">
                  Changes apply the moment you make them. Nothing here needs a restart.
                </p>
              </>
            )}

            {section === 'output' && <OutputSettings />}

            {section === 'playback' && (
              <>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Streaming source</span>
                    <small>Auto tries lossless FLAC first, then 320 kbps AAC, then YouTube opus.</small>
                  </div>
                  <select disabled={roomLive} value={streamSource} onChange={(e) => setStreamSource(e.target.value)}>
                    <option value="auto">Auto (best available)</option>
                    <option value="monochrome">Lossless · CD &amp; hi-res FLAC</option>
                    <option value="addon">Add-ons · Qobuz &amp; community</option>
                    <option value="jiosaavn">JioSaavn · 320 kbps AAC</option>
                    <option value="youtube">YouTube Music · opus</option>
                  </select>
                </div>

                {roomLive && (
                  <p className="settings-fineprint settings-room-note">
                    A listening room is live. The streaming source and transitions are locked to the shared room stream,
                    with lossless off for everyone, until you leave.
                  </p>
                )}
                {streamSource !== 'jiosaavn' && streamSource !== 'youtube' && (
                  <div className="settings-row">
                    <div className="settings-label">
                      <span>Your own instance</span>
                      <small>Optional. A lossless host you run yourself — tried first, before the shared pool.</small>
                    </div>
                    <input
                      type="url"
                      spellCheck={false}
                      placeholder="https://your-host.example"
                      value={losslessBase}
                      onChange={(e) => setLosslessBase(e.target.value)}
                    />
                  </div>
                )}
                <div className="settings-row settings-row-stack">
                  <div className="settings-label">
                    <span>Add-ons</span>
                    <small>
                      Community sources that answer search and stream directly, like Resonance for Qobuz FLAC. Enabled
                      ones are asked in this order, ahead of the shared lossless pool, and a source that cannot serve a
                      track is skipped — so they cover for each other. An enabled add-on receives your searches
                      (titles, artists, albums) directly, so only enable sources you trust with what you listen to.
                      The shipped Resonance preset is off until you turn it on here.
                    </small>
                  </div>
                  <ul className="settings-addons">
                    {addons.map((addon) => (
                      <li key={addon.base} className={addon.enabled ? 'settings-addon is-on' : 'settings-addon'}>
                        <div className="settings-addon-main">
                          <button
                            type="button"
                            className="settings-addon-toggle"
                            role="switch"
                            aria-checked={addon.enabled}
                            aria-label={`${addon.enabled ? 'Disable' : 'Enable'} ${addon.name}`}
                            onClick={() => setAddonEnabled(addon.base, !addon.enabled)}
                          >
                            <span className={addon.enabled ? 'switch is-on' : 'switch'} aria-hidden="true">
                              <i />
                            </span>
                          </button>
                          <span className="settings-addon-text">
                            <strong>{addon.name}</strong>
                            <small>{addon.base.replace(/^https?:\/\//, '')}</small>
                          </span>
                          <button
                            type="button"
                            className="settings-addon-remove"
                            onClick={() => removeAddon(addon.base)}
                            aria-label={`Remove ${addon.name}`}
                          >
                            Remove
                          </button>
                        </div>
                        {addon.enabled && addon.schema?.length ? (
                          <div className="settings-addon-fields">
                            {addon.schema.map((field) => {
                              const value = addon.settings?.[field.key] ?? field.default ?? '';
                              return (
                                <label key={field.key} className="settings-addon-field">
                                  <span>{field.label ?? field.key}</span>
                                  {field.type === 'select' ? (
                                    <select
                                      value={value}
                                      onChange={(e) => setAddonSetting(addon.base, field.key, e.target.value)}
                                    >
                                      {(field.options ?? []).map((option) => (
                                        <option key={option.value} value={option.value}>
                                          {option.label}
                                        </option>
                                      ))}
                                    </select>
                                  ) : field.type === 'toggle' ? (
                                    <button
                                      type="button"
                                      className="settings-addon-toggle"
                                      role="switch"
                                      aria-checked={value === 'true'}
                                      aria-label={field.label ?? field.key}
                                      onClick={() =>
                                        setAddonSetting(addon.base, field.key, value === 'true' ? 'false' : 'true')
                                      }
                                    >
                                      <span className={value === 'true' ? 'switch is-on' : 'switch'} aria-hidden="true">
                                        <i />
                                      </span>
                                    </button>
                                  ) : (
                                    <input
                                      type={field.type === 'number' ? 'number' : 'text'}
                                      value={value}
                                      placeholder={field.placeholder}
                                      maxLength={field.maxLength}
                                      min={field.min}
                                      max={field.max}
                                      step={field.step}
                                      onChange={(e) => setAddonSetting(addon.base, field.key, e.target.value)}
                                    />
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        ) : null}
                      </li>
                    ))}
                    {!addons.length && <li className="settings-addon-empty">No add-ons installed.</li>}
                  </ul>
                  <form className="settings-addon-form" onSubmit={installAddon}>
                    <input
                      type="text"
                      spellCheck={false}
                      placeholder="https://addon.example/manifest.json"
                      aria-label="Add-on manifest address"
                      value={addonAddress}
                      onChange={(e) => setAddonAddress(e.target.value)}
                    />
                    <button type="submit" disabled={addonBusy || !addonAddress.trim()}>
                      {addonBusy ? 'Checking…' : 'Add'}
                    </button>
                  </form>
                  {addonNote && <p className="settings-addon-note">{addonNote}</p>}
                </div>
                <div className="settings-atmos">
                  <div className="settings-atmos-head">
                    <span className="settings-atmos-title">Dolby Atmos</span>
                    <span className="settings-status is-off">Not playable</span>
                  </div>
                  <p>{atmos ? atmos.reason : 'Checking this machine…'}</p>
                  {atmos && atmos.outputs.length > 0 && (
                    <p>
                      <b>Could carry it</b> {atmos.outputs.join(' · ')}
                    </p>
                  )}
                  {atmos?.receiver && (
                    <p>
                      <b>Dolby Access</b> installed — it can render object audio for other players, but Wavy's engine
                      still has no decoder.
                    </p>
                  )}
                  <p>
                    <b>If a source sends Atmos</b> Wavy asks it again for FLAC, so the track still plays instead of
                    going silent.
                  </p>
                </div>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Default volume</span>
                    <small>Applied when Wavy starts.</small>
                  </div>
                  <div className="settings-volume">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(volume * 100)}
                      onChange={(e) => setVolume(Number(e.target.value) / 100)}
                      aria-label="Default volume"
                    />
                    <span>{Math.round(volume * 100)}%</span>
                  </div>
                </div>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Lossless source</span>
                    <small>
                      {streamSource === 'monochrome'
                        ? 'Lossless draws on a pool of CD and hi-res FLAC instances, rotating to the next one when a host fails or rate-limits.'
                        : streamSource === 'auto'
                          ? 'Auto prefers lossless FLAC (CD or hi-res), then 320 kbps AAC, then YouTube opus.'
                          : streamSource === 'addon'
                            ? 'Add-ons are community hosts. Resonance answers with Qobuz Hi-Res FLAC; the shared pool is skipped while one is selected.'
                            : streamSource === 'jiosaavn'
                              ? 'JioSaavn tops out at 320 kbps AAC, so there is no lossless source.'
                              : 'YouTube Music streams opus, so there is no lossless source.'}
                    </small>
                  </div>
                  <span className={quality?.kind === 'lossless' ? 'chip chip-lossless' : 'chip'}>
                    {quality ? `${quality.codec} · ${Math.round(quality.sampleRate / 1000)} kHz` : 'No track'}
                  </span>
                </div>
                <button type="button" className="settings-link" onClick={() => setSection('output')}>
                  Open audio output
                  <Icon name="arrowRight" size={13} />
                </button>
              </>
            )}

            {section === 'transitions' && (
              <>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Between tracks</span>
                    <small>
                      Both are off by default. Crossfade is a plain equal-power fade. AutoMix beat-matches the outgoing
                      and incoming tracks.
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
                        disabled={directOutput || roomLive}
                        title={
                          roomLive
                            ? 'Transitions are off while a listening room is live.'
                            : directOutput
                              ? 'Direct output turns transitions off.'
                              : undefined
                        }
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
                      disabled={directOutput || transitionMode !== 'crossfade'}
                      onChange={(e) => setCrossfadeSec(Number(e.target.value))}
                      aria-label="Crossfade length in seconds"
                    />
                    <span className="slider-value">{crossfadeSec}s</span>
                  </div>
                </div>
                {directOutput && (
                  <div className="settings-callout">
                    <span>Direct output is on. Transitions stay off until you switch back to Normal.</span>
                    <button type="button" className="settings-inline-btn" onClick={() => setSection('output')}>
                      Open audio output
                    </button>
                  </div>
                )}
              </>
            )}

            {section === 'lyrics' && (
              <>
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
                <div className="settings-row">
                  <div className="settings-label">
                    <span>BetterLyrics API key</span>
                    <small>
                      Optional. BetterLyrics requires an X-API-Key for uncached lookups; stored locally with your
                      library.
                    </small>
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="X-API-Key"
                    value={lyricsApiKey}
                    onChange={(e) => setLyricsApiKey(e.target.value)}
                    onBlur={() => setProvider(provider)}
                  />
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
                    . Thanks to the LRC.red family, LRCLIB, KuGou and the open synced-lyrics community; YouTube Music
                    supplies its own official lyrics.
                  </small>
                </div>
              </>
            )}

            {section === 'connections' && (
              <>
                <div className="settings-row">
                  <div className="settings-label">
                    <span>Discord Rich Presence</span>
                    <small>{discordStatusText}</small>
                  </div>
                  <button
                    type="button"
                    className="settings-toggle"
                    role="switch"
                    aria-checked={discordPresence}
                    aria-label="Discord Rich Presence"
                    onClick={() => setDiscordPresence(!discordPresence)}
                  >
                    <span className={discordPresence ? 'switch is-on' : 'switch'} aria-hidden="true">
                      <i />
                    </span>
                  </button>
                </div>
                {discordBuiltInSecret && (
                <div className="settings-row">
                  <div className="settings-label">
                    <span>
                      {discordAuth === 'signed-in'
                        ? `Signed in as @${discordUsername || '…'}`
                        : discordAuth === 'signing-in'
                          ? 'Approve Wavy in Discord…'
                          : 'Discord account'}
                    </span>
                    <small>
                      {discordAuth === 'signed-in'
                        ? 'Friends can click Join on your presence to land in your room or on the current track. Join requests appear here in Wavy for you to approve.'
                        : discordAuth === 'error'
                          ? discordAuthDetail || 'Sign-in failed.'
                          : 'Optional link-up: Discord shows its own approval popup, and friends can then join your session straight from your profile.'}
                    </small>
                  </div>
                  {discordAuth === 'signed-in' ? (
                    <button type="button" className="ghost-btn" onClick={signOutDiscord}>
                      Sign out
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={discordAuth === 'signing-in'}
                      onClick={signInDiscord}
                    >
                      {discordAuth === 'signing-in' ? 'Waiting…' : 'Sign in with Discord'}
                    </button>
                  )}
                </div>
                )}
                <p className="settings-fineprint">
                  Also turn on “Display current activity as a status message” in Discord (User Settings → Activity
                  Privacy), or Discord hides presence from everyone. Pausing shows a paused badge and hides the
                  progress bar; stopping the music clears your status. Presence goes only to your own Discord
                  client on this PC — nothing is uploaded anywhere.
                </p>
              </>
            )}

            {section === 'about' && (
              <>
                <div className="settings-about-card">
                  <span className="settings-about-mark" aria-hidden="true">
                    W
                  </span>
                  <div className="settings-about-copy">
                    <b>Wavy</b>
                    <small>Desktop music player for YouTube Music</small>
                  </div>
                  <span className="settings-about-version">v{appVersion}</span>
                </div>
                <p className="settings-about-copy">
                  Wavy is an independent YouTube Music client. Streams and metadata come from YouTube Music; lyrics come
                  from the community sources above. All playback stays on this device.
                </p>
                <div className="settings-facts">
                  <div className="settings-fact">
                    <span>Licence</span>
                    <b>AGPL-3.0-only</b>
                  </div>
                  <div className="settings-fact">
                    <span>Updates</span>
                    <b>GitHub Releases</b>
                  </div>
                  <div className="settings-fact">
                    <span>Data</span>
                    <b>Stored locally</b>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
