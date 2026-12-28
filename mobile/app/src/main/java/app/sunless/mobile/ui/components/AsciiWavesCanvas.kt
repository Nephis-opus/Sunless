package app.sunless.mobile.ui.components

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

private const val WAVES_SECONDS = 14f
private const val FOAM_CHARS = " .:~+oxO08@"
private const val WATER_CHARS = "  .'.-~=:+ix"
private const val CREST_CHARS = "oO8@%#*"
private const val STREAK_CHARS = "-=~"
private const val SPRAY_CHARS = ".:+*o"
private const val SAND_BED_CHARS = " ...'.,.:;+x"
private const val SAND_SPARK_CHARS = "+:o*"

private fun clampf(v: Float, lo: Float, hi: Float): Float = if (v < lo) lo else if (v > hi) hi else v
private fun smoothf(v: Float): Float {
    val t = clampf(v, 0f, 1f)
    return t * t * (3f - 2f * t)
}
private fun stepf(a: Float, b: Float, v: Float): Float = smoothf((v - a) / (b - a))
private fun bellf(x: Float): Float = exp((-x * x).toDouble()).toFloat()
private fun modf(a: Float, b: Float): Float = ((a % b) + b) % b

private fun pickChar(text: String, level: Float): Char {
    var idx = floor(level * text.length).toInt()
    if (idx < 0) idx = 0
    else if (idx >= text.length) idx = text.length - 1
    return text[idx]
}

private class Mulberry32(seed: Int) {
    private var a: UInt = seed.toUInt()
    fun next(): Float {
        a += 0x6d2b79f5u
        var t = (a xor (a shr 15)) * (1u or a)
        t = (t + ((t xor (t shr 7)) * (61u or t))) xor t
        return ((t xor (t shr 14)).toDouble() / 4294967296.0).toFloat()
    }
}

private class AsciiWavesState {
    private val field = FloatArray(256 * 256)
    var cols = 0
        private set
    var rows = 0
        private set
    private var sArr = FloatArray(0)
    private var dArr = FloatArray(0)
    private var bevel = FloatArray(0)
    private var phase = FloatArray(0)
    private var coarse = FloatArray(0)
    private var grain = FloatArray(0)
    private var glint = FloatArray(0)
    private var lit = FloatArray(0)
    private var frag = FloatArray(0)
    private var seed = FloatArray(0)
    private var dune = FloatArray(0)
    private var sandshine = FloatArray(0)
    private var fringe = FloatArray(0)
    private var bed = CharArray(0)

    init {
        val r = Mulberry32(218493)
        for (i in field.indices) field[i] = r.next() * 2f - 1f
    }

    private fun noise(x: Float, y: Float): Float {
        val fx = x + 512f
        val fy = y + 512f
        val ix = floor(fx).toInt()
        val iy = floor(fy).toInt()
        var a = fx - ix
        var b = fy - iy
        a = a * a * (3f - 2f * a)
        b = b * b * (3f - 2f * b)
        val i0 = ix and 255
        val i1 = (ix + 1) and 255
        val j0 = (iy and 255) shl 8
        val j1 = ((iy + 1) and 255) shl 8
        return ((1f - a) * field[j0 + i0] + a * field[j0 + i1]) * (1f - b) +
            ((1f - a) * field[j1 + i0] + a * field[j1 + i1]) * b
    }

