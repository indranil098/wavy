package dev.wavy.mobile.ui.player

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import coil3.compose.AsyncImage
import dev.wavy.mobile.data.Downloads
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.data.Keeps
import dev.wavy.mobile.data.Settings
import dev.wavy.mobile.ui.WavyIcons
import dev.wavy.mobile.ui.glass.GlassPanel
import dev.wavy.mobile.ui.glass.GlassState
import dev.wavy.mobile.ui.motion.pressBounce
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// --- physics, lifted from Mochy's BottomSheet.kt -------------------------------------------

/** The sheet settles on this spring: soft, slightly damped, no bounce past the ends. */
private val SheetSpring = spring<Float>(dampingRatio = 0.96f, stiffness = 80f)

/** A release faster than this goes the way the finger went, whatever the distance. */
private val ReleaseSpeed = 300.dp

/** Let go slower, and it opens/closes once pulled this far. */
private val CommitTravel = 36.dp

/** Pull the mini player down this far and it goes away. */
private val DismissTravel = 48.dp

/** The mini player's tilt under a finger, and how much it squashes. */
private const val MaxTilt = 6f
private const val PressedScale = 0.97f

/** The mini player: its corners, height and inset from the screen edge. */
private val BarHeight = 62.dp
private val BarCorner = 20.dp
private val BarInset = 12.dp
private val MiniArt = 44.dp
private val MiniCorner = 13.dp
private val FullCorner = 28.dp

/**
 * The player as a bottom sheet, the way Mochy builds it: one cover, laid out between its
 * collapsed rect (the mini player's thumbnail) and its expanded rect (the big cover), so it
 * grows out of the bar instead of crossfading. Three pages ride inside it: the controls, the
 * queue the track came from, and the lyrics. Progress is read in the layout/draw phases, so dragging the sheet
 * never recomposes the player.
 */
