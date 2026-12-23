<div align="center">

<img src="./resources/icon.png" width="104" alt="Wavy" />

# Wavy

**A niche, professional YouTube Music desktop player — built like a native app, finished like a studio product.**

[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-131318?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.com/)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/tests-353%20passing-2EA043?style=flat-square)](#development)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only-D22128?style=flat-square)](./LICENSE)
[![Website](https://img.shields.io/badge/website-wavy.indradev.workers.dev-75E6DC?style=flat-square&logo=googlechrome&logoColor=black)](https://wavy.indradev.workers.dev)

</div>

---

Wavy streams your YouTube Music library in a dedicated desktop shell: a glass sidebar, an art-derived full player, a real queue you can edit mid-flight, synced lyrics, and a phase-locked AutoMix engine that blends tracks on the audio clock. No web-view wrapper around youtube.com — the renderer, playback graph, and provider layer are all first-party code.

## Highlights

- **Real streaming, not an iframe.** A [youtubei.js](https://github.com/LuanRT/YouTube.js)-based provider resolves full-range audio with a BotGuard PO-token factory running in a hidden Chromium window, with a multi-tier artwork/thumbnail fallback chain and a stream cache.
- **Google sign-in.** Cookie-managed authentication unlocks your account's playlists, likes and Premium-dependent formats.
- **A queue you can drive.** Append, reorder, remove and jump; a sheet-over-player queue panel keeps playback continuous while you edit.
- **Listen together, without a server.** Share a six-character code and up to four desktop listeners follow the same host-authoritative playhead over WebRTC data channels. Audio never crosses the wire, lossless is off while the room is live, and the room needs no Wavy server.
- **Synced lyrics with karaoke timing.** A provider registry picks the best source automatically, tiered by alignment quality — syllable > word > line.
- **AutoMix.** A port of [David Finnegan's AutoMix engine](https://github.com/heydavidf/automix) (adapted for the web via [BitChord](https://github.com/kushagrasinghx/BitChord)): beat/bar/phrase grids, phase-locked decks, equal-power blends, bass swaps, and a Signalsmith-stretch loop mix for short outgoing tracks. Crossfade length and transition style are configurable per session.
- **Design that holds up.** Mochy-derived design tokens, Space Grotesk display type, artwork-sampled palettes with luminosity clamping, and a progressive-blur edge dissolve. Motion runs on one spring vocabulary with an adjustable speed dial; every glass effect can be switched off for high-refresh displays.
- **Self-updating.** On every launch the app checks [GitHub Releases](https://github.com/indranil098/wavy/releases), downloads new versions in the background, shows live progress in the sidebar, and applies the update when you click **Restart to update** — or silently on the next app close.

## Features

### Playback
- Gapless-adjacent streaming with a cached, validated stream source per track
- Shuffle, repeat (off / all / one), like, volume with store-authoritative sync
- AutoDJ, automix transitions and manual crossfade, all on the Web Audio clock
- Audio output routing across built-in, USB/DAC and Bluetooth endpoints, a Direct path that bypasses Wavy's own DSP, and a lossless format path for Premium accounts

### Browsing
- Home feed shelves, full search with suggestions, library and collection views
- Context menus and track menus everywhere; keyboard-first navigation throughout

### Your account
- Your YouTube Music playlists sync into the Library, and open into their full track lists
- Likes are two-way: liking here likes on your account, and songs liked on the web appear here
- Add any song to any of your playlists straight from its context menu

### Player
- Single always-mounted player with two presentation states (mini and full) — no mount races, no flaky back button
- Art-derived aurora backdrop, keyboard controls, scrubbable mini bar with live elapsed / remaining
- A right-hand rail that swaps between lyrics and the queue, with drag-to-reorder on up next

### Listening together
- Temporary rooms opened from a six-character code: `ABC-DEF`, with ambiguous characters folded on entry
- Host-authoritative queue and playhead, clock-offset estimates from the fastest third of pings, and <=1.5% drift nudges before a hard seek
- Four listeners per room; a departing host hands the chair to the next listener
- Lossless playback and transitions are forced off for everyone while the room is live, then restored on leave

### Ergonomics
- Full keyboard shortcuts sheet (`?`), text-field-safe global bindings
- Settings for animation speed, blur effects, audio output, crossfade and transition style
- Windows taskbar thumbnail buttons for previous / play-pause / next

<details>
<summary><strong>Keyboard shortcuts</strong></summary>

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> | Play / pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Seek 5 seconds |
| <kbd>Ctrl</kbd> + <kbd>←</kbd> / <kbd>→</kbd> | Previous / next track |
| <kbd>Ctrl</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd> | Volume up / down |
| <kbd>M</kbd> | Mute / unmute |
| <kbd>L</kbd> | Like the current track |
| <kbd>S</kbd> | Shuffle |
| <kbd>R</kbd> | Repeat off / all / one |
| <kbd>/</kbd> or <kbd>Ctrl</kbd> + <kbd>F</kbd> | Jump to search |
| <kbd>Q</kbd> | Show or hide the queue |
| <kbd>Esc</kbd> | Close player / menu / go back |
| <kbd>?</kbd> | Shortcut sheet |

</details>

## Wavy Terminal

The same player, in your terminal — ASCII art, a live spectrum of the actual
audio, synced lyrics, artwork-colored UI, and cache/RAM usage always on
screen:

```bash
npm install -g wavy-terminal
wavy
```

Type `wavy` in any terminal to open it. It self-updates (app + yt-dlp) and
caches songs on disk. See [`terminal/README.md`](terminal/README.md) for keys,
installers and details — and the [download page](https://wavy.indradev.workers.dev/#terminal).

## Tech stack

| Layer | Tools |
| --- | --- |
| Shell | Electron 45, electron-vite, TypeScript 5.8 |
| UI | React 19, Zustand 5, Framer Motion 14 |
| Audio | Web Audio API, AudioWorklets, [Signalsmith Stretch](https://github.com/Signalsmith-Audio/stretch), [essentia.js](https://github.com/MTG/essentia.js) |
| Streaming | [youtubei.js](https://github.com/LuanRT/YouTube.js), [bgutils-js](https://github.com/LuanRT/BgUtils) PO tokens, multi-source stream resolver |
| Quality | oxlint, Vitest (353 tests), `tsc --noEmit` |

## Getting started

**Prerequisites:** [Node.js](https://nodejs.org/) 20+ and npm 10+.

```bash
git clone https://github.com/indranil098/wavy.git
cd wavy
npm install
npm run dev
```

The app launches in development mode with hot reload for both the main and renderer processes.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app in development with hot reload |
| `npm run dev:debug` | Dev mode with inspector and sourcemaps attached |
| `npm run build` | Production build to `out/` |
| `npm start` | Run the production build |
| `npm run check` | Typecheck + lint + full test suite |
| `npm run test` | Vitest suite |
| `npm run lint` | oxlint |

## Project structure

```
src/
├── main/             # Electron main process
│   ├── providers/    # youtube*.ts, auth.ts, lyrics*.ts, poToken.ts, streamSources.ts
│   ├── analysis/     # offline track analysis (essentia) for AutoMix planning
│   ├── library.ts    # persisted library + session state
│   ├── ipc.ts        # typed IPC surface
│   ├── egress.ts     # outbound URL policy (public https hosts only)
│   └── resolver.ts   # stream / artwork resolution pipeline
├── preload/          # context-isolated bridge
├── renderer/
│   └── src/
│       ├── components/   # Player, QueuePanel, Home, Search, Library, …
│       ├── audio/        # Web Audio engine, decks, crossfade
│       │   └── automix/  # phase-locked blending engine (see NOTICE.md)
│       └── styles/       # design tokens + app stylesheet
└── shared/           # types shared across processes
terminal/             # Wavy Terminal TUI (Node + yt-dlp + mpv)
web/                  # landing site (static assets, Cloudflare Worker)
scripts/              # build helpers (afterPack hook)
docs/                 # release notes, design notes, audits
```

## How streaming works

1. `youtube.ts` talks to YouTube Music's InnerTube API through youtubei.js.
2. `poToken.ts` runs a [bgutils-js](https://github.com/LuanRT/BgUtils) factory in a hidden Chromium window so BotGuard challenges are solved with a real browser fingerprint.
3. `streamSources.ts` probes and ranks stream URLs, then `resolver.ts` hands the winning source to the renderer with a per-track cache entry so seeks and re-plays don't re-resolve.
4. The renderer's audio graph owns playback; the main process stays out of the sample path.

## AutoMix licensing note

`src/renderer/src/audio/automix/` derives from the [AutoMix](https://github.com/heydavidf/automix) engine (AGPL-3.0-only, © David Finnegan) as adapted for the web by [BitChord](https://github.com/kushagrasinghx/BitChord). See [NOTICE.md](src/renderer/src/audio/automix/NOTICE.md) for what was ported and what was changed. Because of this, Wavy is distributed under **AGPL-3.0-only**.

## How updates reach users

The app ships over its own GitHub Releases via [electron-updater](https://github.com/electron-userland/electron-builder), with no separate update server:

1. **Ship it:** bump `package.json` version, commit, tag, push —
   ```bash
   git tag v0.2.0 && git push origin main --tags
   ```
2. **Build it:** the [Release workflow](.github/workflows/release.yml) runs on Windows, macOS and Linux, runs the full check suite, packages installers (NSIS / DMG / AppImage) and uploads them to the release as a draft. Publish the draft when all three platforms have landed.
3. **Deliver it:** running installs read `latest.yml` from the release, download in the background, and show progress in the sidebar (`Updating · 42%`). Once downloaded, the sidebar offers **Restart to update**; closing the app without clicking applies the update anyway (`autoInstallOnAppQuit`).

`src/main/updater.ts` owns the lifecycle; `store.updater` mirrors it for the UI. Dev sessions never check (`app.isPackaged` gate).

## Disclaimer

Wavy is an unofficial client. It is not affiliated with, endorsed by, or connected to YouTube or Google in any way. All audio is streamed from YouTube Music; artists and rights holders are compensated through YouTube's own reporting. Please respect YouTube's Terms of Service — this project is for personal use.

## Contributing

PRs are welcome. Before opening one:

```bash
npm run check   # typecheck + lint + tests — everything must stay green
```

Keep the existing conventions: typed IPC surfaces, store-authoritative state, and one spring vocabulary for motion.

## License

Distributed under the [GNU Affero General Public License v3.0](./LICENSE). See [NOTICE.md](src/renderer/src/audio/automix/NOTICE.md) for the AutoMix attribution that drives this choice.
