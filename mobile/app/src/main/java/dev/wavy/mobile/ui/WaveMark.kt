package dev.wavy.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The Wavy mark: one phase-locked stroke, same silhouette as the launcher icon. */
@Composable
fun WaveMark(
    modifier: Modifier = Modifier,
    color: Color = Color.White,
    strokeWidth: Dp = 2.4.dp,
) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val path = Path().apply {
            moveTo(w * 0.03f, h * 0.58f)
            cubicTo(w * 0.16f, h * 0.18f, w * 0.32f, h * 0.18f, w * 0.44f, h * 0.58f)
            cubicTo(w * 0.56f, h * 0.98f, w * 0.72f, h * 0.98f, w * 0.84f, h * 0.58f)
            cubicTo(w * 0.90f, h * 0.40f, w * 0.95f, h * 0.40f, w * 0.97f, h * 0.46f)
        }
        drawPath(
            path = path,
            color = color,
            style = Stroke(width = strokeWidth.toPx(), cap = StrokeCap.Round),
        )
    }
}