@Composable
fun PlayerSheet(
    track: Innertube.Hit?,
    expanded: Boolean,
    isPlaying: Boolean,
    loading: Boolean,
    positionMs: Long,
    durationMs: Long,
    error: String?,
    queue: List<Innertube.Hit>,
    cursor: Int,
    source: String,
    hasNext: Boolean,
    hasPrevious: Boolean,
    glass: GlassState,
    onToggle: () -> Unit,
    onSeek: (Long) -> Unit,
    onNext: () -> Unit,
    onPrevious: () -> Unit,
    liked: Boolean,
    downloaded: Boolean,
    downloading: Boolean,
    onSelect: (Int) -> Unit,
    onToggleLike: () -> Unit,
    onDownload: () -> Unit,
    onExpandedChange: (Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    if (track == null) return

    val scope = rememberCoroutineScope()
    val progress = remember { Animatable(0f) }
    var contentVisible by remember { mutableStateOf(expanded) }
    val dismiss = remember { Animatable(0f) }
    val pager = rememberPagerState(pageCount = { 3 })

    LaunchedEffect(expanded) {
        if (expanded) contentVisible = true
        progress.animateTo(if (expanded) 1f else 0f, SheetSpring)
        if (!expanded) contentVisible = false
    }

    fun open() = onExpandedChange(true)

    fun close() {
        onExpandedChange(false)
        scope.launch { progress.animateTo(0f, SheetSpring) }
    }

    BackHandler(enabled = expanded) { close() }

    // the root owns the pull, so a drag that starts anywhere undraggable (artwork, empty space)
    // collapses the sheet; scrolling children consume their own drags first
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .pointerInput(expanded) {
                if (!expanded) return@pointerInput
                val tracker = VelocityTracker()
                val speed = ReleaseSpeed.toPx()
                val commit = CommitTravel.toPx()
                var dragged = false
                detectVerticalDragGestures(
                    onDragStart = {
                        tracker.resetTracking()
                        dragged = false
                    },
                    onDragEnd = {
                        if (!dragged) return@detectVerticalDragGestures
                        val velocity = tracker.calculateVelocity().y
                        val pulled = (1f - progress.value) * size.height
                        val closes = when {
                            velocity > speed -> true
                            velocity < -speed -> false
                            pulled > commit -> true
                            else -> false
                        }
                        if (closes) close() else open()
                    },
                    onDragCancel = {},
                    onVerticalDrag = { change, dy ->
                        dragged = true
                        tracker.addPosition(change.uptimeMillis, change.position)
                        scope.launch {
                            progress.snapTo((progress.value - dy / size.height).coerceIn(0f, 1f))
                        }
                    },
                )
            },
    ) {        val density = LocalDensity.current
        val heightPx = with(density) { maxHeight.toPx() }
        val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        val statusTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()

        val cover = maxOf((maxWidth - 48.dp).coerceAtMost(340.dp), 180.dp)
        val fullLeftPx = with(density) { ((maxWidth - cover) / 2).toPx() }
        val fullTopPx = with(density) { (statusTop + 72.dp).toPx() }
        val fullSizePx = with(density) { cover.toPx() }

        val barTop = maxHeight - navBottom - 10.dp - 64.dp - 10.dp - BarHeight
        val miniLeftPx = with(density) { (BarInset + 9.dp).toPx() }
        val miniTopPx = with(density) { (barTop + 9.dp).toPx() }
        val miniSizePx = with(density) { MiniArt.toPx() }
        val miniCornerPx = with(density) { MiniCorner.toPx() }
        val fullCornerPx = with(density) { FullCorner.toPx() }

        val releaseSpeedPx = with(density) { ReleaseSpeed.toPx() }
        val commitPx = with(density) { CommitTravel.toPx() }
        val dismissPx = with(density) { DismissTravel.toPx() }

        // backdrop: the art, blown up and blurred, fading in under the sheet
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = progress.value }
                .background(WavyColors.bg),
        ) {
            AsyncImage(
                model = coverArt(track.videoId),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().blur(80.dp),
            )
            Box(
                Modifier.fillMaxSize().background(
                    Brush.verticalGradient(
                        0f to WavyColors.bg.copy(alpha = 0.6f),
                        0.45f to WavyColors.bg.copy(alpha = 0.84f),
                        1f to WavyColors.bg,
                    ),
                ),
            )
        }

        // the open player: header, then the two pages (controls, queue)
        if (contentVisible) {
            Column(
                Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .graphicsLayer {
                        val a = ((progress.value - 0.2f) / 0.8f).coerceIn(0f, 1f)
                        alpha = a
                        translationY = (1f - a) * 56.dp.toPx()
                    },
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RoundButton(WavyIcons.ChevronDown, "Collapse player") { close() }
                    Spacer(Modifier.weight(1f))
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("PLAYING FROM", style = WavyType.overline.copy(letterSpacing = 2.sp))
                        Text(source, style = WavyType.caption, color = WavyColors.text)
                    }
                    Spacer(Modifier.weight(1f))
                    RoundButton(
                        icon = if (pager.currentPage == 0) WavyIcons.Queue else WavyIcons.Play,
                        description = if (pager.currentPage == 0) "Show queue" else "Show player",
                    ) {
                        scope.launch {
                            pager.animateScrollToPage(if (pager.currentPage == 0) 1 else 0)
                        }
                    }
                }

                HorizontalPager(
                    state = pager,
                    modifier = Modifier.fillMaxSize(),
                    beyondViewportPageCount = 1,
                ) { page ->
                    when (page) {
                        0 -> ControlsPage(
                            track = track,
                            error = error,
                            liked = liked,
                            downloaded = downloaded,
                            downloading = downloading,
                            isPlaying = isPlaying,
                            loading = loading,
                            positionMs = positionMs,
                            durationMs = durationMs,
                            hasNext = hasNext,
                            hasPrevious = hasPrevious,
                            topInset = cover + 24.dp,
                            onToggle = onToggle,
                            onSeek = onSeek,
                            onNext = onNext,
                            onPrevious = onPrevious,
                            onToggleLike = onToggleLike,
                            onDownload = onDownload,
                        )
                        1 -> QueuePage(
                            queue = queue,
                            cursor = cursor,
                            topInset = cover + 40.dp,
                            onSelect = {
                                onSelect(it)
                                scope.launch { pager.animateScrollToPage(0) }
                            },
                        )
                        else -> LyricsPage(track = track, topInset = cover + 40.dp)
                    }
                }
            }
        }

        // the page dots live on the sheet, not on a page, so they stay put while swiping
        if (contentVisible) {
            Row(
                Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = statusTop + 72.dp + cover + 8.dp)
                    .graphicsLayer {
                        alpha = ((progress.value - 0.2f) / 0.8f).coerceIn(0f, 1f)
                    },
                horizontalArrangement = Arrangement.Center,
            ) {
                val current = pager.currentPage
                repeat(3) { i ->
                    Box(
                        Modifier
                            .padding(horizontal = 3.dp)
                            .size(if (current == i) 18.dp else 5.dp, 5.dp)
                            .clip(CircleShape)
                            .background(if (current == i) WavyColors.text else WavyColors.textFaint.copy(alpha = 0.4f)),
                    )
                }
            }
        }

        // the collapsed bar: glass, title, play. Tilts under a finger, lifts with a drag, leaves
        // when pulled down far enough.
        if (!expanded || progress.value < 0.4f) {
            var pressed by remember { mutableStateOf(false) }
            val tiltTarget = remember { mutableFloatStateOf(0f) }
            val tilt by animateFloatAsState(
                targetValue = if (pressed) tiltTarget.value else 0f,
                animationSpec = spring(dampingRatio = 0.6f, stiffness = 420f),
                label = "tilt",
            )
            val scale by animateFloatAsState(
                targetValue = if (pressed) PressedScale else 1f,
                animationSpec = spring(dampingRatio = 0.7f, stiffness = 420f),
                label = "scale",
            )
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(start = BarInset, end = BarInset)
                    .padding(bottom = navBottom + 10.dp + 64.dp + 10.dp)
                    .fillMaxWidth()
                    .height(BarHeight)
                    .graphicsLayer {
                        translationY = dismiss.value
                        val a = (1f - progress.value / 0.4f).coerceIn(0f, 1f) *
                            (1f - dismiss.value / (dismissPx * 2f)).coerceIn(0f, 1f)
                        alpha = a
                        rotationZ = tilt
                        scaleX = scale
                        scaleY = scale
                    }
                    .clip(RoundedCornerShape(BarCorner))
                    .border(1.dp, WavyColors.border, RoundedCornerShape(BarCorner))
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onPress = { offset ->
                                tiltTarget.value = ((offset.x / size.width) - 0.5f) * 2f * MaxTilt
                                pressed = true
                                tryAwaitRelease()
                                pressed = false
                            },
                            onTap = { open() },
                        )
                    }
                    .pointerInput(Unit) {
                        detectVerticalDragGestures(
                            onDragStart = {},
                            onDragEnd = {
                                if (dismiss.value > dismissPx) {
                                    onDismiss()
                                } else {
                                    scope.launch { dismiss.animateTo(0f, SheetSpring) }
                                }
                                if (progress.value > 0.3f) open() else close()
                            },
                            onVerticalDrag = { change, dy ->
                                val local = change.position.x / size.width
                                tiltTarget.value = ((local - 0.5f) * 2f * MaxTilt)
                                if (dy < 0f) {
                                    onExpandedChange(true)
                                    scope.launch {
                                        progress.snapTo((progress.value - dy / heightPx).coerceIn(0f, 1f))
                                    }
                                } else {
                                    scope.launch {
                                        dismiss.snapTo((dismiss.value + dy).coerceAtLeast(0f))
                                    }
                                }
                            },
                        )
                    },
            ) {
                GlassPanel(
                    state = glass,
                    shape = RoundedCornerShape(BarCorner),
                    modifier = Modifier.fillMaxSize(),
                    tint = WavyColors.bgRaise.copy(alpha = 0.8f),
                    blurRadius = 26.dp,
                )
                Row(
                    Modifier.fillMaxSize().padding(horizontal = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Spacer(Modifier.width(MiniArt))
                    Spacer(Modifier.width(11.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            track.title,
                            style = WavyType.title.copy(fontSize = 13.sp),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            if (loading) "Resolving stream…" else track.subtitle.ifBlank { "Song" },
                            style = WavyType.caption,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(CircleShape)
                            .background(WavyColors.text)
                            .clickable(onClick = onToggle),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = if (isPlaying) WavyIcons.Pause else WavyIcons.Play,
                            contentDescription = if (isPlaying) "Pause" else "Play",
                            tint = WavyColors.bg,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
            }
        }

        // the one cover: laid out per frame between the two rects, drawn over the bar and pages
        Layout(
            content = {
                val shape = remember { LiveCornerShape() }
                Box(
                    Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            shape.radius = lerp(miniCornerPx, fullCornerPx, progress.value)
                            this.shape = shape
                            clip = true
                        },
                ) {
                    AsyncImage(
                        model = coverArt(track.videoId),
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            },
            modifier = Modifier.fillMaxSize(),
        ) { measurables, constraints ->
            val p = progress.value.coerceIn(0f, 1f)
            val w = lerp(miniSizePx, fullSizePx, p)
            val placeable = measurables.first().measure(Constraints.fixed(w.roundToInt(), w.roundToInt()))
            val x = lerp(miniLeftPx, fullLeftPx, p)
            val y = lerp(miniTopPx, fullTopPx, p)
            layout(constraints.maxWidth, constraints.maxHeight) {
                placeable.place(x.roundToInt(), y.roundToInt())
            }
        }
    }
}

@Composable
private fun ControlsPage(
    track: Innertube.Hit,
    error: String?,
    liked: Boolean,
    isPlaying: Boolean,
    loading: Boolean,
    positionMs: Long,
    durationMs: Long,
    hasNext: Boolean,
    hasPrevious: Boolean,
    topInset: androidx.compose.ui.unit.Dp,
    downloaded: Boolean,
    downloading: Boolean,
    onToggle: () -> Unit,
    onSeek: (Long) -> Unit,
    onNext: () -> Unit,
    onPrevious: () -> Unit,
    onToggleLike: () -> Unit,
    onDownload: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Spacer(Modifier.height(topInset))
        Spacer(Modifier.weight(1f))
        Row(
            Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
            Text(
                text = track.title,
                style = WavyType.section.copy(fontSize = 26.sp, lineHeight = 30.sp),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = track.subtitle.ifBlank { "YouTube Music" },
                style = WavyType.body,
                color = WavyColors.textFaint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (error != null) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = error,
                    style = WavyType.caption,
                    color = WavyColors.danger,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                DownloadButton(downloaded, downloading, onDownload)
                LikeButton(liked, onToggleLike)
            }
        }
        Spacer(Modifier.height(22.dp))
        SeekBar(
            fraction = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f,
            modifier = Modifier.padding(horizontal = 24.dp),
            onSeek = { onSeek((it * durationMs).toLong()) },
        )
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(format(positionMs), style = WavyType.caption, color = WavyColors.textFaint)
            Text(
                if (durationMs > 0) format(durationMs) else "--:--",
                style = WavyType.caption,
                color = WavyColors.textFaint,
            )
        }
        Spacer(Modifier.height(18.dp))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 40.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TransportButton(WavyIcons.Prev, "Previous", hasPrevious, onPrevious)
            PlayButton(isPlaying, loading, onToggle)
            TransportButton(WavyIcons.Next, "Next", hasNext, onNext)
        }
        Spacer(Modifier.height(34.dp))
    }
}

