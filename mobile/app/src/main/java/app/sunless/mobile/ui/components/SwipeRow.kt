package app.sunless.mobile.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.sign

/**
 * Zero-recomposition horizontal swipe row modeled after Orion Store:
 * - Drag delta mutates an Animatable read strictly inside graphicsLayer { }.
 * - Rubber-bands at 0.35x past the 88.dp commit threshold.
 * - Commits on >= 88.dp displacement or >= 1600 px/s velocity fling.
 */
@Composable
fun SwipeRow(
    pinned: Boolean,
    onPin: () -> Unit,
    onArchive: () -> Unit,
    onThresholdHaptic: () -> Unit,
    modifier: Modifier = Modifier,
    calm: Boolean = false,
    content: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val thresholdPx = remember(density) { with(density) { 88.dp.toPx() } }
    val maxPullPx = remember(density) { with(density) { 148.dp.toPx() } }
    val flingVelThreshold = 1600f

    val offsetX = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    var crossed by remember { mutableStateOf(false) }

    val showLeft by remember { derivedStateOf { offsetX.value > 2f } }
    val showRight by remember { derivedStateOf { offsetX.value < -2f } }
    val armed by remember { derivedStateOf { abs(offsetX.value) >= thresholdPx } }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp)),
    ) {
        if (showLeft) {
            SwipeActionBackdrop(
                alignment = Alignment.CenterStart,
                label = if (pinned) "Unpin" else "Pin",
                tint = if (armed) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
                contentTint = if (armed) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.matchParentSize(),
            )
        } else if (showRight) {
            SwipeActionBackdrop(
                alignment = Alignment.CenterEnd,
                label = "Archive",
                tint = if (armed) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
                contentTint = if (armed) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.matchParentSize(),
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .graphicsLayer { translationX = offsetX.value }
                .draggable(
                    orientation = Orientation.Horizontal,
                    state = rememberDraggableState { delta ->
                        val cur = offsetX.value
                        val factor = if (abs(cur) >= thresholdPx && delta.sign == cur.sign) 0.35f else 1f
                        val next = (cur + delta * factor).coerceIn(-maxPullPx, maxPullPx)
                        if (!crossed && abs(next) >= thresholdPx) {
                            crossed = true
                            onThresholdHaptic()
                        } else if (crossed && abs(next) < thresholdPx * 0.85f) {
                            crossed = false
                        }
                        scope.launch { offsetX.snapTo(next) }
                    },
                    onDragStopped = { velocity ->
                        val cur = offsetX.value
                        val triggerRight = cur >= thresholdPx || (velocity >= flingVelThreshold && cur > 16f)
                        val triggerLeft = cur <= -thresholdPx || (velocity <= -flingVelThreshold && cur < -16f)
                        crossed = false
                        if (triggerRight) {
                            onPin()
                        } else if (triggerLeft) {
                            onArchive()
                        }
                        scope.launch {
                            if (calm) {
                                offsetX.snapTo(0f)
                            } else {
                                offsetX.animateTo(
                                    targetValue = 0f,
                                    animationSpec = spring(
                                        dampingRatio = Spring.DampingRatioNoBouncy,
                                        stiffness = Spring.StiffnessMediumLow,
                                    ),
                                )
                            }
                        }
                    },
                ),
        ) {
            content()
        }
    }
}

@Composable
private fun SwipeActionBackdrop(
    alignment: Alignment,
    label: String,
    tint: Color,
    contentTint: Color,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .background(tint)
            .padding(horizontal = 22.dp),
        contentAlignment = alignment,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .background(contentTint, RoundedCornerShape(4.dp)),
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelLargeEmphasized,
                color = contentTint,
            )
        }
    }
}
