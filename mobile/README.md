# Wavy Mobile

The Android client for Wavy, built next to `web/` (the Electron app) rather than as a wrapper
around it: native Kotlin + Jetpack Compose, one language from the network layer to the last
spring.

Verified on a vivo V2251 (Android 15, arm64-v8a, 1260×2800, density 2.7): installs, launches,
searches live, resolves and plays audio through ExoPlayer, keeps playing in the background and
on the lockscreen, morphs the mini player into the full player, pages between the controls, the
queue and the lyrics, seeks, skips, carries the queue on by itself when a track ends, blends
into the next track on two decks, keeps tracks on the phone — one from the tray or a whole queue
in one pass, with a foreground service and progress in the shade — and plays them with the radio
off (verified in airplane mode).

## What runs today

- **Playback.** `Streams` resolves a YouTube Music watch id to a real audio URL with
  NewPipeExtractor; `PlaybackService` (a `MediaSessionService`) plays it with Media3/ExoPlayer
  1.11.1. Verified on device: `state=PLAYING(3)`, metadata `Apocalypse · 4:51` on the session,
  seek to 96 % ends the track and the queue advances one step, exactly one.
- **Home.** Five shelves — top songs, late night, chill indie, Bollywood hits, lo-fi — fetched
  in parallel from live `search` calls and filtered to songs and albums, so a shelf is a
  playable queue. Tapping a card starts that shelf at that card.
- **Search.** 350 ms debounce, suggestion chips, thumbnails, durations, error state; a result
  becomes the queue for the player.
- **Player sheet.** One cover laid out per frame between the mini bar's thumbnail and the big
  cover, blurred copy of the art behind it; two pages (controls, queue) inside a pager; queue
  rows are tappable and the active one is marked.
- **Lyrics.** The third page of the player. They come from the same watch-next response that draws
  the player: the Lyrics tab carries a browse id, browsing it returns one description shelf of
  plain lines, and the page credits the source it was given (`Source: LyricFind`). YouTube Music
  only ships timing for some tracks, so these are unsynced: each line arrives as it scrolls in
  rather than pretending to follow the music.
- **Mini player.** Glass bar with the same artwork, press tilt, pull up to open, pull down to
  dismiss.
- **Downloads.** The tray button on the player writes the resolved stream into
  `files/kept`, one file per track, and records it in `wavy_downloads`. A kept track then opens
  from disk: `Log` shows `opening local <id>`, resolution is skipped, and the session reaches
  `PLAYING(3)` with airplane mode on. The Library lists them with their total size; tapping the
  tray again deletes the file. Half-finished downloads are swept on the next launch.
- **Keeping a queue.** The queue header carries the same keep path over the whole list, one track
  at a time, so a shelf can be taken offline in a single pass. It is a pill in four states: an
  offer (`KEEP ALL`, or `KEEP 7` when some rows are already down), a count with a stop button
  (`3 / 10`), and `ON PHONE` once there is nothing left to fetch. Rows mark themselves as the
  run passes — `KEEPING` on the track being written, a check on the ones already on disk. The
  work lives in `Keeps`, outside the screen, so closing the sheet or changing tabs does not
  cancel it, and `KeepService` holds the process in the foreground so leaving the app does not
  either: the shade shows the track being written, "1 of 5 on the phone", a progress bar and a
  `Stop` action, and the notification goes away when the run does. Stopping finishes the track in
  flight first. Kept files use the middle bitrate band
  rather than the top one — the same song at roughly half the bytes — and a dropped transfer is
  retried once before the track is counted as missed. Verified on device: `keeping 9 of 10
  tracks`, `kept YALvuUpY_b0 (1/9)`, `stopped after 2`, three rows checked in the list, the
  pill returning to `KEEP 7`, the Library reading `11 MB`, and a kept track playing in
  airplane mode. A second run was started and the phone went to the home screen: two tracks landed
  while the app was in the background (`Refugee` at 3.6 MB, then the next), the shade showed
  `Refugee · 1 of 5 on the phone` with a progress bar and `Stop`, and that `Stop` ended the run —
  the pill came back as `KEEP 3` and the service and its notification were gone.
- **AutoMix.** The service owns two ExoPlayer decks; only one of them is ever the session's
  player, so the notification, the lockscreen and the cover always name the track the listener is
  meant to be hearing. In the last few seconds of a track the app resolves the next one and asks
  the service to blend: the spare deck loads it at silence, the session moves to it, and an
  equal-power curve swaps the two volumes over 6, 9 or 12 seconds. The switch and the blend
  length sit at the end of the queue page, because that is the thing AutoMix changes, and both
  are kept in `wavy_settings`. Verified on device: `fade into J4QmtX31UNs over 9000ms`,
  `half way: ghost playing=true, incoming playing=true`, `fade done`, twice in a row.
