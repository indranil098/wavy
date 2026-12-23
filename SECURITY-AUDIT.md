# Wavy — security audit

> **Superseded (2026-12-22):** findings in this v0.4.11 report were re-checked against v0.6.2 in
> [`docs/audit-2026-12-22.md`](docs/audit-2026-12-22.md), which includes the current status of
> every W/H/V item below and the P0/P1 fixes since applied. Keep this document as the historical
> v0.4.11 record.

| | |
|---|---|
| Target | Wavy 0.4.11, Electron desktop player (`F:\Wavy-music`), plus the Android app and landing site in the same tree |
| Revision | `53065dba22dbdb1e93bfcc02f37af447c1e9fd25` (tag `v0.4.11`), with the pre-existing uncommitted working-tree edits listed in Appendix C |
| Audit date | 2026-12-04 |
| Framework | Cloudflare [`security-audit-skill`](https://github.com/cloudflare/security-audit-skill), six-phase workflow |
| Method | Manual source review and data-flow tracing. No dynamic execution, no fuzzing, no CVE feed. |
| Changes made | None. This document is the only file created; nothing in the working tree was modified. |

---

## 1. Summary

Wavy's Electron hardening is better than most desktop apps of this size. `contextIsolation` is on and `nodeIntegration` is off in every window, the preload exposes a fixed list of named methods instead of `ipcRenderer`, every local page ships a CSP with `script-src 'self'` and no `unsafe-eval`, auth cookies are encrypted through `safeStorage` and the app refuses to persist a session when the OS keyring is unavailable, and the peer-to-peer room protocol is bounded and type-checked. No HTML-injection sink, no `shell.openExternal`, no `<webview>`, and no command-execution path from the renderer were found. Dependencies are lockfile-pinned, CI runs `npm ci` plus the full check suite before packaging, and the project declares no `postinstall` script.

No critical or high-severity issue was found, and no unauthenticated remote party can reach the app's privileged layer today. Seven lower-severity issues are reported. Two share a root cause — the main process trusts whatever the renderer sends it:

1. **`wavy:imgdata` is an arbitrary-URL fetch in the main process** (`src/main/ipc.ts:426`). It accepts any scheme, including `file:`, and returns the body base64-encoded to the caller. Nothing in the real renderer calls it: it is dead privileged code that would turn any future renderer compromise into local file disclosure.
2. **A renderer-supplied `videoId` is interpolated into a filesystem path** (`src/main/analysis/analyzer.ts:107`), so `../wavy-auth` overwrites the encrypted cookie blob and, more generally, any `.json` file the user can write.

Both require script execution in a Wavy window, and this audit found no path from remote content to that. They are still boundary failures under Electron's own threat model — the renderer is the untrusted content layer — and both are cheap to close (delete the handler, validate an id).

### Findings

| ID | Finding | Severity | Verdict |
|---|---|---|---|
| W-01 | `wavy:imgdata` fetches any URL (including `file:`) in main and returns the bytes | **Medium** | Confirmed (code); file arm needs runtime validation |
| W-02 | Add-on playback URLs are fetched by main with no destination policy; the scheme returns them with `ACAO: *` | **Low** | Confirmed |
| W-03 | Path traversal through the analysis cache key (`videoId`) | **Low** | Confirmed |
| W-04 | Remote player JavaScript is evaluated with `new Function` in main | **Low** | Confirmed; impact conditional on upstream trust |
| W-05 | Every IPC endpoint trusts its sender; the PiP window gets the full bridge | **Low** | Confirmed |
| W-06 | Android: exported media service, backups enabled, release build unminified and unsigned | **Low** | Confirmed |
| W-07 | Landing page loads a third-party CDN script without SRI or CSP | **Low** | Confirmed |

Severity is impact × likelihood for this product's actual exposure, not a CVSS score. Findings that only matter after a second, unestablished compromise are marked and rated accordingly in their entries.

### What is already right

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox` pinned per window: `src/main/index.ts:98-105`, `src/main/pip.ts:135-142`, `src/main/providers/poToken.ts:27-32`, `src/main/providers/auth.ts:131-136`.
- The preload exposes named methods only — no raw `ipcRenderer`, no `require`, no `process` (`src/preload/index.ts:19-135`).
- CSP on all three local pages: `script-src 'self'`, no `unsafe-eval`, thumbnail hosts allowlisted, `media-src wavy-stream:` (`src/renderer/index.html:6-9`, `pip.html:6-9`, `mock.html`).
- Cookie handling: `safeStorage`-encrypted bundle, refuses to store when encryption is unavailable, auth window sandboxed with no preload (`src/main/providers/auth.ts:66,103-104,145,126-137`).
- Room protocol sanitisation: bounded queue, strict id regex, thumbnail host allowlist, unknown kinds dropped (`src/renderer/src/room/protocol.ts:13-28,83-105,134,243`).
- No `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function` in `src/renderer` (grep).
- No `shell.openExternal`, `webview`, `webSecurity: false`, or `allowRunningInsecureContent` anywhere in `src/`.
- Add-on bases normalised to https, with http allowed only on loopback/private/`.local`, and re-sanitised on every load and patch (`src/shared/addons.ts:157-181`, `src/main/library.ts:53-86,176-192`).

---

## 2. Scope

**In scope**

- Electron main process: window creation, the `wavy-stream` protocol, IPC handlers, the update service, filesystem state, and the YouTube/Monochrome/JioSaavn/add-on providers.
- Both preload bridges and the renderer (React 19 / Zustand), including the PiP card.
- The Android app in `mobile/` (manifest, Gradle, data layer, playback service).
- The static landing site in `web/` and the release pipeline in `.github/workflows/release.yml`.

**Out of scope, and why**

- YouTube/Google APIs, public Nostr relays, NewPipeExtractor, and hosted add-ons are third parties by design. Their compromise is discussed only where Wavy amplifies it (W-02, W-04).
- The user's OS account and physical access; an attacker already running code as the user owns the app's files anyway.
- No CVE/advisory sweep of `node_modules` was possible in this environment. Dependency risk was reviewed structurally instead: lockfile pinning, install scripts, unpacked packages, and the update channel.
- No code was executed. Every claim is source-grounded; claims that depend on runtime behaviour are in §6 rather than stated as fact.

## 3. Architecture and trust boundaries

```
   YouTube / Google APIs        GitHub Releases            community add-on hosts
          ^   ^                       ^                            ^
          |   | https                 | https + latest.yml + sha512| https (stream URLs)
  +-------+---+-----------------------+----------------------------+-------------+
  | Electron main process (Node.js, full OS authority)                          |
  |  providers/*  resolver.ts  streamSources.ts  updater.ts  library.ts         |
  |  protocol.handle('wavy-stream')     ipcMain.handle x35 / ipcMain.on x11     |
  +------^--------------------------------------------^-------------------------+
         | contextBridge 'wavy' (named methods)       | narrow PipBridge
   +-----+------+                               +-----+------+
   | main window|                               | PiP card   |
   | React      |                               | React      |
   +-----^------+                               +------------+
         | trystero data channels / WebRTC
   other Wavy peers (untrusted; the six-character room code is the invitation)
```

**Principals and what they can reach**

| Principal | Trust | Reaches |
|---|---|---|
| Main process | Full OS authority, holds decrypted cookies in memory | Filesystem, network, child processes |
| Main window renderer | Untrusted content layer by Electron's model; app code in practice | The whole `wavy` bridge |
| PiP renderer | Same | Same bridge (see W-05) |
| Auth window (`music.youtube.com`) | Third-party page | No preload, sandboxed; its cookies land in `persist:wavy-auth` |
| Attest window (local `attest.html`) | App code | `wavyAttest` bridge; BotGuard talks to Google |
| Room peers | Untrusted | Sanitised control intents; host applies playback commands |
| Add-on hosts | Untrusted, user-installed | Their JSON shapes playback; their returned URL is fetched by main |
| GitHub Releases | Update trust root | `latest.yml` + sha512 over the same HTTPS origin; Windows/macOS artifacts unsigned (H-05) |

**Boundaries walked in this audit**

1. Renderer to main: 46 IPC endpoints, no sender or frame validation.
2. Main to network: `net.fetch`/undici/youtubei.js, with no destination policy beyond add-on *base* normalisation.
3. Main to local disk: library, analysis cache, log, auth blob, PiP bounds.
4. Network bytes to executable JavaScript: the youtubei.js `Platform.shim.eval` hook (W-04).
5. App to add-on hosts: user-pasted manifest, then add-on-supplied playback URLs (W-02).
6. Peer to host: room intents, sanitised but semantically powerful by design.
7. Build to installed app: NSIS/AppImage/dmg and the GitHub feed, unsigned on Windows/macOS (H-05).
8. Android OS to app: exported `PlaybackService`, `allowBackup` (W-06).

---

## 4. Findings

### W-01 — `wavy:imgdata` fetches any URL from the main process and returns the bytes

**Severity** Medium · **Verdict** Confirmed (code); the `file:` outcome needs runtime validation (V-01)

**Location** `src/main/ipc.ts:422-445`; bridge `src/preload/index.ts:73`.

```ts
ipcMain.handle('wavy:imgdata', async (_e, url: string) => {
  const hit = imgCache.get(url);
  if (hit) { /* … */ }
  const res = await net.fetch(url);          // no scheme / host / size check
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${ct};base64,${buf.toString('base64')}`;
});
```

