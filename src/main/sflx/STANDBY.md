# `.sflx` packages — standby, not wired

These modules load a Mornye/SpotiFLAC `.sflx` package into a `node:vm`
context, give it the host API it expects (`http.get/post` through a one-shot
Node subprocess, sync `storage`, `utils`, a refusing `session`) and run it in a
worker so its synchronous HTTP never blocks the UI.

It works, but it cannot deliver lossless: every package that has FLAC
(TIDAL, Qobuz, Deezer, Amazon, Spotify) fetches its audio through
`session.signedFetch` to Mornye's attested gateway, which Wavy does not
impersonate. The only package that streams without that gateway is JioSaavn
(320 kbps AAC), and Wavy already has JioSaavn built in.

Nothing imports this folder. No worker is built. Keeping it costs nothing and
it is the shortest path back in if a package ever exposes unsigned audio.

To bring it back:

1. `AddonRef` in `src/shared/addons.ts` gets `kind?: 'http' | 'sflx'` and `file?: string`.
2. `sanitiseAddons` in `src/main/library.ts` passes those two fields through
   (an `sflx://` base is not an http origin, so the normaliser would drop it).
3. `probeAddon` in `src/main/addons.ts` detects a `.sflx` address, calls
   `installSflx(source, join(app.getPath('userData'), 'addons'))` and returns
   the package as an `AddonProbe`.
4. `addonResolve` in `src/main/providers/streamSources.ts` branches on the
   kind and calls search → `getDownloadUrl` → the same liveness gate.
5. `electron.vite.config.ts` adds the rollup input
   `'sflx-worker': resolve('src/main/sflx/worker.ts')` — the client resolves
   the worker as `join(import.meta.dirname, 'sflx-worker.js')`.
6. Settings shows `.sflx package` instead of the base in the add-on row.

`test/sflx.test.ts` covers the archive reader and the sandbox (no network).
