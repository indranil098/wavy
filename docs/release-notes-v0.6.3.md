# Wavy 0.6.3 — security hardening, stream & lyrics fixes, website refresh

## Security
- Packaged builds no longer enable Chromium's remote-debugging port (`app.isPackaged` gate replaces the runtime `NODE_ENV` check).
- Egress policy hardened: IPv4-mapped IPv6 literals, deprecated IPv4-compatible/NAT64 forms, trailing-dot hostnames and unparsable colon hosts are now blocked.
- All session permission requests are deny-by-default. The app keeps only `clipboard-sanitized-write` and `speaker-selection`; the Google sign-in partition (`persist:wavy-auth`) gets no permissions at all.
- Every untrusted fetch is redirect-safe (each hop re-validated against the egress policy) and response bodies are size-capped. Add-ons, the lossless registry, JioSaavn, Spotify embeds, lyrics providers and YouTube Music lyrics use the Node-fetch wrapper; the stream proxy, offline downloads, `opus-bytes` and the updater metadata use a Chromium-stack wrapper built on `net.request`.
- `wavy:imgdata` is https-only on an artwork-host allowlist with a byte-bounded cache; JioSaavn URLs pass the same policy.
- Add-on install/probe, library load and playback now share one egress policy (public https only; local sources need the explicit `WAVY_ALLOW_LOCAL_SOURCES=1` dev opt-in).
- Sign-in and splash windows have navigation/window-open guards; the auth window may only roam Google/YouTube hosts.
- Electron fuses disable `runAsNode`, `NODE_OPTIONS` and Node inspector flags in packaged builds.
- Discord token requests and updater release metadata are wrapped by the same fetch policy.

## YouTube Music & lyrics
- Content PO tokens are passed through youtubei.js's `po_token` option (Music client and iOS fallback) with an automatic no-token retry; `pot=` remains on the media URL.
- Lyrics tiers are fetched concurrently with deterministic registry-order selection, a stalled-source cooldown, and keyed cache separation; the optional BetterLyrics API key can be set in Settings (stored locally in the library).

## Terminal (Wavy Terminal 0.1.1)
- Self-updater now compares the terminal package version from the release asset name instead of the desktop release tag, ending the perpetual "update available" loop on every desktop release.

## Website
- Re-computed landing-page CSP hashes (index inline script and credits inline style run again).
- `.assetsignore` keeps drafts, tooling and demo/lab pages out of the deployed asset tree; `_headers` adds `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and a `frame-ancestors`/`object-src`/`base-uri`/`form-action` CSP header.
- Website refresh and new asset kits included.

## Other
- Removed the dormant `.sflx` prototype, dead `wavy.opusUrl` bridge method, unreferenced `web/script.js`, and four unused dependencies.
- Extracted the pure YouTube Music parsers (`youtubeParse.ts`) with unit tests; added navigation-policy, trusted-sender, registry-egress, HTTP-policy, lyrics-pick and website-CSP tests (353 tests across 41 files).
- Removed the dormant Android prototype (`mobile/`) from the tree.
- README refreshed; old `SECURITY-AUDIT.md` marked superseded by `docs/audit-2026-12-22.md`.