Nothing validates `url`. Electron's `net.fetch` uses Chromium's network stack and supports `file:` requests by default (see `docs/api/net.md`), so a page inside Wavy can do `wavy.imgdata('file:///C:/Users/<user>/.ssh/id_ed25519')` and receive the file base64-encoded. `http://127.0.0.1:<port>/…`, intranet hosts, and cloud metadata endpoints are equally reachable; the main process supplies no origin, cookie, or referrer context. The response is buffered whole in main and kept in a 200-entry in-memory cache with no per-entry size cap, so a large file or a slow infinite response is also a memory-exhaustion lever.

**Precondition.** Script execution in a Wavy window. No route from remote content to that was found: the renderer has no injection sink, no `<webview>`, and the only remote-origin window (auth) has no preload. So this is not an independently remote bug. It is rated Medium rather than Low because the primitive is a full confidentiality read (keys, wallets, browser profiles) and because it is unused — nothing in `src/renderer` calls `imgdata`; only the browser mock implements it (`src/renderer/src/mock/wavyMock.ts:352`), so deleting it has no product cost.

**Fix.** Delete the handler and the bridge method. If a thumbnail proxy is ever needed, accept only `https:` on `i.ytimg.com`/`i9.ytimg.com`/`yt3.*`, cap the body (a few MB), reject non-image content types before buffering, and drop the cache or bound it by bytes.