    fun ensureGrid(nextCols: Int, nextRows: Int) {
        if (nextCols == cols && nextRows == rows && cols > 0) return
        cols = nextCols
        rows = nextRows
        val total = cols * rows

        val leftRatio = 0.78f
        val rightRatio = 0.93f
        val cx = cols * 0.5f
        val cy = ((leftRatio + rightRatio) * 0.5f) * rows
        val slopeY = (((rightRatio - leftRatio) * rows) / cols.toFloat()) * 1.5f
        val invLen = (1.0 / hypot(1.0, slopeY.toDouble())).toFloat()
        val ca = slopeY * invLen
        val sa = -invLen

        sArr = FloatArray(total)
        dArr = FloatArray(total)
        bevel = FloatArray(total)
        phase = FloatArray(total)
        coarse = FloatArray(total)
        grain = FloatArray(total)
        glint = FloatArray(total)
        lit = FloatArray(total)
        frag = FloatArray(total)
        seed = FloatArray(total)
        dune = FloatArray(total)
        sandshine = FloatArray(total)
        fringe = FloatArray(total)
        bed = CharArray(total)

        val rand = Mulberry32(218493)
        for (r in 0 until rows) {
            val y0 = (r - cy) * 1.5f
            val rowOff = r * cols
            for (c in 0 until cols) {
                val x0 = c - cx
                val i = rowOff + c
                val s = sa * x0 - ca * y0
                val d = ca * x0 + sa * y0
                sArr[i] = s
                dArr[i] = d
                bevel[i] = 3.8f * sin(0.083f * s + 0.6f) + 2.7f * sin(0.141f * s - 1.7f) + 2.3f * noise(s / 14f, 4.1f)
                phase[i] = 0.0049f * s + 0.16f * sin(s * 0.056f + 1.7f) + 0.033f * sin(s * 0.3f)
                coarse[i] = noise(s / 6f, 2.3f)
                val sd = rand.next()
                val gr = rand.next()
                val gl = rand.next()
                val lt = rand.next()
                val fr = rand.next()
                seed[i] = sd
                grain[i] = gr
                glint[i] = gl
                lit[i] = lt
                frag[i] = fr

                val ripples = noise(0.064f * s, 0.28f * d + 0.85f * sin(s * 0.093f))
                val dn = noise(0.046f * s, 0.075f * d) + 0.41f * ripples + 0.2f * noise(s * 0.15f, d * 0.58f)
                dune[i] = dn
                sandshine[i] = 0.39f + 0.42f * gr + 0.18f * dn + 0.13f * lt
                fringe[i] = stepf(30f, 7f, d + 3f * dn + 5f * gr)
                bed[i] = pickChar(SAND_BED_CHARS, 0.08f + 0.65f * gl + 0.13f * dn)
            }
        }
    }

    private fun pulseReach(t: Float, top: Float, start: Float, span: Float, retreat: Float): Pair<Float, Float> {
        val u = (t - start) / span
        val flow = stepf(-0.25f, 0.22f, u)
        val up = 1f - max(0f, 1f - u).toDouble().pow(1.72).toFloat()
        val v = (t - start - span) / retreat
        val fall = stepf(0f, 1.1f, v)
        val reach = -17f + (top + 17f) * flow * (up - fall)
        return reach to (flow * stepf(0.23f, -0.12f, v))
    }

