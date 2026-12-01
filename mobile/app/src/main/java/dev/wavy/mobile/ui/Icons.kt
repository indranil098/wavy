package dev.wavy.mobile.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/** Hand-built 24dp line icons — no icon dependency, no Material rounding. */
object WavyIcons {
    val Home: ImageVector = ImageVector.Builder(
        name = "home",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(3.6f, 10.7f)
            lineTo(12f, 3.8f)
            lineTo(20.4f, 10.7f)
            moveTo(5.4f, 9.6f)
            lineTo(5.4f, 20.2f)
            lineTo(18.6f, 20.2f)
            lineTo(18.6f, 9.6f)
        }
    }.build()

    val Search: ImageVector = ImageVector.Builder(
        name = "search",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(17.4f, 11f)
            arcTo(6.4f, 6.4f, 0f, isMoreThanHalf = true, isPositiveArc = true, x1 = 4.6f, y1 = 11f)
            arcTo(6.4f, 6.4f, 0f, isMoreThanHalf = true, isPositiveArc = true, x1 = 17.4f, y1 = 11f)
            close()
            moveTo(15.7f, 15.7f)
            lineTo(20.4f, 20.4f)
        }
    }.build()

    val Library: ImageVector = ImageVector.Builder(
        name = "library",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(fill = SolidColor(Color.White)) {
            moveTo(4.2f, 4.2f)
            lineTo(7.6f, 4.2f)
            lineTo(7.6f, 19.8f)
            lineTo(4.2f, 19.8f)
            close()
        }
        path(fill = SolidColor(Color.White)) {
            moveTo(10.2f, 4.2f)
            lineTo(13.6f, 4.2f)
            lineTo(13.6f, 19.8f)
            lineTo(10.2f, 19.8f)
            close()
        }
        path(fill = SolidColor(Color.White)) {
            moveTo(16.6f, 5.4f)
            lineTo(19.4f, 6.2f)
            lineTo(16.4f, 19.4f)
            lineTo(13.6f, 18.6f)
            close()
        }
    }.build()

    val Play: ImageVector = ImageVector.Builder(
        name = "play",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = SolidColor(Color.White),
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.2f,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(8.2f, 5.4f)
            lineTo(18.8f, 12f)
            lineTo(8.2f, 18.6f)
            close()
        }
    }.build()

    val Pause: ImageVector = ImageVector.Builder(
        name = "pause",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(fill = SolidColor(Color.White)) {
            moveTo(8.0f, 5.4f)
            lineTo(10.7f, 5.4f)
            lineTo(10.7f, 18.6f)
            lineTo(8.0f, 18.6f)
            close()
        }
        path(fill = SolidColor(Color.White)) {
            moveTo(13.3f, 5.4f)
            lineTo(16.0f, 5.4f)
            lineTo(16.0f, 18.6f)
            lineTo(13.3f, 18.6f)
            close()
        }
    }.build()

    val Next: ImageVector = ImageVector.Builder(
        name = "next",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = SolidColor(Color.White),
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.2f,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(6.4f, 5.8f)
            lineTo(15.6f, 12f)
            lineTo(6.4f, 18.2f)
            close()
        }
        path(fill = SolidColor(Color.White)) {
            moveTo(16.8f, 5.6f)
            lineTo(18.8f, 5.6f)
            lineTo(18.8f, 18.4f)
            lineTo(16.8f, 18.4f)
            close()
        }
    }.build()

    val Prev: ImageVector = ImageVector.Builder(
        name = "prev",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = SolidColor(Color.White),
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.2f,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(17.6f, 5.8f)
            lineTo(8.4f, 12f)
            lineTo(17.6f, 18.2f)
            close()
        }
        path(fill = SolidColor(Color.White)) {
            moveTo(5.2f, 5.6f)
            lineTo(7.2f, 5.6f)
            lineTo(7.2f, 18.4f)
            lineTo(5.2f, 18.4f)
            close()
        }
    }.build()

    val ChevronDown: ImageVector = ImageVector.Builder(
        name = "chevron_down",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.8f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(6.4f, 9.6f)
            lineTo(12f, 15.2f)
            lineTo(17.6f, 9.6f)
        }
    }.build()

    val Queue: ImageVector = ImageVector.Builder(
        name = "queue",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
        ) {
            moveTo(4f, 6.5f)
            lineTo(20f, 6.5f)
            moveTo(4f, 12f)
            lineTo(20f, 12f)
            moveTo(4f, 17.5f)
            lineTo(13.5f, 17.5f)
        }
    }.build()

    /** An arrow into a tray: keep this track on the phone. */
    val Download: ImageVector = ImageVector.Builder(
        name = "download",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(12f, 3.6f)
            lineTo(12f, 15f)
            moveTo(7.8f, 10.9f)
            lineTo(12f, 15f)
            lineTo(16.2f, 10.9f)
            moveTo(4.6f, 17.8f)
            lineTo(4.6f, 20.4f)
            lineTo(19.4f, 20.4f)
            lineTo(19.4f, 17.8f)
        }
    }.build()

    /** The same tray, with the mark that says it is already here. */
    val Downloaded: ImageVector = ImageVector.Builder(
        name = "downloaded",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(4.6f, 17.8f)
            lineTo(4.6f, 20.4f)
            lineTo(19.4f, 20.4f)
            lineTo(19.4f, 17.8f)
            moveTo(7.4f, 10.4f)
            lineTo(11f, 14f)
            lineTo(17f, 5.6f)
        }
    }.build()

    val Heart: ImageVector = ImageVector.Builder(
        name = "heart",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = SolidColor(Color.White),
            stroke = null,
        ) {
            moveTo(12f, 20.2f)
            curveTo(9.2f, 18.1f, 3.2f, 13.9f, 3.2f, 9.4f)
            curveTo(3.2f, 6.5f, 5.4f, 4.4f, 8.1f, 4.4f)
            curveTo(9.7f, 4.4f, 11.1f, 5.2f, 12f, 6.5f)
            curveTo(12.9f, 5.2f, 14.3f, 4.4f, 15.9f, 4.4f)
            curveTo(18.6f, 4.4f, 20.8f, 6.5f, 20.8f, 9.4f)
            curveTo(20.8f, 13.9f, 14.8f, 18.1f, 12f, 20.2f)
            close()
        }
    }.build()

    val Close: ImageVector = ImageVector.Builder(
        name = "close",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.White),
            strokeLineWidth = 1.7f,
            strokeLineCap = StrokeCap.Round,
        ) {
            moveTo(6.5f, 6.5f)
            lineTo(17.5f, 17.5f)
            moveTo(17.5f, 6.5f)
            lineTo(6.5f, 17.5f)
        }
    }.build()
}