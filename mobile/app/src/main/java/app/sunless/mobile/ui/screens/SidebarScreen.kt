package app.sunless.mobile.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.Ledger
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.SunlessLogo
import app.sunless.mobile.ui.components.LoaderSpin
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.OrionSheet
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.screens.chat.MOBILE_PLAYBOOKS
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.abs
import kotlin.math.sign

/**
 * Gemini-style two-layer horizontal push/reveal container:
 * - Lower layer (`zIndex = 0`) renders the full-screen sidebar on `--ground` (`#080807` / `#EFEEE9`).
 * - Upper layer (`zIndex = 1`) renders the active chat/page (`--ground`/`--sheet`) and slides
 *   rightward (`0px .. widthPx`) when tapping `≡` or dragging left-to-right across the canvas.
 */
@Composable
fun RevealSidebarScaffold(
    isOpen: Boolean,
    onOpenChange: (Boolean) -> Unit,
    underLayer: @Composable () -> Unit,
    topLayer: @Composable () -> Unit,
    enableRightDrawer: Boolean = false,
    isRightOpen: Boolean = false,
    onRightOpenChange: (Boolean) -> Unit = {},
    rightLayer: (@Composable () -> Unit)? = null,
    edgeSwipeOnly: Boolean = false,
) {
    val density = LocalDensity.current
    val calm = LocalCalm.current
    val haptics = LocalHaptics.current
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()

    val rightActive = enableRightDrawer && rightLayer != null
    val settleSpec: AnimationSpec<Float> = remember(calm) {
        if (calm) snap()
        else spring(dampingRatio = 0.88f, stiffness = 520f)
    }

    BackHandler(enabled = isOpen || (rightActive && isRightOpen)) {
        haptics.play(H.SELECTION)
        if (isOpen) onOpenChange(false) else onRightOpenChange(false)
    }

    LaunchedEffect(isOpen, isRightOpen, rightActive) {
        if (isOpen || (rightActive && isRightOpen)) {
            focusManager.clearFocus()
            keyboard?.hide()
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val widthPx = with(density) { maxWidth.toPx().coerceAtLeast(1f) }
        val velThresholdPx = with(density) { 360.dp.toPx() }
        val initialOffset = when {
            isOpen -> widthPx
            rightActive && isRightOpen -> -widthPx
            else -> 0f
        }
        val anim = remember { Animatable(initialOffset) }

        val livePx = remember { mutableFloatStateOf(initialOffset) }
        val targetPx = remember { mutableFloatStateOf(initialOffset) }
        val dragMinPx = remember { mutableFloatStateOf(0f) }
        val dragMaxPx = remember { mutableFloatStateOf(widthPx) }
        val activeGesture = remember { mutableStateOf(false) }
        val settleJob = remember { mutableStateOf<Job?>(null) }

        val currentIsOpen by rememberUpdatedState(isOpen)
        val currentOnOpenChange by rememberUpdatedState(onOpenChange)
        val currentRightActive by rememberUpdatedState(rightActive)
        val currentIsRightOpen by rememberUpdatedState(isRightOpen)
        val currentOnRightOpenChange by rememberUpdatedState(onRightOpenChange)
        val currentSettleSpec by rememberUpdatedState(settleSpec)
        val currentWidthPx by rememberUpdatedState(widthPx)
        val currentEdgeSwipeOnly by rememberUpdatedState(edgeSwipeOnly)
        val edgeZonePx = with(density) { 28.dp.toPx() }

        fun settleTo(target: Float, initialVelocity: Float = 0f) {
            targetPx.floatValue = target
            settleJob.value?.cancel()
            settleJob.value = scope.launch {
                anim.snapTo(livePx.floatValue)
                anim.animateTo(
                    targetValue = target,
                    animationSpec = currentSettleSpec,
                    initialVelocity = initialVelocity,
                ) {
                    livePx.floatValue = value
                }
                livePx.floatValue = target
            }
        }

        fun beginGesture(directionHint: Float = 0f) {
            val w = currentWidthPx
            if (!activeGesture.value) {
                settleJob.value?.cancel()
                settleJob.value = null
                activeGesture.value = true
                val px = livePx.floatValue
                when {
                    px > 1f || currentIsOpen -> {
                        dragMinPx.floatValue = 0f
                        dragMaxPx.floatValue = w
                    }
                    px < -1f || (currentRightActive && currentIsRightOpen) -> {
                        dragMinPx.floatValue = -w
                        dragMaxPx.floatValue = 0f
                    }
                    directionHint < 0f && currentRightActive -> {
                        dragMinPx.floatValue = -w
                        dragMaxPx.floatValue = 0f
                    }
                    else -> {
                        dragMinPx.floatValue = 0f
                        dragMaxPx.floatValue = w
                    }
                }
            }
        }

        fun stepGesture(delta: Float): Float {
            val prev = livePx.floatValue
            val next = (prev + delta).coerceIn(dragMinPx.floatValue, dragMaxPx.floatValue)
            livePx.floatValue = next
            return next - prev
        }

        fun finishGesture(velocityX: Float) {
            if (!activeGesture.value) return
            activeGesture.value = false
            val w = currentWidthPx
            val isRightBand = dragMinPx.floatValue < -1f
            if (isRightBand) {
                val pr = (-livePx.floatValue / w).coerceIn(0f, 1f)
                val openNow = currentIsRightOpen && currentRightActive
                val wantRight = when {
                    !currentRightActive -> false
                    velocityX < -velThresholdPx && pr > 0.04f -> true
                    velocityX > velThresholdPx && pr < 0.96f -> false
                    openNow -> pr > 0.68f
                    else -> pr > 0.25f
                }
                val nextTarget = if (wantRight) -w else 0f
                if (wantRight != openNow) {
                    haptics.play(H.SELECTION)
                    currentOnRightOpenChange(wantRight)
                }
                settleTo(nextTarget, initialVelocity = velocityX)
            } else {
                val p = (livePx.floatValue / w).coerceIn(0f, 1f)
                val openNow = currentIsOpen
                val wantOpen = when {
                    velocityX > velThresholdPx && p > 0.04f -> true
                    velocityX < -velThresholdPx && p < 0.96f -> false
                    openNow -> p > 0.68f
                    else -> p > 0.25f
                }
                val nextTarget = if (wantOpen) w else 0f
                if (wantOpen != openNow) {
                    haptics.play(H.SELECTION)
                    currentOnOpenChange(wantOpen)
                }
                settleTo(nextTarget, initialVelocity = velocityX)
            }
        }

        LaunchedEffect(widthPx) {
            val target = when {
                currentIsOpen -> widthPx
                currentRightActive && currentIsRightOpen -> -widthPx
                else -> 0f
            }
            targetPx.floatValue = target
            if (!activeGesture.value) {
                settleJob.value?.cancel()
                settleJob.value = null
                anim.snapTo(target)
                livePx.floatValue = target
            }
        }

        LaunchedEffect(isOpen, isRightOpen, rightActive) {
            val target = when {
                isOpen -> widthPx
                rightActive && isRightOpen -> -widthPx
                else -> 0f
            }
            if (!activeGesture.value && abs(targetPx.floatValue - target) > 1f) {
                settleTo(target, initialVelocity = 0f)
            }
        }

        val nestedScrollConnection = remember {
            object : NestedScrollConnection {
                override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                    if (source == NestedScrollSource.UserInput && activeGesture.value) {
                        if (livePx.floatValue > 0f && available.x < 0f && !currentIsOpen) {
                            return Offset(stepGesture(available.x), 0f)
                        }
                        if (livePx.floatValue < 0f && available.x > 0f && !currentIsRightOpen) {
                            return Offset(stepGesture(available.x), 0f)
                        }
                    }
                    return Offset.Zero
                }

                override fun onPostScroll(
                    consumed: Offset,
                    available: Offset,
                    source: NestedScrollSource,
                ): Offset {
                    if (source == NestedScrollSource.UserInput && !currentIsOpen && !currentIsRightOpen) {
                        if (available.x > 0f && abs(available.x) > abs(available.y)) {
                            beginGesture(+1f)
                            return Offset(stepGesture(available.x), 0f)
                        } else if (currentRightActive && available.x < 0f && abs(available.x) > abs(available.y)) {
                            beginGesture(-1f)
                            return Offset(stepGesture(available.x), 0f)
                        } else if (activeGesture.value && available.x != 0f && abs(available.x) >= abs(available.y)) {
                            return Offset(stepGesture(available.x), 0f)
                        }
                    }
                    return Offset.Zero
                }

                override suspend fun onPreFling(available: Velocity): Velocity {
                    if (activeGesture.value) {
                        finishGesture(available.x)
                        return Velocity(available.x, 0f)
                    }
                    return Velocity.Zero
                }

                override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                    if (activeGesture.value) {
                        finishGesture(available.x)
                        return available
                    }
                    return Velocity.Zero
                }
            }
        }

        val showLeftUnder by remember {
            derivedStateOf { currentIsOpen || livePx.floatValue > 1f }
        }
        val showRightUnder by remember {
            derivedStateOf { currentRightActive && (currentIsRightOpen || livePx.floatValue < -1f) }
        }

        val lineEdge = MaterialTheme.colorScheme.outline

        Box(
            modifier = Modifier
                .fillMaxSize()
                .nestedScroll(nestedScrollConnection)
                .pointerInput(Unit) {
                    val touchSlop = viewConfiguration.touchSlop
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        var lockedHorizontal = false
                        var dragged = false
                        var prevX = down.position.x
                        var totalX = 0f
                        var pointerId = down.id
                        var moveCount = 0
                        var dragStartTimeMs = down.uptimeMillis
                        val velocityTracker = VelocityTracker()
                        velocityTracker.addPosition(down.uptimeMillis, down.position)

                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Main)
                            val change = event.changes.firstOrNull { it.id == pointerId }
                                ?: event.changes.firstOrNull()
                                ?: break
                            pointerId = change.id

                            if (change.changedToUpIgnoreConsumed() || !change.pressed) {
                                if (dragged) {
                                    val releaseDx = change.position.x - prevX
                                    if (abs(releaseDx) > 0.5f && !change.isConsumed) {
                                        stepGesture(releaseDx)
                                    }
                                    change.historical.forEach { h ->
                                        velocityTracker.addPosition(h.uptimeMillis, h.position)
                                    }
                                    velocityTracker.addPosition(change.uptimeMillis, change.position)
                                    val trackerVel = runCatching {
                                        velocityTracker.calculateVelocity(Velocity(10000f, 10000f)).x
                                    }.getOrDefault(0f)
                                    val dtSec = ((change.uptimeMillis - dragStartTimeMs).coerceAtLeast(16L)) / 1000f
                                    val avgVel = if (moveCount <= 4 && dtSec <= 0.65f) {
                                        (change.position.x - down.position.x) / dtSec
                                    } else {
                                        0f
                                    }
                                    val bestVel = if (abs(trackerVel) >= abs(avgVel)) trackerVel else avgVel
                                    finishGesture(bestVel)
                                }
                                break
                            }

                            if (change.isConsumed) {
                                if (dragged) {
                                    finishGesture(0f)
                                }
                                break
                            }

                            val curPos = change.position
                            val dx = curPos.x - prevX
                            val totalY = curPos.y - down.position.y
                            prevX = curPos.x

                            if (!lockedHorizontal) {
                                totalX += dx
                                if (abs(totalY) > touchSlop && abs(totalY) > abs(totalX)) {
                                    break
                                }
                                if (abs(totalX) > touchSlop && abs(totalX) > abs(totalY)) {
                                    val fromLeftEdge = down.position.x <= edgeZonePx
                                    val allowOpenLeft = totalX > 0f && (!currentEdgeSwipeOnly || fromLeftEdge)
                                    val allowClaim = currentIsOpen ||
                                        (currentRightActive && currentIsRightOpen) ||
                                        abs(livePx.floatValue) > 0f ||
                                        allowOpenLeft ||
                                        (currentRightActive && totalX < 0f)
                                    if (!allowClaim) {
                                        break
                                    }
                                    lockedHorizontal = true
                                    dragged = true
                                    val hint = if (abs(livePx.floatValue) > 1f) livePx.floatValue else totalX
                                    beginGesture(hint)
                                    val overSlop = totalX - sign(totalX) * touchSlop
                                    stepGesture(overSlop)
                                    dragStartTimeMs = change.uptimeMillis
                                    change.historical.forEach { h ->
                                        velocityTracker.addPosition(h.uptimeMillis, h.position)
                                    }
                                    velocityTracker.addPosition(change.uptimeMillis, change.position)
                                    moveCount++
                                    change.consume()
                                }
                            } else {
                                change.historical.forEach { h ->
                                    velocityTracker.addPosition(h.uptimeMillis, h.position)
                                }
                                velocityTracker.addPosition(change.uptimeMillis, change.position)
                                if (dx != 0f) {
                                    stepGesture(dx)
                                    moveCount++
                                }
                                change.consume()
                            }
                        }
                    }
                },
        ) {
            // Layer 0A: Under-layer left sidebar kept warm in SlotTable
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .zIndex(if (livePx.floatValue >= 0f) 0f else -1f)
                    .graphicsLayer {
                        val p = (livePx.floatValue / widthPx).coerceIn(0f, 1f)
                        translationX = -widthPx * 0.14f * (1f - p)
                        alpha = if (p <= 0.001f) 0f else 0.25f + 0.75f * p
                    }
                    .background(MaterialTheme.colorScheme.background)
                    .then(
                        if (!showLeftUnder) Modifier.clearAndSetSemantics { }
                        else Modifier,
                    ),
            ) {
                underLayer()
                if (!showLeftUnder) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                onClick = {},
                            ),
                    )
                }
            }

            // Layer 0B: Under-layer right panel drawer (only active on Room tab)
            if (rightLayer != null) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .zIndex(if (livePx.floatValue < 0f) 0f else -1f)
                        .graphicsLayer {
                            val pr = (-livePx.floatValue / widthPx).coerceIn(0f, 1f)
                            translationX = widthPx * 0.14f * (1f - pr)
                            alpha = if (!rightActive || pr <= 0.001f) 0f else 0.25f + 0.75f * pr
                        }
                        .background(MaterialTheme.colorScheme.background)
                        .then(
                            if (!showRightUnder) Modifier.clearAndSetSemantics { }
                            else Modifier,
                        ),
                ) {
                    rightLayer()
                    if (!showRightUnder) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .clickable(
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null,
                                    onClick = {},
                                ),
                        )
                    }
                }
            }

            // Layer 1: Active main screen sheet sliding cleanly left/right
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .zIndex(1f)
                    .graphicsLayer {
                        translationX = livePx.floatValue
                    }
                    .drawBehind {
                        val px = livePx.floatValue
                        if (px > 1f && px < widthPx - 1f) {
                            drawLine(
                                color = lineEdge,
                                start = Offset(0f, 0f),
                                end = Offset(0f, size.height),
                                strokeWidth = 1.dp.toPx(),
                            )
                        } else if (px < -1f && px > -widthPx + 1f) {
                            drawLine(
                                color = lineEdge,
                                start = Offset(size.width, 0f),
                                end = Offset(size.width, size.height),
                                strokeWidth = 1.dp.toPx(),
                            )
                        }
                    },
            ) {
                topLayer()
            }
        }
    }
}

