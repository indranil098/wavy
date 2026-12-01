package dev.wavy.mobile.ui

import android.net.Uri
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.wavy.mobile.data.Downloads
import dev.wavy.mobile.data.History
import dev.wavy.mobile.data.Likes
import dev.wavy.mobile.data.Settings
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.data.Streams
import dev.wavy.mobile.playback.PlaybackController
import dev.wavy.mobile.ui.component.WavyNavBar
import dev.wavy.mobile.ui.glass.GlassBackdrop
import dev.wavy.mobile.ui.glass.GlassState
import dev.wavy.mobile.ui.player.PlayerSheet
import dev.wavy.mobile.ui.player.coverArt
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Tab(val label: String, val icon: ImageVector) {
    Home("Home", WavyIcons.Home),
    Search("Search", WavyIcons.Search),
    Library("Library", WavyIcons.Library),
}

@Composable
fun WavyApp() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val playback = remember { PlaybackController(context.applicationContext) }

    var index by rememberSaveable { mutableIntStateOf(0) }
    val tab = Tab.entries[index]

    var queue by remember { mutableStateOf<List<Innertube.Hit>>(emptyList()) }
    var cursor by remember { mutableIntStateOf(-1) }
    var current by remember { mutableStateOf<Innertube.Hit?>(null) }
    var loadingId by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var playerExpanded by remember { mutableStateOf(false) }
    var origin by remember { mutableStateOf("Home") }
    var liked by remember { mutableStateOf(false) }
    var downloaded by remember { mutableStateOf(false) }
    var downloading by remember { mutableStateOf(false) }
    val glass = remember { GlassState() }

    LaunchedEffect(current?.videoId) {
        liked = current?.let { Likes.isLiked(it.videoId) } ?: false
        downloaded = current?.let { Downloads.has(it.videoId) } ?: false
    }

    LaunchedEffect(Unit) {
        playback.connect()
        while (true) {
            playback.sync()
            delay(400)
        }
    }

    fun playAt(position: Int) {
        val hit = queue.getOrNull(position) ?: return
        cursor = position
        current = hit
        History.record(hit)
        error = null
        // a kept track opens from the phone's own storage: no resolution, no network
        val kept = Downloads.fileFor(hit.videoId)
        if (kept != null) {
            playback.play(Uri.fromFile(kept).toString(), hit, coverArt(hit.videoId))
            return
        }
        loadingId = hit.videoId
        scope.launch {
            try {
                val stream = Streams.resolveCached(hit.videoId)
                playback.play(stream.url, hit, coverArt(hit.videoId))
                queue.getOrNull(position + 1)?.let { next ->
                    launch { runCatching { Streams.resolveCached(next.videoId) } }
                }
            } catch (t: Throwable) {
                error = t.message?.take(120) ?: "Could not resolve this track"
            } finally {
                loadingId = null
            }
        }
    }

    // the queue carries on by itself, one resolution ahead. `armed` keeps an end from
    // advancing twice: the player still reports ENDED while the next track starts buffering,
    // and this effect restarts whenever the track or the cursor changes.
    var armed by remember { mutableStateOf(true) }
    LaunchedEffect(playback.ended, current?.videoId, queue, cursor) {
        if (!playback.ended) {
            armed = true
            return@LaunchedEffect
        }
        if (!armed || current == null) return@LaunchedEffect
        armed = false
        if (cursor in 0 until queue.lastIndex) playAt(cursor + 1)
    }

    // AutoMix: near the end of a track the next one is resolved and handed to the service, which
    // fades the two decks together instead of cutting. One effect lives across tracks and polls:
    // keying it on the position (as it used to be) cancelled it mid-resolution on every sync tick,
    // which silently dropped every blend whose stream was not already cached.
    var mixArmed by remember { mutableStateOf(true) }
    val liveCurrent = rememberUpdatedState(current)
    val liveCursor = rememberUpdatedState(cursor)
    val liveQueue = rememberUpdatedState(queue)
    LaunchedEffect(Settings.autoMix, Settings.fadeSec) {
        mixArmed = true
        if (!Settings.autoMix) return@LaunchedEffect
        val fadeMs = Settings.fadeSec * 1000L
        while (true) {
            delay(300)
            if (liveCurrent.value == null) continue
            val at = liveCursor.value
            val list = liveQueue.value
            if (at !in 0 until list.lastIndex) {
                mixArmed = true
                continue
            }
            val duration = playback.durationMs
            val remaining = duration - playback.positionMs
            if (duration <= 0L || remaining < 0L || remaining > fadeMs + 2500L) {
                mixArmed = true
                continue
            }
            if (!mixArmed) continue
            mixArmed = false
            val next = list[at + 1]
            val stream = runCatching { Streams.resolveCached(next.videoId) }.getOrNull()
            if (stream == null) {
                android.util.Log.i("WavyAuto", "no stream for ${next.videoId}, falling back to a cut")
                mixArmed = true
                delay(1500)
                continue
            }
            if (playback.crossfade(stream.url, next, coverArt(next.videoId), fadeMs)) {
                android.util.Log.i("WavyAuto", "blend into ${next.videoId} with ${remaining}ms left")
                cursor = at + 1
                current = next
                History.record(next)
                list.getOrNull(at + 2)?.let { after ->
                    launch { runCatching { Streams.resolveCached(after.videoId) } }
                }
            } else {
                android.util.Log.i("WavyAuto", "service refused the blend into ${next.videoId}")
                mixArmed = true
                delay(500)
            }
        }
    }

    Box(Modifier.fillMaxSize().background(WavyColors.bg)) {
        GlassBackdrop(glass) {
            AnimatedContent(
                targetState = tab,
                transitionSpec = { fadeIn(tween(300)) togetherWith fadeOut(tween(200)) },
                label = "tab",
                modifier = Modifier.fillMaxSize(),
            ) { active ->
                when (active) {
                    Tab.Home -> HomeScreen(
                        onOpenSearch = { index = Tab.Search.ordinal },
                        onPlay = { hits, position ->
                            origin = "Home"
                            queue = hits
                            playAt(position)
                        },
                    )
                    Tab.Search -> SearchScreen(
                        onPick = { hit, results ->
                            origin = "Search"
                            queue = results
                            playAt(results.indexOf(hit).coerceAtLeast(0))
                        },
                    )
                    Tab.Library -> LibraryScreen(
                        onPlay = { hits, position ->
                            origin = "Library"
                            queue = hits
                            playAt(position)
                        },
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(260.dp)
                .background(
                    Brush.verticalGradient(
                        0f to Color.Transparent,
                        0.34f to WavyColors.bg.copy(alpha = 0.66f),
                        0.62f to WavyColors.bg.copy(alpha = 0.93f),
                        1f to WavyColors.bg,
                    ),
                ),
        )

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(horizontal = 12.dp)
                .padding(top = 8.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            AnimatedVisibility(visible = error != null) {
                Text(
                    text = error ?: "",
                    style = WavyType.caption,
                    color = WavyColors.danger,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(WavyColors.surface)
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
            AnimatedVisibility(
                visible = !playerExpanded,
                enter = fadeIn(tween(160)),
                exit = fadeOut(tween(120)),
            ) {
                WavyNavBar(selected = tab, onSelect = { index = it.ordinal }, glass = glass)
            }
        }

        PlayerSheet(
            track = current,
            expanded = playerExpanded,
            isPlaying = playback.isPlaying,
            // a track that is still buffering reads as loading too, so the button never lies
            loading = loadingId != null || (current != null && playback.durationMs == 0L),
            positionMs = playback.positionMs,
            durationMs = playback.durationMs,
            error = error,
            liked = liked,
            downloaded = downloaded,
            downloading = downloading,
            queue = queue,
            cursor = cursor,
            source = origin,
            hasNext = cursor >= 0 && cursor < queue.lastIndex,
            hasPrevious = cursor > 0,
            glass = glass,
            onToggle = { playback.toggle() },
            onSeek = { playback.seekTo(it) },
            onNext = { playAt(cursor + 1) },
            onPrevious = { playAt(cursor - 1) },
            onSelect = { playAt(it) },
            onToggleLike = { current?.let { liked = Likes.toggle(it) } },
            onDownload = {
                val hit = current
                if (hit != null && !downloading) {
                    if (downloaded) {
                        Downloads.remove(hit.videoId)
                        downloaded = false
                    } else {
                        scope.launch {
                            downloading = true
                            val stream = runCatching { Streams.resolveCached(hit.videoId) }.getOrNull()
                            val kept = stream != null && Downloads.save(hit, stream.url)
                            downloading = false
                            downloaded = kept
                            if (!kept) error = "Could not keep that one offline."
                        }
                    }
                }
            },
            onExpandedChange = { playerExpanded = it },
            onDismiss = {
                playback.stop()
                current = null
                queue = emptyList()
                cursor = -1
            },
        )
    }
}