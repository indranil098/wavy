package dev.wavy.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType

@Composable
fun LibraryScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .padding(horizontal = 20.dp),
    ) {
        Spacer(Modifier.height(10.dp))
        Text("Library", style = WavyType.display.copy(fontSize = 32.sp, lineHeight = 34.sp))
        Spacer(Modifier.height(4.dp))
        Text("Playlists, likes and history from your account.", style = WavyType.caption)
        Spacer(Modifier.height(28.dp))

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
            Text("Your playlists live here", style = WavyType.section.copy(fontSize = 19.sp))
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Signing in uses a WebView bridge: the page logs in, the session cookie is captured, and every request after that rides the same account the desktop app uses.",
                style = WavyType.body,
            )
            Spacer(Modifier.height(18.dp))
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(14.dp))
                    .background(WavyColors.surface2)
                    .padding(horizontal = 16.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Connect account", style = WavyType.title.copy(fontSize = 14.sp), color = WavyColors.textFaint)
                Spacer(Modifier.width(8.dp))
                Text("phase 1", style = WavyType.overline.copy(fontSize = 9.sp), color = WavyColors.textFaint)
            }
        }
        Spacer(Modifier.height(250.dp))
    }
}