@Composable
private fun QueuePage(
    queue: List<Innertube.Hit>,
    cursor: Int,
    topInset: androidx.compose.ui.unit.Dp,
    onSelect: (Int) -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Spacer(Modifier.height(topInset))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("QUEUE", style = WavyType.overline.copy(letterSpacing = 2.sp))
            Spacer(Modifier.weight(1f))
            Text(
                if (queue.size == 1) "1 track" else "${queue.size} tracks",
                style = WavyType.caption,
                color = WavyColors.textFaint,
            )
            Spacer(Modifier.width(10.dp))
            KeepPill(queue)
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(
                start = 16.dp,
                end = 16.dp,
                bottom = 28.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(),
            ),
        ) {
            items(queue.size) { i ->
                QueueRow(
                    hit = queue[i],
                    index = i,
                    active = i == cursor,
                    onClick = { onSelect(i) },
                )
            }
            item {
                AutoMixCard()
            }
        }
    }
}

/**
 * Keeping a queue lives in its header, because it is the queue that gets kept, not just the track
 * on screen. While the queue is being written the same pill turns into the count and the way to
 * stop after the track in flight.
 */
@Composable
private fun KeepPill(queue: List<Innertube.Hit>) {
    val context = LocalContext.current
    val pending = Keeps.pending(queue)
    val label: String
    val icon: ImageVector
    val action: (() -> Unit)?
    when {
        Keeps.running -> {
            label = "${Keeps.done.coerceAtMost(Keeps.total)} / ${Keeps.total}"
            icon = WavyIcons.Close
            action = { Keeps.cancel() }
        }
        pending == 0 && queue.isNotEmpty() -> {
            label = "ON PHONE"
            icon = WavyIcons.Downloaded
            action = null
        }
        queue.isEmpty() -> return
        else -> {
            label = if (pending >= queue.size) "KEEP ALL" else "KEEP $pending"
            icon = WavyIcons.Download
            action = { Keeps.start(context, queue) }
        }
    }
    Row(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(WavyColors.surface2.copy(alpha = 0.55f))
            .then(if (action != null) Modifier.clickable(onClick = action) else Modifier)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = WavyColors.textFaint, modifier = Modifier.size(13.dp))
        Spacer(Modifier.width(6.dp))
        Text(
            label,
            style = WavyType.overline.copy(letterSpacing = 1.3.sp),
            color = WavyColors.textFaint,
        )
    }
}

