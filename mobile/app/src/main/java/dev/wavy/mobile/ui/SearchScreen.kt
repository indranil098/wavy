package dev.wavy.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import dev.wavy.mobile.data.Innertube
import dev.wavy.mobile.ui.motion.pressBounce
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType
import kotlinx.coroutines.delay

sealed interface SearchState {
    data object Idle : SearchState
    data object Loading : SearchState
    data class Results(val hits: List<Innertube.Hit>) : SearchState
    data class Failed(val message: String) : SearchState
}

private val suggestions = listOf("Prateek Kuhad", "Nujabes", "Anuv Jain", "Cigarettes After Sex")

@Composable
fun SearchScreen(onPick: (Innertube.Hit, List<Innertube.Hit>) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var state by remember { mutableStateOf<SearchState>(SearchState.Idle) }

    LaunchedEffect(query) {
        val term = query.trim()
        if (term.isEmpty()) {
            state = SearchState.Idle
            return@LaunchedEffect
        }
        delay(350)
        state = SearchState.Loading
        state = try {
            SearchState.Results(Innertube.search(term))
        } catch (t: Throwable) {
            SearchState.Failed(t.message ?: "Search failed")
        }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(10.dp))
            Text("Search", style = WavyType.display.copy(fontSize = 32.sp, lineHeight = 34.sp))
            Spacer(Modifier.height(4.dp))
            Text("The YouTube Music catalogue, parsed on device.", style = WavyType.caption)
            Spacer(Modifier.height(16.dp))
            SearchField(
                value = query,
                onChange = { query = it },
                onClear = { query = "" },
            )
            Spacer(Modifier.height(16.dp))
        }

        when (val current = state) {
            SearchState.Idle -> Suggestions { query = it }
            SearchState.Loading -> Box(Modifier.fillMaxWidth().padding(top = 32.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = WavyColors.textDim, strokeWidth = 1.6.dp, modifier = Modifier.size(22.dp))
            }
            is SearchState.Failed -> Column(Modifier.padding(horizontal = 20.dp)) {
                Text("Could not search.", style = WavyType.title)
                Spacer(Modifier.height(4.dp))
                Text(current.message, style = WavyType.caption, color = WavyColors.danger)
            }
            is SearchState.Results -> {
                if (current.hits.isEmpty()) {
                    Text("No songs matched.", style = WavyType.body, modifier = Modifier.padding(horizontal = 20.dp))
                } else {
                    Text(
                        text = "${current.hits.size} results",
                        style = WavyType.overline,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                    )
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 250.dp),
                    ) {
                        items(current.hits, key = { it.videoId }) { hit ->
                            TrackRow(hit = hit, onClick = { onPick(hit, current.hits) })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchField(value: String, onChange: (String) -> Unit, onClear: () -> Unit) {
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = WavyType.title.copy(fontSize = 15.sp, color = WavyColors.text),
        cursorBrush = SolidColor(WavyColors.text),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = ImeAction.Search,
        ),
        modifier = Modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(WavyColors.surface)
                    .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(20.dp))
                    .padding(horizontal = 16.dp, vertical = 15.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = WavyIcons.Search,
                    contentDescription = null,
                    tint = WavyColors.textFaint,
                    modifier = Modifier.size(17.dp),
                )
                Spacer(Modifier.width(12.dp))
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text("Songs, albums, artists", style = WavyType.body, color = WavyColors.textFaint)
                    }
                    inner()
                }
                if (value.isNotEmpty()) {
                    Icon(
                        imageVector = WavyIcons.Close,
                        contentDescription = "Clear",
                        tint = WavyColors.textFaint,
                        modifier = Modifier.size(16.dp).clickable { onClear() },
                    )
                }
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Suggestions(onPick: (String) -> Unit) {
    Column(Modifier.padding(horizontal = 20.dp)) {
        Text("Try", style = WavyType.overline)
        Spacer(Modifier.height(10.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            suggestions.forEach { suggestion ->
                Text(
                    text = suggestion,
                    style = WavyType.body.copy(color = WavyColors.text),
                    modifier = Modifier
                        .clip(RoundedCornerShape(14.dp))
                        .background(WavyColors.surface)
                        .border(1.dp, WavyColors.borderSoft, RoundedCornerShape(14.dp))
                        .clickable { onPick(suggestion) }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
        }
        Spacer(Modifier.height(20.dp))
        Text(
            text = "Search reads the public catalogue. Playback arrives with the stream resolver.",
            style = WavyType.caption,
            color = WavyColors.textFaint,
        )
    }
}

@Composable
private fun TrackRow(hit: Innertube.Hit, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .pressBounce(interaction, pressedScale = 0.975f)
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(vertical = 8.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(52.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(WavyColors.surface2),
        ) {
            AsyncImage(
                model = hit.thumb,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(hit.title, style = WavyType.title, maxLines = 1)
            Spacer(Modifier.height(2.dp))
            Text(hit.subtitle.ifBlank { "Song" }, style = WavyType.caption, maxLines = 1)
        }
        hit.duration?.let {
            Spacer(Modifier.width(10.dp))
            Text(it, style = WavyType.caption, color = WavyColors.textFaint)
        }
    }
}
