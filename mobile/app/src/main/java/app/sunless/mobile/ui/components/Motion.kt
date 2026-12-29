package app.sunless.mobile.ui.components

import android.content.Context
import android.graphics.Matrix
import android.graphics.RectF
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.graphics.shapes.Morph
import androidx.graphics.shapes.RoundedPolygon
import androidx.graphics.shapes.toPath
import app.sunless.mobile.data.DeviceCaps
import app.sunless.mobile.data.Settings
import app.sunless.mobile.ui.MainViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

enum class H {
    SELECTION,
    LIGHT,
    MEDIUM,
    CONFIRM,
    TOGGLE_ON,
    TOGGLE_OFF,
    WARNING,
    ERROR,
}

data class WaveformSpec(
    val timings: LongArray,
    val amplitudes: IntArray,
)

class Haptics(context: Context) {
    private val vibrator: Vibrator? = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }.getOrNull()

    @Volatile
    var enabled: Boolean = true

    @Volatile
    var calm: Boolean = false

    fun play(pattern: H) {
        if (!enabled) return
        val v = vibrator ?: return
        if (runCatching { !v.hasVibrator() }.getOrDefault(true)) return

        val spec = patternFor(pattern, reduced = calm)
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val hasAmp = v.hasAmplitudeControl()
                val amps = if (hasAmp) spec.amplitudes else IntArray(spec.amplitudes.size) { VibrationEffect.DEFAULT_AMPLITUDE }
                v.vibrate(VibrationEffect.createWaveform(spec.timings, amps, -1))
            } else {
                @Suppress("DEPRECATION")
                v.vibrate(spec.timings.sum().coerceAtLeast(10L))
            }
        }
    }

    companion object {
        fun patternFor(pattern: H, reduced: Boolean = false): WaveformSpec {
            val scale = if (reduced) 0.55f else 1f
            fun a(raw: Int) = (raw * scale).toInt().coerceIn(1, 255)

            return when (pattern) {
                H.SELECTION -> WaveformSpec(longArrayOf(0, 8), intArrayOf(0, a(48)))
                H.LIGHT -> WaveformSpec(longArrayOf(0, 12), intArrayOf(0, a(72)))
                H.MEDIUM -> WaveformSpec(longArrayOf(0, 18), intArrayOf(0, a(128)))
                H.CONFIRM -> WaveformSpec(longArrayOf(0, 14, 34, 22), intArrayOf(0, a(105), 0, a(190)))
                H.TOGGLE_ON -> WaveformSpec(longArrayOf(0, 10, 22, 16), intArrayOf(0, a(70), 0, a(135)))
                H.TOGGLE_OFF -> WaveformSpec(longArrayOf(0, 14, 22, 10), intArrayOf(0, a(115), 0, a(60)))
                H.WARNING -> WaveformSpec(longArrayOf(0, 22, 36, 22), intArrayOf(0, a(155), 0, a(155)))
                H.ERROR -> WaveformSpec(longArrayOf(0, 24, 32, 24, 32, 34), intArrayOf(0, a(180), 0, a(180), 0, a(225)))
            }
        }
    }
}

class ThemeRevealController {
    internal var onTrigger: ((center: Offset?, onToggle: () -> Unit) -> Unit)? = null

    fun reveal(center: Offset? = null, onToggle: () -> Unit) {
        val hook = onTrigger
        if (hook == null) {
            onToggle()
        } else {
            hook(center, onToggle)
        }
    }
}

val LocalVm = staticCompositionLocalOf<MainViewModel> { error("LocalVm not provided") }
val LocalS = staticCompositionLocalOf { Settings() }
val LocalHaptics = staticCompositionLocalOf<Haptics> { error("LocalHaptics not provided") }
val LocalCalm = staticCompositionLocalOf { false }
val LocalShared = staticCompositionLocalOf<SharedTransitionScope?> { null }
val LocalReveal = staticCompositionLocalOf { ThemeRevealController() }

/**
 * Circular reveal wrapper matching Orion Store's GraphicsLayer screenshot + ClipOp.Difference pattern
 * with a 120ms capture timeout guard so theme toggles never deadlock.
 */
@Composable
fun ThemeRevealHost(
    controller: ThemeRevealController,
    disableAnimations: Boolean,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val layer = rememberGraphicsLayer()
    var snapshot by remember { mutableStateOf<ImageBitmap?>(null) }
    var origin by remember { mutableStateOf(Offset.Zero) }
    val progress = remember { Animatable(0f) }

    LaunchedEffect(controller, disableAnimations) {
        controller.onTrigger = { center, onToggle ->
            if (disableAnimations || DeviceCaps.lowEnd) {
                onToggle()
            } else {
                scope.launch {
                    val captured = runCatching {
                        withTimeoutOrNull(120L) { layer.toImageBitmap() }
                    }.getOrNull()
                    if (captured == null) {
                        onToggle()
                    } else {
                        origin = center ?: Offset.Zero
                        snapshot = captured
                        progress.snapTo(0f)
                        onToggle()
                        progress.animateTo(
                            targetValue = 1f,
                            animationSpec = tween(durationMillis = 460, easing = FastOutSlowInEasing),
                        )
                        snapshot = null
                    }
                }
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawWithContent {
                    layer.record {
                        this@drawWithContent.drawContent()
                    }
                    drawLayer(layer)
                },
        ) {
            content()
        }

        snapshot?.let { snap ->
            Canvas(modifier = Modifier.fillMaxSize()) {
                val cx = if (origin == Offset.Zero) size.width * 0.5f else origin.x
                val cy = if (origin == Offset.Zero) size.height * 0.25f else origin.y
                val maxR = hypot(max(cx, size.width - cx), max(cy, size.height - cy))
                val r = (maxR * progress.value).coerceAtLeast(0.5f)
                val oval = Path().apply {
                    addOval(Rect(center = Offset(cx, cy), radius = r))
                }
                clipPath(oval, clipOp = ClipOp.Difference) {
                    drawImage(snap)
                }
            }
        }
    }
}

fun Modifier.trackCenter(onCenter: (Offset) -> Unit): Modifier =
    onGloballyPositioned { coords ->
        onCenter(coords.boundsInRoot().center)
    }

fun Modifier.springClick(
    enabled: Boolean = true,
    haptic: H = H.LIGHT,
    role: Role? = null,
    shape: Shape = RoundedCornerShape(18.dp),
    onClick: () -> Unit,
): Modifier = composed {
    val calm = LocalCalm.current
    val haptics = LocalHaptics.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val focused by interaction.collectIsFocusedAsState()
    val scale by animateFloatAsState(
        targetValue = when {
            calm -> 1f
            pressed -> 0.94f
            focused -> 1.03f
            else -> 1f
        },
        animationSpec = spring(dampingRatio = 0.65f, stiffness = 750f),
        label = "springScale",
    )
    val ringColor = if (focused) MaterialTheme.colorScheme.primary else Color.Transparent

    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .border(width = if (focused) 2.dp else 0.dp, color = ringColor, shape = shape)
        .clip(shape)
        .clickable(
            interactionSource = interaction,
            indication = null,
            enabled = enabled,
            role = role,
        ) {
            haptics.play(haptic)
            onClick()
        }
}

/** Staggered entrance capped at index <= 8 and remembered across configuration/tab restores. */
fun Modifier.reveal(
    index: Int,
    key: Any = Unit,
): Modifier = composed {
    val calm = LocalCalm.current
    if (calm || index > 8) return@composed this

    var shown by rememberSaveable(key, index) { mutableStateOf(false) }
    LaunchedEffect(key, index) {
        if (!shown) {
            delay(index * 45L)
            shown = true
        }
    }
    val alpha by animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = tween(durationMillis = 220, easing = FastOutSlowInEasing),
        label = "revealAlpha",
    )
    val shift by animateFloatAsState(
        targetValue = if (shown) 0f else 22f,
        animationSpec = spring(dampingRatio = 0.85f, stiffness = 460f),
        label = "revealShift",
    )
    this.graphicsLayer {
        this.alpha = alpha
        this.translationY = shift
    }
}