/**
 * 1:1 port of the PC HySails Sidebar (`src/App.tsx` lines 225-265) styled cleanly for touch.
 */
@Composable
fun SidebarPanel(
    activeTab: String,
    activeRoomId: String?,
    rooms: List<RoomMeta>,
    runtimes: Map<String, RoomRuntime>,
    readyAgentsCount: Int,
    searchOpen: Boolean,
    showCloseButton: Boolean,
    onClose: () -> Unit,
    onNewRoom: () -> Unit,
    onOpenSearch: () -> Unit,
    onNavigateTab: (String) -> Unit,
    onSelectRoom: (String) -> Unit,
    onTogglePin: (String) -> Unit,
    onSetArchived: (String, Boolean) -> Unit,
    onDeleteRoom: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHaptics.current
    val vm = LocalVm.current
    val ground = MaterialTheme.colorScheme.background
    val well = MaterialTheme.colorScheme.surfaceContainer
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val warn = MaterialTheme.colorScheme.secondary
    val bad = MaterialTheme.colorScheme.error

    val partitioned = remember(rooms) { partitionSidebarRooms(rooms) }
    val needsCount = remember(rooms, runtimes) {
        rooms.count { r -> !r.archived && runtimes[r.id]?.pending != null }
    }

    var showArchived by rememberSaveable { mutableStateOf(false) }
    var contextRoom by remember { mutableStateOf<RoomMeta?>(null) }
    var lastSpace by rememberSaveable { mutableStateOf("sunless") }
    if (activeTab.startsWith("orbit:") || activeTab == "loregate") {
        lastSpace = "orbit"
    } else if (activeTab != "settings" && activeTab != "collab:chat") {
        lastSpace = "sunless"
    }
    val inOrbitSpace = lastSpace == "orbit"

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ground)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        // Header row: borderless Sunless | Orbit 2-way workspace slider (matching PC App.tsx) + trailing × on mobile
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .height(54.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val sunlessActive = !inOrbitSpace
                val orbitActive = inOrbitSpace
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (sunlessActive) well else Color.Transparent)
                        .clickable(role = Role.Tab, onClick = {
                            haptics.play(H.SELECTION)
                            lastSpace = "sunless"
                            onNavigateTab("room")
                        }),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                ) {
                    SunlessLogo(size = 18.dp, tint = if (sunlessActive) ink else dim)
                    Text(
                        text = "Sunless",
                        fontSize = 11.5.sp,
                        fontWeight = if (sunlessActive) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (sunlessActive) ink else dim,
                    )
                }
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (orbitActive) well else Color.Transparent)
                        .clickable(role = Role.Tab, onClick = {
                            haptics.play(H.SELECTION)
                            lastSpace = "orbit"
                            onNavigateTab(if (activeTab.startsWith("orbit:")) activeTab else "orbit:discover")
                        }),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                ) {
                    Icon(
                        imageVector = Sym.Orbit,
                        contentDescription = "Orbit",
                        tint = if (orbitActive) ink else dim,
                        modifier = Modifier.size(19.dp),
                    )
                    Text(
                        text = "Orbit",
                        fontSize = 11.5.sp,
                        fontWeight = if (orbitActive) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (orbitActive) ink else dim,
                    )
                }
            }

            if (showCloseButton) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = {
                            haptics.play(H.SELECTION)
                            onClose()
                        }),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Sym.Close,
                        contentDescription = "Close menu",
                        tint = dim,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        Spacer(Modifier.height(6.dp))

        if (inOrbitSpace) {
            val orbitCounts by vm.orbitCounts.collectAsStateWithLifecycle()
            val orbitItems = listOf(
                Triple("orbit:discover", "Discover", Sym.Globe),
                Triple("orbit:chats", "Chats", Sym.Chat),
                Triple("orbit:following", "Following", Sym.Users),
                Triple("orbit:library", "Library", Sym.Library),
                Triple("orbit:personas", "Personas", Sym.User),
                Triple("loregate", "Anime", Sym.Sparkles),
                Triple("orbit:options", "Settings", Sym.Tune),
            )
            for ((tabId, lbl, ico) in orbitItems) {
                val countKey = when (tabId) {
                    "orbit:chats" -> "chats"
                    "orbit:following" -> "following"
                    "orbit:library" -> "library"
                    "orbit:personas" -> "personas"
                    else -> null
                }
                val countVal = countKey?.let { k ->
                    orbitCounts[k] ?: when (k) {
                        "chats" -> vm.orbit.store.getSessions().size
                        "following" -> vm.orbit.store.getFollowingIds().size
                        "library" -> vm.orbit.store.getSavedIds().size
                        "personas" -> vm.orbit.store.getPersonas().size
                        else -> 0
                    }
                }
                SidebarNavRow(
                    icon = ico,
                    label = lbl,
                    selected = activeTab == tabId,
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    well = well,
                    line = line,
                    trailingText = countVal?.takeIf { it > 0 }?.toString(),
                    onClick = {
                        haptics.play(H.SELECTION)
                        onNavigateTab(tabId)
                    },
                )
            }
            Spacer(Modifier.weight(1f))
        } else {
            // Top actions: + New room, Search (matches PC App.tsx)
            SidebarNavRow(
                icon = Sym.Add,
                label = "New room",
                selected = false,
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.LIGHT)
                    onNewRoom()
                },
            )
            SidebarNavRow(
                icon = Sym.Search,
                label = "Search",
                selected = searchOpen,
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.SELECTION)
                    onOpenSearch()
                },
            )

            Text(
                text = "Agents & Gateway",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = faint,
                modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 14.dp, bottom = 4.dp),
            )
            SidebarNavRow(
                icon = Sym.Models,
                label = "Models",
                selected = activeTab == "models",
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.SELECTION)
                    onNavigateTab("models")
                },
            )
            SidebarNavRow(
                icon = Sym.Layers,
                label = "Cookies",
                selected = activeTab == "cookies",
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.SELECTION)
                    onNavigateTab("cookies")
                },
            )
            SidebarNavRow(
                icon = Sym.Globe,
                label = "Access",
                selected = activeTab == "access",
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.SELECTION)
                    onNavigateTab("access")
                },
            )
            SidebarNavRow(
                icon = Sym.Browser,
                label = "Browser",
                selected = activeTab == "browser",
                ink = ink,
                dim = dim,
                faint = faint,
                well = well,
                line = line,
                onClick = {
                    haptics.play(H.SELECTION)
                    onNavigateTab("browser")
                },
            )

            if (needsCount > 0) {
                SidebarNavRow(
                    icon = Sym.Inbox,
                    label = "Needs you",
                    selected = activeTab == "waiting",
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    well = well,
                    line = line,
                    trailingText = needsCount.toString(),
                    accentTint = warn,
                    onClick = {
                        haptics.play(H.SELECTION)
                        onNavigateTab("waiting")
                    },
                )
            }

            // Rooms section label (`sblabel`)
            Text(
                text = "Rooms",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = faint,
                modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 16.dp, bottom = 6.dp),
            )

            // Scrollable Rooms list
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(bottom = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                if (partitioned.active.isEmpty()) {
                    item(key = "sb_empty") {
                        Text(
                            text = "Rooms you start show up here.",
                            fontSize = 12.5.sp,
                            color = faint,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        )
                    }
                } else {
                    items(partitioned.active, key = { r -> "sb_${r.id}" }) { room ->
                        val rt = runtimes[room.id]
                        val isSelected = activeTab == "room" && activeRoomId == room.id
                        SidebarRoomRow(
                            room = room,
                            selected = isSelected,
                            busy = rt?.busy == true,
                            waiting = rt?.pending != null,
                            ink = ink,
                            dim = dim,
                            faint = faint,
                            well = well,
                            line = line,
                            warn = warn,
                            onClick = {
                                haptics.play(H.SELECTION)
                                onSelectRoom(room.id)
                            },
                            onLongClick = {
                                haptics.play(H.MEDIUM)
                                contextRoom = room
                            },
                        )
                    }
                }

                if (partitioned.archived.isNotEmpty()) {
                    item(key = "sb_archived_toggle") {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button, onClick = {
                                    haptics.play(H.SELECTION)
                                    showArchived = !showArchived
                                })
                                .padding(horizontal = 10.dp, vertical = 9.dp),
                        ) {
                            Text(
                                text = if (showArchived) "Hide archived" else "Archived, ${partitioned.archived.size}",
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.5.sp,
                                color = faint,
                            )
                        }
                    }

                    if (showArchived) {
                        items(partitioned.archived, key = { r -> "sba_${r.id}" }) { room ->
                            val rt = runtimes[room.id]
                            val isSelected = activeTab == "room" && activeRoomId == room.id
                            SidebarRoomRow(
                                room = room,
                                selected = isSelected,
                                busy = rt?.busy == true,
                                waiting = rt?.pending != null,
                                archivedStyle = true,
                                ink = ink,
                                dim = dim,
                                faint = faint,
                                well = well,
                                line = line,
                                warn = warn,
                                onClick = {
                                    haptics.play(H.SELECTION)
                                    onSelectRoom(room.id)
                                },
                                onLongClick = {
                                    haptics.play(H.MEDIUM)
                                    contextRoom = room
                                },
                            )
                        }
                    }
                }
            }
        }

        // Pinned footer: Room chats & Settings (available across all spaces, matching PC App.tsx)
        HorizontalDivider(thickness = 1.dp, color = line.copy(alpha = 0.6f))
        Spacer(Modifier.height(4.dp))
        SidebarNavRow(
            icon = Sym.Chat,
            label = "Room chats",
            selected = activeTab == "collab:chat",
            ink = ink,
            dim = dim,
            faint = faint,
            well = well,
            line = line,
            onClick = {
                haptics.play(H.SELECTION)
                onNavigateTab("collab:chat")
            },
        )
        SidebarNavRow(
            icon = Sym.Tune,
            label = "Settings",
            selected = activeTab == "settings",
            ink = ink,
            dim = dim,
            faint = faint,
            well = well,
            line = line,
            onClick = {
                haptics.play(H.SELECTION)
                onNavigateTab("settings")
            },
        )
    }

    contextRoom?.let { target ->
        SidebarRoomContextSheet(
            room = target,
            ink = ink,
            dim = dim,
            faint = faint,
            line = line,
            bad = bad,
            onTogglePin = {
                haptics.play(H.SELECTION)
                onTogglePin(target.id)
                contextRoom = null
            },
            onToggleArchive = {
                haptics.play(H.LIGHT)
                onSetArchived(target.id, !target.archived)
                vm.toast(if (target.archived) "Back in your rooms" else "Archived ${target.name}")
                contextRoom = null
            },
            onDelete = {
                haptics.play(H.MEDIUM)
                onDeleteRoom(target.id)
                vm.toast("Deleted ${target.name}")
                contextRoom = null
            },
            onDismiss = { contextRoom = null },
        )
    }
}

