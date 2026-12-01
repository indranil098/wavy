package dev.wavy.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.ui.motion.EnterFromBelow
import dev.wavy.mobile.ui.motion.pressBounce
import dev.wavy.mobile.ui.player.coverArt
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType
import androidx.compose.foundation.interaction.MutableInteractionSource
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.util.Calendar

private class Shelf(val title: String, val hits: List<Innertube.Hit>)

/** What the phone picks for you: a handful of this hour's searches, as shelves. */
private val shelfQueries = listOf(
    "Top songs this week",
    "Late night",
    "Chill indie",
    "Bollywood hits",
    "Lo-fi beats",
)

@Composable
fun HomeScreen(onOpenSearch: () -> Unit, onPlay: (List<Innertube.Hit>, Int) -> Unit) {
    var shelves by remember { mutableStateOf<List<Shelf>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var failure by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        if (shelves.isNotEmpty()) return@LaunchedEffect
        try {
            val loaded = coroutineScope {
                shelfQueries.map { query ->
                    async {
                        runCatching {
                            Shelf(
                                query,
                                Innertube.search(query, 16)
                                    .filter { hit ->
                                        val sub = hit.subtitle.lowercase()
                                        "views" !in sub && "episode" !in sub && sub.isNotBlank()
                                    }
                                    .take(10),
                            )
                        }
                    }
                }.mapNotNull { it.await().getOrNull() }
            }.filter { it.hits.isNotEmpty() }
            shelves = loaded
            if (loaded.isEmpty()) failure = "Nothing came back from YouTube Music."
        } catch (t: Throwable) {
            failure = t.message?.take(120) ?: "Could not reach YouTube Music"
        } finally {
            loading = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .statusBarsPadding(),
    ) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(10.dp))
            Header()
            Spacer(Modifier.height(24.dp))
            Text(greeting(), style = WavyType.display.copy(fontSize = 34.sp, lineHeight = 38.sp))
            Spacer(Modifier.height(6.dp))
            Text(
                "Playing straight from the YouTube Music catalogue, parsed on this phone.",
                style = WavyType.caption,
                color = WavyColors.textDim,
            )
            Spacer(Modifier.height(4.dp))
        }

        Spacer(Modifier.height(22.dp))

        if (loading) {
            repeat(2) { index ->
                EnterFromBelow(index) { ShelfSkeleton() }
            }
        }

        failure?.let { message ->
            Text(
                text = message,
                style = WavyType.caption,
                color = WavyColors.danger,
                modifier = Modifier
                    .padding(horizontal = 20.dp)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(WavyColors.surface)
                    .padding(16.dp),
            )
        }

        shelves.forEachIndexed { index, shelf ->
            EnterFromBelow(index.coerceAtMost(4)) {
                Column {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(shelf.title, style = WavyType.section.copy(fontSize = 19.sp))
                    }
                    Spacer(Modifier.height(12.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(shelf.hits) { hit ->
                            SongCard(hit) {
                                onPlay(shelf.hits, shelf.hits.indexOf(hit))
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(26.dp))
        }

        failure?.let {
            Text(
                "Search still works — the catalogue answers on device.",
                style = WavyType.caption,
                color = WavyColors.textFaint,
                modifier = Modifier.padding(horizontal = 20.dp),
            )
        }

        Spacer(Modifier.height(40.dp))
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(WavyColors.surface)
                    .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(16.dp))
                    .clickable(onClick = onOpenSearch)
                    .padding(horizontal = 18.dp, vertical = 14.dp),
            ) {
                Text("Search the catalogue →", style = WavyType.title.copy(fontSize = 14.sp))
            }
        }
        Spacer(Modifier.height(250.dp))
    }
}

@Composable
private fun SongCard(hit: Innertube.Hit, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Column(
        Modifier
            .width(150.dp)
            .pressBounce(interaction, pressedScale = 0.96f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(1f)
                .clip(RoundedCornerShape(18.dp))
                .background(WavyColors.surface),
        ) {
            AsyncImage(
                model = coverArt(hit.videoId),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Spacer(Modifier.height(10.dp))
        Text(
            hit.title,
            style = WavyType.title.copy(fontSize = 13.sp, lineHeight = 16.sp),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 3.dp),
        )
        Text(
            hit.subtitle.ifBlank { "YouTube Music" },
            style = WavyType.caption,
            color = WavyColors.textDim,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 3.dp),
        )
    }
}

@Composable
private fun ShelfSkeleton() {
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
            Box(Modifier.width(120.dp).height(18.dp).clip(CircleShape).background(WavyColors.surface))
        }
        Spacer(Modifier.height(12.dp))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            repeat(3) {
                Box(
                    Modifier
                        .width(150.dp)
                        .height(150.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(WavyColors.surface),
                )
            }
        }
        Spacer(Modifier.height(26.dp))
    }
}

@Composable
private fun Header() {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .size(30.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(WavyColors.surface)
                .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(9.dp)),
            contentAlignment = Alignment.Center,
        ) {
            WaveMark(Modifier.size(21.dp), strokeWidth = 2.dp)
        }
        Spacer(Modifier.width(11.dp))
        Text(
            text = "Wavy",
            style = WavyType.display.copy(fontSize = 23.sp, lineHeight = 25.sp, letterSpacing = (-0.5).sp),
        )
        Spacer(Modifier.width(8.dp))
        Box(
            Modifier
                .clip(RoundedCornerShape(6.dp))
                .background(WavyColors.surface2)
                .padding(horizontal = 6.dp, vertical = 3.dp),
        ) {
            Text("MOBILE", style = WavyType.overline.copy(letterSpacing = 1.2.sp), color = WavyColors.textDim)
        }
    }
}

private fun greeting(): String {
    val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    return when {
        hour < 5 -> "Still up"
        hour < 12 -> "Good morning"
        hour < 17 -> "Good afternoon"
        hour < 22 -> "Good evening"
        else -> "Late night"
    }
}