class MorphShape(
    private val morph: Morph,
    private val progress: Float,
) : Shape {
    private val matrix = Matrix()
    private val src = RectF(0f, 0f, 1f, 1f)
    private val dst = RectF()

    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val raw = morph.toPath(progress.coerceIn(0f, 1f))
        dst.set(0f, 0f, size.width, size.height)
        matrix.setRectToRect(src, dst, Matrix.ScaleToFit.FILL)
        raw.transform(matrix)
        return Outline.Generic(raw.asComposePath())
    }
}

fun packPolygon(key: String): RoundedPolygon = when (key.lowercase()) {
    "cookie9" -> MaterialShapes.Cookie9Sided
    "cookie7" -> MaterialShapes.Cookie7Sided
    "cookie4" -> MaterialShapes.Cookie4Sided
    "sunny" -> MaterialShapes.Sunny
    "verysunny" -> MaterialShapes.VerySunny
    "gem" -> MaterialShapes.Gem
    "clover" -> MaterialShapes.Clover4Leaf
    "fan" -> MaterialShapes.Fan
    "pill" -> MaterialShapes.Pill
    "flower" -> MaterialShapes.Flower
    "circle" -> MaterialShapes.Circle
    else -> MaterialShapes.Cookie7Sided
}

@Composable
fun MorphBlob(
    color: Color,
    size: Dp = 20.dp,
    polygons: List<RoundedPolygon> = listOf(
        MaterialShapes.Cookie9Sided,
        MaterialShapes.Sunny,
        MaterialShapes.Clover4Leaf,
    ),
    modifier: Modifier = Modifier,
) {
    val calm = LocalCalm.current
    if (calm) {
        val shape = remember(polygons.first()) {
            MorphShape(Morph(polygons.first(), polygons.first()), 0f)
        }
        Box(modifier = modifier.size(size).clip(shape).background(color))
        return
    }
    val inf = rememberInfiniteTransition(label = "morphBlob")
    val phase by inf.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Reverse),
        label = "blobPhase",
    )
    val rot by inf.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(9000, easing = LinearEasing), RepeatMode.Restart),
        label = "blobRot",
    )
    val morph = remember(polygons) {
        val a = polygons[0]
        val b = polygons.getOrElse(1) { a }
        Morph(a, b)
    }
    val shape = MorphShape(morph, phase)
    Box(
        modifier = modifier
            .size(size)
            .graphicsLayer { rotationZ = rot }
            .clip(shape)
            .background(color),
    )
}

data class TonalPair(
    val container: Color,
    val onContainer: Color,
    val border: Color,
)

@Composable
fun tonal(accent: Color, dark: Boolean = LocalS.current.isDark): TonalPair {
    val surface = MaterialTheme.colorScheme.surfaceContainerLow
    val onSurface = MaterialTheme.colorScheme.onSurface
    val rawContainer = if (dark) lerp(surface, accent, 0.14f) else lerp(surface, accent, 0.10f)
    val rawBorder = if (dark) lerp(surface, accent, 0.34f) else lerp(surface, accent, 0.28f)
    val container by animateColorAsState(rawContainer, label = "tonalBg")
    val border by animateColorAsState(rawBorder, label = "tonalBorder")
    return TonalPair(container = container, onContainer = onSurface, border = border)
}

@Composable
fun OrionSheet(
    onDismiss: () -> Unit,
    snackbarHostState: SnackbarHostState? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val s = LocalS.current
    val mono = !s.customPaletteEnabled && !s.materialYou && (s.paletteId == "singularity" || s.paletteId == "hysails")
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = MaterialTheme.colorScheme.onSurface,
        tonalElevation = if (mono) 0.dp else 4.dp,
        scrimColor = Color.Black.copy(alpha = 0.45f),
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
        dragHandle = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (mono) {
                    HorizontalDivider(thickness = 1.dp, color = MaterialTheme.colorScheme.outlineVariant)
                }
                Spacer(Modifier.height(10.dp))
                Box(
                    modifier = Modifier
                        .width(34.dp)
                        .height(3.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.32f)),
                )
                Spacer(Modifier.height(12.dp))
            }
        },
    ) {
        CompositionLocalProvider(LocalShared provides null) {
            Box(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 18.dp)
                        .padding(bottom = 22.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    content = content,
                )
                if (snackbarHostState != null) {
                    SnackbarHost(
                        hostState = snackbarHostState,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                    ) { data ->
                        OrionToastPill(message = data.visuals.message)
                    }
                }
            }
        }
    }
}

@Composable
fun OrionToastPill(message: String, modifier: Modifier = Modifier) {
    val s = LocalS.current
    val mono = !s.customPaletteEnabled && !s.materialYou && (s.paletteId == "singularity" || s.paletteId == "hysails")
    if (mono) {
        Surface(
            modifier = modifier,
            color = MaterialTheme.colorScheme.inverseSurface,
            contentColor = MaterialTheme.colorScheme.inverseOnSurface,
            shape = RoundedCornerShape(8.dp),
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
        ) {
            Text(
                text = message,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
            )
        }
    } else {
        Surface(
            modifier = modifier,
            color = MaterialTheme.colorScheme.inverseSurface,
            contentColor = MaterialTheme.colorScheme.inverseOnSurface,
            shape = RoundedCornerShape(999.dp),
            tonalElevation = 6.dp,
            shadowElevation = 8.dp,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                MorphBlob(color = MaterialTheme.colorScheme.primary, size = 14.dp)
                Text(
                    text = message,
                    style = MaterialTheme.typography.labelLargeEmphasized,
                )
            }
        }
    }
}

/** Stepped 8-dot rotary progress indicator ported 1:1 from HySails Desktop Loader (src/ui/bits.tsx). */
@Composable
fun LoaderSpin(
    size: Dp = 12.dp,
    color: Color = LocalContentColor.current,
    modifier: Modifier = Modifier,
) {
    val calm = LocalCalm.current
    var step by remember { mutableIntStateOf(0) }
    LaunchedEffect(calm) {
        if (calm) return@LaunchedEffect
        while (true) {
            delay(105L)
            step = (step + 1) % 8
        }
    }
    val alphas = remember { floatArrayOf(1f, 0.78f, 0.58f, 0.42f, 0.30f, 0.22f, 0.16f, 0.16f) }
    Canvas(modifier = modifier.size(size)) {
        val cx = this.size.width * 0.5f
        val cy = this.size.height * 0.5f
        val orbit = this.size.minDimension * 0.325f
        val dotR = this.size.minDimension * (if (size <= 10.dp) 0.135f else 0.125f)
        rotate(degrees = step * 45f, pivot = Offset(cx, cy)) {
            for (i in 0 until 8) {
                val angle = -Math.PI / 2.0 + i * (Math.PI / 4.0)
                val px = cx + orbit * cos(angle).toFloat()
                val py = cy + orbit * sin(angle).toFloat()
                drawCircle(
                    color = color.copy(alpha = alphas[i]),
                    radius = dotR,
                    center = Offset(px, py),
                )
            }
        }
    }
}