---

### W-02 — Add-on playback URLs are fetched by main with no destination policy, and the privileged scheme hands the bytes back with `Access-Control-Allow-Origin: *`

**Severity** Low · **Verdict** Confirmed

**Locations**

- `src/main/providers/streamSources.ts:957-960` — `replyUrl()` accepts any `https?://` string.
- `src/main/index.ts:237-296` — the `wavy-stream` handler fetches `stream.url` through `net.fetch` (line 285).
- `src/main/index.ts:67-81` — the scheme is registered `standard`, `stream`, `supportFetchAPI`, `corsEnabled`, `bypassCSP`.
- `src/main/index.ts:257-261` — every response carries `Access-Control-Allow-Origin: *`.
- `src/shared/addons.ts:173-181` — install-time base must be https, or http on loopback/private.

The add-on design is explicit that add-on replies cannot run code (`src/shared/addons.ts:7-8`: “a resolved URL is fetched by the main-process stream proxy exactly like any other source, so a hijacked reply still cannot run code”). That is true, and it is not the risk. The risk is that the *destination* of the second fetch is entirely the add-on's choice. A user pastes a manifest URL; from then on, the add-on's `/stream` reply names a URL and the main process requests it, with the renderer's Range header, no allowlist, and no method restriction. A malicious or compromised add-on can aim main at `http://127.0.0.1:<port>/admin/...`, a router page, or any LAN host. Because the scheme is CORS-enabled, CSP-bypassing, and carries `ACAO: *`, any script that can call `fetch('wavy-stream://s/<videoId>')` reads the response cross-origin.

**Impact today** — blind request forgery against local/LAN services (GET/HEAD with `Range`) driven by an add-on the user installed. Reading the response needs renderer script, so full exfiltration is gated on W-01's precondition. This is rated Low for that reason.

**Fix.**

- In `replyUrl`, require `https:` unless the URL's host equals the add-on's own base host (or a host the user explicitly approved for that add-on). Reject loopback, link-local, unspecified, and RFC1918 literals before fetching.
- Scope the scheme: drop `bypassCSP` (the page CSP already permits `media-src wavy-stream:`), and replace `ACAO: *` with the app's own origin (or `null` for the file origin). Keep `corsEnabled` only if Web Audio still needs it.
- Consider a per-add-on confirmation when an install's replies start naming hosts outside its base.

