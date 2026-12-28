package app.sunless.mobile.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.sin

/**
 * Exact 5x7 dot-matrix glyphs ported from HySails Desktop (src/ui/glyphs.ts).
 */
object AsciiGlyphs {
    data class DotMatrix(
        val dots: List<Pair<Int, Int>>,
        val width: Int,
        val height: Int,
    )

    private val FONT: Map<Char, String> = mapOf(
        '0' to "0e11131519110e", '1' to "040c040404040e", '2' to "0e11010204081f", '3' to "1f02040201110e",
        '4' to "02060a121f0202", '5' to "1f101e0101110e", '6' to "0608101e11110e", '7' to "1f010204080808",
        '8' to "0e11110e11110e", '9' to "0e11110f01020c", 'A' to "0e1111111f1111", 'B' to "1e11111e11111e",
        'C' to "0e11101010110e", 'D' to "1c12111111121c", 'E' to "1f10101e10101f", 'F' to "1f10101e101010",
        'G' to "0e11101711110f", 'H' to "1111111f111111", 'I' to "0e04040404040e", 'K' to "11121418141211",
        'L' to "1010101010101f", 'M' to "111b1515111111", 'N' to "11111915131111", 'O' to "0e11111111110e",
        'P' to "1e11111e101010", 'R' to "1e11111e141211", 'S' to "0f10100e01011e", 'T' to "1f040404040404",
        'U' to "1111111111110e", 'V' to "11111111110a04", 'W' to "1111111515150a", 'X' to "11110a040a1111",
        'Y' to "1111110a040404", '%' to "18190204081303", '.' to "00000000000c0c", ':' to "000c0c000c0c00",
        '-' to "0000001f000000", '$' to "040f140e051e04", ' ' to "00000000000000", '/' to "01010204081010",
    )

    fun glyph(ch: Char): IntArray {
        val hex = FONT[ch.uppercaseChar()] ?: FONT.getValue(' ')
        return IntArray(7) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16) }
    }

    fun dots(text: String): DotMatrix {
        if (text.isEmpty()) return DotMatrix(emptyList(), 0, 7)
        val out = ArrayList<Pair<Int, Int>>(text.length * 16)
        text.forEachIndexed { idx, ch ->
            val rows = glyph(ch)
            for (y in 0 until 7) {
                val bits = rows[y]
                for (x in 0 until 5) {
                    if ((bits and (1 shl (4 - x))) != 0) {
                        out.add((idx * 6 + x) to y)
                    }
                }
            }
        }
        return DotMatrix(dots = out, width = text.length * 6 - 1, height = 7)
    }
}

private val FAMILIES = charArrayOf('0', '|', '\\', '-', 'l', '!', '*', '^', '~', ':', 'i', '/')
private const val STEPS = 5

internal fun bandHash(x: Int, y: Int): Float {
    var h = ((x xor 0x9e3779b9.toInt()) * 0x85ebca6b.toInt()) xor
        ((y xor 0xc2b2ae35.toInt()) * 0x27d4eb2f)
    h = h xor (h ushr 15)
    h *= 0x2c1b3c6d
    h = h xor (h ushr 12)
    return h.toUInt().toFloat() / 4294967296f
}