/** Drifting character strip in an agent's own alphabet ported 1:1 from Desktop Strip (src/ui/bits.tsx). */
@Composable
fun AgentStrip(
    alphabet: String,
    length: Int = 18,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    modifier: Modifier = Modifier,
) {
    val calm = LocalCalm.current
    val ramp = remember(alphabet) { " " + alphabet.ifBlank { ".:+*#" } }
    val seed = remember(alphabet) { ((alphabet.hashCode() and 0xFF) / 255f) * 10f }
    var tick by remember { mutableIntStateOf(0) }

    LaunchedEffect(calm) {
        if (calm) return@LaunchedEffect
        while (true) {
            delay(115L)
            tick++
        }
    }

    val line = remember(ramp, length, tick, calm) {
        val now = (tick * 115f) / if (calm) 900f else 380f
        buildString(length) {
            for (i in 0 until length) {
                val v = sin(i * 0.6f + now + seed) + sin(i * 0.23f - now * 0.7f)
                val idx = floor(((v + 2f) / 4f) * ramp.length).toInt().coerceIn(0, ramp.lastIndex)
                append(ramp[idx])
            }
        }
    }

    Text(
        text = line,
        fontFamily = FontFamily.Monospace,
        fontSize = 11.sp,
        letterSpacing = 0.5.sp,
        color = color.copy(alpha = 0.55f),
        maxLines = 1,
        modifier = modifier,
    )
}

/** Crisp 24x24 vector icons without pulling in material-icons-extended (zero APK bloat). */
object Sym {
    private fun vec(name: String, block: androidx.compose.ui.graphics.vector.ImageVector.Builder.() -> Unit): ImageVector =
        ImageVector.Builder(
            name = name,
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f,
        ).apply(block).build()

    private fun ImageVector.Builder.stroke(pathData: androidx.compose.ui.graphics.vector.PathBuilder.() -> Unit) {
        path(
            fill = null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.9f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
            pathBuilder = pathData,
        )
    }

    val Home: ImageVector by lazy {
        vec("Home") {
            stroke {
                moveTo(3f, 10.5f); lineTo(12f, 3f); lineTo(21f, 10.5f)
                moveTo(5f, 9f); lineTo(5f, 20f); lineTo(19f, 20f); lineTo(19f, 9f)
                moveTo(9.5f, 20f); lineTo(9.5f, 13.5f); lineTo(14.5f, 13.5f); lineTo(14.5f, 20f)
            }
        }
    }

    val Chat: ImageVector by lazy {
        vec("Chat") {
            stroke {
                moveTo(4f, 6f); lineTo(20f, 6f); lineTo(20f, 17f); lineTo(9f, 17f); lineTo(4f, 21f); close()
                moveTo(8f, 10.5f); lineTo(16f, 10.5f)
                moveTo(8f, 13.5f); lineTo(13f, 13.5f)
            }
        }
    }

    val Crew: ImageVector by lazy {
        vec("Crew") {
            stroke {
                moveTo(9f, 11f); arcTo(3f, 3f, 0f, true, true, 9f, 5f); arcTo(3f, 3f, 0f, true, true, 9f, 11f)
                moveTo(16.5f, 11f); arcTo(2.5f, 2.5f, 0f, true, true, 16.5f, 6f); arcTo(2.5f, 2.5f, 0f, true, true, 16.5f, 11f)
                moveTo(3f, 20f); curveTo(3f, 16.5f, 5.7f, 14.5f, 9f, 14.5f); curveTo(12.3f, 14.5f, 15f, 16.5f, 15f, 20f)
                moveTo(16f, 14.8f); curveTo(18.8f, 15.1f, 21f, 17f, 21f, 20f)
            }
        }
    }

    val Chart: ImageVector by lazy {
        vec("Chart") {
            stroke {
                moveTo(4f, 20f); lineTo(20f, 20f)
                moveTo(6f, 20f); lineTo(6f, 13f); lineTo(9f, 13f); lineTo(9f, 20f)
                moveTo(11f, 20f); lineTo(11f, 8f); lineTo(14f, 8f); lineTo(14f, 20f)
                moveTo(16f, 20f); lineTo(16f, 4f); lineTo(19f, 4f); lineTo(19f, 20f)
            }
        }
    }

    val Tune: ImageVector by lazy {
        vec("Tune") {
            stroke {
                moveTo(4f, 6f); lineTo(20f, 6f)
                moveTo(9f, 4f); lineTo(9f, 8f)
                moveTo(4f, 12f); lineTo(20f, 12f)
                moveTo(15f, 10f); lineTo(15f, 14f)
                moveTo(4f, 18f); lineTo(20f, 18f)
                moveTo(10f, 16f); lineTo(10f, 20f)
            }
        }
    }

    val Send: ImageVector by lazy {
        vec("Send") {
            stroke {
                moveTo(21f, 3f); lineTo(10f, 14f)
                moveTo(21f, 3f); lineTo(14f, 21f); lineTo(10f, 14f); lineTo(3f, 10f); close()
            }
        }
    }