@Composable
private fun SidebarNavRow(
    icon: ImageVector,
    label: String,
    selected: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    trailingText: String? = null,
    accentTint: Color? = null,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    val contentTint = when {
        accentTint != null -> accentTint
        selected -> ink
        else -> dim
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(40.dp)
            .clip(shape)
            .then(
                if (selected) {
                    Modifier
                        .background(well)
                        .border(1.dp, line, shape)
                } else {
                    Modifier
                },
            )
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = contentTint,
            modifier = Modifier.size(18.dp),
        )
        Text(
            text = label,
            fontSize = 14.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) ink else dim,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (trailingText != null) {
            Text(
                text = trailingText,
                fontFamily = FontFamily.Monospace,
                fontSize = 11.5.sp,
                color = accentTint ?: faint,
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SidebarRoomRow(
    room: RoomMeta,
    selected: Boolean,
    busy: Boolean,
    waiting: Boolean,
    archivedStyle: Boolean = false,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    warn: Color,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    val agoText = remember(room.updated) { formatCompactAgo(room.updated) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(40.dp)
            .alpha(if (archivedStyle) 0.65f else 1f)
            .clip(shape)
            .then(
                if (selected) {
                    Modifier
                        .background(well)
                        .border(1.dp, line, shape)
                } else {
                    Modifier
                },
            )
            .combinedClickable(
                role = Role.Button,
                onClick = onClick,
                onLongClick = onLongClick,
            )
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (room.pinned && !archivedStyle) {
            Icon(
                imageVector = Sym.Pin,
                contentDescription = "Pinned",
                tint = if (selected) ink else faint,
                modifier = Modifier.size(13.dp),
            )
        }
        Text(
            text = room.name,
            fontSize = 14.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) ink else dim,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        when {
            waiting -> {
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(warn),
                )
            }
            busy -> {
                LoaderSpin(size = 11.dp, color = dim)
            }
            else -> {
                Text(
                    text = agoText,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = faint,
                )
            }
        }
    }
}

@Composable
private fun SidebarRoomContextSheet(
    room: RoomMeta,
    ink: Color,
    dim: Color,
    faint: Color,
    line: Color,
    bad: Color,
    onTogglePin: () -> Unit,
    onToggleArchive: () -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
) {
    var confirmDelete by remember { mutableStateOf(false) }

    OrionSheet(onDismiss = onDismiss) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = room.name,
                fontSize = 15.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = "${room.crew.size} crew · ${formatCompactAgo(room.updated)}",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = faint,
                modifier = Modifier.padding(top = 2.dp, bottom = 12.dp),
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = onTogglePin)
                    .padding(horizontal = 6.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(Sym.Pin, contentDescription = null, tint = ink, modifier = Modifier.size(18.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(if (room.pinned) "Unpin" else "Pin to top", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = ink)
                    Text("Keep this room at the top of the list", fontSize = 12.sp, color = dim)
                }
            }

            HorizontalDivider(thickness = 1.dp, color = line)

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = onToggleArchive)
                    .padding(horizontal = 6.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(Sym.Archive, contentDescription = null, tint = ink, modifier = Modifier.size(18.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(if (room.archived) "Unarchive" else "Archive", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = ink)
                    Text(
                        if (room.archived) "Bring it back to your rooms" else "Out of the list, nothing deleted",
                        fontSize = 12.sp,
                        color = dim,
                    )
                }
            }

            HorizontalDivider(thickness = 1.dp, color = line)

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = {
                        if (!confirmDelete) confirmDelete = true else onDelete()
                    })
                    .padding(horizontal = 6.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(Sym.Delete, contentDescription = null, tint = bad, modifier = Modifier.size(18.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        if (confirmDelete) "Tap again to delete" else "Delete room",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = bad,
                    )
                    Text(
                        "The folder and its files stay where they are",
                        fontSize = 12.sp,
                        color = dim,
                    )
                }
            }
        }
    }
}

