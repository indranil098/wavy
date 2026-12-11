# Release notes — v0.5.0 (draft, ready to paste into the GitHub release)

**Release title:** `0.5.0 — the floating player, an honest lossless chip, and Wavy Terminal`

**After tagging v0.5.0** (the workflow builds everything and publishes the
draft automatically), attach the screenshot and set this body:

```bash
gh release upload v0.5.0 docs/terminal-player.png --clobber
gh release edit v0.5.0 --title "0.5.0 — the floating player, an honest lossless chip, and Wavy Terminal" --notes-file docs/release-notes-v0.5.0.md
```

---

# The floating player, an honest lossless chip, and Wavy Terminal

**0.5.0** is a feel release. Picture-in-picture turns into a floating island that expands when you touch it, updates explain themselves before you install them, the whole app got a smoothness pass, and the lossless chip now only claims FLAC when FLAC is actually playing. It also ships something new: **Wavy Terminal**, a full listening deck that lives in your terminal.

## What's new

### Wavy Terminal

`wavy` in any terminal, any folder. Album art as half-block ASCII, a live spectrum tapped from the actual audio, synced lyrics, and a colour palette pulled from the artwork that recolors the whole frame. Search with `/`, play with Enter, `?` shows every key. Playback is cached for offline replay, storage and RAM usage are always on screen in the RESOURCES panel, and it updates itself (yt-dlp daily, the app when a new version ships).

Windows installers for the desktop app and the terminal ship in the same release — terminal zips (`wavy-terminal-0.1.1-win-x64.zip`, `-linux-x64.zip`) are attached below, or one line does everything:

```powershell
irm https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.ps1 | iex
```

```bash
curl -fsSL https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.sh | bash
```

### Picture-in-picture is a floating island now

PiP collapses to a compact pill — artwork, the line being sung, play and expand. Hover or click and it blooms into the full card: transport, seek, volume, lyrics preview. The window itself morphs between sizes instead of jumping, and remembers where you put it. Placement (top-centre by default, or any corner/edge) and drag position persist between sessions. The in-app mini player is unchanged: it still lives at the bottom of the window, exactly as it was.

### Updates you can read before you install them

When an update is downloaded, a popup now shows what’s actually in it — the GitHub release notes and download sizes — before anything is installed. Dismiss a version once and it won’t nag you again for that version.

### A calmer, smoother app

- The seek slider runs on requestAnimationFrame with isolated time subscribers — scrubbing no longer re-renders the player 60 times a second.
- Track changes are deck-swapped at the same position with synced timing; no more restarted songs or audible loops when a source dies mid-play.
- Artwork blur work is smaller and GPU-programmes are cached; on weaker machines the app sheds expensive effects instead of dropping frames everywhere.
- Lyrics focus is now continuous — opacity, blur and scale ease between lines fractionally instead of stepping (the Apple Music hand-off).
- Letter-spacing opened up across the UI; text no longer sits cramped together.

### Lossless that tells the truth

The quality chip had a honesty bug: it flipped to “FLAC · lossless” the moment a better source was *found*, even if that stream then failed to open and you were still hearing JioSaavn. The label now commits only when the new stream is actually playing. Bitrate figures are measured from the real file size instead of provider claims, searches race across the lossless pool concurrently so a live host is found in seconds, and a dead source can no longer ping-pong the player between hosts — three reroutes per play, then it gives up cleanly.

### Lyrics, whole

Syllable-timed lyrics were being spaced apart mid-word (“pow er”). Spacing is now syllable-aware: fragments stay glued, spaces land at real word boundaries. The mini-player lyric band grew from two lines to three, and lyric lines carry proper descender room so `g`, `y` and `p` tails stop clipping.

## Screenshots

Wavy Terminal, mid-song: half-block artwork, live spectrum, resource usage, and the search queue — all in a terminal.

![Wavy Terminal](https://github.com/indranil098/wavy/releases/download/v0.5.0/terminal-player.png)

## Fixes and plumbing

- Reroute circuit-breaker: failed sources are remembered per play; no more FLAC↔AAC flip-flopping or 0:00 restarts.
- Window bounds persist, single-instance enforced, maximise glyph stays correct, taskbar shows download progress.
- View transitions and scroll restoration across navigation.
- MediaSession updates throttled; the now-playing info no longer spams the OS.
- Regression coverage grows to **248 tests**, including lossless-pool bounds and lyric spacing.

## Upgrading

Wavy updates itself in the background; the new popup shows the release notes before you restart into it. Fresh installers for Windows, macOS and Linux are attached below — along with the first Wavy Terminal packages.