- **Notification permission** is requested once on Android 13+, since the media notification is
  the app's face on the lockscreen.
- **Library.** Recently played and liked, kept on the phone: a small preferences file, newest
  first, capped at 50 and 100. The heart on the player writes straight into it, and the screen
  re-reads the moment anything changes, with no reload timer. Tapping a row plays that list as
  the queue. Account likes, playlists and history still need the WebView cookie hop.

### What is honestly not here yet

Playback is anonymous. There is no PO token and no cookie bridge, so account-only features
(likes, playlists, history) are not shipped, and a video whose player response needs a token can
fail to resolve. AutoMix is a volume blend, not a mix: the phone does not compute a beat grid, so
there is no beatmatching, no phrase alignment and no key or tempo matching — the desktop's
`grid/plan/servo` engine has nothing to read here yet. It also only fires when the next stream
has resolved before the window closes; if it has not, the track ends and the queue advances
without a blend rather than leaving a gap. Lyrics are the ones YouTube Music serves, which for
most tracks means text without timing. Downloads are audio only, and a queue keeps one track at a
time: if the process is killed (swiped away, or the `dataSync` limit reached) the run stops where
it was and a half-written file is swept at the next launch rather than resumed. There is no
per-track byte count — the pill counts finished tracks, not kilobytes. Gapless between tracks is
not there either, though a blend hides the seam when one is running.

## Playback pipeline

| Stage | Implementation |
| --- | --- |
| Resolve | `NewPipeExtractor` v0.27.1, `StreamInfo.getInfo(ServiceList.YouTube, "https://music.youtube.com/watch?v=<id>")`, first audio-only stream; LRU cache of 12, next track prefetched in the background |
| Decode | Media3 ExoPlayer 1.11.1, two decks; audio focus is asked for once by the service, so the two do not steal it from each other mid-blend |
| Session | `MediaSessionService` + `MediaSession`; notification, lockscreen, Bluetooth and headset keys come for free, and the session's player is re-pointed at the incoming deck when a blend starts |
| UI state | `PlaybackController` polls the session's `Player` every 400 ms into Compose state; `STATE_ENDED` arms the queue advance |

## Why Kotlin + Jetpack Compose

The desktop app is Electron because it needs Chromium: BotGuard PO tokens, cookie auth, and
`youtubei.js`. On a phone none of that has to live in a browser tab:

| Need | Desktop | Android |
| --- | --- | --- |
| Catalogue / metadata | `youtubei.js` in the main process | InnerTube `search`/`browse` over OkHttp, parsed with kotlinx.serialization |
| Audio | two Web Audio decks + Signalsmith stretch | Media3/ExoPlayer + MediaSession (background, lockscreen, Bluetooth) |
| PO token | hidden BrowserWindow + BotGuard | WebView running `bgutils-js`, cookie handed back to OkHttp |
| UI | React + framer-motion | Compose, one language with the data layer |

React Native would have meant re-implementing the audio engine in native modules anyway, plus a
JS bridge between the queue/AutoMix math and the players. Kotlin keeps provider, resolver, queue,
and UI in one language, and gives real `MotionDurationScale`, RenderEffect/glass, and Media3.

## Motion and glass

