# Release notes — v0.6.1 (draft, ready to paste into the GitHub release)

**Release title:** `0.6.1 — Fonts & Import Your Music`

**After tagging v0.6.1** (the workflow builds everything and publishes the
draft automatically), set the title and body:

```bash
gh release edit v0.6.1 --title "0.6.1 — Fonts & Import Your Music" --notes-file docs/release-notes-v0.6.1.md
```

---

# Fonts & Import Your Music

**0.6.1** brings a new type system and a way to bring your playlists with you.
Paste a YouTube Music or Spotify link and Wavy builds the playlist in your
Library.

## What's new

### Import Your Music

The Library has a new **Import Your Music** section. Paste a playlist, album
or song link from YouTube Music, YouTube or Spotify — one per line — and press
**Import**.

- **YouTube links** resolve straight to playable tracks.
- **Spotify links** are read first, then every song is matched to its audio
  version on YouTube Music. Songs that can't be matched are kept on the
  playlist and labelled as unmatched, so nothing silently disappears.
- Imported playlists are saved to **Playlists**. Open one to download its
  audio for offline listening; you can cancel a download or remove the files
  at any time.
- Pasting a link you've already imported returns the saved playlist instead
  of matching it again.

Link handling is forgiving: trailing share parameters (`?si=…`), `youtu.be`
short links and locale segments all work.

### New fonts

Wavy's type has been redrawn:

- **Work Sans** is the new interface and body face, with a variable weight
  range for the reading text and the readouts.
- **Staatliches** is the display face for headings.

Both are embedded in the app, so they render the same offline and in the
packaged build, with no network fetch.

## Playback

- **Lossless streams recover instead of stopping.** When a lossless source
  fails partway through a song, Wavy now retires that source for a short
  cooldown and moves on to the next one, resuming at the same position. The
  player no longer replays from the start or stalls on a dead range request.
- **Faster reroutes.** A source that hangs is dropped after a short timeout
  rather than holding the song up.

## Security and reliability

- Privileged app channels accept calls only from Wavy's own windows.
- The renderer's content security policy is tighter, and the dev server
  listens on loopback only.
- Lyrics parsing fixes for TTML and KuGou results, so line spacing and
  words stay intact.
- Release builds pin their GitHub Actions to full commit SHAs.

## Notes

- Discord Rich Presence works as in 0.6.0. The Discord account sign-in row
  appears only in builds that include Wavy's built-in Discord application
  secret, and is hidden otherwise.