---

### W-03 — Path traversal through the analysis cache key

**Severity** Low · **Verdict** Confirmed

**Locations** `src/main/ipc.ts:288-300` (input), `src/main/analysis/analyzer.ts:103-141`.

```ts
function fileFor(videoId: string): string {
  return join(dir(), `${videoId}.json`);   // dir() = userData/analysis
}
// writeCache: fs.writeFileSync(fileFor(analysis.videoId), JSON.stringify({...}))
```

`videoId` arrives from IPC and is only string-coerced. `join` normalises `..`, so `videoId = "../wavy-auth"` resolves to `userData/wavy-auth.json` — the `safeStorage` cookie blob — and `"../../.."` escapes userData entirely, always with a `.json` suffix. The attacker does not control the bytes (the payload is the fixed analysis schema), but overwriting `wavy-auth.json` forces a sign-out and destroys the stored session, and any `.json` file the user can write can be clobbered. `getAnalysis()` reads back arbitrary `*.json` paths too, though the result must parse as an analysis object.

**Fix.** Validate `videoId` against the same shape the room protocol already enforces (`/^[A-Za-z0-9_-]{6,24}$/`, `src/renderer/src/room/protocol.ts:83`) at the IPC boundary, and assert `path.resolve(file).startsWith(dir() + path.sep)` inside `fileFor`. Hash the id for the filename if the shape rule is ever relaxed.

---

### W-04 — Remote player JavaScript is evaluated in the main process

**Severity** Low · **Verdict** Confirmed; severity depends on upstream trust

**Location** `src/main/providers/youtube.ts:12-14`.

```ts
// youtube.js (v18) requires a JS evaluator for deciphering stream URLs.
(Platform.shim as { eval: unknown }).eval = async (data: { output: string }) =>
  new Function(data.output)();
```

youtubei.js needs to evaluate the player's signature code, and Wavy hands it `new Function` on player JavaScript fetched from YouTube. That code runs with full Node authority in the main process — no VM, no context, no timeout — in the same process that serves `wavy-stream` and holds the decrypted cookie bundle. Chromium's sandbox does not apply to `new Function`.

The realistic threat is not “YouTube attacks Wavy”. It is that this is the one place where network bytes become code. A TLS-interception proxy the user was talked into installing, a compromised Google edge, or a tampered dependency (youtubei.js is `asarUnpack`ed and therefore user-writable, `electron-builder.yml:24-26`) all escalate from “wrong song” to “arbitrary code in main”. The hook is unconditional, so nothing avoids it.

**Fix.** Run deciphering in a hidden window or `utilityProcess` without Node integration, or in a `vm` context with `codeGeneration: { strings: false, wasm: false }` and no `require` (the dormant `sflx` runtime shows the shape, `src/main/sflx/runtime.ts`). At minimum, cap `data.output` and wrap the evaluation so a bad payload fails one candidate instead of crashing the player.

---

### W-05 — Every IPC endpoint trusts its sender, and the PiP window receives the full bridge

**Severity** Low · **Verdict** Confirmed

**Locations** `src/main/ipc.ts` (35 `ipcMain.handle`, every one `(_e, …)`); `src/main/pip.ts:272-311` (handlers); `src/main/pip.ts:135-142` (PiP uses the same preload); `src/preload/index.ts:19-135` (full API).

No handler checks `event.senderFrame`, so the trust decision is only “which window sent this”. Two windows hold the bridge: the main window and the PiP card. The PiP card renders a snapshot produced by the main renderer, yet it can call `authDisconnect`, `libraryPatch`, `updaterInstall`, `imgdata`, `resolve`, and everything else. There is also no `will-navigate` or `setWindowOpenHandler` guard anywhere in `src/` (grep), so if either window is ever navigated, or a child window / `<webview>` is ever added, the new content inherits the bridge with no second line of defence.

**Fix.** Validate `event.senderFrame?.url` against the app's renderer origin (and `parent === null`) in every handler; give the PiP window its own preload that exposes only `PipBridge` (`src/renderer/src/pip/bridge.ts`); add `will-navigate` and `setWindowOpenHandler(() => ({ action: 'deny' }))` to both windows.

---

### W-06 — Android: exported media service, backups enabled, release build unminified and unsigned

