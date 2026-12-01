package dev.wavy.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import dev.wavy.mobile.data.Downloads
import dev.wavy.mobile.data.History
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.data.LibraryRevision
import dev.wavy.mobile.data.Likes
import dev.wavy.mobile.ui.motion.pressBounce
import dev.wavy.mobile.ui.player.coverArt
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType

@Composable
fun LibraryScreen(onPlay: (List<Innertube.Hit>, Int) -> Unit) {
    // the store bumps this on every write, so the screen never shows a stale list
    val version = LibraryRevision.value
    val played = remember(version) { History.recent() }
    val liked = remember(version) { Likes.all() }
    val kept = remember(version) { Downloads.all() }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(10.dp))
            Text("Library", style = WavyType.display.copy(fontSize = 34.sp, lineHeight = 38.sp))
            Spacer(Modifier.height(6.dp))
            Text(
                "What this phone has played, liked and kept, and where your account will land.",
                style = WavyType.caption,
                color = WavyColors.textDim,
            )
            Spacer(Modifier.height(22.dp))
        }

        if (played.isEmpty() && liked.isEmpty() && kept.isEmpty()) {
            Column(Modifier.padding(horizontal = 20.dp)) {
                EmptyCard()
            }
            return@Column
        }

        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(
                start = 12.dp,
                end = 12.dp,
                bottom = 28.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + 130.dp,
            ),
        ) {
            if (kept.isNotEmpty()) {
                item {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Downloaded", style = WavyType.section.copy(fontSize = 19.sp))
                        Spacer(Modifier.weight(1f))
                        Text(
                            sizeLabel(Downloads.bytes()),
                            style = WavyType.caption,
                            color = WavyColors.textFaint,
                        )
                    }
                }
                itemsIndexed(kept, key = { _, hit -> "kept-" + hit.videoId }) { index, hit ->
                    HistoryRow(hit) { onPlay(kept, index) }
                }
                item { Spacer(Modifier.height(14.dp)) }
            }

            if (liked.isNotEmpty()) {
                item { SectionRow("Liked", liked.size) }
                itemsIndexed(liked, key = { _, hit -> "liked-" + hit.videoId }) { index, hit ->
                    HistoryRow(hit) { onPlay(liked, index) }
                }
                item { Spacer(Modifier.height(14.dp)) }
            }

            item {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Recently played", style = WavyType.section.copy(fontSize = 19.sp))
                    Spacer(Modifier.weight(1f))
                    if (played.isNotEmpty()) {
                        SmallButton("Clear") {
                            History.clear()
                        }
                    }
                }
            }
            itemsIndexed(played, key = { _, hit -> "played-" + hit.videoId }) { index, hit ->
                HistoryRow(hit) { onPlay(played, index) }
            }
        }

        Spacer(Modifier.height(120.dp))
    }
}

/** One place for the three size units a phone library ever needs. */
private fun sizeLabel(bytes: Long): String = when {
    bytes >= 1_073_741_824L -> "%.1f GB".format(bytes / 1_073_741_824.0)
    bytes >= 1_048_576L -> "%.0f MB".format(bytes / 1_048_576.0)
    else -> "%.0f KB".format(bytes / 1024.0)
}

@Composable
private fun SectionRow(title: String, count: Int) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = WavyType.section.copy(fontSize = 19.sp))
        Spacer(Modifier.weight(1f))
        Text("$count", style = WavyType.caption, color = WavyColors.textFaint)
    }
}

@Composable
private fun HistoryRow(hit: Innertube.Hit, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .pressBounce(interaction, pressedScale = 0.985f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AsyncImage(
            model = coverArt(hit.videoId),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(46.dp).clip(RoundedCornerShape(13.dp)),
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                hit.title,
                style = WavyType.title.copy(fontSize = 14.sp),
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
        Text("▶", style = WavyType.caption, color = WavyColors.textFaint.copy(alpha = 0.6f))
    }
}

@Composable
private fun EmptyCard() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(WavyColors.surface)
            .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(24.dp))
            .padding(24.dp),
    ) {
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(CircleShape)
                .background(WavyColors.surface2),
            contentAlignment = Alignment.Center,
        ) {
            WaveMark(Modifier.size(26.dp), color = WavyColors.textDim, strokeWidth = 2.dp)
        }
        Spacer(Modifier.height(16.dp))
        Text("Nothing here yet", style = WavyType.section.copy(fontSize = 19.sp))
        Spacer(Modifier.height(8.dp))
        Text(
            "Pick a song on Home or Search: it lands here as it plays, and the heart on the player keeps it.",
            style = WavyType.body,
        )
    }
    Spacer(Modifier.height(18.dp))
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(WavyColors.surface)
            .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(20.dp))
            .padding(20.dp),
    ) {
        Text("Account", style = WavyType.overline.copy(letterSpacing = 2.sp))
        Spacer(Modifier.height(8.dp))
        Text(
            "Likes, playlists and history from your YouTube Music account need the WebView cookie bridge, which is the next thing to land.",
            style = WavyType.body,
            color = WavyColors.textDim,
        )
    }
}

@Composable
private fun SmallButton(label: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(WavyColors.surface)
            .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(14.dp))
            .pressBounce(interaction, pressedScale = 0.94f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    ) {
        Text(label, style = WavyType.caption.copy(fontSize = 11.5.sp), color = WavyColors.textDim)
    }
}