Ported from [Mochy-Music](https://github.com/realidkroo/Mochy-Music) (GPL-3.0); Wavy is
AGPL-3.0, which is compatible, and the port keeps the same numbers rather than approximating
them. Everything reads animation state inside `graphicsLayer`, layout, or draw lambdas, so a
drag never recomposes the player.

| Mechanism | Where | Detail |
| --- | --- | --- |
| Global animation switchboard | `ui/motion/AppMotion.kt` | `MotionDurationScale` handed to the window's recomposer; follows `ANIMATOR_DURATION_SCALE` |
| Player sheet | `ui/player/PlayerSheet.kt` | `spring(dampingRatio = 0.96f, stiffness = 80f)`; a release faster than 300 dp/s goes the way the finger went, otherwise 36 dp commits. The root box holds the pull, so dragging the artwork (or any non-scrolling area) collapses the sheet while the queue still scrolls under the same finger |
| Cover morph | same | one `Layout` interpolating rect and corner radius between the mini thumbnail (44 dp, r 13) and the big cover (r 28), drawn over both pages |
| Backdrop | same | the same art at full size, `blur(80.dp)`, under a three-stop vertical gradient |
| Pages | same | `HorizontalPager`: controls ↔ queue ↔ lyrics, dots live on the sheet so they hold still while swiping, queue selection returns to the controls |
| Lyric lines | `ui/player/LyricsPage.kt` | each line rises 14 dp and fades over 320 ms as it is scrolled into view, staggered across the batch |
| Mini bar | same | press tilt up to 6° toward the finger, 0.97 scale, pull down 48 dp to dismiss |
| Download tray | same | breathes between 20 % and 62 % opacity while the file arrives, settles to solid once it is on disk |
| Keep pill | queue header | one shape that changes meaning in place — offer, count, stop, done — so the header never moves while a queue is being kept |
| Nav pill | `ui/component/WavyNavBar.kt` | one shape; lead edge `spring(0.82, 700)`, trail `spring(0.82, 320)` |
| Press bounce | `Modifier.pressBounce` | `spring(1f, 1600)` down, `spring(0.38, 520)` back with overshoot |
| Page change | `WavyApp` | `fadeIn(tween(300)) togetherWith fadeOut(tween(200))` |
| Card entrances | `EnterFromBelow` | 60 ms stagger, `fadeIn(320)` + `slideInVertically(spring(0.9, 360))` |
| Glass | `ui/glass/GlassKit.kt` | `GraphicsLayer.record { ... }` + `drawLayer` sampling what is behind it, blurred with `Modifier.blur` and a tint on top |

## Layout

```
mobile/
  app/src/main/java/dev/wavy/mobile/
    MainActivity.kt            edge-to-edge + motion recomposer
    data/Innertube.kt          InnerTube search client
    data/Streams.kt            NewPipeExtractor resolution + LRU cache
    data/History.kt            played and liked, on device, with the revision the Library reads
    data/Lyrics.kt             next → lyrics tab → browse, parsed and cached
    data/Downloads.kt          kept streams: index in prefs, files under files/kept
    data/Keeps.kt              one keep run at a time, outside the screen, with its own state
    data/KeepService.kt        foreground service + progress notification for a keep run
    data/Settings.kt           AutoMix switch and blend length, in wavy_settings
    playback/PlaybackService.kt    MediaSessionService, two decks, the crossfade clock
    playback/PlaybackController.kt session client, polled into Compose state, sends the blend
    ui/WavyApp.kt              tab shell, queue ownership, auto-advance
    ui/HomeScreen.kt           shelves from live searches
    ui/SearchScreen.kt         debounced search, results
    ui/LibraryScreen.kt        downloaded, liked, recently played
    ui/player/PlayerSheet.kt   morphing sheet, controls page, queue page
    ui/player/LyricsPage.kt    the words, third page
    ui/glass/GlassKit.kt       recorded-layer glass
    ui/Icons.kt                hand-built ImageVectors (no icon dependency)
    ui/WaveMark.kt             canvas wordmark
    ui/component/WavyNavBar.kt
    ui/motion/AppMotion.kt
    ui/theme/Theme.kt          colors, Space Grotesk, type scale
```

## Build

Requirements: JDK 17+, Android SDK with `platforms;android-37.1` and `build-tools;37.0.0`.
This machine has no working JDK 17, so point `JAVA_HOME` at Android Studio's JBR (25):

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
cd mobile
.\gradlew.bat :app:assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n dev.wavy.mobile.debug/dev.wavy.mobile.MainActivity
```

- AGP 9.5.3 with built-in Kotlin (no `kotlin-android` plugin), Kotlin 2.4.21 / compose-compiler
  2.4.21, Compose BOM 2026.11.01, Gradle 9.7.1, JVM target 17, minSdk 26, compileSdk 37.1
  (`compileSdkMinor = 1`), targetSdk 36.
- NewPipeExtractor comes from JitPack (`settings.gradle.kts`), Media3 1.11.1 from Google.
- `local.properties` carries `sdk.dir` and is gitignored.

## Roadmap

1. **Account bridge**: `WebView` login, cookie + visitor data into the InnerTube and player
   calls, then account likes, playlists and history next to the local ones.
2. **PO token**: `bgutils-js` in the same WebView, so gated tracks resolve.
3. **Beatmatching**: `TrackAnalysis` on the phone (BPM, first beat, confidence) and the desktop
   grid/plan/servo maths on top of the two decks that are already there, so a blend can land on a
   bar line instead of just fading.
4. **Timed lyrics**, if a source for them ever lands: the page already has the shape for it.
5. **A keep run that survives a kill**: `.part` files resumed instead of swept, and a byte count
   per row rather than one finished-track count in the header.

## Attribution

- Player physics and the morphing-sheet approach: [Mochy-Music](https://github.com/realidkroo/Mochy-Music), GPL-3.0.
- Stream resolution: [NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor), GPL-3.0.
- Playback: AndroidX Media3 (Apache-2.0). Design tokens, copy and the wordmark come from the
  desktop app in this repository.
- AutoMix: the two-deck idea and its name come from the desktop engine in this repository
  (BitChord, AGPL-3.0). The mobile fade is an equal-power curve written against Media3, not a
  port of that engine.