package dev.wavy.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import dev.wavy.mobile.R

/**
 * Port of the desktop token sheet (src/renderer/src/styles/tokens.css).
 * Grey-black ladder, flat surfaces, one neutral accent — no gradients.
 */
object WavyColors {
    val bg = Color(0xFF131318)
    val bgRaise = Color(0xFF17171E)
    val surface = Color(0xFF1D1D26)
    val surface2 = Color(0xFF262631)
    val border = Color(0xFF2D2D3A)
    val borderSoft = Color(0xFF23232E)

    val text = Color(0xFFFFFFFF)
    val textDim = Color(0xF0FFFFFF)   // 94%
    val textFaint = Color(0xE6FFFFFF) // 90%
    val accent = Color(0xFFFFFFFF)

    val danger = Color(0xFFFF8A8A)
    val ok = Color(0xFF7BE0B0)
}

val SpaceGrotesk = FontFamily(
    Font(R.font.space_grotesk_regular, FontWeight.Normal),
    Font(R.font.space_grotesk_medium, FontWeight.Medium),
    Font(R.font.space_grotesk_bold, FontWeight.Bold),
)

/** Halden is the desktop face; Space Grotesk is its closest OFL stand-in. */
object WavyType {
    val display = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Bold,
        fontSize = 36.sp,
        lineHeight = 38.sp,
        letterSpacing = (-1.1).sp,
        color = WavyColors.text,
    )
    val section = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Medium,
        fontSize = 17.sp,
        lineHeight = 22.sp,
        color = WavyColors.text,
    )
    val body = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = WavyColors.textDim,
    )
    val caption = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = WavyColors.textFaint,
    )
    val overline = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Medium,
        fontSize = 10.sp,
        lineHeight = 14.sp,
        letterSpacing = 1.6.sp,
        color = WavyColors.textFaint,
    )
    val title = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Medium,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        color = WavyColors.text,
    )
}

private val WavyScheme = darkColorScheme(
    primary = WavyColors.accent,
    onPrimary = Color(0xFF0B0B0F),
    secondary = WavyColors.accent,
    onSecondary = Color(0xFF0B0B0F),
    background = WavyColors.bg,
    onBackground = WavyColors.text,
    surface = WavyColors.surface,
    onSurface = WavyColors.text,
    surfaceVariant = WavyColors.surface2,
    onSurfaceVariant = WavyColors.textDim,
    outline = WavyColors.border,
    error = WavyColors.danger,
    onError = Color(0xFF16090A),
)

private val WavyTypography = Typography(
    displaySmall = WavyType.display,
    headlineSmall = TextStyle(
        fontFamily = SpaceGrotesk,
        fontWeight = FontWeight.Medium,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.4).sp,
        color = WavyColors.text,
    ),
    titleLarge = WavyType.section,
    titleMedium = WavyType.title,
    bodyMedium = WavyType.body,
    bodySmall = WavyType.caption,
    labelSmall = WavyType.overline,
)

@Composable
fun WavyTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = WavyScheme, typography = WavyTypography, content = content)
}