internal fun bandNoise(x: Float, y: Float): Float {
    val xi = floor(x).toInt()
    val yi = floor(y).toInt()
    val xf = x - xi
    val yf = y - yi
    val u = xf * xf * (3f - 2f * xf)
    val v = yf * yf * (3f - 2f * yf)
    val a = bandHash(xi, yi)
    val b = bandHash(xi + 1, yi)
    val c = bandHash(xi, yi + 1)
    val d = bandHash(xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

private fun bandFbm(x: Float, y: Float): Float =
    bandNoise(x, y) * 0.55f +
        bandNoise(x * 2.03f + 17f, y * 2.03f - 9f) * 0.30f +
        bandNoise(x * 4.1f - 31f, y * 4.1f + 5f) * 0.15f

private fun smoothstep(a: Float, b: Float, x: Float): Float {
    val t = ((x - a) / (b - a)).coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}

/**
 * Patterned ASCII math fields ported 1:1 from HySails Desktop (src/ui/patterns.ts).
 */
object AsciiPatterns {
    private const val ASPECT = 2.1f

    enum class Pattern {
        RIPPLES,
        TIDE,
        WEAVE,
        VORTEX,
        DUNES,
        MOIRE,
        FLOW,
        GATHER,
    }

    val RAMP: List<String> = listOf(
        ".", ",", ":", ";", "-", "~", "=", "+", "<>", "!/\\", "|()", "[]{}",
        "il1t", "fjrc", "vxz?", "7Y3", "5n2u", "e0S", "Z49", "#%", "&8", "@",
    )

    val ALL_CHARS: List<Char> = (FAMILIES.toList() + RAMP.joinToString("").toList()).distinct()

    fun sample(pattern: Pattern, c: Int, r: Int, t: Float, cols: Int, rows: Int): Float = when (pattern) {
        Pattern.RIPPLES -> {
            val ax = cols * (0.30f + 0.08f * sin(t * 0.11f))
            val ay = rows * 0.50f + 2f * sin(t * 0.17f)
            val bx = cols * (0.70f + 0.08f * cos(t * 0.09f))
            val by = rows * 0.50f + 2f * cos(t * 0.13f)
            val da = hypot(c - ax, (r - ay) * ASPECT)
            val db = hypot(c - bx, (r - by) * ASPECT)
            (0.45f + 0.27f * sin(da / 3.2f - t * 1.1f) + 0.27f * sin(db / 3.6f - t * 0.95f)).coerceIn(0f, 1f)
        }
        Pattern.TIDE -> {
            val y = r * ASPECT
            val swell = sin(c / 11f - t * 0.9f + sin(y / 4f + t * 0.2f) * 2f)
            (0.48f + 0.22f * sin(c / 19f - t * 0.55f + y / 5f) +
                0.16f * sin(c / 31f + t * 0.32f - y / 7f + 1.7f) +
                0.12f * swell).coerceIn(0f, 1f)
        }
        Pattern.WEAVE -> {
            val y = r * ASPECT
            val warp = bandFbm(c / 40f + t * 0.012f, y / 10f) * 5f
            val a = sin((c + y) / 3.4f + warp + t * 0.5f)
            val b = sin((c - y) / 3.8f - warp * 0.8f - t * 0.38f)
            (0.42f + 0.30f * max(a, b) + 0.15f * a * b).coerceIn(0f, 1f)
        }
        Pattern.VORTEX -> {
            val cx = cols * (0.50f + 0.18f * sin(t * 0.07f))
            val cy = rows * 0.5f + sin(t * 0.1f)
            val dx = c - cx
            val dy = (r - cy) * ASPECT
            val d = hypot(dx, dy)
            val arm = sin(atan2(dy, dx) * 3f + d / 4.5f - t * 0.8f)
            (0.45f + 0.35f * arm * exp(-d / 70f) + 0.12f * sin(d / 2.6f - t * 0.6f)).coerceIn(0f, 1f)
        }
        Pattern.DUNES -> {
            val y = r * ASPECT
            val ridge = 1f - abs(sin(c / 9f + y / 3.5f + bandFbm(c / 30f - t * 0.03f, y / 12f) * 6f - t * 0.35f))
            (0.18f + 0.72f * ridge.pow(3f) + 0.12f * bandNoise(c / 8f, y / 8f + t * 0.1f)).coerceIn(0f, 1f)
        }
        Pattern.MOIRE -> {
            val y = r * ASPECT
            val k = 0.06f * sin(t * 0.05f)
            (0.45f + 0.42f * sin(c * 0.9f + y * 0.12f) * sin(c * (0.9f + k) - y * (0.12f + k * 2f) + t * 0.4f)).coerceIn(0f, 1f)
        }
        Pattern.FLOW -> {
            val x = c / 30f
            val y = (r * ASPECT) / 30f
            val qx = bandFbm(x + t * 0.03f, y - t * 0.01f)
            val qy = bandFbm(x - 4.7f - t * 0.02f, y + 2.1f)
            ((bandFbm(x + 2.4f * qx, y + 2.4f * qy - t * 0.015f) - 0.25f) * 1.7f).coerceIn(0f, 1f)
        }
        Pattern.GATHER -> {
            var field = 0f
            for (k in 0 until 4) {
                val x = cols * (0.50f + 0.38f * sin(t * (0.11f + k * 0.023f) + k * 1.9f))
                val y = rows / 2f + 2.6f * sin(t * (0.17f + k * 0.031f) + k * 2.7f)
                val dx = c - x
                val dy = (r - y) * ASPECT
                field += 90f / (dx * dx + dy * dy + 30f)
            }
            (0.12f + (field / (1f + field)) * 0.95f + 0.05f * sin(c / 3.1f + r * 1.7f - t * 1.3f)).coerceIn(0f, 1f)
        }
    }

    fun glyph(v: Float, c: Int, r: Int): Char {
        val clamped = v.coerceIn(0f, 1f)
        val idx = floor(clamped * RAMP.size).toInt().coerceIn(0, RAMP.lastIndex)
        val level = RAMP[idx]
        val pick = floor(bandHash(c, r) * level.length).toInt().coerceIn(0, level.lastIndex)
        return level[pick]
    }

    private var lastPickedPattern: Pattern? = null

    fun nextPattern(last: Pattern? = lastPickedPattern, roll: Float = kotlin.random.Random.nextFloat()): Pattern {
        val pool = Pattern.entries.filter { it != last }
        val idx = floor(roll.coerceIn(0f, 0.999999f) * pool.size).toInt().coerceIn(0, pool.lastIndex)
        val picked = pool[idx]
        lastPickedPattern = picked
        return picked
    }
}

/**
 * Animated ASCII character field ported 1:1 from HySails Desktop (src/ui/Band.tsx).
 *
 * Keeps desktop's ~96-column square-block aspect ratio (`00` width per dot for `HYSAILS`)
 * across phone and tablet widths, morphing smoothly into a legible centered monospace label.
 */
@Composable
fun AsciiBand(
    rows: Int = 11,
    word: String? = null,
    label: String = "",
    busy: Boolean = false,
    inkColor: Color = MaterialTheme.colorScheme.onBackground,
    modifier: Modifier = Modifier,
    patterned: Boolean = false,
    pattern: AsciiPatterns.Pattern = AsciiPatterns.Pattern.RIPPLES,
) {
    val calm = LocalCalm.current
    val measurer = rememberTextMeasurer()

    var clockSec by remember { mutableFloatStateOf(0f) }
    var elapsedSec by remember { mutableFloatStateOf(if (calm) 10f else 0f) }
    var shownWord by remember { mutableStateOf(word) }
    var wordAt by remember { mutableFloatStateOf(if (calm) -10f else 0.15f) }
    var wordK by remember { mutableFloatStateOf(if (word != null) 1f else 0f) }
    var shownLabel by remember { mutableStateOf(label) }
    var labelAt by remember { mutableFloatStateOf(if (calm) -10f else 0f) }

    LaunchedEffect(word) {
        if (word != null && (word != shownWord || wordK < 0.08f)) {
            shownWord = word
            wordAt = elapsedSec
        }
    }
    LaunchedEffect(label) {
        if (label != shownLabel) {
            shownLabel = label
            labelAt = elapsedSec
        }
    }

    LaunchedEffect(calm, busy, word) {
        if (calm) {
            wordK = if (word != null) 1f else 0f
            return@LaunchedEffect
        }
        var lastNs = 0L
        while (true) {
            withFrameNanos { ns ->
                if (lastNs != 0L) {
                    val dt = ((ns - lastNs) / 1_000_000_000f).coerceIn(0f, 0.1f)
                    elapsedSec += dt
                    clockSec += dt * if (busy) 2.6f else 1f
                    val targetK = if (word != null) 1f else 0f
                    val stepFactor = (dt * 60f * 0.06f).coerceIn(0f, 1f)
                    wordK += (targetK - wordK) * stepFactor
                }
                lastNs = ns
            }
        }
    }

    BoxWithConstraints(modifier = modifier.fillMaxWidth()) {
        val matrix = remember(shownWord) {
            shownWord?.let { AsciiGlyphs.dots(it) }
        }
        val targetCols = remember(matrix) {
            if (matrix != null && matrix.width > 48) matrix.width * 2 + 6 else 96
        }
        val fontSp = remember(maxWidth, targetCols) {
            (maxWidth.value / (targetCols * 0.60f)).coerceIn(3.8f, 12f)
        }
        val rowHeightDp = remember(fontSp) { (fontSp * 1.45f).coerceIn(6.8f, 16f).dp }

        val fieldStyle = remember(fontSp) {
            TextStyle(
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Normal,
                fontSize = fontSp.sp,
                lineHeight = (fontSp * 1.25f).sp,
            )
        }
        val labelStyle = remember {
            TextStyle(
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Normal,
                fontSize = 11.5.sp,
                lineHeight = 14.sp,
            )
        }

        val glyphLayouts = remember(measurer, fieldStyle) {
            HashMap<Char, TextLayoutResult>(64).apply {
                for (ch in AsciiPatterns.ALL_CHARS) {
                    put(ch, measurer.measure(ch.toString(), fieldStyle))
                }
            }
        }
        val fieldCw = remember(glyphLayouts) {
            max(1f, glyphLayouts.getValue('0').size.width.toFloat())
        }
        val fieldCh = remember(glyphLayouts) {
            glyphLayouts.getValue('0').size.height.toFloat()
        }
        val settledLabelLayout = remember(measurer, shownLabel, labelStyle) {
            if (shownLabel.isEmpty()) null else measurer.measure(shownLabel, labelStyle)
        }

        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(rowHeightDp * rows),
        ) {
            val w = size.width
            val h = size.height
            val cols = floor(w / fieldCw).toInt()
            if (cols <= 0) return@Canvas

            val t = clockSec
            val sec = elapsedSec
            val rowPx = h / rows.toFloat()

            var litSet: HashSet<Int>? = null
            var w0 = 0
            var wordW = 1f
            if (matrix != null && matrix.width > 0 && wordK > 0.01f) {
                val sx = max(1, min(2, cols / matrix.width))
                w0 = (cols - matrix.width * sx) / 2
                val r0 = (rows - matrix.height) / 2
                wordW = (matrix.width * sx).toFloat().coerceAtLeast(1f)
                litSet = HashSet(matrix.dots.size * sx)
                for ((dx, dy) in matrix.dots) {
                    for (a in 0 until sx) {
                        litSet.add((r0 + dy) * 1000 + w0 + dx * sx + a)
                    }
                }
            }

            val text = if (matrix != null && wordK > 0.5f) "" else shownLabel
            val midRow = rows / 2
            val labelMeasuredW = settledLabelLayout?.size?.width?.toFloat() ?: 0f
            val cutSpanCols = if (text.isEmpty()) 0 else ceil(labelMeasuredW / fieldCw).toInt() + 6
            val cutC0 = (cols - cutSpanCols) / 2
            val cutC1 = cutC0 + cutSpanCols

            val sweep = ((t * 9f) % (cols + 60f)) - 30f
            val jitterRowOff = floor(t * 0.7f).toInt()
            val sparkleOff = floor(t * 1.4f).toInt()

            for (r in 0 until rows) {
                val topY = r * rowPx + (rowPx - fieldCh) * 0.5f
                for (c in 0 until cols) {
                    if (text.isNotEmpty() && r in (midRow - 1)..(midRow + 1) && c in cutC0 until cutC1) {
                        continue
                    }

                    var outCh: Char
                    var a: Float
                    if (patterned) {
                        val v = AsciiPatterns.sample(pattern, c, r, t, cols, rows)
                        outCh = AsciiPatterns.glyph(v, c, r)
                        a = 0.13f + 0.80f * v.pow(1.25f)
                    } else {
                        val v = bandNoise(c / 22f + t * 0.035f, r / 3.2f - t * 0.02f) * 0.75f +
                            bandNoise(c / 7f - t * 0.05f, r / 1.6f) * 0.25f
                        val jitter = (bandHash(c, r + jitterRowOff) - 0.5f) * 0.09f
                        val famIdx = floor((v + jitter) * FAMILIES.size * 1.15f - 0.6f)
                            .toInt()
                            .coerceIn(0, FAMILIES.lastIndex)
                        outCh = FAMILIES[famIdx]

                        val glow = bandNoise(c / 11f - t * 0.08f, r / 2.4f + 9f)
                        val sd = (c - sweep) / 7f
                        val sg = sd * sd
                        a = 0.16f + glow * 0.30f + if (sg < 5f) 0.32f / (1f + sg + 0.5f * sg * sg) else 0f
                        if (bandHash(c * 31 + 17, r * 73 + sparkleOff) > 0.985f) a += 0.35f
                    }

                    if (litSet != null) {
                        val inWord = litSet.contains(r * 1000 + c)
                        val k = wordK * smoothstep(0f, 1f, (sec - wordAt) * 2.4f - ((c - w0) / wordW) * 0.9f)
                        if (inWord) {
                            a = a * (1f - k) + 0.95f * k
                            if (k > 0.5f) outCh = '0'
                        } else {
                            a *= 1f - 0.6f * k
                        }
                    }

                    val clamped = a.coerceIn(0f, 1f)
                    val step = round(clamped * (STEPS - 1)).toInt().coerceIn(0, STEPS - 1)
                    if (step == 0) continue

                    val stepAlpha = step.toFloat() / (STEPS - 1).toFloat()
                    val layout = glyphLayouts[outCh] ?: continue
                    drawText(
                        textLayoutResult = layout,
                        color = inkColor.copy(alpha = stepAlpha),
                        topLeft = Offset(c * fieldCw, topY),
                    )
                }
            }

            if (text.isNotEmpty()) {
                val labelPhase = floor(sec * 24f).toInt()
                val settledCount = text.indices.count { i -> calm || (sec - labelAt > 0.06f + i * 0.022f) }
                val displayStr = if (settledCount >= text.length) {
                    text
                } else {
                    buildString(text.length) {
                        for (i in text.indices) {
                            append(
                                if (i < settledCount) {
                                    text[i]
                                } else {
                                    FAMILIES[(bandHash(i, labelPhase) * FAMILIES.size).toInt().coerceIn(0, FAMILIES.lastIndex)]
                                },
                            )
                        }
                    }
                }
                val layout = if (displayStr == text && settledLabelLayout != null) {
                    settledLabelLayout
                } else {
                    measurer.measure(displayStr, labelStyle)
                }
                drawText(
                    textLayoutResult = layout,
                    color = inkColor.copy(alpha = 0.92f),
                    topLeft = Offset(
                        x = (w - layout.size.width) * 0.5f,
                        y = (h - layout.size.height) * 0.5f,
                    ),
                )
            }
        }
    }
}
