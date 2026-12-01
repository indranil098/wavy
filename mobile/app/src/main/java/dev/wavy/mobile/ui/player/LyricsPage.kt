package dev.wavy.mobile.ui.player

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.data.Lyrics
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType

private const val Loading = 0
private const val Ready = 1
private const val Missing = 2

/**
 * The third page: the words, fetched once per track from the watch-next response. The lines are
 * plain text (YouTube Music only ships timing for some tracks), so each line simply arrives as
 * it is scrolled into view instead of pretending to follow the music.
 */
@Composable
fun LyricsPage(track: Innertube.Hit, topInset: Dp) {
    var sheet by remember(track.videoId) { mutableStateOf<Lyrics.Sheet?>(null) }
    var state by remember(track.videoId) { mutableIntStateOf(Loading) }

    LaunchedEffect(track.videoId) {
        state = Loading
        val fetched = runCatching { Lyrics.fetch(track.videoId) }.getOrNull()
        sheet = fetched
        state = if (fetched != null) Ready else Missing
    }

    Column(Modifier.fillMaxSize()) {
        Spacer(Modifier.height(topInset))
        Row(
            Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("LYRICS", style = WavyType.overline.copy(letterSpacing = 2.sp))
            Text(
                text = sheet?.credit ?: if (state == Ready) "not timed" else "",
                style = WavyType.caption,
                color = WavyColors.textFaint,
                fontSize = 10.sp,
            )
        }

        when (state) {
            Loading -> Notice("Finding the words…")
            Missing -> Notice("No lyrics for this one.")
            else -> {
                val lines = sheet?.lines.orEmpty()
                val bottom = 120.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 24.dp, end = 24.dp, top = 10.dp, bottom = bottom),
                ) {
                    itemsIndexed(lines) { index, line ->
                        LyricLine(line, index)
                    }
                }
            }
        }
    }
}

@Composable
private fun LyricLine(line: String, index: Int) {
    if (line.isEmpty()) {
        Spacer(Modifier.height(14.dp))
        return
    }
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay((index % 8) * 22L)
        shown = true
    }
    val progress by animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = tween(durationMillis = 320, easing = androidx.compose.animation.core.FastOutSlowInEasing),
        label = "line",
    )
    Text(
        text = line,
        style = WavyType.body.copy(fontSize = 18.sp, lineHeight = 27.sp),
        color = WavyColors.text.copy(alpha = 0.62f + 0.3f * progress),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp)
            .graphicsLayer {
                translationY = (1f - progress) * 14.dp.toPx()
                alpha = progress
            },
    )
}

@Composable
private fun Notice(text: String) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 18.dp)) {
        Text(text, style = WavyType.body, color = WavyColors.textFaint)
    }
}