**Severity** Low · **Verdict** Confirmed

**Locations** `mobile/app/src/main/AndroidManifest.xml:12` (`allowBackup="true"`, no `dataExtractionRules`), `:32-36` (`.playback.PlaybackService`, `android:exported="true"`, Media3 `MediaSessionService` filter), `mobile/app/build.gradle.kts:24-25` (`isMinifyEnabled = false`, no signing config).

- **Exported service.** This is what lets the system media UI and other controllers bind at all, but the default `onConnect` accepts every controller, so any app on the device can bind and drive playback or read the current item's metadata without a permission. Either accept that (it is what media sessions are for) or enforce a controller-package allowlist.
- **Backups.** `adb backup` and cloud backup can pull `SharedPreferences` (settings, history, keeps). No credentials are stored there today (`data/Settings.kt`, `data/History.kt` are plain prefs), so this is listening data, not account takeover. `android:allowBackup="false"` or an extraction-rules file excluding `sharedpref` is the cheap fix.
- **Release build.** Unminified and without a signing config, so the release APK is unsigned and cannot be updated or verified; R8 also makes instrumentation harder. Add a release signing config and `isMinifyEnabled = true` before the Android app ships.

---

### W-07 — Landing page loads a third-party CDN script without SRI or CSP

**Severity** Low · **Verdict** Confirmed

**Location** `web/index.html:256`.

```html
<script src="https://unpkg.com/lenis@1.1.18/dist/lenis.min.js" defer=""></script>
```

No `integrity`, no `crossorigin`; unpkg resolves that path from a mutable package/CDN. Compromise of the package or the CDN yields arbitrary script on Wavy's public site — fake download links, redirects — with no credential context to steal. The deployed Worker has no CSP either (`web/wrangler.jsonc` configures assets only, and `index.html` carries no CSP meta); `web/script.js` uses no dynamic sinks, so the gap is the third-party script, not local code.

**Fix.** Vendor the scroll library into `web/assets/` (it is small) or add `integrity` + `crossorigin="anonymous"`. Add a CSP response header in `wrangler.jsonc` once assets are stable.

---

## 5. Hardening observations

These are not findings — they need no fix for the app's current exposure, but each is a cheap way to shrink the next one.

**H-01 — CSP is good but incomplete.** Add `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, and `form-action 'none'` to the three page policies; consider removing `style-src 'unsafe-inline'` when the inline style usage allows. `bypassCSP` on `wavy-stream` is redundant given `media-src wavy-stream:` and should go (also part of W-02).

**H-02 — `sandbox: false` on all windows.** It is forced by the ESM preload (`index.mjs`). A CommonJS preload with `sandbox: true` for the main window would restore the OS-level renderer sandbox; the attest window is the best candidate to move into a `utilityProcess`.

**H-03 — No permission handler.** `session.setPermissionRequestHandler` / `setPermissionCheckHandler` are never installed, and Electron's default is to approve permission requests. The auth window loads `https://music.youtube.com` (`src/main/providers/auth.ts:195`), so first-party Google script can request camera/mic/notifications and be granted without a prompt. Deny by default.

**H-04 — No navigation or window-open guards.** See W-05. Add them even though both bridge windows load local files today.

**H-05 — Update channel trusts HTTPS and a hash, not a signature.** Windows and macOS builds are unsigned (`electron-builder.yml:32-36,47-54`; `CSC_IDENTITY_AUTO_DISCOVERY: false`, `.github/workflows/release.yml:52`), so electron-updater's publisher check has nothing to verify and `latest.yml`'s sha512 from the same origin is the only integrity control. macOS auto-update is effectively off (`identity: null`). Windows code signing (OV/Trusted Signing) and Developer ID + notarization are the real fix.

**H-06 — Logs are useful and clean.** `wavy.log`/`updater.log` record titles, ids, hosts, and error text; `console.log` stays in production. Every log call in `src/main` was inspected and none interpolates a cookie, token, or Authorization value — only presence/booleans. Keep it that way and gate the chatty lines behind a debug switch.

**H-07 — The dormant `.sflx` runtime is not a boundary.** `src/main/sflx/*` is untracked and unreferenced; it `vm`-sandboxes add-on code with `codeGeneration` off but also calls `execFileSync(process.execPath, …)` and gates network by a manifest-declared `permissions.network` list. Self-declared permissions are not a security control. If it revives, the user must approve the manifest at install time and fetches must still be destination-checked (W-02).

