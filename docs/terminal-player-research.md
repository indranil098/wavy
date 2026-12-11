# Terminal player research — "Wavy, but in the terminal"

**Question:** Can a programmer play YouTube-quality music from a terminal TUI
(alongside their editor) with instant starts and beautiful caching?

**Verdict: Yes. It has been done, repeatedly, and it works well.** Nobody
reinvents audio decoding or YouTube extraction — they all assemble three
existing engines behind a keyboard-driven TUI. The open gap is **Windows**:
almost every existing player is Linux/macOS-only.

---

## 1. Who has done it

| Project | Stack | Notes |
|---|---|---|
| [ytm](https://github.com/MaheshBhushan/yt-music-cli) / [ytm-player](https://github.com/peternaame-boop/ytm-player) (PyPI) | Python Textual + `ytmusicapi` + `yt-dlp` + mpv | "mpv is the only long-running process… started once, idle, with a JSON IPC socket." Vim keys, synced lyrics (LRCLIB fallback), session resume, CLI+IPC control from another terminal, **1 GB LRU audio cache, `prefetch_next` 0–5 tracks**. |
| [TermTube](https://github.com/javierlongoriaroche/termtube) | Rust (`ytmapi-rs`) + mpv JSON-IPC + `yt-dlp` | ~50 MB RAM vs ~500 MB browser/Electron. "yt-dlp resolves the next song in the background so it starts instantly." Linux AppImage + macOS. |
| [rust-ytmusic-cli](https://github.com/afadhili/rust-ytmusic-cli) | Rust Ratatui + `rs-ytmusic-api` + mpv + `yt-dlp` | Search, queue, cache, history, favourites, LRCLIB + YTM lyrics file cache, watch-queue auto-refill. |
| [pova](https://github.com/P0r0ro/pova) | Rust, btop look, port of `cava` | mpv (no window) + yt-dlp + PipeWire tap for its *own* audio visualizer. "Next track is preloaded so albums play gaplessly." **Linux/PipeWire only.** |
| [ytkew](https://github.com/dtdhruv/ytkew) | mpv + yt-dlp (`kew`-inspired) | Truecolor terminal required. **"Windows is not supported yet"**; macOS loses spectrum/media-keys. #1 failure cause: outdated `yt-dlp`. |
| [youtube-music-cli](https://github.com/involvex/youtube-music-cli) | Node TUI + mpv + yt-dlp | `Shift+D` downloads with resume, download manager. |
| [kew](https://github.com/ravachol/kew) | C, local files only | Proves the TUI UX (library, queue, visualizer, album art in terminal) — but plays your disk library, not YouTube. The existing trophies (`cmus`, `ncmpcpp`+MPD) are the same category. |

### The architecture they all converge on

```
┌──────────────────────── TUI (Textual / Ratatui / Ink) ────────────────────────┐
│ search · queue · lyrics · history · vim keys                                  │
└───────┬──────────────────────────┬──────────────────────────┬────────────────┘
        │ InnerTube catalogue      │ resolve URL (background)  │ JSON IPC
        ▼                          ▼                          ▼
   ytmusicapi /              yt-dlp  →  googlevideo       mpv (idle daemon,
   ytmapi-rs /               audio-only format             gapless, seek,
   youtubei.js               (prefetch next N)             volume, output dev)
```

- **Catalogue/auth:** YouTube Music's InnerTube API via a client library. No browser watching needed.
- **Stream resolution:** `yt-dlp` turns a `videoId`/watch URL into a direct `googlevideo` audio URL. **This is the slow step (~0.5–2 s) and the fragile step.**
- **Playback:** one long-lived `mpv --idle` process controlled over its JSON IPC socket (Unix socket on POSIX, named pipe `\\.\pipe\…` on Windows). Gapless, crossfade-ish, seeking and device choice come free.
- **Lyrics:** LRCLIB first, YouTube Music lyrics as fallback, cached to disk as files.
- **Visualizer:** `cava`/PipeWire tap of the player's own output — easy on Linux, hard on Windows/macOS (see §3.5).

## 2. "YouTube quality" reality check

Quality is set by YouTube's formats, not by the player:

- Free ceiling: **itag 251, Opus ≈130–160 kbps @ 48 kHz** (Wavy's Music-client path already picks exactly this — `pickBestAudio` in `src/main/providers/youtube.ts`).
- Premium cookies unlock higher-bitrate AAC/M4A formats *when the client still offers them* — since 2025 YouTube has been removing some behind PO-token enforcement (see yt-dlp PO Token Guide). A terminal player inherits whatever `yt-dlp`/InnerTube returns that week.
- Wavy's lossless FLAC (Monochrome/add-ons) is **not** YouTube Music quality — it's a different source matched by title/artist/duration (`src/main/providers/streamSources.ts`). A TUI can keep it, but it must be an optional upgrade, never on the critical play path.

## 3. What we (Wavy) would do wrong if we ported naively

1. **PO token via hidden Chromium.** `src/main/providers/poToken.ts` spins up a 480×360 `BrowserWindow` to mint a content-bound token per `videoId` (`mintContentPot` in `resolveStreamInternal`, after `getInfo`, 30 s timeout, 60 s window-ready wait). Correct for a desktop app; absurd as the *default* path for a terminal tool whose whole selling point is "lightweight, instant." The terminal players avoid it by picking clients that don't require a token (yt-dlp's PO Token Guide: *"we attempt to download using clients that do not currently require a PO Token"*; Premium+cookies are currently exempt). Wavy already has the path — the iOS-client fallback with plain decipher-free URLs in `getStream`. **Invert the order: no-token client first, BotGuard mint only as last resort, during prefetch — never on click.**
2. **Our cache caches URLs, not music.** `streamCache` (`youtube.ts:1619`) is an in-memory `Map`, capped at 300, 5 h TTL, gone on restart. It saves a re-resolve; it does **not** save bandwidth, does not work offline, and is cold again tomorrow (URLs expire in ~6 h anyway). ytm-player/TermTube cache actual audio bytes on disk — that's what makes replay instant and offline possible.
3. **Nothing prefetches the next track's stream.** Wavy prefetches *collections* (metadata) on hover (`prefetchCollection`, `store.ts:526`) but never resolves the next queue item's URL/audio. Every skip = full `getInfo` + decipher + PO mint, serially. TermTube/pova/ytm all resolve the next 1–5 tracks **while the current one plays** — that, not raw speed, is why their skips feel instant. Note `mpv --prefetch-playlist` alone does **not** fix this: it only opens the next connection; a yt-dlp URL doesn't exist until `ytdl_hook` runs at playback time (mpv issues #6437/#7436). Prefetch must happen in the app, by resolving URLs early.
4. **Too much serial work can sit on the play path.** In `auto` mode the fallback chain is sequential — `enrich()` (extra `getInfo`) → add-on → Monochrome → JioSaavn(search+match each), with per-host circuit breakers (10 min cooldowns). Fine as a background upgrade (current design plays Opus immediately — keep that), fatal if a terminal UI blocks the keypress on it. Rule: **enqueue-time resolution, click-time playback; upgrades swap in silently later, exactly like `upgradeInBackground` does today.**
5. **Electron/WebAudio assumptions don't translate.** `wavy-stream:`, Chromium parallel range requests (the `inflight` dedupe comment), AudioWorklets, essentia analysis and AutoMix are all renderer-coupled. In a terminal, mpv *is* the audio engine: gapless, seek, volume, output device. Don't port AutoMix/analysis to v1. And the cava-style visualizer is the classic trap: pova needs PipeWire, ytkew loses the spectrum off-Linux — on Windows there is no PipeWire tap; you'd need an mpv audio-filter tap or drop the visualizer in v1.
6. **Windows is why everyone else quit.** ytkew: "Windows not supported yet." pova: PipeWire-only. TermTube: Linux/macOS. The gaps are concrete: mpv IPC is a named pipe, `yt-dlp` needs a JS runtime (Node/Deno, which Wavy users have) to solve YouTube's JS challenge, browser-cookie extraction is flaky (prefer a `headers.json`/cookie file or reuse Wavy's existing encrypted session), and Windows media keys/SMTC need extra work (mpv alone won't do it). **A Windows-first Wavy TUI is a genuine differentiator — but it must be designed for named pipes and bundled `mpv`/`yt-dlp` binaries from day one.**

## 4. Caching design — yes, beautiful and fast is possible (three layers)

| Layer | What | Where | TTL / policy |
|---|---|---|---|
| **1. Metadata** | Search results, queue, history, lyrics (LRCLIB/YTM), radio/watch-next | SQLite or JSON on disk | Lyrics/queue: effectively permanent. Search: minutes–hours. |
| **2. Resolved URL** | `videoId → {url, format, quality, source, resolvedAt}` | Disk-persisted (today: memory-only) | ~5 h (URLs die ~6 h), negative-cache failures ~60 s, dedupe concurrent resolves (already in `getStream` — persist it so two terminals share it). |
| **3. Audio bytes** | The actual Opus/AAC/FLAC file | Disk LRU cache dir, `.part` → atomic rename, SQLite index with `lastAccess` | Size-capped (1 GB default like ytm-player; Opus 160 kbps ≈ 4 MB/song ⇒ ~250 songs/GB; FLAC ≈ 25 MB/song ⇒ cap separately or don't byte-cache lossless). Never evict currently-playing or pinned downloads. |

**How a play flows:**

- **Disk hit (layer 3):** mpv opens the local file. ~50 ms to sound, seek is free, works offline. *This* is the "beautifully cached" feel.
- **URL hit + prefetch (layer 2):** next 1–3 queue items were resolved (and PO-minted if needed) during the current track. Skip feels instant even though bytes still stream.
- **Cold miss:** play from the `googlevideo` URL immediately via mpv (never wait for a full download), and *tee* a background `yt-dlp` download into layer 3 in parallel. First play streams; every replay after is a disk hit.

**Latency budget (why it feels fast):** cold-without-prefetch ≈ resolve 0.5–2 s (+PO mint if unlucky) + mpv open ~0.1 s. With next-track prefetch: skip ≈ 0–100 ms. With disk hit: ≈ 50 ms. **~90% of perceived speed comes from prefetch + URL cache; disk bytes add replay/offline wins.**

Housekeeping that makes it "beautiful" rather than leaky: `--cache` sizing in mpv for stream starts, `ytm cache status/clear`-style commands, corrupt/partial entries validated by size+header before reuse (Wavy's `mimeCache` instinct applies), and stale-URL re-resolve on 403 (Wavy's `rerouteOnFailure` pattern).

## 5. Proposed `wavy-tui` MVP (reusing this repo)

```
wavy (existing main-process providers, headless Node — youtubei.js already runs there)
 └─ Ink/TypeScript TUI  ──IPC──▶  mpv --idle (named pipe on Windows)
        │                              ▲
        ├─ resolve: youtubei.js / yt-dlp subprocess (no-token client first)
        ├─ cache: SQLite index + LRU audio dir (layers 1–3 above)
        └─ prefetch: next 1–3 resolves (+byte-download) while playing
```

- **Scope v1:** search, play/queue/next/prev/seek/volume, library + likes from the existing session, synced lyrics pane, disk cache + prefetch. **Out:** AutoMix, visualizer, album art (kitty/sixel optional later), lossless upgrade (keep as background swap, off by default in TUI).
- **Bundle, don't assume:** ship/winget-fetch `mpv` + `yt-dlp` (+ auto-update `yt-dlp` — it's the #1 breakage source everywhere) and require Node/Deno for yt-dlp's JS challenge.
- **Auth:** reuse Wavy's stored session if present; else `headers.json`/cookies file like ytmusicapi tooling. No Google login window inside the TUI.
- **Controls from a second pane:** `wavy play|pause|next|seek +10` talking to the running TUI/mpv (ytm-player pattern) — this is the "programmer keeps coding in the other pane" killer feature, plus tmux-style split.

## 6. Risks

- **Upstream churn is the product's permanent tax:** yt-dlp breaking on a YouTube change is the most common failure in every project above; PO-token enforcement is still tightening. Budget for `yt-dlp -U`/auto-update and graceful degradation, not one-time fixes.
- **ToS/legal:** same unofficial-client footing as Wavy today (personal use, no redistribution). Byte-caching is local playback caching — keep the existing disclaimer posture.
- **Expectation gap:** "YouTube quality" tops out at ~160 kbps Opus for free accounts no matter how good the TUI is. Lossless requires the Monochrome/add-on matching path and its confidence machinery.

---

*Sources: project READMEs/repos linked in §1; yt-dlp PO Token Guide (github.com/yt-dlp/yt-dlp/wiki/Po-Token-Guide); mpv issues #6437/#7436 (`--prefetch-playlist`); Wavy code refs as cited inline.*