/**
 * AutoMix lives at the end of the queue because that is the thing it changes: what happens when a
 * track runs out. Off, the queue still advances, just without a blend.
 */
@Composable
private fun AutoMixCard() {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(top = 20.dp, start = 8.dp, end = 8.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(WavyColors.surface.copy(alpha = 0.66f))
            .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(18.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("AUTO MIX", style = WavyType.overline.copy(letterSpacing = 2.sp))
                Spacer(Modifier.height(5.dp))
                Text(
                    if (Settings.autoMix) "Fades the next track in." else "Tracks play whole.",
                    style = WavyType.caption,
                    color = WavyColors.textFaint,
                )
            }
            WavySwitch(checked = Settings.autoMix, onChange = Settings::setMix)
        }
        AnimatedVisibility(visible = Settings.autoMix) {
            Row(
                Modifier.padding(top = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("BLEND", style = WavyType.overline.copy(letterSpacing = 2.sp))
                Spacer(Modifier.width(2.dp))
                listOf(6, 9, 12).forEach { seconds ->
                    FadeChip(seconds = seconds, active = Settings.fadeSec == seconds) {
                        Settings.setFade(seconds)
                    }
                }
            }
        }
    }
}

@Composable
private fun WavySwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    val knob by animateDpAsState(if (checked) 23.dp else 3.dp, tween(200), label = "knob")
    val track by animateColorAsState(
        if (checked) WavyColors.text else WavyColors.surface2,
        tween(200),
        label = "track",
    )
    Box(
        Modifier
            .size(width = 46.dp, height = 26.dp)
            .clip(CircleShape)
            .background(track)
            .clickable { onChange(!checked) },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            Modifier
                .padding(start = knob)
                .size(20.dp)
                .clip(CircleShape)
                .background(if (checked) WavyColors.bg else WavyColors.textFaint.copy(alpha = 0.7f)),
        )
    }
}