**H-08 — Unbounded IPC inputs.** `wavy:analysis` accepts a `Float32Array` of any length (structured-clone allocation in main, then a 45 s worker); `wavy:addon:probe` fetches any https URL with a 6 s timeout and parses unbounded JSON; `wavy:track-durations`/`wavy:track-meta` fan out to 24 YouTube lookups per call with no rate limit. Cap PCM length, cap probe/addon bodies, and debounce the metadata fan-out.

**H-09 — The room is not a confidentiality boundary.** Six characters from a 32-symbol alphabet is 32^6 ≈ 1.07 × 10^9 codes, the code is the entire invitation, and signalling rides public Nostr relays. Anyone with the code — or who brute-forces a captured handshake offline — joins, sees the queue, and can drive the host's transport; the engine applies `control` intents from any peer by design (`src/renderer/src/room/engine.ts`). Say so in-product instead of implying privacy.

**H-10 — Android release hygiene.** No `networkSecurityConfig` (fine: targetSdk 36 denies cleartext by default), plaintext prefs with no secrets today, and `android.util.Log` diagnostics of search queries. Add the signing config, R8, backup rules, and strip verbose logs for release.

**H-11 — Unpacked dependency and post-pack mutation.** `youtubei.js` is `asarUnpack`ed and its manifest is rewritten after packing (`electron-builder.yml:24-26`, `scripts/afterPack.cjs`). Both are integrity smells in a per-user install directory; keep the mutation minimal and hash the unpacked tree at startup if local tampering ever enters the threat model.

**H-12 — Landing-site hygiene.** SRI/CSP (W-07). `.assetsignore` and `wrangler.jsonc` serve the directory as static assets; confirm no source maps or `node_modules` ever land there (they do not today).

---

## 6. Needs-validation register

These depend on runtime behaviour that was not exercised. They carry no severity on purpose.

| ID | Open question | What would settle it |
|---|---|---|
| V-01 | Does `net.fetch('file:///…')` succeed in the packaged app on all three platforms and return the file body? | One run of the built app calling `wavy.imgdata` on a known file (W-01). Electron docs say `file:` is supported by default; not executed here. |
| V-02 | Is `Platform.shim.eval` hit on every playback, or only for some ciphers? | Instrument the shim and play PO-token and non-PO-token tracks (W-04). |
| V-03 | Does the Linux build fall back to `basic_text` for `safeStorage`, and does `auth.ts` then refuse to persist? | Run on a Linux box with no keyring; `auth.ts:66,145` already refuses when encryption is unavailable. |
| V-04 | Does the auth window (remote origin, `sandbox: true`, no preload) have any IPC path, and can `music.youtube.com` navigate it away? | Confirm `attest.ts`'s surface and add a navigation guard; the window has no preload today. |
| V-05 | Which controller packages does Android admit to the exported `PlaybackService` without an explicit `onConnect` policy? | Device test on Android 16 with a third-party MediaController. |
| V-06 | On an unsigned NSIS build, what does electron-updater do when `publisherName` is absent — verify or skip? | Read `electron-updater`'s `NsisUpdater` path or test with a modified feed. |

---

## 7. Rejected candidates

Recorded so the next audit does not re-walk them.

| ID | Candidate | Why it is not a finding |
|---|---|---|
| R-01 | Renderer XSS | No `dangerouslySetInnerHTML`/`innerHTML`/`document.write` in `src/renderer`; React escapes track metadata; CSP `script-src 'self'`. `web/assets/*/*.js` `innerHTML` only writes the kit's own `fragment.html` and static icon strings. |
| R-02 | Command execution from IPC | No `child_process`/`execFile`/`spawn` under `src/main` outside the dormant `sflx` folder; no endpoint takes a command string. |
| R-03 | Arbitrary file read through `wavy-stream://` | The handler treats the path as a video id, resolves it through the provider cache/YouTube, and never joins it to a filesystem path; add-on replies must match `https?://` and are fetched, not read from disk. |
| R-04 | Path traversal in library / downloads / settings | Fixed filenames in `library.ts`; Android downloads build `<filesDir>/kept/<videoId><ext>` from an id returned by YouTube; add-on bases normalised and re-sanitised. |
| R-05 | Prototype pollution via `wavy:library:patch` | Shallow spread over a typed object, `settings.addons` re-sanitised, no recursive merge or `Object.assign` of attacker keys onto prototypes. |
| R-06 | `shell.openExternal` abuse | Not used anywhere in `src/`. |
| R-07 | Credentials in logs | Every log call in `src/main` inspected: cookie/token values are never interpolated. |
| R-08 | Relay eavesdropping on room audio | Audio never crosses the relay; data channels carry control only, and WebRTC media is DTLS-SRTP. |
| R-09 | Add-on code execution | Add-ons are JSON over HTTP; replies are type-checked and the URL is fetched, never evaluated. |

