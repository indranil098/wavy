package dev.wavy.mobile.ui.glass

import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp

/**
 * The recorded frame content that glass surfaces sample. Mochy records the screen into a display
 * list and re-draws a blurred copy behind each glass panel; this is the Compose equivalent using
 * GraphicsLayer.record + drawLayer.
 */
class GlassState {
    var layer: GraphicsLayer? by mutableStateOf(null)
}

val LocalGlass = staticCompositionLocalOf { GlassState() }

/**
 * Wraps the screens. Each frame it records the content into [GlassState.layer] and then draws it
 * once, so glass panels can sample exactly what is behind them.
 */
@Composable
fun GlassBackdrop(state: GlassState, content: @Composable () -> Unit) {
    val layer = rememberGraphicsLayer()
    SideEffect { state.layer = layer }

    Box(
        Modifier
            .fillMaxSize()
            .drawWithContent {
                layer.record(this, layoutDirection, IntSize(size.width.toInt(), size.height.toInt())) {
                    this@drawWithContent.drawContent()
                }
                drawLayer(layer)
            },
    ) {
        content()
    }
}

/**
 * A frosted panel: blurred copy of [GlassState]'s frame, offset into place, clipped to [shape],
 * with a translucent tint on top. Falls back to tint only below API 31.
 */
@Composable
fun GlassPanel(
    state: GlassState?,
    shape: Shape,
    modifier: Modifier = Modifier,
    tint: Color = Color(0xCC17171E),
    blurRadius: Dp = 28.dp,
) {
    Box(modifier.clip(shape)) {
        val layer = state?.layer
        if (layer != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            var origin by remember { mutableStateOf(Offset.Zero) }
            Canvas(
                Modifier
                    .matchParentSize()
                    .onGloballyPositioned { origin = it.positionInRoot() }
                    .blur(blurRadius, edgeTreatment = BlurredEdgeTreatment.Unbounded),
            ) {
                translate(-origin.x, -origin.y) {
                    drawLayer(layer)
                }
            }
        }
        Box(Modifier.matchParentSize().background(tint))
    }
}