@Composable
private fun FadeChip(seconds: Int, active: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (active) WavyColors.text else WavyColors.surface2.copy(alpha = 0.5f))
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
    ) {
        Text(
            "$seconds s",
            style = WavyType.caption,
            color = if (active) WavyColors.bg else WavyColors.textFaint,
        )
    }
}

@Composable
private fun QueueRow(hit: Innertube.Hit, index: Int, active: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = (index + 1).toString().padStart(2, '0'),
            style = WavyType.caption,
            color = if (active) WavyColors.text else WavyColors.textFaint.copy(alpha = 0.5f),
            modifier = Modifier.width(26.dp),
        )
        AsyncImage(
            model = coverArt(hit.videoId),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)),
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                hit.title,
                style = WavyType.title.copy(fontSize = 14.sp),
                color = WavyColors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                hit.subtitle.ifBlank { "YouTube Music" },
                style = WavyType.caption,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (hit.videoId in Downloads.keptIds) {
            Icon(
                WavyIcons.Downloaded,
                contentDescription = "On the phone",
                tint = WavyColors.textFaint.copy(alpha = 0.75f),
                modifier = Modifier.size(15.dp),
            )
            if (active) Spacer(Modifier.width(6.dp))
        }
        if (Keeps.currentId == hit.videoId) {
            Text(
                "KEEPING",
                style = WavyType.overline.copy(letterSpacing = 1.2.sp),
                color = WavyColors.textFaint,
            )
        } else if (active) {
            Text("▶", style = WavyType.caption, color = WavyColors.text)
        }
    }
}