---

## 8. Coverage ledger

| Area | Files / lines | Depth | Notable coverage |
|---|---|---|---|
| `src/main` | 26 / 6,751 | Entry points, IPC, protocol, resolver, updater, library, auth, log, net read in full; provider parsing sampled | 1,800-line `youtube.ts` read around stream resolution, auth, and the shim; parsing helpers sampled |
| `src/preload` | 2 / 145 | Full | Both bridges, exposed method list |
| `src/renderer` | 83 / 18,914 | Room protocol/engine, store persistence, CSP pages, PiP bridge read in full; components sampled | No injection sinks; `wavy-stream` URL construction; localStorage use |
| `src/shared` | 15 / 1,271 | Full | Add-on normalisation, feed/like helpers, PiP types |
| `mobile` | 44 / 6,774 | Manifest, Gradle, data layer, playback service read; UI sampled | No cleartext config; plaintext prefs; exported service |
| `web` | 29 / 11,052 | Entry points, script, deploy config; assets sampled for sinks | Third-party script, no CSP |
| `test` | 23 / 2,530 | Indexed | Room code/protocol, sources, sflx, analysis core; no security tests |
| Build / CI | 5 configs | Full | `electron-builder.yml`, `release.yml`, `electron.vite.config.ts`, `afterPack.cjs`, `wrangler.jsonc` |
| Dependencies | lockfile | Structural | 3 install-script packages (`esbuild`, `electron-winstaller`, `fsevents`); no project `postinstall`; no advisory sweep |

**Not covered:** runtime behaviour, fuzzing, Android build, network capture, CVE/advisory databases, and anything behind Google sign-in (no account was used).

---

## 9. Remediation plan

**P0 — small diffs, do now**

1. Delete `wavy:imgdata` and its bridge method (W-01).
2. Validate `videoId` before `fileFor`, and assert the resolved path stays inside the cache directory (W-03).
3. Reject non-https and loopback/private destinations for add-on playback URLs; drop `bypassCSP`; narrow `ACAO` (W-02, H-01).

**P1 — next release**

4. Sender/frame validation on every handler; a PiP-only preload; navigation and window-open guards (W-05, H-04).
5. Deny all permission requests (H-03).
6. SRI + CSP on the landing page (W-07).

**P2 — before a store release**

7. Move player-JS evaluation off the main process (W-04).
8. Code signing (Windows) and Developer ID + notarization (macOS), then re-enable update verification (H-05).
9. Android: backup rules, R8, release signing, controller policy (W-06, H-10).

**Documentation** — state the room's trust model plainly (H-09).

---

## Appendix A — Evidence index