/**
 * 1:1 port of PC `Palette.tsx`: search across rooms, transcript messages, playbooks, destinations, and actions.
 */
@Composable
fun SidebarSearchDialog(
    rooms: List<RoomMeta>,
    runtimes: Map<String, RoomRuntime>,
    isDark: Boolean,
    waitingCount: Int,
    onSearchMessages: suspend (String) -> List<MessageSearchHit>,
    onExecute: (SearchAction) -> Unit,
    onDismiss: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ground = MaterialTheme.colorScheme.background
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val line = MaterialTheme.colorScheme.outlineVariant

    var query by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<MessageSearchHit>>(emptyList()) }
    val focusRequester = remember { FocusRequester() }

    BackHandler(enabled = true) {
        haptics.play(H.SELECTION)
        onDismiss()
    }

    LaunchedEffect(Unit) {
        delay(60L)
        runCatching { focusRequester.requestFocus() }
    }

    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2) {
            hits = emptyList()
            return@LaunchedEffect
        }
        delay(100L)
        hits = onSearchMessages(q)
    }

    val allCommands = remember(rooms, runtimes, isDark, waitingCount) {
        buildSidebarSearchEntries(
            rooms = rooms,
            runtimes = runtimes,
            packs = CatalogDefaults.packs,
            playbooks = MOBILE_PLAYBOOKS,
            isDark = isDark,
            waitingCount = waitingCount,
        )
    }

    val filtered = remember(allCommands, hits, query) {
        filterSidebarSearch(allCommands, hits, query)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .zIndex(10f)
            .background(ground)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        // Search input header: [ <- back | input | clear × ]
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(sheet)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = {
                        haptics.play(H.SELECTION)
                        onDismiss()
                    }),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Back,
                    contentDescription = "Close search",
                    tint = ink,
                    modifier = Modifier.size(19.dp),
                )
            }
            Box(
                modifier = Modifier.weight(1f),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (query.isEmpty()) {
                    Text(
                        text = "Search rooms, messages and actions",
                        fontSize = 14.5.sp,
                        color = faint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    cursorBrush = SolidColor(ink),
                    textStyle = TextStyle(
                        color = ink,
                        fontSize = 14.5.sp,
                    ),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(
                        onSearch = {
                            filtered.firstOrNull()?.let { first ->
                                haptics.play(H.SELECTION)
                                onExecute(first.action)
                            }
                        },
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .focusRequester(focusRequester),
                )
            }
            if (query.isNotEmpty()) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = {
                            haptics.play(H.SELECTION)
                            query = ""
                        }),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Sym.Close,
                        contentDescription = "Clear search",
                        tint = dim,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        HorizontalDivider(thickness = 1.dp, color = line)

        if (filtered.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 32.dp),
            ) {
                Text(
                    text = if (query.trim().length >= 2) "Nothing matches “${query.trim()}”" else "Type to search",
                    fontSize = 13.5.sp,
                    color = faint,
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                var currentGroup: SearchGroup? = null
                filtered.forEach { entry ->
                    if (entry.group != currentGroup) {
                        currentGroup = entry.group
                        val grp = entry.group
                        item(key = "grp_${grp.name}") {
                            Text(
                                text = grp.label,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                color = faint,
                                modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 12.dp, bottom = 4.dp),
                            )
                        }
                    }
                    item(key = entry.key) {
                        val stackVertically = entry.group == SearchGroup.MESSAGES || entry.group == SearchGroup.PLAYBOOKS
                        if (stackVertically) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(role = Role.Button, onClick = {
                                        haptics.play(H.SELECTION)
                                        onExecute(entry.action)
                                    })
                                    .padding(horizontal = 10.dp, vertical = 10.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                Text(
                                    text = entry.label,
                                    fontSize = 14.sp,
                                    color = ink,
                                    maxLines = if (entry.group == SearchGroup.MESSAGES) 2 else 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (entry.hint.isNotEmpty()) {
                                    Text(
                                        text = entry.hint,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                        color = faint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        } else {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(role = Role.Button, onClick = {
                                        haptics.play(H.SELECTION)
                                        onExecute(entry.action)
                                    })
                                    .padding(horizontal = 10.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text(
                                    text = entry.label,
                                    fontSize = 14.sp,
                                    color = ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (entry.hint.isNotEmpty()) {
                                    Text(
                                        text = entry.hint,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                        color = faint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        textAlign = TextAlign.End,
                                        modifier = Modifier.widthIn(max = 156.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Unified crisp monochrome header bar for secondary pages matching MinimalChatTopBar (`≡` | Title | `+`).
 */
@Composable
fun SectionTopBar(
    title: String,
    subtitle: String? = null,
    showMenuButton: Boolean,
    onOpenSidebar: () -> Unit,
    onNewChat: () -> Unit,
    rightAction: (@Composable () -> Unit)? = null,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val faint = ink.copy(alpha = 0.36f)
    val ground = MaterialTheme.colorScheme.background

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(ground)
            .statusBarsPadding()
            .height(52.dp)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showMenuButton) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = onOpenSidebar),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Menu,
                    contentDescription = "Open navigation menu",
                    tint = ink,
                    modifier = Modifier.size(20.dp),
                )
            }
        } else {
            Spacer(Modifier.width(12.dp))
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .padding(horizontal = 8.dp),
            horizontalAlignment = if (showMenuButton) Alignment.CenterHorizontally else Alignment.Start,
        ) {
            Text(
                text = title,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    color = faint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        if (rightAction != null) {
            rightAction()
        } else {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = onNewChat),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Add,
                    contentDescription = "New chat",
                    tint = ink,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

/** Icon-only refresh action for `Agents` top bar; spins while checking agents. */
@Composable
fun TopBarRefreshAction(
    spinning: Boolean,
    onClick: () -> Unit,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val calm = LocalCalm.current

    val rotation = if (spinning && !calm) {
        val transition = rememberInfiniteTransition(label = "topRefreshSpin")
        val angle by transition.animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 850, easing = LinearEasing),
                repeatMode = RepeatMode.Restart,
            ),
            label = "topRefreshAngle",
        )
        angle
    } else {
        0f
    }

    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = !spinning, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Sym.Refresh,
            contentDescription = if (spinning) "Checking agents" else "Check again",
            tint = if (spinning) dim else ink,
            modifier = Modifier
                .size(20.dp)
                .graphicsLayer { rotationZ = rotation },
        )
    }
}

/**
 * Interactive Waiting / Needs You page matching Desktop `src/views/Waiting.tsx`.
 */
@Composable
fun WaitingScreen(
    rooms: List<RoomMeta>,
    runtimes: Map<String, RoomRuntime>,
    onOpenRoom: (String) -> Unit,
    onResolve: (approvalId: String, allow: Boolean) -> Unit,
) {
    val haptics = LocalHaptics.current
    val ground = MaterialTheme.colorScheme.background
    val well = MaterialTheme.colorScheme.surfaceContainer
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val warn = MaterialTheme.colorScheme.secondary

    val waitingRooms = remember(rooms, runtimes) {
        rooms.mapNotNull { r ->
            val p = runtimes[r.id]?.pending ?: return@mapNotNull null
            r to p
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(ground)
            .navigationBarsPadding(),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(key = "w_head") {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Needs you", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
                Text(
                    text = "Commands waiting across your rooms. Answer here, or open the room to see the work around it.",
                    fontSize = 13.5.sp,
                    color = dim,
                    lineHeight = 19.sp,
                )
            }
        }

        if (waitingRooms.isEmpty()) {
            item(key = "w_empty") {
                Text(
                    text = "Nothing is waiting. Rooms that need you show up here and in the sidebar.",
                    fontSize = 13.5.sp,
                    color = faint,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        } else {
            items(waitingRooms, key = { (r, p) -> "${r.id}_${p.id}" }) { (room, pending) ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(well)
                        .border(1.dp, line, RoundedCornerShape(12.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(warn),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = room.name,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium,
                            color = ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = "Open room",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = dim,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable(role = Role.Button, onClick = {
                                    haptics.play(H.SELECTION)
                                    onOpenRoom(room.id)
                                })
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }

                    Text(
                        text = "${pending.who} · ${pending.toolName}",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = warn,
                    )
                    Text(
                        text = pending.detail,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = dim,
                        maxLines = 4,
                        overflow = TextOverflow.Ellipsis,
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(ink)
                                .clickable(role = Role.Button, onClick = {
                                    haptics.play(H.CONFIRM)
                                    onResolve(pending.id, true)
                                })
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                        ) {
                            Text("Allow", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = ground)
                        }
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .border(1.dp, line, RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button, onClick = {
                                    haptics.play(H.LIGHT)
                                    onResolve(pending.id, false)
                                })
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                        ) {
                            Text("Refuse", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = ink)
                        }
                    }
                }
            }
        }
    }
}

/**
 * Clean monochrome PC-section landing views (`Flows`, `Savings`, `Library`, `Browser`) using real live app data
 * so every sidebar destination is coherent and ready for full 1:1 porting next.
 */
@Composable
fun MonochromeSectionScreen(
    tab: String,
    ledger: Ledger,
    onLaunchPack: (packId: String) -> Unit,
    onLaunchPlaybook: (title: String, prompt: String) -> Unit,
    onNewChat: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ground = MaterialTheme.colorScheme.background
    val well = MaterialTheme.colorScheme.surfaceContainer
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val line = MaterialTheme.colorScheme.outlineVariant

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(ground)
            .navigationBarsPadding(),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        when (tab) {
            "savings" -> {
                val totalSaved = ledger.days.sumOf { it.saved } + ledger.rooms.values.sumOf { it.saved }
                val totalCached = ledger.days.sumOf { it.cached }
                val totalKept = ledger.days.sumOf { it.kept }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Savings", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
                        Text(
                            text = "What prompt caching and local context pruning kept you from paying twice.",
                            fontSize = 13.5.sp,
                            color = dim,
                            lineHeight = 19.sp,
                        )
                    }
                }
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(12.dp))
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text("Recorded so far", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint)
                        Text(
                            text = "$" + String.format(Locale.US, "%.2f", totalSaved),
                            fontSize = 28.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = ink,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            Column {
                                Text("Cached tokens", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint)
                                Text(totalCached.toString(), fontFamily = FontFamily.Monospace, fontSize = 14.sp, color = ink)
                            }
                            Column {
                                Text("Tokens kept", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint)
                                Text(totalKept.toString(), fontFamily = FontFamily.Monospace, fontSize = 14.sp, color = ink)
                            }
                        }
                    }
                }
            }

            "library" -> {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Library", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
                        Text(
                            text = "Starter packs and crew playbooks. Tap any to start a room ready to run.",
                            fontSize = 13.5.sp,
                            color = dim,
                            lineHeight = 19.sp,
                        )
                    }
                }
                item {
                    Text("STARTER PACKS", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint)
                }
                items(CatalogDefaults.packs, key = { "lib_p_${it.id}" }) { pack ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(12.dp))
                            .clickable(role = Role.Button, onClick = {
                                haptics.play(H.LIGHT)
                                onLaunchPack(pack.id)
                            })
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(pack.name, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = ink)
                        Text(pack.line, fontSize = 13.sp, color = dim)
                    }
                }
                item {
                    Text("PLAYBOOKS", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint, modifier = Modifier.padding(top = 6.dp))
                }
                items(MOBILE_PLAYBOOKS, key = { "lib_pb_${it.id}" }) { pb ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(12.dp))
                            .clickable(role = Role.Button, onClick = {
                                haptics.play(H.LIGHT)
                                onLaunchPlaybook(pb.name, pb.prompt)
                            })
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(pb.name, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = ink)
                            Text(pb.field, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = faint)
                        }
                        Text(pb.line, fontSize = 13.sp, color = dim)
                    }
                }
            }

            "flows" -> {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Flows", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
                        Text(
                            text = "Multi-step repeatable runs for your crew. Full mobile Flow builder lands in the next phase.",
                            fontSize = 13.5.sp,
                            color = dim,
                            lineHeight = 19.sp,
                        )
                    }
                }
                items(MOBILE_PLAYBOOKS.take(4), key = { "fl_${it.id}" }) { pb ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(12.dp))
                            .clickable(role = Role.Button, onClick = {
                                haptics.play(H.LIGHT)
                                onLaunchPlaybook(pb.name, pb.prompt)
                            })
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(pb.name, fontSize = 14.5.sp, fontWeight = FontWeight.Medium, color = ink)
                        Text(pb.line, fontSize = 13.sp, color = dim)
                    }
                }
            }

            "browser" -> {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Browser", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
                        Text(
                            text = "Interactive HTML & live WebView inspection opens directly from any agent ```html response inside a room.",
                            fontSize = 13.5.sp,
                            color = dim,
                            lineHeight = 19.sp,
                        )
                    }
                }
                item {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(ink)
                            .clickable(role = Role.Button, onClick = {
                                haptics.play(H.LIGHT)
                                onNewChat()
                            })
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                    ) {
                        Text("Start an Interactive HTML chat", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = ground)
                    }
                }
            }
        }
    }
}
