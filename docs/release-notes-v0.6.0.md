# Release notes — v0.6.0 (draft, ready to paste into the GitHub release)

**Release title:** `0.6.0 — Discord Rich Presence`

**After tagging v0.6.0** (the workflow builds everything and publishes the
draft automatically), set the title and body:

```bash
gh release edit v0.6.0 --title "0.6.0 — Discord Rich Presence" --notes-file docs/release-notes-v0.6.0.md
```

---

# Discord Rich Presence

**0.6.0** puts your music on your Discord profile. Turn it on in
**Settings → Connections** and Discord shows the current track — title,
artist, album art, and a live progress bar that stays in sync as you listen.
Pause and your profile shows a paused badge; stop the music and the status
clears. If Discord isn't open yet, Wavy reconnects on its own when it starts.

## What's new

### Discord Rich Presence, zero setup

Presence ships with Wavy's own built-in Discord application, so there is
nothing to create, paste, or configure — flip the toggle and you're live.
It talks only to your own Discord desktop client on this PC over the local
socket: no server, no uploads, nothing leaves your machine except Discord's
own activity heartbeat. Turn it off anytime and your profile goes quiet
instantly.

One Discord setting to check: enable **“Display current activity as a status
message”** (User Settings → Activity Privacy) or Discord hides the activity
from everyone.

### Under the hood

The presence payload is built in the main process from the same playback
snapshots the mini player uses, with seek- and pause-aware resends so the
progress bar never drifts. The connection backs off quietly (5s → 60s) while
Discord is closed and re-authenticates its saved session across restarts.