| Claim | Evidence |
|---|---|
| Privileged `wavy-stream` scheme with `corsEnabled`/`bypassCSP` | `src/main/index.ts:67-81` |
| Window isolation settings | `src/main/index.ts:98-105`, `src/main/pip.ts:135-142`, `src/main/providers/poToken.ts:27-32`, `src/main/providers/auth.ts:131-136` |
| Unvalidated image proxy | `src/main/ipc.ts:426-445`, `src/preload/index.ts:73` |
| Protocol handler fetches upstream without destination policy | `src/main/index.ts:237-296` (fetch at `:285`) |
| ACAO wildcard on stream responses | `src/main/index.ts:257-261` |
| Add-on URL acceptance | `src/main/providers/streamSources.ts:957-960`; probe `:931-955`; JSON fetch `:765-784` |
| Add-on base rules | `src/shared/addons.ts:157-181`, `src/main/library.ts:53-86` |
| Analysis path built from input | `src/main/ipc.ts:288-300`, `src/main/analysis/analyzer.ts:103-141` |
| Remote JS evaluation | `src/main/providers/youtube.ts:12-14` |
| IPC endpoints and absence of sender checks | `src/main/ipc.ts` (35 `handle`), `src/main/pip.ts` (7), `src/main/providers/poToken.ts` (2); all `(_e, …)` |
| PiP shares the preload | `src/main/pip.ts:135-142` |
| CSP pages | `src/renderer/index.html:6-9`, `src/renderer/pip.html:6-9`, `src/renderer/mock.html:6-9` |
| Cookie storage | `src/main/providers/auth.ts:11,66,103-104,145,195` |
| Room sanitisation | `src/renderer/src/room/protocol.ts:13-28,83-105,134,243` |
| Stream URL construction in renderer | `src/renderer/src/store.ts:646,1825,1913` |
| Updater behaviour | `src/main/updater.ts:158-160,192-244` |
| Packaging/signing | `electron-builder.yml:24-30,32-36,47-54`; `.github/workflows/release.yml:18-19,45-52` |
| Android manifest / Gradle | `mobile/app/src/main/AndroidManifest.xml:12,22-36`; `mobile/app/build.gradle.kts:14-15,20-25` |
| Landing-page script | `web/index.html:256`; `web/wrangler.jsonc` |
| Logging | `src/main/log.ts:12,20-38`; updater log `src/main/updater.ts:35-65` |
| Header-size bound | `src/main/net.ts:17,27` |

## Appendix B — Method

The six phases of the Cloudflare skill, as applied:

1. **Reconnaissance** — architecture inventory built from the tracked file list (249 files) and a read of every entry point, window, scheme registration, and build config.
2. **Coverage-led hunting** — attack classes walked in order: Electron/IPC, custom protocol and CORS, filesystem paths, network fetches and SSRF, remote-code evaluation, update and release integrity, room/P2P protocol, Android surface, web surface, dependency supply chain.
3. **Candidate validation** — each candidate traced from the untrusted input to the privileged sink before being written down; anything that depended on unread runtime behaviour was moved to §6.
4. **Structured output** — findings shaped as id / severity / verdict / location / evidence / precondition / impact / fix.
5. **Record verification** — every file:line in Appendix A re-read with a line-numbered read or a targeted search; no claim rests on memory of the code alone.
6. **Target-neutral reporting** — this document. Exploitability is stated separately from severity, and “confirmed” is reserved for complete source traces.

Tooling: `git ls-files` for the inventory and statistics, line-numbered reads and ripgrep-style searches for evidence, and sink inventories (HTML injection, `eval`, `child_process`, navigation guards, permission handlers). No dynamic analysis.

## Appendix C — Working-tree state

The repository was already dirty when the audit began. These changes existed **before** this review and were not touched by it:

- Modified: `mobile/app/src/main/java/dev/wavy/mobile/data/Innertube.kt`, `mobile/app/src/main/java/dev/wavy/mobile/data/Settings.kt`, `mobile/app/src/main/java/dev/wavy/mobile/ui/WavyApp.kt`, `mobile/app/src/main/java/dev/wavy/mobile/ui/player/PlayerSheet.kt`, `web/credits.html`, `web/index.html`, `web/styles.css`.
- Untracked probe artifacts: `mobile/r1.xml` … `mobile/r24.png` (XML/PNG dumps), a stray `$null` file at the repository root.
- Ignored but present: `dev.log`, `out/`, `release/`, `node_modules/`, `.agents/`, `.claude/`, `.commandcode/`, `agent/`, `skills-lock.json`.

The only file this audit wrote is `SECURITY-AUDIT.md`.

## Appendix D — Quick reference for the fixes

```ts
// W-03: bound the cache path
const ID = /^[A-Za-z0-9_-]{6,24}$/;
function fileFor(videoId: string): string {
  if (!ID.test(videoId)) throw new Error('bad video id');
  const file = join(dir(), `${videoId}.json`);
  if (!file.startsWith(dir() + path.sep)) throw new Error('bad path');
  return file;
}
```

```ts
// W-05: validate the frame, once, in a helper every handler uses
function trusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return !!frame && frame.parent === null && frame.url.startsWith(APP_ORIGIN);
}
```

```ts
// W-02: no local destinations, and https unless it is the add-on's own host
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|169\.254\.)/i;
function allowedAddonUrl(url: string, baseHost: string): boolean {
  const u = new URL(url);
  if (PRIVATE.test(u.hostname)) return false;
  return u.protocol === 'https:' || u.host === baseHost;
}
```

*End of report.*