    val Stop: ImageVector by lazy {
        vec("Stop") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6.5f, 6.5f); lineTo(17.5f, 6.5f); lineTo(17.5f, 17.5f); lineTo(6.5f, 17.5f); close()
            }
        }
    }

    val Add: ImageVector by lazy {
        vec("Add") {
            stroke {
                moveTo(12f, 5f); lineTo(12f, 19f)
                moveTo(5f, 12f); lineTo(19f, 12f)
            }
        }
    }

    val Close: ImageVector by lazy {
        vec("Close") {
            stroke {
                moveTo(6f, 6f); lineTo(18f, 18f)
                moveTo(18f, 6f); lineTo(6f, 18f)
            }
        }
    }

    val Check: ImageVector by lazy {
        vec("Check") {
            stroke {
                moveTo(4.5f, 12.5f); lineTo(9.5f, 17.5f); lineTo(19.5f, 6.5f)
            }
        }
    }

    val Pin: ImageVector by lazy {
        vec("Pin") {
            stroke {
                moveTo(9f, 4f); lineTo(15f, 4f); lineTo(14f, 10f); lineTo(17f, 13f); lineTo(7f, 13f); lineTo(10f, 10f); close()
                moveTo(12f, 13f); lineTo(12f, 21f)
            }
        }
    }

    val Archive: ImageVector by lazy {
        vec("Archive") {
            stroke {
                moveTo(3f, 5f); lineTo(21f, 5f); lineTo(21f, 9f); lineTo(3f, 9f); close()
                moveTo(5f, 9f); lineTo(5f, 19.5f); lineTo(19f, 19.5f); lineTo(19f, 9f)
                moveTo(10f, 13f); lineTo(14f, 13f)
            }
        }
    }

    val Delete: ImageVector by lazy {
        vec("Delete") {
            stroke {
                moveTo(4f, 7f); lineTo(20f, 7f)
                moveTo(9f, 7f); lineTo(10f, 4f); lineTo(14f, 4f); lineTo(15f, 7f)
                moveTo(6f, 7f); lineTo(7f, 20f); lineTo(17f, 20f); lineTo(18f, 7f)
            }
        }
    }

    val Folder: ImageVector by lazy {
        vec("Folder") {
            stroke {
                moveTo(3f, 6f); lineTo(9.5f, 6f); lineTo(11.5f, 8.5f); lineTo(21f, 8.5f); lineTo(21f, 19f); lineTo(3f, 19f); close()
            }
        }
    }

    val Sparkles: ImageVector by lazy {
        vec("Sparkles") {
            stroke {
                moveTo(12f, 3f); lineTo(13.8f, 8.8f); lineTo(19.5f, 10.5f); lineTo(13.8f, 12.2f); lineTo(12f, 18f); lineTo(10.2f, 12.2f); lineTo(4.5f, 10.5f); lineTo(10.2f, 8.8f); close()
                moveTo(18.5f, 15.5f); lineTo(18.5f, 20.5f)
                moveTo(16f, 18f); lineTo(21f, 18f)
            }
        }
    }

    val Key: ImageVector by lazy {
        vec("Key") {
            stroke {
                moveTo(11f, 14f); arcTo(4f, 4f, 0f, true, true, 5f, 9f); arcTo(4f, 4f, 0f, true, true, 11f, 14f)
                moveTo(11.5f, 12.5f); lineTo(20f, 20f)
                moveTo(16.5f, 16.5f); lineTo(18.5f, 14.5f)
                moveTo(18.5f, 18.5f); lineTo(20.5f, 16.5f)
            }
        }
    }

    val Split: ImageVector by lazy {
        vec("Split") {
            stroke {
                moveTo(12f, 4f); lineTo(12f, 20f)
                moveTo(4f, 6f); lineTo(9f, 6f); lineTo(9f, 18f); lineTo(4f, 18f); close()
                moveTo(15f, 6f); lineTo(20f, 6f); lineTo(20f, 18f); lineTo(15f, 18f); close()
            }
        }
    }

    val Back: ImageVector by lazy {
        vec("Back") {
            stroke {
                moveTo(15f, 5f); lineTo(8f, 12f); lineTo(15f, 19f)
            }
        }
    }

    val ChevronDown: ImageVector by lazy {
        vec("ChevronDown") {
            stroke {
                moveTo(6f, 9f); lineTo(12f, 15f); lineTo(18f, 9f)
            }
        }
    }

    val Refresh: ImageVector by lazy {
        vec("Refresh") {
            stroke {
                moveTo(20f, 11f); arcTo(8f, 8f, 0f, true, false, 18f, 17.3f)
                moveTo(20f, 5f); lineTo(20f, 11f); lineTo(14f, 11f)
            }
        }
    }

    val Up: ImageVector by lazy {
        vec("Up") {
            stroke {
                moveTo(12f, 19f); lineTo(12f, 5f)
                moveTo(6f, 11f); lineTo(12f, 5f); lineTo(18f, 11f)
            }
        }
    }

    val Menu: ImageVector by lazy {
        vec("Menu") {
            stroke {
                moveTo(4f, 7f); lineTo(20f, 7f)
                moveTo(4f, 12f); lineTo(16f, 12f)
                moveTo(4f, 17f); lineTo(18f, 17f)
            }
        }
    }

    val Camera: ImageVector by lazy {
        vec("Camera") {
            stroke {
                moveTo(3f, 7f); lineTo(7.5f, 7f); lineTo(9f, 4.5f); lineTo(15f, 4.5f); lineTo(16.5f, 7f); lineTo(21f, 7f)
                lineTo(21f, 19f); lineTo(3f, 19f); close()
                moveTo(15.5f, 13f); arcTo(3.5f, 3.5f, 0f, true, true, 8.5f, 13f); arcTo(3.5f, 3.5f, 0f, true, true, 15.5f, 13f)
            }
        }
    }

    val Photo: ImageVector by lazy {
        vec("Photo") {
            stroke {
                moveTo(4f, 5f); lineTo(20f, 5f); lineTo(20f, 19f); lineTo(4f, 19f); close()
                moveTo(4f, 16f); lineTo(9.5f, 10.5f); lineTo(14f, 15f); lineTo(16.5f, 12.5f); lineTo(20f, 16f)
                moveTo(16f, 9f); arcTo(1.2f, 1.2f, 0f, true, true, 13.6f, 9f); arcTo(1.2f, 1.2f, 0f, true, true, 16f, 9f)
            }
        }
    }

    val FileDoc: ImageVector by lazy {
        vec("FileDoc") {
            stroke {
                moveTo(6f, 3.5f); lineTo(14.5f, 3.5f); lineTo(18.5f, 7.5f); lineTo(18.5f, 20.5f); lineTo(6f, 20.5f); close()
                moveTo(14f, 3.5f); lineTo(14f, 8f); lineTo(18.5f, 8f)
                moveTo(9f, 12.5f); lineTo(15.5f, 12.5f)
                moveTo(9f, 16f); lineTo(13.5f, 16f)
            }
        }
    }

    val Clip: ImageVector by lazy {
        vec("Clip") {
            stroke {
                moveTo(18.5f, 11.2f)
                lineTo(11.8f, 17.9f)
                curveTo(9.8f, 19.9f, 6.5f, 19.9f, 4.5f, 17.9f)
                curveTo(2.5f, 15.9f, 2.5f, 12.6f, 4.5f, 10.6f)
                lineTo(12f, 3.1f)
                curveTo(13.3f, 1.8f, 15.5f, 1.8f, 16.8f, 3.1f)
                curveTo(18.1f, 4.4f, 18.1f, 6.6f, 16.8f, 7.9f)
                lineTo(9.8f, 14.9f)
                curveTo(9.1f, 15.6f, 8f, 15.6f, 7.3f, 14.9f)
                curveTo(6.6f, 14.2f, 6.6f, 13.1f, 7.3f, 12.4f)
                lineTo(13.8f, 5.9f)
            }
        }
    }

    val ChevronRight: ImageVector by lazy {
        vec("ChevronRight") {
            stroke {
                moveTo(9f, 5f); lineTo(16f, 12f); lineTo(9f, 19f)
            }
        }
    }

    val Eye: ImageVector by lazy {
        vec("Eye") {
            stroke {
                moveTo(2.5f, 12f)
                curveTo(5.2f, 6.8f, 8.8f, 5.5f, 12f, 5.5f)
                curveTo(15.2f, 5.5f, 18.8f, 6.8f, 21.5f, 12f)
                curveTo(18.8f, 17.2f, 15.2f, 18.5f, 12f, 18.5f)
                curveTo(8.8f, 18.5f, 5.2f, 17.2f, 2.5f, 12f)
                close()
                moveTo(14.8f, 12f); arcTo(2.8f, 2.8f, 0f, true, true, 9.2f, 12f); arcTo(2.8f, 2.8f, 0f, true, true, 14.8f, 12f)
            }
        }
    }

    val AskBubble: ImageVector by lazy {
        vec("AskBubble") {
            stroke {
                moveTo(4f, 5f); lineTo(20f, 5f); lineTo(20f, 16f); lineTo(12.8f, 16f); lineTo(8.2f, 19.8f); lineTo(8.2f, 16f); lineTo(4f, 16f); close()
                moveTo(9.9f, 9f)
                curveTo(10.1f, 7.8f, 11f, 7.2f, 12.2f, 7.3f)
                curveTo(13.4f, 7.4f, 14.2f, 8.3f, 14.1f, 9.4f)
                curveTo(14f, 10.3f, 13.1f, 10.8f, 12f, 11.4f)
                lineTo(12f, 12.5f)
                moveTo(12f, 14.2f); lineTo(12f, 14.3f)
            }
        }
    }

    val FolderCheck: ImageVector by lazy {
        vec("FolderCheck") {
            stroke {
                moveTo(3f, 6f); lineTo(9.5f, 6f); lineTo(11.5f, 8.5f); lineTo(21f, 8.5f); lineTo(21f, 19f); lineTo(3f, 19f); close()
                moveTo(8.8f, 13.8f); lineTo(11f, 16f); lineTo(15.4f, 11.5f)
            }
        }
    }

    val LockOpen: ImageVector by lazy {
        vec("LockOpen") {
            stroke {
                moveTo(5f, 11f); lineTo(19f, 11f); lineTo(19f, 20f); lineTo(5f, 20f); close()
                moveTo(8.2f, 11f); lineTo(8.2f, 7.6f)
                curveTo(8.2f, 5.2f, 10.1f, 3.6f, 12.5f, 3.8f)
                curveTo(14.1f, 3.9f, 15.3f, 4.9f, 15.8f, 6.2f)
                moveTo(12f, 14.4f); lineTo(12f, 16.8f)
            }
        }
    }

    val Search: ImageVector by lazy {
        vec("Search") {
            stroke {
                moveTo(16.875f, 10.5f)
                arcTo(6.375f, 6.375f, 0f, true, true, 4.125f, 10.5f)
                arcTo(6.375f, 6.375f, 0f, true, true, 16.875f, 10.5f)
                moveTo(15.3f, 15.3f); lineTo(19.5f, 19.5f)
            }
        }
    }

    val Bell: ImageVector by lazy {
        vec("Bell") {
            stroke {
                moveTo(18f, 8.5f)
                curveTo(18f, 5.19f, 15.31f, 2.5f, 12f, 2.5f)
                curveTo(8.69f, 2.5f, 6f, 5.19f, 6f, 8.5f)
                curveTo(6f, 14.5f, 3.5f, 16.5f, 3.5f, 16.5f)
                lineTo(20.5f, 16.5f)
                curveTo(20.5f, 16.5f, 18f, 14.5f, 18f, 8.5f)
                moveTo(10.2f, 19.5f)
                curveTo(10.6f, 20.3f, 11.25f, 20.8f, 12f, 20.8f)
                curveTo(12.75f, 20.8f, 13.4f, 20.3f, 13.8f, 19.5f)
            }
        }
    }

    val Flows: ImageVector by lazy {
        vec("Flows") {
            stroke {
                moveTo(8.25f, 6f)
                arcTo(2.25f, 2.25f, 0f, true, true, 3.75f, 6f)
                arcTo(2.25f, 2.25f, 0f, true, true, 8.25f, 6f)
                moveTo(20.25f, 12f)
                arcTo(2.25f, 2.25f, 0f, true, true, 15.75f, 12f)
                arcTo(2.25f, 2.25f, 0f, true, true, 20.25f, 12f)
                moveTo(8.25f, 18f)
                arcTo(2.25f, 2.25f, 0f, true, true, 3.75f, 18f)
                arcTo(2.25f, 2.25f, 0f, true, true, 8.25f, 18f)
                moveTo(8.25f, 6f); lineTo(12f, 6f)
                curveTo(14.25f, 6f, 15f, 7.5f, 15.45f, 9.9f)
                moveTo(8.25f, 18f); lineTo(12f, 18f)
                curveTo(14.25f, 18f, 15f, 16.5f, 15.45f, 14.1f)
            }
        }
    }

    val Savings: ImageVector by lazy {
        vec("Savings") {
            stroke {
                moveTo(19.5f, 6.75f)
                arcTo(7.5f, 3f, 0f, true, true, 4.5f, 6.75f)
                arcTo(7.5f, 3f, 0f, true, true, 19.5f, 6.75f)
                moveTo(4.5f, 6.75f); lineTo(4.5f, 12f)
                curveTo(4.5f, 13.65f, 7.86f, 15f, 12f, 15f)
                curveTo(16.14f, 15f, 19.5f, 13.65f, 19.5f, 12f)
                lineTo(19.5f, 6.75f)
                moveTo(4.5f, 12f); lineTo(4.5f, 17.25f)
                curveTo(4.5f, 18.9f, 7.86f, 20.25f, 12f, 20.25f)
                curveTo(16.14f, 20.25f, 19.5f, 18.9f, 19.5f, 17.25f)
                lineTo(19.5f, 12f)
            }
        }
    }

    val Library: ImageVector by lazy {
        vec("Library") {
            stroke {
                moveTo(3.75f, 3.75f); lineTo(8.25f, 3.75f); lineTo(8.25f, 20.25f); lineTo(3.75f, 20.25f); close()
                moveTo(9.75f, 3.75f); lineTo(14.25f, 3.75f); lineTo(14.25f, 20.25f); lineTo(9.75f, 20.25f); close()
                moveTo(15.2f, 4.8f); lineTo(19.0f, 3.75f); lineTo(21.4f, 19.5f); lineTo(17.6f, 20.55f); close()
            }
        }
    }

    val Browser: ImageVector by lazy {
        vec("Browser") {
            stroke {
                moveTo(3f, 4.5f); lineTo(21f, 4.5f); lineTo(21f, 19.5f); lineTo(3f, 19.5f); close()
                moveTo(3f, 9f); lineTo(21f, 9f)
                moveTo(6f, 6.75f); lineTo(6.1f, 6.75f)
            }
        }
    }

    val Inbox: ImageVector by lazy {
        vec("Inbox") {
            stroke {
                moveTo(3.75f, 14.25f); lineTo(6f, 5.25f); lineTo(18f, 5.25f); lineTo(20.25f, 14.25f)
                lineTo(20.25f, 18.75f); lineTo(3.75f, 18.75f); close()
                moveTo(3.75f, 14.25f); lineTo(8.55f, 14.25f); lineTo(9.75f, 16.5f)
                lineTo(14.25f, 16.5f); lineTo(15.45f, 14.25f); lineTo(20.25f, 14.25f)
            }
        }
    }

    val Clock: ImageVector by lazy {
        vec("Clock") {
            stroke {
                moveTo(20.25f, 12f)
                arcTo(8.25f, 8.25f, 0f, true, true, 3.75f, 12f)
                arcTo(8.25f, 8.25f, 0f, true, true, 20.25f, 12f)
                moveTo(12f, 7.5f); lineTo(12f, 12.375f); lineTo(15f, 14.25f)
            }
        }
    }

    val AgentsGrid: ImageVector by lazy {
        vec("AgentsGrid") {
            stroke {
                moveTo(3.75f, 3.75f); lineTo(10.5f, 3.75f); lineTo(10.5f, 10.5f); lineTo(3.75f, 10.5f); close()
                moveTo(13.5f, 3.75f); lineTo(20.25f, 3.75f); lineTo(20.25f, 10.5f); lineTo(13.5f, 10.5f); close()
                moveTo(3.75f, 13.5f); lineTo(10.5f, 13.5f); lineTo(10.5f, 20.25f); lineTo(3.75f, 20.25f); close()
                moveTo(13.5f, 13.5f); lineTo(20.25f, 13.5f); lineTo(20.25f, 20.25f); lineTo(13.5f, 20.25f); close()
            }
        }
    }

    val Panel: ImageVector by lazy {
        vec("Panel") {
            stroke {
                moveTo(3.75f, 4.5f)
                lineTo(20.25f, 4.5f)
                lineTo(20.25f, 19.5f)
                lineTo(3.75f, 19.5f)
                close()
                moveTo(14.5f, 4.5f)
                lineTo(14.5f, 19.5f)
            }
        }
    }

    val Pencil: ImageVector by lazy {
        vec("Pencil") {
            stroke {
                moveTo(16.86f, 4.49f)
                lineTo(19.51f, 7.14f)
                lineTo(7.5f, 19.15f)
                lineTo(3.75f, 20.25f)
                lineTo(4.85f, 16.5f)
                close()
                moveTo(14.2f, 7.15f)
                lineTo(16.85f, 9.8f)
            }
        }
    }

    val More: ImageVector by lazy {
        vec("More") {
            stroke {
                moveTo(11.4f, 5.4f); lineTo(12.6f, 5.4f); lineTo(12.6f, 6.6f); lineTo(11.4f, 6.6f); close()
                moveTo(11.4f, 11.4f); lineTo(12.6f, 11.4f); lineTo(12.6f, 12.6f); lineTo(11.4f, 12.6f); close()
                moveTo(11.4f, 17.4f); lineTo(12.6f, 17.4f); lineTo(12.6f, 18.6f); lineTo(11.4f, 18.6f); close()
            }
        }
    }

    val Cpu: ImageVector by lazy {
        vec("Cpu") {
            stroke {
                moveTo(7f, 7f); lineTo(17f, 7f); lineTo(17f, 17f); lineTo(7f, 17f); close()
                moveTo(9.5f, 9.5f); lineTo(14.5f, 9.5f); lineTo(14.5f, 14.5f); lineTo(9.5f, 14.5f); close()
                moveTo(9f, 3.5f); lineTo(9f, 7f); moveTo(15f, 3.5f); lineTo(15f, 7f)
                moveTo(9f, 17f); lineTo(9f, 20.5f); moveTo(15f, 17f); lineTo(15f, 20.5f)
                moveTo(3.5f, 9f); lineTo(7f, 9f); moveTo(3.5f, 15f); lineTo(7f, 15f)
                moveTo(17f, 9f); lineTo(20.5f, 9f); moveTo(17f, 15f); lineTo(20.5f, 15f)
            }
        }
    }

    val Layers: ImageVector by lazy {
        vec("Layers") {
            stroke {
                moveTo(12f, 4f); lineTo(20.5f, 8.5f); lineTo(12f, 13f); lineTo(3.5f, 8.5f); close()
                moveTo(3.5f, 12.5f); lineTo(12f, 17f); lineTo(20.5f, 12.5f)
                moveTo(3.5f, 16.5f); lineTo(12f, 21f); lineTo(20.5f, 16.5f)
            }
        }
    }

    val Radio: ImageVector by lazy {
        vec("Radio") {
            stroke {
                moveTo(13.5f, 12f); arcTo(1.5f, 1.5f, 0f, true, true, 10.5f, 12f); arcTo(1.5f, 1.5f, 0f, true, true, 13.5f, 12f)
                moveTo(7.8f, 16.2f); arcTo(6f, 6f, 0f, false, true, 7.8f, 7.8f)
                moveTo(16.2f, 7.8f); arcTo(6f, 6f, 0f, false, true, 16.2f, 16.2f)
                moveTo(4.9f, 19.1f); arcTo(10f, 10f, 0f, false, true, 4.9f, 4.9f)
                moveTo(19.1f, 4.9f); arcTo(10f, 10f, 0f, false, true, 19.1f, 19.1f)
            }
        }
    }

    val Copy: ImageVector by lazy {
        vec("Copy") {
            stroke {
                moveTo(9f, 9f); lineTo(19.5f, 9f); lineTo(19.5f, 19.5f); lineTo(9f, 19.5f); close()
                moveTo(15f, 9f); lineTo(15f, 4.5f); lineTo(4.5f, 4.5f); lineTo(4.5f, 15f); lineTo(9f, 15f)
            }
        }
    }

    /** 1:1 exact PC IconGlobe (16x16 * 1.5 -> 24x24) */
    val Globe: ImageVector by lazy {
        vec("Globe") {
            stroke {
                moveTo(20.25f, 12f)
                arcTo(8.25f, 8.25f, 0f, true, true, 3.75f, 12f)
                arcTo(8.25f, 8.25f, 0f, true, true, 20.25f, 12f)
                moveTo(3.75f, 12f); lineTo(20.25f, 12f)
                moveTo(12f, 3.75f); curveTo(14.4f, 6.15f, 15.6f, 8.85f, 15.6f, 12f); curveTo(15.6f, 15.15f, 14.4f, 17.85f, 12f, 20.25f)
                moveTo(12f, 3.75f); curveTo(9.6f, 6.15f, 8.4f, 8.85f, 8.4f, 12f); curveTo(8.4f, 15.15f, 9.6f, 17.85f, 12f, 20.25f)
            }
        }
    }

    /** 1:1 exact PC IconModels (3D hexagon cube) */
    val Models: ImageVector by lazy {
        vec("Models") {
            stroke {
                moveTo(12f, 3f); lineTo(19.8f, 7.5f); lineTo(19.8f, 16.5f); lineTo(12f, 21f); lineTo(4.2f, 16.5f); lineTo(4.2f, 7.5f); close()
                moveTo(4.2f, 7.5f); lineTo(12f, 12f); lineTo(19.8f, 7.5f)
                moveTo(12f, 12f); lineTo(12f, 21f)
            }
        }
    }

    /** 1:1 exact PC IconCharacters (portrait card with head & shoulders) */
    val Characters: ImageVector by lazy {
        vec("Characters") {
            stroke {
                moveTo(6.75f, 3.75f); lineTo(17.25f, 3.75f); quadTo(19.5f, 3.75f, 19.5f, 6f)
                lineTo(19.5f, 18f); quadTo(19.5f, 20.25f, 17.25f, 20.25f)
                lineTo(6.75f, 20.25f); quadTo(4.5f, 20.25f, 4.5f, 18f)
                lineTo(4.5f, 6f); quadTo(4.5f, 3.75f, 6.75f, 3.75f); close()
                moveTo(14.325f, 9.3f)
                arcTo(2.325f, 2.325f, 0f, true, true, 9.675f, 9.3f)
                arcTo(2.325f, 2.325f, 0f, true, true, 14.325f, 9.3f)
                moveTo(7.8f, 16.5f); curveTo(7.8f, 14.325f, 9.6f, 13.125f, 12f, 13.125f); curveTo(14.4f, 13.125f, 16.2f, 14.325f, 16.2f, 16.5f)
            }
        }
    }

    /** 1:1 exact PC IconUser */
    val User: ImageVector by lazy {
        vec("User") {
            stroke {
                moveTo(15.45f, 8.25f)
                arcTo(3.45f, 3.45f, 0f, true, true, 8.55f, 8.25f)
                arcTo(3.45f, 3.45f, 0f, true, true, 15.45f, 8.25f)
                moveTo(5.25f, 19.8f); curveTo(5.25f, 16.2f, 8.25f, 14.25f, 12f, 14.25f); curveTo(15.75f, 14.25f, 18.75f, 16.2f, 18.75f, 19.8f)
            }
        }
    }

    /** 1:1 exact PC IconUsers */
    val Users: ImageVector by lazy {
        vec("Users") {
            stroke {
                moveTo(12.45f, 8.25f)
                arcTo(3.15f, 3.15f, 0f, true, true, 6.15f, 8.25f)
                arcTo(3.15f, 3.15f, 0f, true, true, 12.45f, 8.25f)
                moveTo(3.75f, 19.5f); curveTo(3.75f, 16.5f, 6.15f, 14.7f, 9.3f, 14.7f); curveTo(12.45f, 14.7f, 14.85f, 16.5f, 14.85f, 19.5f)
                moveTo(19.35f, 9.3f)
                arcTo(2.4f, 2.4f, 0f, true, true, 14.55f, 9.3f)
                arcTo(2.4f, 2.4f, 0f, true, true, 19.35f, 9.3f)
                moveTo(16.5f, 14.7f); curveTo(18.6f, 15.0f, 20.25f, 16.5f, 20.25f, 18.75f)
            }
        }
    }

    /** 1:1 exact PC IconOrbit (byte-for-byte identical SVG path on 100x100 viewport) */
    val Orbit: ImageVector by lazy {
        val nodes = androidx.compose.ui.graphics.vector.PathParser().parsePathString(
            "M94.821,47.89c-2.688,0.901-5.354,0.92-6.272,0.895v-1.153h-1.643v-0.763H84.23c-0.647-7.154-3.481-13.675-7.835-18.887l1.891-1.89l-0.54-0.539l1.162-1.161l-0.816-0.816c0.632-0.667,2.53-2.537,5.07-3.801c2.75-1.371,3.593-3.73,2.181-5.142c-1.412-1.412-3.771-0.569-5.142,2.181c-1.265,2.539-3.136,4.438-3.803,5.07l-0.815-0.816l-1.161,1.162l-0.54-0.54l-1.89,1.891c-5.217-4.347-11.741-7.173-18.897-7.813v-2.673h-0.761v-1.643H51.18c-0.025-0.918-0.006-3.584,0.896-6.272c0.976-2.914-0.098-5.178-2.094-5.178c-1.997,0-3.07,2.264-2.093,5.178c0.901,2.688,0.92,5.354,0.895,6.272h-1.154v1.643h-0.762v2.677c-7.154,0.646-13.675,3.48-18.887,7.833l-1.89-1.89l-0.539,0.54l-1.161-1.161l-0.815,0.815c-0.667-0.632-2.538-2.531-3.802-5.07c-1.371-2.75-3.73-3.594-5.142-2.181c-1.412,1.412-0.568,3.771,2.182,5.142c2.538,1.264,4.437,3.134,5.069,3.802l-0.815,0.815l1.16,1.161l-0.538,0.539l1.892,1.892c-4.348,5.216-7.173,11.74-7.813,18.896h-2.676v0.762h-1.641v1.154c-0.917,0.024-3.584,0.004-6.273-0.896C2.265,46.948,0,48.02,0,50.017c0,1.998,2.265,3.07,5.179,2.094c2.689-0.9,5.356-0.921,6.273-0.896v1.154h1.641v0.761h2.678c0.647,7.155,3.48,13.676,7.833,18.889l-1.889,1.891l0.537,0.537l-1.161,1.162l0.815,0.815c-0.631,0.667-2.528,2.539-5.069,3.803c-2.75,1.37-3.592,3.73-2.181,5.141c1.411,1.413,3.771,0.569,5.142-2.182c1.264-2.538,3.135-4.438,3.802-5.068l0.815,0.815l1.161-1.16l0.539,0.538l1.892-1.892c5.216,4.348,11.74,7.174,18.896,7.813v2.675h0.761v1.643h1.154c0.026,0.918,0.006,3.583-0.897,6.272c-0.974,2.914,0.099,5.179,2.095,5.179c1.997,0,3.069-2.265,2.094-5.179c-0.901-2.689-0.922-5.354-0.896-6.272h1.152v-1.643h0.762v-2.677c7.154-0.646,13.675-3.479,18.889-7.833l1.89,1.89l0.538-0.539l1.161,1.161l0.815-0.815c0.668,0.631,2.539,2.529,3.803,5.068c1.37,2.751,3.73,3.594,5.143,2.183c1.411-1.413,0.567-3.772-2.183-5.144c-2.539-1.263-4.437-3.134-5.069-3.801l0.815-0.816l-1.159-1.16l0.537-0.54l-1.89-1.891c4.347-5.217,7.173-11.74,7.812-18.896h2.675v-0.762h1.643V51.18c0.918-0.024,3.585-0.006,6.272,0.896c2.913,0.975,5.179-0.098,5.179-2.094C100,47.986,97.734,46.912,94.821,47.89z M19.207,50.849c-0.466,0-0.846-0.377-0.846-0.846s0.38-0.848,0.846-0.848c0.468,0,0.848,0.379,0.848,0.848S19.675,50.849,19.207,50.849z M71.175,27.629c0.33-0.33,0.867-0.33,1.197,0c0.331,0.332,0.331,0.868,0,1.199c-0.33,0.33-0.867,0.33-1.197,0C70.843,28.497,70.845,27.96,71.175,27.629z M68.669,34.143l0.459,0.459l1.41-1.408c3.224,3.933,5.335,8.791,5.868,14.133h-1.992v0.649H72.29v0.985c-0.722,0.021-2.802,0.002-4.902-0.765c-1.778-0.649-3.233-0.229-3.793,0.793v-1.013h-2.136c-0.302-1.721-0.978-3.308-1.944-4.679l1.505-1.504l-0.718-0.716c1.118,0.326,2.445-0.406,3.243-2.121c0.952-2.05,2.418-3.528,2.928-4.007l0.694,0.696L68.669,34.143z M59.683,50c0,0.467-0.378,0.847-0.847,0.847c-0.468,0-0.848-0.38-0.848-0.847c0-0.469,0.38-0.847,0.848-0.847C59.305,49.153,59.683,49.531,59.683,50z M51.769,32.613c-0.768-2.101-0.785-4.18-0.765-4.903h0.984v-2.123h0.649v-1.995c5.344,0.525,10.204,2.63,14.142,5.849l-1.407,1.407l0.46,0.459l-1.502,1.502l0.696,0.694c-0.479,0.511-1.957,1.975-4.007,2.927c-1.715,0.798-2.446,2.125-2.121,3.243l-0.716-0.716l-1.508,1.508c-1.375-0.965-2.966-1.632-4.687-1.929v-2.129h-1.013C51.996,35.845,52.418,34.389,51.769,32.613z M43.154,55.647c0.331-0.329,0.866-0.329,1.198,0c0.331,0.331,0.331,0.869,0,1.199c-0.332,0.331-0.867,0.33-1.198,0C42.822,56.517,42.822,55.979,43.154,55.647z M43.154,43.152c0.331-0.33,0.866-0.33,1.198,0.001c0.331,0.33,0.331,0.866,0,1.198c-0.331,0.331-0.867,0.331-1.198,0C42.822,44.02,42.822,43.484,43.154,43.152z M43.769,50c0-3.441,2.79-6.232,6.231-6.232s6.232,2.791,6.232,6.232S53.441,56.23,50,56.23S43.769,53.441,43.769,50z M55.649,55.648c0.332-0.33,0.867-0.33,1.198,0c0.33,0.33,0.33,0.868,0,1.198c-0.331,0.33-0.867,0.331-1.198,0C55.318,56.517,55.318,55.979,55.649,55.648z M56.848,44.352c-0.331,0.331-0.867,0.33-1.198,0c-0.331-0.332-0.331-0.868,0-1.199c0.332-0.33,0.867-0.33,1.198,0C57.178,43.484,57.178,44.02,56.848,44.352z M50,18.363c0.467,0,0.847,0.378,0.847,0.847c0,0.467-0.38,0.847-0.847,0.847s-0.847-0.38-0.847-0.847C49.153,18.741,49.533,18.363,50,18.363z M50,40.317c0.467,0,0.847,0.38,0.847,0.847c0,0.468-0.38,0.848-0.847,0.848s-0.847-0.38-0.847-0.848C49.153,40.697,49.533,40.317,50,40.317z M47.327,23.593v1.993h0.649v2.123h0.985c0.021,0.723,0.002,2.803-0.765,4.903c-0.649,1.776-0.227,3.232,0.793,3.793h-1.013v2.135c-1.719,0.302-3.308,0.977-4.678,1.946l-1.505-1.505l-0.716,0.716c0.326-1.118-0.406-2.445-2.121-3.243c-2.05-0.952-3.528-2.417-4.006-2.927l0.695-0.696l-1.502-1.5l0.46-0.46l-1.409-1.411C37.126,26.237,41.986,24.126,47.327,23.593z M42.012,50c0,0.467-0.38,0.847-0.848,0.847c-0.467,0-0.847-0.38-0.847-0.847c0-0.469,0.38-0.847,0.847-0.847C41.632,49.153,42.012,49.531,42.012,50z M27.628,27.629c0.33-0.33,0.867-0.33,1.198,0c0.331,0.332,0.331,0.868,0,1.198c-0.331,0.332-0.868,0.332-1.198,0C27.296,28.497,27.296,27.96,27.628,27.629z M29.44,33.221l1.407,1.407l0.459-0.459l1.502,1.5l0.694-0.695c0.511,0.479,1.975,1.958,2.927,4.007c0.798,1.715,2.125,2.446,3.243,2.121l-0.716,0.716l1.508,1.509c-0.962,1.374-1.631,2.964-1.928,4.685h-2.13v1.012c-0.56-1.02-2.016-1.441-3.793-0.792c-2.1,0.768-4.181,0.787-4.903,0.766v-0.985h-2.122v-0.651h-1.996C24.118,42.019,26.223,37.158,29.44,33.221z M28.826,72.374c-0.332,0.332-0.868,0.332-1.198,0c-0.332-0.331-0.332-0.866,0-1.197c0.33-0.331,0.866-0.331,1.196,0C29.156,71.508,29.156,72.043,28.826,72.374z M31.331,65.856l-0.459-0.46l-1.411,1.41c-3.223-3.935-5.334-8.792-5.866-14.133h1.993v-0.65h2.122v-0.984c0.722-0.021,2.804-0.004,4.903,0.765c1.777,0.648,3.233,0.228,3.793-0.794v1.014h2.136c0.302,1.719,0.977,3.307,1.943,4.679l-1.504,1.504l0.717,0.716c-1.118-0.325-2.445,0.406-3.244,2.122c-0.952,2.048-2.416,3.526-2.927,4.006l-0.695-0.694L31.331,65.856z M48.231,67.388c0.768,2.1,0.786,4.18,0.764,4.901h-0.983v2.123h-0.651v1.996c-5.342-0.526-10.203-2.63-14.14-5.85l1.407-1.405l-0.46-0.459l1.502-1.502l-0.695-0.695c0.479-0.511,1.958-1.976,4.006-2.928c1.716-0.798,2.446-2.125,2.121-3.243l0.717,0.717l1.508-1.508c1.374,0.963,2.964,1.632,4.685,1.928v2.13h1.013C48.003,64.154,47.582,65.609,48.231,67.388z M50,81.643c-0.467,0-0.847-0.38-0.847-0.849c0-0.467,0.38-0.846,0.847-0.846s0.847,0.379,0.847,0.846C50.847,81.263,50.467,81.643,50,81.643z M50,59.683c-0.467,0-0.847-0.381-0.847-0.847c0-0.469,0.38-0.848,0.847-0.848s0.847,0.379,0.847,0.848C50.847,59.302,50.467,59.683,50,59.683z M52.674,76.405v-1.993h-0.65v-2.123h-0.984c-0.021-0.722-0.004-2.802,0.764-4.901c0.65-1.778,0.229-3.233-0.792-3.795h1.013v-2.135c1.72-0.302,3.308-0.977,4.68-1.943l1.503,1.503l0.717-0.716c-0.325,1.118,0.406,2.445,2.121,3.243c2.05,0.951,3.526,2.415,4.006,2.927l-0.694,0.695l1.502,1.501l-0.461,0.46l1.411,1.41C62.874,73.762,58.016,75.873,52.674,76.405z M72.372,72.374c-0.33,0.332-0.866,0.332-1.197,0c-0.33-0.331-0.33-0.866,0-1.197c0.331-0.331,0.867-0.331,1.197,0C72.705,71.508,72.703,72.043,72.372,72.374z M70.561,66.778l-1.407-1.406l-0.459,0.459l-1.502-1.502l-0.695,0.696c-0.511-0.48-1.975-1.958-2.928-4.006c-0.798-1.717-2.124-2.446-3.242-2.121l0.716-0.717l-1.507-1.507c0.964-1.375,1.632-2.966,1.93-4.687h2.129v-1.014c0.56,1.021,2.015,1.443,3.793,0.794c2.101-0.769,4.181-0.786,4.902-0.765v0.984h2.124v0.65h1.995C75.884,57.981,73.778,62.841,70.561,66.778z M80.792,50.849c-0.467,0-0.847-0.377-0.847-0.846s0.38-0.848,0.847-0.848c0.468,0,0.848,0.379,0.848,0.848S81.26,50.849,80.792,50.849z",
        ).toNodes()
        ImageVector.Builder(
            name = "Orbit",
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 100f,
            viewportHeight = 100f,
        ).addPath(
            pathData = nodes,
            fill = SolidColor(Color.Black),
        ).build()
    }

    val Gear: ImageVector by lazy {
        vec("Gear") {
            stroke {
                moveTo(15f, 12f)
                arcTo(3f, 3f, 0f, true, true, 9f, 12f)
                arcTo(3f, 3f, 0f, true, true, 15f, 12f)
                moveTo(12f, 3f); lineTo(12f, 5.2f)
                moveTo(12f, 18.8f); lineTo(12f, 21f)
                moveTo(3f, 12f); lineTo(5.2f, 12f)
                moveTo(18.8f, 12f); lineTo(21f, 12f)
                moveTo(5.6f, 5.6f); lineTo(7.2f, 7.2f)
                moveTo(16.8f, 16.8f); lineTo(18.4f, 18.4f)
                moveTo(18.4f, 5.6f); lineTo(16.8f, 7.2f)
                moveTo(7.2f, 16.8f); lineTo(5.6f, 18.4f)
                moveTo(18.5f, 12f)
                arcTo(6.5f, 6.5f, 0f, true, true, 5.5f, 12f)
                arcTo(6.5f, 6.5f, 0f, true, true, 18.5f, 12f)
            }
        }
    }

    val Download: ImageVector by lazy {
        vec("Download") {
            stroke {
                moveTo(12f, 3f); lineTo(12f, 15f)
                moveTo(7.5f, 10.5f); lineTo(12f, 15f); lineTo(16.5f, 10.5f)
                moveTo(4f, 17.5f); lineTo(4f, 19.5f); lineTo(20f, 19.5f); lineTo(20f, 17.5f)
            }
        }
    }

    val Upload: ImageVector by lazy {
        vec("Upload") {
            stroke {
                moveTo(12f, 15f); lineTo(12f, 3f)
                moveTo(7.5f, 7.5f); lineTo(12f, 3f); lineTo(16.5f, 7.5f)
                moveTo(4f, 17.5f); lineTo(4f, 19.5f); lineTo(20f, 19.5f); lineTo(20f, 17.5f)
            }
        }
    }
}
