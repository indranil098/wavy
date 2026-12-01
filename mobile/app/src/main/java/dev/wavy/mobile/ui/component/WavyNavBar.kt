package dev.wavy.mobile.ui.component

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.wavy.mobile.ui.Tab
import dev.wavy.mobile.ui.glass.GlassPanel
import dev.wavy.mobile.ui.glass.GlassState
import dev.wavy.mobile.ui.motion.pressBounce
import dev.wavy.mobile.ui.theme.WavyColors
import dev.wavy.mobile.ui.theme.WavyType
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

// the pill sits this far in from the bar's top, bottom and both ends
private val NavHighlightInset = 7.dp

// room between a pill and where its neighbour's would be
private val NavHighlightGap = 4.dp

// the front edge springs to the new tab faster than the back one, so it stretches toward the tab
// and settles into it instead of sliding over as a block
private val NavHighlightLead = spring<Float>(dampingRatio = 0.82f, stiffness = 700f)
private val NavHighlightTrail = spring<Float>(dampingRatio = 0.82f, stiffness = 320f)

/**
 * The lit tab's pill: one shape that stretches from tab to tab, behind the row, drawn with the
 * lead edge springing faster than the trailing one.
 */
@Composable
fun WavyNavBar(selected: Tab, onSelect: (Tab) -> Unit, glass: GlassState? = null) {
    val tabs = Tab.entries
    val start = remember { Animatable(selected.ordinal.toFloat()) }
    val end = remember { Animatable(selected.ordinal.toFloat()) }

    LaunchedEffect(selected) {
        val target = selected.ordinal.toFloat()
        when {
            target > start.value + 0.01f -> coroutineScope {
                launch { end.animateTo(target, NavHighlightLead) }
                start.animateTo(target, NavHighlightTrail)
            }
            target < start.value - 0.01f -> coroutineScope {
                launch { start.animateTo(target, NavHighlightLead) }
                end.animateTo(target, NavHighlightTrail)
            }
            else -> {
                start.snapTo(target)
                end.snapTo(target)
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .clip(RoundedCornerShape(26.dp))
            .border(1.dp, WavyColors.border, RoundedCornerShape(26.dp)),
    ) {
        GlassPanel(
            state = glass,
            shape = RoundedCornerShape(26.dp),
            modifier = Modifier.matchParentSize(),
            tint = WavyColors.bgRaise.copy(alpha = 0.74f),
            blurRadius = 30.dp,
        )

        Canvas(Modifier.fillMaxSize().padding(NavHighlightInset)) {
            val slot = size.width / tabs.size
            val halfGap = NavHighlightGap.toPx() / 2f
            val left = start.value * slot + halfGap
            val right = (end.value + 1f) * slot - halfGap
            if (right > left) {
                val radius = size.height / 2f
                drawRoundRect(
                    color = WavyColors.surface2,
                    topLeft = Offset(left, 0f),
                    size = Size(right - left, size.height),
                    cornerRadius = CornerRadius(radius, radius),
                )
                drawRoundRect(
                    color = WavyColors.borderSoft,
                    topLeft = Offset(left, 0f),
                    size = Size(right - left, size.height),
                    cornerRadius = CornerRadius(radius, radius),
                    style = androidx.compose.ui.graphics.drawscope.Stroke(1f),
                )
            }
        }

        Row(Modifier.fillMaxSize().padding(NavHighlightInset)) {
            tabs.forEach { tab ->
                NavItem(
                    tab = tab,
                    selected = tab == selected,
                    onClick = { onSelect(tab) },
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun NavItem(tab: Tab, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val interaction = remember { MutableInteractionSource() }

    val tint by animateColorAsState(
        targetValue = if (selected) WavyColors.text else WavyColors.textDim,
        animationSpec = tween(200),
        label = "nav_tint",
    )
    val iconScale = remember { Animatable(1f) }
    LaunchedEffect(selected) {
        iconScale.animateTo(
            if (selected) 1.06f else 1f,
            spring(dampingRatio = 0.6f, stiffness = 520f),
        )
    }

    Box(
        modifier = modifier
            .fillMaxHeight()
            .pressBounce(interaction, pressedScale = 0.82f)
            .clip(RoundedCornerShape(20.dp))
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .semantics {
                role = Role.Tab
                this.selected = selected
            },
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = tab.icon,
                contentDescription = tab.label,
                tint = tint,
                modifier = Modifier
                    .size(19.dp)
                    .graphicsLayer {
                        scaleX = iconScale.value
                        scaleY = iconScale.value
                    },
            )
            Spacer(Modifier.width(7.dp))
            Text(
                text = tab.label,
                style = WavyType.caption.copy(
                    fontSize = 13.sp,
                    fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                ),
                color = tint,
            )
        }
    }
}
