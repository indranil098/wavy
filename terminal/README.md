# Wavy Terminal

YouTube Music in your terminal — a living ASCII listening deck for people who
live in their editor. Album art as half-block ASCII, a real-time spectrum of
the actual audio, synced lyrics, and a palette extracted from the artwork
that recolors the whole frame. Storage and RAM usage are always on screen.

Research + architecture: [`../docs/terminal-player-research.md`](../docs/terminal-player-research.md)

## Install — for normal humans

```bash
npm install -g wavy-terminal
```

Then, in **any** terminal, any folder:

```bash
wavy
```

That's the whole install. `wavy` opens the player; `/` searches, Enter plays,
`?` shows every key. It updates itself in the background (yt-dlp daily, the
app whenever a new version ships) and keeps its cache in `~/.wavy-terminal` —
the size of that cache and the app's RAM are always shown in the RESOURCES
panel, never hidden.

No Node.js? On Windows, one line in PowerShell installs everything
(player + yt-dlp, mpv/ffmpeg via winget, `wavy` on your PATH, plus a Start
Menu shortcut):

```powershell
irm https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.ps1 | iex
```

On macOS/Linux: `curl -fsSL https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.sh | bash`
(or download `wavy-terminal-<version>-<os>-<arch>.zip` from
[GitHub Releases](https://github.com/indranil098/wavy/releases/latest),
unzip it, and run its `install.ps1` / `install.sh`).

Uninstall: `uninstall.ps1` / `uninstall.sh` (keeps `~/.wavy-terminal`;
add `-PurgeCache` / `--purge` to remove the cache too).

Needs: Node.js 18+ · `mpv` · `yt-dlp` (bundled by the installers) · `ffmpeg`
(for artwork + the real spectrum; the player still runs without it).

## Run it from the repo

From the repo root:

```bash
npm run terminal
# or
node terminal/wavy-tui.mjs
node terminal/wavy-tui.mjs play "daft punk"     # TUI, autoplay first hit
node terminal/wavy-tui.mjs search "fred again"  # headless results
node terminal/wavy-tui.mjs cache status         # storage transparency
node terminal/wavy-tui.mjs update               # auto-updater on demand
node terminal/wavy-tui.mjs setup                # check mpv / yt-dlp (setup --yes installs on Windows)
```

Needs `mpv`, `yt-dlp`, and (for the real spectrum + artwork) `ffmpeg`:

```powershell
winget install -e --id shinchiro.mpv --accept-package-agreements --accept-source-agreements
winget install -e --id yt-dlp.yt-dlp --accept-package-agreements --accept-source-agreements
winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
```

Binaries are found in this order: `WAVY_TUI_MPV`/`WAVY_TUI_YT_DLP` env →
`terminal/bin/` (bundled; the updater maintains a bundled yt-dlp) → `PATH` →
known Windows install locations (`C:\Program Files\MPV Player`, WinGet links).

## Keys

| Key | Action |
|---|---|
| `/` | search YouTube Music (type, Enter searches, Enter again plays) |
| `Enter` | play selected |
| `space` | play / pause |
| `n` / `p` | next / previous |
| `←` / `→` | seek ∓5s (`Shift`: 30s) |
| `+` / `-` | volume |
| `s` / `r` | shuffle · repeat off/all/one |
| `1` `2` `3` / `Tab` | Search · Queue · Lyrics panes |
| `d` | download + pin current track in cache |
| `u` | restart after an update was applied |
| `?` | help overlay |
| `q` / `Ctrl+C` | quit |

## How it works

- **TUI** (`app.mjs`, zero dependencies — custom ANSI renderer, truecolor)
- **Playback**: one idle `mpv` daemon over JSON IPC (named pipe on Windows)
- **Resolve**: `yt-dlp` finds the best audio-only stream (Opus 251 preferred);
  results are cached as URLs for ~5h (Google URLs expire ~6h)
- **Caching** (`~/.wavy-terminal/`, survives repo updates):
  - layer 1 metadata + lyrics JSON
  - layer 2 resolved URLs, persisted across restarts, deduped in-flight
  - layer 3 actual audio bytes, LRU-evicted at 1 GB (`WAVY_TUI_CACHE_MB` to change),
    atomic `.part` → rename, pinned tracks never evicted.
    First play streams while the download warms the cache in the background;
    the next track's URL is prefetched during the current song, so skips are instant.
- **Artwork** (`art.mjs`): thumbnail → ffmpeg → ASCII half-blocks + dominant/vibrant
  palette that crossfades the entire frame. Procedural cover fallback.
- **Spectrum** (`viz.mjs`): a parallel ffmpeg decode of the same audio →
  24-band Goertzel spectrum. Synthetic fallback if ffmpeg is absent.
- **Lyrics**: LRCLIB synced lyrics, cached on disk.

## Auto-update

On by default, checked in the background at boot (non-blocking, status in the status bar):

- **yt-dlp**: daily. Bundled copies download the latest release directly;
  system installs run `yt-dlp -U` (fall back to winget/scoop if that refuses).
- **Wavy Terminal app**: every 6h. Applies the `wavy-terminal-*.zip` asset from the
  latest GitHub release when present; in a git checkout it fast-forwards only when
  the working tree is clean; otherwise it notifies. Code files are backed up to
  `terminal/.backup-<timestamp>/` before being replaced — `bin/` and the cache
  directory are never touched. Restart with `u` in the TUI (or relaunch).

Opt out: `WAVY_TUI_NO_UPDATE=1` · notify-only: `WAVY_TUI_UPDATE_MODE=notify` ·
skip this boot: `--no-update` · force: `wavy-tui update [--check|--force]`

## Transparency

The **RESOURCES** panel (bottom-left) always shows cache storage vs cap, song
count, pinned count, and RAM for the TUI process and the mpv child (polled
working set). `wavy-tui cache status` prints the same numbers headless.

Env: `WAVY_TUI_HOME` (cache dir) · `WAVY_TUI_CACHE_MB` · `WAVY_TUI_AO` (mpv audio
output, e.g. `null` for testing) · `WAVY_TUI_REDUCE=1` / `--reduce-motion` ·
`WAVY_TUI_REPO` (update source repo).