    fun drawFrame(
        canvas: android.graphics.Canvas,
        paint: Paint,
        cellW: Float,
        cellH: Float,
        rawTime: Float,
        isLight: Boolean,
    ) {
        val total = cols * rows
        if (total == 0) return
        val t = modf(rawTime, WAVES_SECONDS)
        val w = (2f * PI.toFloat() * t) / WAVES_SECONDS
        val cosW = cos(w)
        val sinW = sin(w)
        val cos2W = cos(2f * w)
        val sin2W = sin(2f * w)
        val cos3W = cos(3f * w)
        val sin3W = sin(3f * w)
        val charBuf = CharArray(1)

        // Start from lower ~48% of grid where shoreline lives to stay ultra-lightweight on mobile
        val startRow = ((rows * 0.46f).toInt()).coerceIn(0, rows - 1)
        for (r in startRow until rows) {
            val rowOff = r * cols
            val py = (r + 1) * cellH
            for (c in 0 until cols) {
                val i = rowOff + c
                val dVal = dArr[i]
                if (dVal > 38f) continue

                val sVal = sArr[i]
                val ph = phase[i]
                val bv = bevel[i]
                val cr = coarse[i]

                val tp = t + ph
                val (a, pa) = pulseReach(modf(tp + 3f, 14f) - 3f, 2f, -0.84f, 3.02f, 3.42f)
                val (b, pb) = pulseReach(modf(tp + 0.55f, 14f) - 0.55f, 9f, 5.62f, 3.13f, 4.15f)
                val reach = if (a > b) a else b
                val rush = if (pa > pb) pa else pb
                val theta = (2f * PI.toFloat() * tp) / 14f
                val arc = bv + 2.5f * sin(0.23f * sVal + 2f * theta) + 1.2f * sin(0.59f * sVal - 4f * theta)
                val lipN = noise(sVal * 0.83f, 3f * sin(theta) + sVal * 0.09f + reach * 0.14f)
                val edge = reach + arc + 1.5f * lipN + 1.6f * cr
                val z = edge - dVal
                val zBeach = dVal - edge

                val gVal = grain[i]
                val glVal = glint[i]
                val ltVal = lit[i]
                val frVal = frag[i]

                var mark = ' '
                var rr = 0
                var gg = 0
                var bb = 0

                if (zBeach > 0f) {
                    val frg = fringe[i]
                    if (frg > 0f && seed[i] <= frg) {
                        val high = modf(t - 7.29f + ph, 14f)
                        val low = modf(t - 1.12f + ph, 14f)
                        var wet = stepf(0.2f, 1.19f, high) * stepf(8.4f, 1f, high) * stepf(52f, 41f, dVal - bv)
                        val wet2 = stepf(7f, -1f, dVal - bv) * stepf(0.05f, 0.84f, low) * stepf(5.6f, 1f, low)
                        if (wet2 > wet) wet = wet2
                        val wet3 = 0.8f * stepf(13f, 0f, zBeach)
                        if (wet3 > wet) wet = wet3

                        val lightB = frg * sandshine[i] * (0.91f + 0.23f * bellf((dVal - 19f) / 23f))
                        val gain = lightB * (1f - 0.53f * wet)
                        if (gain >= 0.13f) {
                            val dn = dune[i]
                            val mk = if (gVal > 0.93f) pickChar(SAND_SPARK_CHARS, ltVal) else bed[i]
                            if (mk != ' ') {
                                val t1 = clampf(gVal * 0.85f + 0.25f * dn, 0f, 1f)
                                var sr = 129f + (255f - 129f) * t1
                                var sg = 62f + (184f - 62f) * t1
                                var sb = 34f + (90f - 34f) * t1
                                val t2 = clampf(wet * 0.49f, 0f, 1f)
                                sr += (189f - sr) * t2
                                sg += (104f - sg) * t2
                                sb += (61f - sb) * t2
                                var frR = sr * gain * 1.35f
                                var frG = sg * gain * 1.35f
                                var frB = sb * gain * 1.35f
                                val reflected = wet * (0.6f + 0.37f * sin(sVal * 0.13f - dVal * 0.33f + 4f * w)) * stepf(29f, 2f, zBeach)
                                frR += (44f + (111f - 44f) * gVal) * reflected
                                frG += (95f + (226f - 95f) * gVal) * reflected
                                frB += (138f + (230f - 138f) * gVal) * reflected
                                mark = mk
                                rr = clampf(frR, 0f, 255f).roundToInt()
                                gg = clampf(frG, 0f, 255f).roundToInt()
                                bb = clampf(frB, 0f, 255f).roundToInt()
                            }
                        }
                    }
                }

                if (z >= -10f) {
                    val q = sVal + 0.85f * sin(0.47f * dVal - 4f * w) + 1.93f * sin(dVal * 0.21f + 2f * w + sVal * 0.16f)
                    val advect = stepf(-52f, -7f, dVal) * 0.74f + 0.12f
                    val v = dVal - advect * edge + 0.065f * dVal * sin(sVal * 0.069f + 2f * w)
                    val dx = noise(q * 0.124f + 1.12f * cos2W, v * 0.103f + 1.07f * sin2W)
                    val dy = noise(q * 0.084f - 1.7f * sinW, v * 0.137f + 1.2f * cosW)
                    val p = q + dx * 4f
                    val rv = v + dy * 3.6f
                    val eddy = noise(0.25f * p + sinW, rv * 0.27f - cos2W)
                    val fines = noise(p * 0.59f + cos3W, rv * 0.54f + sin2W)
                    val lace = abs(eddy + 0.24f * fines + 0.37f * dx)
                    val net = stepf(0.27f, 0.015f, lace)

                    val swell = dVal + 0.9f * sin(sVal * 0.51f - 3f * w) + 2.4f * sin(0.094f * sVal + 3f * w) + 1.08f * cr
                    val satin = noise(sVal / 8f + 0.64f * sin3W, swell * 0.55f + 3f * cos2W)
                    val streak = sin(0.81f * swell - 16f * w + 2.4f * satin)
                    val ray = bellf((sVal + 11f + 13f * sin(0.068f * dVal + 2f * w)) / 23f)
                    val shallow = stepf(-40f, 8f, dVal - bv)
                    val wave = stepf(0.39f, 1f, streak) * stepf(0.04f, 0.86f, satin + 0.53f * glVal)

                    var water = 0.16f + 0.26f * shallow + 0.31f * (dy + 0.55f) + 0.095f * fines + wave * (0.59f + 0.48f * ray)
                    val glints = stepf(0.31f, 0.96f, cos(0.36f * swell - 8f * w + dy + dx * 0.83f)) * stepf(-0.56f, 0.76f, dx + 0.43f * eddy)
                    water += glints * (0.49f + 0.38f * ray)
                    water *= 0.89f + 0.21f * sin(0.22f * swell - 6f * w + 1.1f * dx)

                    val arrival = 5.68f + 0.0077f * abs(sVal + 13f) + 0.062f * sin(sVal * 0.19f)
                    val flash = stepf(-0.08f, 0.17f, t - arrival) * stepf(2.37f, 0.32f, t - arrival)
                    val energy = (0.26f + 0.74f * rush) + 0.59f * flash

                    if (z < 0f) {
                        val spray = stepf(0f, -1f, z) * stepf(-3.4f - 9f * energy, -0.6f, z) * (0.14f + 0.35f * energy) * (0.9f + 0.63f * eddy)
                        if (frVal < spray) {
                            mark = pickChar(SPRAY_CHARS, gVal)
                            val mult = stepf(-0.01f, 0.09f, spray - frVal)
                            rr = clampf((37f + (231f - 37f) * gVal) * mult, 0f, 255f).roundToInt()
                            gg = clampf((141f + (255f - 141f) * gVal) * mult, 0f, 255f).roundToInt()
                            bb = clampf((187f + (253f - 187f) * gVal) * mult, 0f, 255f).roundToInt()
                        }
                    } else {
                        val band = bellf((z - 1.2f) / 2.35f)
                        val bubbly = stepf(-0.5f, 2f, z) * bellf((z - 5f) / (7f + 9f * rush + 5f * dy))
                        val veil = bellf((z - 11f - 4f * dx - 2f * dy) / (13f + 6f * rush))
                        val pocket = stepf(0.18f, 0.73f, lace - 0.28f * fines)
                        val tidepool = stepf(-0.72f, 0.34f, dy + 0.43f * dx + 0.13f * eddy)
                        val cord = bellf((z - 17f - 7f * dx - 3f * eddy) / (2f + 1.6f * dy))

                        var white =
                            band * (0.71f + 0.43f * energy + 0.22f * gVal) +
                                bubbly * (0.34f + 0.6f * energy) * (1f - 0.88f * pocket) +
                                veil * (0.35f + 0.42f * energy) * (1.08f * net + 0.48f * eddy + 0.44f * dy) +
                                cord * tidepool * (0.29f + 0.45f * rush) +
                                0.22f * stepf(0.86f, 1.5f, water)
                        white *= clampf(0.76f + 0.52f * eddy + 0.33f * fines + 0.42f * net + 0.34f * glVal, 0.12f, 1.44f)
                        white += flash * bellf((z - 6f) / 11f) * (0.59f * net + 0.18f + 0.25f * eddy)
                        if (white < 0f) white = 0f

                        var blue = water + bellf((z - 5f) / 19f) * (0.35f + 0.21f * energy)
                        blue *= 1f - 0.57f * pocket * veil
                        val power = clampf(0.78f * blue + white, 0f, 1.15f)
                        if (power >= 0.09f) {
                            val tq = clampf(stepf(0.09f, 1.2f, 0.16f + 0.21f * dy + blue * 0.74f), 0f, 1f)
                            var crR = 20f + (14f - 20f) * tq
                            var crG = 35f + (147f - 35f) * tq
                            var crB = 102f + (217f - 102f) * tq

                            val k1 = clampf(stepf(0.1f, 0.66f, white + 0.29f * tidepool), 0f, 1f)
                            crR += (29f - crR) * k1
                            crG += (231f - crG) * k1
                            crB += (224f - crB) * k1

                            val k2 = clampf(stepf(0.14f, 0.92f, flash) * bellf((z - 12f) / 26f) * 0.52f, 0f, 1f)
                            crR += (117f - crR) * k2
                            crG += (236f - crG) * k2
                            crB += (255f - crB) * k2

                            val k3 = clampf(stepf(0.36f, 1.04f, white), 0f, 1f)
                            crR += (240f - crR) * k3
                            crG += (253f - crG) * k3
                            crB += (255f - crB) * k3

                            var m = pickChar(WATER_CHARS, 0.03f + 0.56f * blue + 0.23f * ltVal)
                            if (white > 0.21f) m = pickChar(FOAM_CHARS, 0.07f + white * 0.61f + 0.24f * ltVal + 0.11f * fines)
                            if (white > 0.87f && frVal < 0.51f) m = pickChar(CREST_CHARS, glVal)
                            else if (white < 0.11f && streak > 0.37f && blue > 0.48f) m = pickChar(STREAK_CHARS, frVal)

                            if (m != ' ') {
                                mark = m
                                rr = clampf(crR * power, 0f, 255f).roundToInt()
                                gg = clampf(crG * power, 0f, 255f).roundToInt()
                                bb = clampf(crB * power, 0f, 255f).roundToInt()
                            }
                        }
                    }
                }

                if (mark != ' ') {
                    val alpha = if (isLight) 115 else 155
                    val outR = if (isLight) (rr * 0.28f).roundToInt() else rr
                    val outG = if (isLight) (gg * 0.56f).roundToInt() else gg
                    val outB = if (isLight) (bb * 0.74f).roundToInt() else bb
                    paint.color = (alpha shl 24) or (outR shl 16) or (outG shl 8) or outB
                    charBuf[0] = mark
                    canvas.drawText(charBuf, 0, 1, c * cellW, py, paint)
                }
            }
        }
    }
}