/** Rounded corners whose radius is refreshed in the draw phase, so a morphing cover needs no recomposition. */
private class LiveCornerShape : Shape {
    var radius: Float = 0f
    override fun createOutline(size: androidx.compose.ui.geometry.Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rounded(
            RoundRect(
                rect = Rect(0f, 0f, size.width, size.height),
                cornerRadius = CornerRadius(radius, radius),
            ),
        )
}

@Composable
private fun SeekBar(fraction: Float, modifier: Modifier = Modifier, onSeek: (Float) -> Unit) {
    var drag by remember { mutableFloatStateOf(-1f) }
    val shown = if (drag >= 0f) drag else fraction
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(26.dp)
            .pointerInput(Unit) {
                detectTapGestures { offset ->
                    onSeek((offset.x / size.width).coerceIn(0f, 1f))
                }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures(
                    onDragStart = { offset -> drag = (offset.x / size.width).coerceIn(0f, 1f) },
                    onDragEnd = {
                        onSeek(drag.coerceIn(0f, 1f))
                        drag = -1f
                    },
                    onDragCancel = { drag = -1f },
                ) { change, _ ->
                    drag = (change.position.x / size.width).coerceIn(0f, 1f)
                }
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(Modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(WavyColors.borderSoft))
        Box(Modifier.fillMaxWidth(shown).height(4.dp).clip(CircleShape).background(WavyColors.text))
    }
}

@Composable
private fun PlayButton(isPlaying: Boolean, loading: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(72.dp)
            .clip(CircleShape)
            .background(WavyColors.text)
            .pressBounce(interaction, pressedScale = 0.9f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = if (isPlaying || loading) WavyIcons.Pause else WavyIcons.Play,
            contentDescription = if (isPlaying) "Pause" else "Play",
            tint = WavyColors.bg,
            modifier = Modifier.size(26.dp),
        )
    }
}

/** Keep, or let go: the tray fills while the file arrives and stays filled once it is here. */
@Composable
private fun DownloadButton(downloaded: Boolean, downloading: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    // while the file arrives the tray breathes, so a slow download never looks like a dead button.
    // The value is read in the layer block, never in composition: a pulsing icon must not re-run the
    // page's content each frame.
    val glow = if (downloading) {
        val pulse = rememberInfiniteTransition(label = "keep")
        pulse.animateFloat(
            initialValue = 0.2f,
            targetValue = 0.62f,
            animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Reverse),
            label = "keepGlow",
        )
    } else {
        null
    }
    Box(
        modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .pressBounce(interaction, pressedScale = 0.86f)
            .clickable(
                enabled = !downloading,
                interactionSource = interaction,
                indication = null,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = if (downloaded) WavyIcons.Downloaded else WavyIcons.Download,
            contentDescription = when {
                downloading -> "Keeping this track"
                downloaded -> "Remove the offline copy"
                else -> "Keep this track offline"
            },
            tint = if (downloaded) WavyColors.text else WavyColors.textFaint.copy(alpha = 0.45f),
            modifier = Modifier
                .size(21.dp)
                .graphicsLayer { if (glow != null) alpha = glow.value },
        )
    }
}

@Composable
private fun LikeButton(liked: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .pressBounce(interaction, pressedScale = 0.86f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = WavyIcons.Heart,
            contentDescription = if (liked) "Remove from liked" else "Add to liked",
            tint = if (liked) WavyColors.text else WavyColors.textFaint.copy(alpha = 0.45f),
            modifier = Modifier.size(21.dp),
        )
    }
}

@Composable
private fun TransportButton(
    icon: ImageVector,
    description: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(52.dp)
            .clip(CircleShape)
            .pressBounce(interaction, pressedScale = 0.88f)
            .clickable(enabled = enabled, interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = description,
            tint = if (enabled) WavyColors.text else WavyColors.textFaint.copy(alpha = 0.35f),
            modifier = Modifier.size(22.dp),
        )
    }
}

@Composable
private fun RoundButton(icon: ImageVector, description: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(CircleShape)
            .background(WavyColors.surface.copy(alpha = 0.72f))
            .border(1.dp, WavyColors.borderSoft, CircleShape)
            .pressBounce(interaction, pressedScale = 0.88f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = description, tint = WavyColors.text, modifier = Modifier.size(16.dp))
    }
}

/** The big cover for the player: the thumbnail host serves the full-size frame from the video id. */
internal fun coverArt(videoId: String): String = "https://i.ytimg.com/vi/$videoId/maxresdefault.jpg"

internal fun normalizeArt(thumb: String?): String? {
    val value = thumb ?: return null
    return when {
        value.startsWith("https://") -> value
        value.startsWith("//") -> "https:" + value
        value.startsWith("/") -> "https://music.youtube.com" + value
        else -> value
    }
}

private fun format(ms: Long): String {
    if (ms <= 0) return "0:00"
    val total = ms / 1000
    return "%d:%02d".format(total / 60, total % 60)
}