/**
 * Ambient diagonal ASCII ocean waves background matching Desktop's AsciiWaves.tsx for the Cookies screen.
 */
@Composable
fun AsciiWavesCanvas(modifier: Modifier = Modifier) {
    val calm = LocalCalm.current
    val isLight = MaterialTheme.colorScheme.background.luminance() > 0.5f
    val density = LocalDensity.current
    val cellW = with(density) { 6.5.dp.toPx() }
    val cellH = with(density) { 10.dp.toPx() }
    val textSizePx = with(density) { 9.5.dp.toPx() }

    val engine = remember { AsciiWavesState() }
    val paint = remember(textSizePx) {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.MONOSPACE
            textSize = textSizePx
        }
    }

    var elapsedSec by remember { mutableFloatStateOf(4.2f) }
    LaunchedEffect(calm) {
        if (calm) return@LaunchedEffect
        val startNs = System.nanoTime()
        while (isActive) {
            elapsedSec = ((System.nanoTime() - startNs) / 1_000_000_000.0).toFloat()
            delay(45L) // ~22 fps — smooth, low battery
        }
    }

    Canvas(modifier = modifier.fillMaxSize()) {
        val cols = (size.width / cellW).toInt().coerceIn(36, 96)
        val rows = (size.height / cellH).toInt().coerceIn(36, 96)
        engine.ensureGrid(cols, rows)
        val actualCellW = size.width / cols
        val actualCellH = size.height / rows
        drawIntoCanvas { canvas ->
            engine.drawFrame(
                canvas = canvas.nativeCanvas,
                paint = paint,
                cellW = actualCellW,
                cellH = actualCellH,
                rawTime = elapsedSec,
                isLight = isLight,
            )
        }
    }
}
