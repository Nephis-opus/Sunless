package app.sunless.mobile.ui.screens.chat

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

/**
 * Direct 1:1 port of desktop/src/lib/koi/ (math.ts, ink.ts, flock.ts, koi.ts, renderer.ts, engine.ts).
 */
internal object KoiMath {
    const val TAU = (PI * 2.0).toFloat()

    fun clamp(v: Float, lo: Float, hi: Float): Float = if (v < lo) lo else if (v > hi) hi else v
    fun clampInt(v: Int, lo: Int, hi: Int): Int = if (v < lo) lo else if (v > hi) hi else v
    fun rand(lo: Float, hi: Float): Float = lo + Random.nextFloat() * (hi - lo)
    fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    fun smoothstep(e0: Float, e1: Float, x: Float): Float {
        val t = clamp((x - e0) / (e1 - e0), 0f, 1f)
        return t * t * (3f - 2f * t)
    }

    fun angleDiff(a: Float, b: Float): Float {
        var d = (b - a) % TAU
        if (d > PI.toFloat()) d -= TAU
        if (d < -PI.toFloat()) d += TAU
        return d
    }

    /** Cheap deterministic integer hash -> [0, 1). Mirrors Math.imul hash3 in math.ts. */
    fun hash3(x: Int, y: Int, z: Int): Float {
        var h = (x * 374761393) xor (y * 668265263) xor (z * 1442695041)
        h = (h xor (h ushr 13)) * 1274126177
        h = h xor (h ushr 16)
        val unsigned = h.toLong() and 0xFFFF_FFFFL
        return unsigned.toFloat() / 4294967296f
    }
}

internal data class KoiRgb(val r: Int, val g: Int, val b: Int)

internal object KoiInkKinds {
    const val INK_SCALE = 0
    const val INK_DARK = 1
    const val INK_SPOT = 2
    const val INK_SHIMMER = 3
    const val INK_GLASS = 4
    const val INK_GLOW = 5
    const val INK_BODY = 6
    const val INK_LIT = 7
}

internal class KoiInkState {
    var r = 0f
    var g = 0f
    var b = 0f
    var kind = 0
    var glyphs: String? = null
    var au = 0f
    var av = 0f

    fun set(rgb: KoiRgb, kind: Int = KoiInkKinds.INK_SCALE, glyphs: String? = null): Boolean {
        r = rgb.r.toFloat()
        g = rgb.g.toFloat()
        b = rgb.b.toFloat()
        this.kind = kind
        this.glyphs = glyphs
        return true
    }

    fun setFloats(r: Float, g: Float, b: Float, kind: Int = KoiInkKinds.INK_SCALE, glyphs: String? = null): Boolean {
        this.r = r
        this.g = g
        this.b = b
        this.kind = kind
        this.glyphs = glyphs
        return true
    }
}

internal class KoiEntity(
    val id: Int,
    var roll: Float,
    var depth: Float,
    var span: Float,
    var x: Float,
    var y: Float,
    var vx: Float,
    var vy: Float,
    var heading: Float,
    var bias: Float,
    var phase: Float,
    val variety: Int,
) {
    val nodes = FloatArray(KoiSpecies.NODES * 2)
    val spine = FloatArray(KoiSpecies.NODES * 2)
    val arc = FloatArray(KoiSpecies.NODES)
}

internal data class KoiPellet(
    var x: Float,
    var y: Float,
    var vx: Float,
    var vy: Float,
    val born: Float,
)

internal data class KoiWorldEvent(
    val x: Float,
    val y: Float,
    val radius: Int,
    val amount: Float,
)

internal object KoiDefaults {
    const val DIRECTION = 49f
    const val SPEED_SCALE = 1f
    const val SWAY = 0.05f
    const val SPREAD = 0.08f
    const val SIZE = 1f
    const val FARTHEST = 0.34f
    const val FAR_BIAS = 1.15f
    const val GRIP = 2.4f
    const val SEPARATION = 620f
    const val SHIMMER = 0.38f
    const val SPARKLE = 0.09f
    const val FOG = 0.56f
    const val TRAIL = 3.2f
    const val TRAIL_FADE = 0.45f
    const val GRID = 0.35f
    const val DETAIL = 1.3f
    const val DENSITY = 2.35f
    const val AREA = 68_000f
    const val ANIMAL_SCALE = 1.1f
    const val ANIMAL_SPEED = 48f
    const val MEANDER = 0.44f
    const val FOOD_RANGE = 220f
    const val TAIL_BEAT = 1f
    const val REFERENCE_SIZE = 160f
}

internal object KoiSpecies {
    const val NODES = 14
    const val PELLET_LIFE = 14f

    val TRAIL_LIGHT = KoiRgb(90, 140, 190)
    val TRAIL_DARK = KoiRgb(96, 152, 206)

    val WHITE = KoiRgb(244, 240, 232)
    val RED = KoiRgb(226, 68, 42)
    val SCARLET = KoiRgb(238, 86, 48)
    val BLACK = KoiRgb(34, 34, 42)
    val GOLD = KoiRgb(242, 188, 62)
    val YELLOW = KoiRgb(248, 214, 78)
    val ORANGE = KoiRgb(240, 128, 44)
    val SLATE_BLUE = KoiRgb(98, 138, 186)
    val SILVER = KoiRgb(212, 222, 234)
    val COPPER = KoiRgb(198, 108, 56)
    val FIN = KoiRgb(236, 226, 214)
    val GOLD_FIN = KoiRgb(242, 210, 146)
    val BLUE_FIN = KoiRgb(188, 210, 232)
    val FOOD = KoiRgb(232, 178, 104)
    val EYE = KoiRgb(14, 12, 16)
    val GLINT = KoiRgb(255, 252, 246)

    val VARIETIES = arrayOf(
        "kohaku",
        "sanke",
        "showa",
        "ogon",
        "chagoi",
        "asagi",
        "hariwake",
        "tancho",
        "kujaku",
        "platinum",
    )

    fun halfWidth(s: Float): Float {
        if (s < 0.12f) return 0.1f * sin(((s / 0.12f) * PI) / 2.0).toFloat().coerceAtLeast(0f).pow(0.6f)
        if (s < 0.35f) return 0.1f + 0.016f * sin(((s - 0.12f) / 0.23f) * (PI / 2.0)).toFloat()
        if (s < 0.82f) return 0.116f - 0.088f * KoiMath.smoothstep(0.35f, 0.82f, s)
        return 0.028f + ((s - 0.82f) / 0.18f) * 0.1f
    }

    fun blotch(s: Float, a: Float, seed: Float): Float =
        sin(s * 11f + seed) * cos(a * 22f + seed * 1.3f) +
            0.6f * sin(s * 23f + a * 15f + seed * 2.1f) +
            0.35f * sin(s * 5f - seed * 0.7f)
}

internal class KoiFlockEngine {
    var width = 0f
    var height = 0f
    var time = 0f
    var base = 120f
    val creatures = ArrayList<KoiEntity>()
    val events = ArrayList<KoiWorldEvent>()
    val pellets = ArrayList<KoiPellet>()

    private var nextId = 1
    private var accX = 0f
    private var accY = 0f

    fun resize(w: Float, h: Float) {
        val first = width == 0f
        width = w
        height = h
        base = KoiMath.clamp(min(w, h) * 0.22f, 82f, 190f) * KoiDefaults.ANIMAL_SCALE
        if (first) populate(scatter = true)
    }

    val course: Float
        get() = (-KoiDefaults.DIRECTION * PI.toFloat()) / 180f

    val heading: Float
        get() = course + KoiDefaults.SWAY * (sin(time * 0.13f) + 0.5f * sin(time * 0.31f + 1.7f))

    val targetCount: Int
        get() {
            val shrink = (base / KoiDefaults.ANIMAL_SCALE / KoiDefaults.REFERENCE_SIZE).let { it * it }
            val raw = ((width * height) / (KoiDefaults.AREA * shrink)) * KoiDefaults.DENSITY
            return KoiMath.clampInt(raw.roundToInt(), 5, 16)
        }

    fun depthOf(roll: Float): Float =
        KoiDefaults.FARTHEST + (1f - KoiDefaults.FARTHEST) * roll.pow(KoiDefaults.FAR_BIAS)

    fun cruise(c: KoiEntity): Float =
        KoiDefaults.ANIMAL_SPEED * (0.55f + 0.45f * c.depth) * KoiDefaults.SPEED_SCALE

    fun tap(x: Float, y: Float) {
        val n = 7 + Random.nextInt(5)
        for (i in 0 until n) {
            val a = KoiMath.rand(0f, KoiMath.TAU)
            val r = 70f * sqrt(Random.nextFloat())
            val p = KoiPellet(
                x = x + cos(a) * r,
                y = y + sin(a) * r,
                vx = cos(a) * KoiMath.rand(4f, 14f),
                vy = sin(a) * KoiMath.rand(4f, 14f),
                born = time,
            )
            pellets += p
            events += KoiWorldEvent(p.x, p.y, 1, 0.5f)
        }
        while (pellets.size > 60) pellets.removeAt(0)
    }

    fun step(dt: Float) {
        time += dt
        populate(scatter = false)
        for (c in creatures) {
            c.depth = depthOf(c.roll)
            c.span = base * c.depth * KoiDefaults.SIZE
        }
        // prepare pellets
        val decayP = exp((-dt * 0.8f).toDouble()).toFloat()
        for (i in pellets.lastIndex downTo 0) {
            val p = pellets[i]
            if (time - p.born > KoiSpecies.PELLET_LIFE) {
                pellets.removeAt(i)
            } else {
                p.vx *= decayP
                p.vy *= decayP
                p.x += p.vx * dt
                p.y += p.vy * dt
            }
        }
        // update each koi
        for (c in creatures) {
            updateKoi(c, dt)
        }
    }

    private fun updateKoi(f: KoiEntity, dt: Float) {
        var bestMeal: KoiPellet? = null
        var bestD = KoiDefaults.FOOD_RANGE
        for (p in pellets) {
            val d = hypot(p.x - f.x, p.y - f.y)
            if (d < bestD) {
                bestD = d
                bestMeal = p
            }
        }
        val pull = if (bestMeal != null) 1f - bestD / KoiDefaults.FOOD_RANGE else 0f
        val hunger = if (bestMeal != null) 0.25f + 0.75f * pull else 0f
        var want = if (bestMeal != null) {
            atan2(bestMeal.y - f.y, bestMeal.x - f.x)
        } else {
            heading + f.bias * KoiDefaults.SPREAD + KoiDefaults.MEANDER * 0.6f * sin(time * 0.35f + f.id * 1.7f)
        }

        accX = 0f
        accY = 0f
        separate(f, KoiDefaults.SEPARATION, 0.5f)
        if (accX != 0f || accY != 0f) {
            val cSpeed = cruise(f)
            want = atan2(sin(want) * cSpeed + accY * 0.3f, cos(want) * cSpeed + accX * 0.3f)
        }

        val turn = KoiMath.lerp(0.9f * KoiDefaults.GRIP, 2.6f, hunger) * dt
        f.heading += KoiMath.clamp(KoiMath.angleDiff(f.heading, want), -turn, turn)
        val spd = cruise(f) * KoiMath.lerp(0.85f + 0.25f * sin(time * 0.5f + f.id), 1.8f, hunger)
        f.vx = cos(f.heading) * spd
        f.vy = sin(f.heading) * spd
        f.x += f.vx * dt
        f.y += f.vy * dt
        f.phase += dt * (2f + spd / 25f) * KoiDefaults.TAIL_BEAT

        val n = f.nodes
        val seg = f.span / (KoiSpecies.NODES - 1)
        n[0] = f.x
        n[1] = f.y
        var prev = f.heading + PI.toFloat()
        for (i in 1 until KoiSpecies.NODES) {
            var a = atan2(n[i * 2 + 1] - n[i * 2 - 1], n[i * 2] - n[i * 2 - 2])
            a = prev + KoiMath.clamp(KoiMath.angleDiff(prev, a), -0.22f, 0.22f)
            n[i * 2] = n[i * 2 - 2] + cos(a) * seg
            n[i * 2 + 1] = n[i * 2 - 1] + sin(a) * seg
            prev = a
        }

        if (bestMeal != null && hypot(bestMeal.x - f.x, bestMeal.y - f.y) < f.span * 0.1f + 6f) {
            pellets.remove(bestMeal)
            events += KoiWorldEvent(bestMeal.x, bestMeal.y, 1, 0.7f)
        }
        if (passed(f, f.span * 1.3f)) reenter(f)
    }

    private fun separate(c: KoiEntity, strength: Float, range: Float) {
        if (strength <= 0f) return
        for (o in creatures) {
            if (o === c || abs(o.depth - c.depth) > 0.18f) continue
            val ox = c.x - o.x
            val oy = c.y - o.y
            val d = hypot(ox, oy)
            val r = (c.span + o.span) * range
            if (d < r && d > 1e-3f) {
                val w = (1f - d / r) * strength
                accX += (ox / d) * w
                accY += (oy / d) * w
            }
        }
    }

    private fun populate(scatter: Boolean) {
        val t = targetCount
        while (creatures.size > t) {
            creatures.removeAt(Random.nextInt(creatures.size))
        }
        while (creatures.size < t) {
            val c = spawn()
            if (scatter || Random.nextFloat() < 0.5f) {
                c.x = KoiMath.rand(0f, width)
                c.y = KoiMath.rand(0f, height)
                enter(c)
            }
            insertSorted(c)
        }
    }

    private fun insertSorted(c: KoiEntity) {
        val at = creatures.indexOfFirst { it.roll > c.roll }
        creatures.add(if (at < 0) creatures.size else at, c)
    }

    private fun spawn(): KoiEntity {
        val id = nextId++
        val roll = Random.nextFloat()
        val depth = depthOf(roll)
        val span = base * depth * KoiDefaults.SIZE
        val variety = (id - 1 + floor(KoiMath.hash3(id, 13, 5) * 3f).toInt()) % KoiSpecies.VARIETIES.size
        val c = KoiEntity(
            id = id,
            roll = roll,
            depth = depth,
            span = span,
            x = 0f,
            y = 0f,
            vx = 0f,
            vy = 0f,
            heading = 0f,
            bias = 0f,
            phase = KoiMath.rand(0f, KoiMath.TAU),
            variety = variety,
        )
        reenter(c)
        return c
    }

    private fun reenter(c: KoiEntity) {
        val m = c.span * 0.6f
        val cs = cos(course)
        val sn = sin(course)
        val sideways = height * abs(cs)
        val vertical = width * abs(sn)
        if (Random.nextFloat() * (sideways + vertical) < sideways) {
            c.x = if (cs >= 0f) -m else width + m
            c.y = KoiMath.rand(0f, height)
        } else {
            c.x = KoiMath.rand(0f, width)
            c.y = if (sn <= 0f) height + m else -m
        }
        val spd = cruise(c)
        c.heading = course
        c.vx = cs * spd
        c.vy = sn * spd
        c.bias = KoiMath.rand(-1f, 1f)
        enter(c)
    }

    private fun enter(f: KoiEntity) {
        val seg = f.span / (KoiSpecies.NODES - 1)
        for (k in 0 until KoiSpecies.NODES) {
            f.nodes[k * 2] = f.x - cos(f.heading) * seg * k
            f.nodes[k * 2 + 1] = f.y - sin(f.heading) * seg * k
        }
    }

    private fun passed(c: KoiEntity, margin: Float): Boolean {
        val cs = cos(course)
        val sn = sin(course)
        val out = (cs > 0.05f && c.x > width + margin) ||
            (cs < -0.05f && c.x < -margin) ||
            (sn < -0.05f && c.y < -margin) ||
            (sn > 0.05f && c.y > height + margin)
        val lost = c.x < -3f * margin || c.x > width + 3f * margin || c.y < -3f * margin || c.y > height + 3f * margin
        return out || lost
    }
}

internal class KoiAsciiRenderer {
    companion object {
        private const val ALPHA_LEVELS = 6
        private const val CELL_NONE: Byte = 0
        private const val CELL_SOLID: Byte = 1
        private const val CELL_SOFT: Byte = 2

        private const val SCALE_RAMP = ".:;+=*%#"
        private const val DARK_GLYPHS = "#%@"
        private const val SPOT_GLYPHS = "o*"
        private const val BODY_GLYPHS = "8#@"
        private const val GLOW_RAMP = ".:+*"
        private const val EDGE_HEAVY = ":;"
        private const val EDGE_LIGHT = ".',`"

        private val SPARKLES = arrayOf(
            KoiRgb(255, 255, 255),
            KoiRgb(228, 246, 255),
            KoiRgb(200, 244, 255),
        )
        private val SUBSAMPLES = floatArrayOf(0.25f, 0.3f, 0.75f, 0.3f, 0.25f, 0.72f, 0.75f, 0.72f)
    }

    var cw = 6f
    var ch = 9f
    var cols = 0
    var rows = 0
    var isDark = true

    private var width = 0f
    private var height = 0f
    private var bgRgb = KoiRgb(0, 0, 0)
    private var gridColorArgb = 0

    private var energy = FloatArray(0)
    private var energyTmp = FloatArray(0)
    private var trailArgbs = IntArray(ALPHA_LEVELS)

    private var cellFlag = ByteArray(0)
    private var cellFill = IntArray(0)
    private var cellColor = IntArray(0)
    private var cellGlyph = CharArray(0)

    private val ink = KoiInkState()

    private val gridPaint = Paint().apply { isAntiAlias = false }
    private val trailPaint = Paint().apply { isAntiAlias = false }
    private val tilePaint = Paint().apply { isAntiAlias = false }
    private val glyphPaint = Paint().apply {
        isAntiAlias = true
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
    }
    private val charCache = HashMap<Char, String>(64)

    private fun glyphString(ch: Char): String =
        charCache.getOrPut(ch) { ch.toString() }

    private fun packArgb(r: Float, g: Float, b: Float): Int {
        val ir = r.roundToInt().coerceIn(0, 255)
        val ig = g.roundToInt().coerceIn(0, 255)
        val ib = b.roundToInt().coerceIn(0, 255)
        return (0xFF shl 24) or (ir shl 16) or (ig shl 8) or ib
    }

    private fun packRgb(rgb: KoiRgb): Int =
        (0xFF shl 24) or (rgb.r shl 16) or (rgb.g shl 8) or rgb.b

    private fun fade(r: Float, g: Float, b: Float, f: Float): Int = packArgb(
        r + (bgRgb.r - r) * f,
        g + (bgRgb.g - g) * f,
        b + (bgRgb.b - b) * f,
    )

    fun setTheme(dark: Boolean) {
        isDark = dark
        bgRgb = if (dark) KoiRgb(0, 0, 0) else KoiRgb(251, 250, 247)
        gridColorArgb = if (dark) {
            val a = (0.025f * KoiDefaults.GRID * 255f).roundToInt().coerceIn(0, 255)
            (a shl 24) or 0xFFFFFF
        } else {
            val a = (0.055f * KoiDefaults.GRID * 255f).roundToInt().coerceIn(0, 255)
            (a shl 24) or (30 shl 16) or (34 shl 8) or 60
        }
        val baseTrail = if (dark) KoiSpecies.TRAIL_DARK else KoiSpecies.TRAIL_LIGHT
        val trailAlpha = if (dark) 0.72f else 0.65f
        for (l in 0 until ALPHA_LEVELS) {
            val a = ((trailAlpha * (l + 1)) / ALPHA_LEVELS * 255f).roundToInt().coerceIn(0, 255)
            trailArgbs[l] = (a shl 24) or (baseTrail.r shl 16) or (baseTrail.g shl 8) or baseTrail.b
        }
    }

    fun resize(w: Float, h: Float) {
        val prevCols = cols
        val prevRows = rows
        width = w
        height = h
        val rawCw = (w / 76f / KoiDefaults.DETAIL).roundToInt().coerceIn(4, 18)
        cw = rawCw.toFloat()
        ch = (rawCw * 1.45f).roundToInt().toFloat()
        cols = kotlin.math.ceil(w / cw).toInt().coerceAtLeast(1)
        rows = kotlin.math.ceil(h / ch).toInt().coerceAtLeast(1)
        val n = cols * rows
        if (cols != prevCols || rows != prevRows) {
            energy = FloatArray(n)
            energyTmp = FloatArray(n)
            cellFlag = ByteArray(n)
            cellFill = IntArray(n)
            cellColor = IntArray(n)
            cellGlyph = CharArray(n)
        }
    }

    fun render(canvas: android.graphics.Canvas, density: Float, flock: KoiFlockEngine, dt: Float) {
        if (cols <= 0 || rows <= 0) return

        for (e in flock.events) stamp(e.x, e.y, e.radius, e.amount)
        flock.events.clear()
        diffuse(dt)

        cellFlag.fill(CELL_NONE)

        // Pellets
        val t = flock.time
        for (p in flock.pellets) {
            val age = (t - p.born) / KoiSpecies.PELLET_LIFE
            dot(p.x, p.y, if (age < 0.7f) 'o' else '.', KoiSpecies.FOOD, min(0.9f, max(0f, age - 0.5f) * 1.6f))
        }
        // Koi far to near
        for (k in flock.creatures) {
            drawKoi(k, flock.time)
        }

        // Paint subtle cell grid in physical px space
        gridPaint.color = gridColorArgb
        gridPaint.strokeWidth = 1f
        val wPx = width * density
        val hPx = height * density
        val cwPx = cw * density
        val chPx = ch * density
        for (c in 0..cols) {
            val x = (c * cwPx).roundToInt() + 0.5f
            canvas.drawLine(x, 0f, x, hPx, gridPaint)
        }
        for (r in 0..rows) {
            val y = (r * chPx).roundToInt() + 0.5f
            canvas.drawLine(0f, y, wPx, y, gridPaint)
        }

        drawTrail(canvas, density, flock.time)
        drawCells(canvas, density)
    }

    private fun cellIndex(x: Float, y: Float): Int {
        val c = floor(x / cw).toInt()
        val r = floor(y / ch).toInt()
        if (c < 0 || r < 0 || c >= cols || r >= rows) return -1
        return r * cols + c
    }

    private fun shed(x: Float, y: Float, amount: Float) {
        val i = cellIndex(x, y)
        if (i >= 0) energy[i] = min(1.6f, energy[i] + amount * KoiDefaults.TRAIL)
    }

    private fun stamp(x: Float, y: Float, radius: Int, amount: Float) {
        val c0 = floor(x / cw).toInt()
        val r0 = floor(y / ch).toInt()
        for (r in (r0 - radius)..(r0 + radius)) {
            for (c in (c0 - radius)..(c0 + radius)) {
                if (c < 0 || r < 0 || c >= cols || r >= rows) continue
                val d = hypot((c - c0).toFloat(), (r - r0) * 1.4f)
                if (d > radius + 0.5f) continue
                val i = r * cols + c
                energy[i] = min(1.6f, energy[i] + amount * (1f - d / (radius + 1f)))
            }
        }
    }

    private fun diffuse(dt: Float) {
        val decay = exp((-dt * KoiDefaults.TRAIL_FADE).toDouble()).toFloat()
        val e = energy
        val tmp = energyTmp
        for (r in 0 until rows) {
            val rowOff = r * cols
            for (c in 0 until cols) {
                val i = rowOff + c
                val l = if (c > 0) e[i - 1] else e[i]
                val rt = if (c < cols - 1) e[i + 1] else e[i]
                val u = if (r > 0) e[i - cols] else e[i]
                val d = if (r < rows - 1) e[i + cols] else e[i]
                tmp[i] = (e[i] * 4f + l + rt + u + d) * 0.125f * decay
            }
        }
        energy = tmp
        energyTmp = e
    }

    private fun drawTrail(canvas: android.graphics.Canvas, density: Float, t: Float) {
        val small = max(2f, cw * 0.19f)
        for (level in 0 until ALPHA_LEVELS) {
            trailPaint.color = trailArgbs[level]
            for (i in energy.indices) {
                val e = energy[i]
                if (e < 0.12f || cellFlag[i] == CELL_SOLID) continue
                val col = i % cols
                val row = i / cols
                val twinkle = 0.75f + 0.25f * sin(t * 5f + KoiMath.hash3(col, row, 3) * 40f)
                val idx = KoiMath.clampInt(floor(e * twinkle * 4f * ALPHA_LEVELS).toInt() - 1, 0, ALPHA_LEVELS - 1)
                if (idx != level) continue
                val size = if (e > 0.6f) small + 1f else small
                val rx = (col * cw + cw * 0.5f - size / 2f) * density
                val ry = (row * ch + ch * 0.6f - size / 2f) * density
                val sz = size * density
                canvas.drawRect(rx, ry, rx + sz, ry + sz, trailPaint)
            }
        }
    }

    private fun dot(x: Float, y: Float, glyph: Char, color: KoiRgb, fog: Float) {
        val i = cellIndex(x, y)
        if (i < 0 || cellFlag[i] == CELL_SOLID) return
        cellFlag[i] = CELL_SOFT
        cellColor[i] = fade(color.r.toFloat(), color.g.toFloat(), color.b.toFloat(), fog)
        cellGlyph[i] = glyph
    }

    private fun spot(x: Float, y: Float, glyph: Char, color: KoiRgb, fill: KoiRgb, fog: Float) {
        val i = cellIndex(x, y)
        if (i < 0) return
        cellFlag[i] = CELL_SOLID
        cellFill[i] = fade(fill.r.toFloat(), fill.g.toFloat(), fill.b.toFloat(), fog)
        cellColor[i] = fade(color.r.toFloat(), color.g.toFloat(), color.b.toFloat(), fog)
        cellGlyph[i] = glyph
    }

    private fun drawCells(canvas: android.graphics.Canvas, density: Float) {
        val cwPx = cw * density
        val chPx = ch * density
        val textH = (chPx * 0.74f)
        glyphPaint.textSize = textH
        val fm = glyphPaint.fontMetrics
        val textOffsetY = -(fm.ascent + fm.descent) * 0.5f

        val n = cols * rows
        for (i in 0 until n) {
            val flag = cellFlag[i]
            if (flag == CELL_NONE) continue
            val x = (i % cols) * cwPx
            val y = (i / cols) * chPx
            if (flag == CELL_SOLID) {
                tilePaint.color = cellFill[i]
                canvas.drawRect(x + 1f, y + 1f, x + cwPx, y + chPx, tilePaint)
            }
            glyphPaint.color = cellColor[i]
            canvas.drawText(
                glyphString(cellGlyph[i]),
                x + cwPx * 0.5f,
                y + chPx * 0.5f + textOffsetY + 0.5f,
                glyphPaint,
            )
        }
    }

    private fun drawKoi(f: KoiEntity, time: Float) {
        val L = f.span
        val n = f.nodes
        val spine = f.spine
        val arc = f.arc
        val nodes = KoiSpecies.NODES

        val variety = KoiSpecies.VARIETIES[f.variety % KoiSpecies.VARIETIES.size]
        val seed = f.id * 1.37f
        val white = if (isDark) KoiSpecies.WHITE else KoiRgb(212, 206, 196)
        val silver = if (isDark) KoiSpecies.SILVER else KoiRgb(178, 188, 200)
        val fin = when {
            !isDark -> KoiRgb(194, 184, 170)
            variety == "ogon" || variety == "hariwake" -> KoiSpecies.GOLD_FIN
            variety == "asagi" -> KoiSpecies.BLUE_FIN
            else -> KoiSpecies.FIN
        }

        arc[0] = 0f
        for (i in 0 until nodes) {
            val s = i.toFloat() / (nodes - 1)
            val aIdx = max(0, i - 1)
            val bIdx = min(nodes - 1, i + 1)
            var tx = n[aIdx * 2] - n[bIdx * 2]
            var ty = n[aIdx * 2 + 1] - n[bIdx * 2 + 1]
            val tl = hypot(tx, ty).let { if (it < 1e-5f) 1f else it }
            tx /= tl
            ty /= tl
            val off = L * 0.06f * s.toDouble().pow(1.6).toFloat() * sin(f.phase - s * 4.5f) * min(1.5f, KoiDefaults.TAIL_BEAT)
            spine[i * 2] = n[i * 2] - ty * off
            spine[i * 2 + 1] = n[i * 2 + 1] + tx * off
            if (i > 0) {
                arc[i] = arc[i - 1] + hypot(spine[i * 2] - spine[i * 2 - 2], spine[i * 2 + 1] - spine[i * 2 - 1])
            }
        }
        val total = arc[nodes - 1].let { if (it < 1e-5f) 1f else it }
        val mid = nodes / 2
        val poseX = spine[mid * 2]
        val poseY = spine[mid * 2 + 1]
        val fog = (1f - f.depth) * KoiDefaults.FOG
        val finBeat = 0.8f + 0.2f * sin(f.phase * 0.7f)

        fun sampleKoi(px: Float, py: Float): Boolean {
            var best = Float.POSITIVE_INFINITY
            var s = 0f
            var a = 0f
            var past = 0f
            for (i in 0 until nodes - 1) {
                val ax = spine[i * 2]
                val ay = spine[i * 2 + 1]
                val sx = spine[i * 2 + 2] - ax
                val sy = spine[i * 2 + 3] - ay
                val len2 = (sx * sx + sy * sy).let { if (it < 1e-5f) 1f else it }
                val raw = ((px - ax) * sx + (py - ay) * sy) / len2
                val q = KoiMath.clamp(raw, 0f, 1f)
                val sl = sqrt(len2)
                val cross = sx * (py - ay) - sy * (px - ax)
                if (i == nodes - 2 && raw > 1f) {
                    val across = abs(cross) / sl
                    val aa2 = across * across
                    if (aa2 < best) {
                        best = aa2
                        s = 1f
                        past = ((raw - 1f) * sl) / L
                        a = (across / L) * (if (cross >= 0f) 1f else -1f)
                    }
                    continue
                }
                val dxp = px - ax - sx * q
                val dyp = py - ay - sy * q
                val d2 = dxp * dxp + dyp * dyp
                if (d2 < best) {
                    best = d2
                    s = (arc[i] + q * sl) / total
                    a = (sqrt(d2) / L) * (if (cross >= 0f) 1f else -1f)
                    past = 0f
                }
            }
            val aa = abs(a)
            val w = KoiSpecies.halfWidth(s)
            ink.au = s
            ink.av = a
            if (past > 0f) return false

            val pect = s > 0.17f && s < 0.34f && aa < w + 0.1f * finBeat * sin(((s - 0.17f) / 0.17f) * PI.toFloat())
            val pelvic = s > 0.48f && s < 0.6f && aa < w + 0.05f * sin(((s - 0.48f) / 0.12f) * PI.toFloat())
            if (aa > w) return (pect || pelvic) && ink.set(fin, KoiInkKinds.INK_GLASS, "-=")
            if (s > 0.82f) {
                if (s > 0.93f && aa < ((s - 0.93f) / 0.07f) * 0.06f) return false
                return ink.set(fin, KoiInkKinds.INK_GLASS, if (s > 0.9f) "/\\" else "=")
            }

            val patch = KoiSpecies.blotch(s, a, seed) > 0.25f
            val acrossRatio = aa / w.coerceAtLeast(1e-4f)
            return when (variety) {
                "kohaku" -> if (patch && s < 0.8f) ink.set(KoiSpecies.RED) else ink.set(white)
                "sanke" -> when {
                    KoiMath.hash3((s * 30f).roundToInt(), (a * 60f).roundToInt(), f.id) > 0.9f && s > 0.15f ->
                        ink.set(KoiSpecies.BLACK, KoiInkKinds.INK_DARK)
                    patch && s < 0.8f -> ink.set(KoiSpecies.RED)
                    else -> ink.set(white)
                }
                "showa" -> when {
                    KoiSpecies.blotch(s, a, seed + 4f) > 0.55f -> ink.set(white)
                    patch -> ink.set(KoiSpecies.RED)
                    else -> ink.set(KoiSpecies.BLACK, KoiInkKinds.INK_DARK, "%#")
                }
                "ogon" -> ink.set(KoiSpecies.GOLD, KoiInkKinds.INK_SHIMMER)
                "asagi" -> if (acrossRatio > 0.65f || s < 0.12f) {
                    ink.set(KoiSpecies.SCARLET)
                } else {
                    ink.set(KoiSpecies.SLATE_BLUE, KoiInkKinds.INK_SHIMMER)
                }
                "hariwake" -> if (patch && s < 0.82f) {
                    ink.set(KoiSpecies.YELLOW, KoiInkKinds.INK_SHIMMER)
                } else {
                    ink.set(white)
                }
                "tancho" -> if (s > 0.05f && s < 0.2f && acrossRatio < 0.62f) {
                    ink.set(KoiSpecies.RED)
                } else {
                    ink.set(white)
                }
                "kujaku" -> when {
                    KoiMath.hash3((s * 28f).roundToInt(), (a * 54f).roundToInt(), f.id + 11) > 0.84f && s > 0.2f ->
                        ink.set(KoiSpecies.COPPER, KoiInkKinds.INK_DARK)
                    patch && s < 0.82f -> ink.set(KoiSpecies.SCARLET, KoiInkKinds.INK_SHIMMER)
                    else -> ink.set(silver, KoiInkKinds.INK_SHIMMER)
                }
                "platinum" -> ink.set(silver, KoiInkKinds.INK_SHIMMER)
                else -> ink.setFloats(
                    KoiSpecies.ORANGE.r * (1f - 0.15f * acrossRatio),
                    KoiSpecies.ORANGE.g * (1f - 0.15f * acrossRatio),
                    KoiSpecies.ORANGE.b.toFloat(),
                    KoiInkKinds.INK_SHIMMER,
                )
            }
        }

        // Exact AsciiRenderer.shape loop with 5-point subsampling
        val reach = 0.72f * L
        val c0 = max(0, floor((poseX - reach) / cw).toInt())
        val c1 = min(cols - 1, floor((poseX + reach) / cw).toInt())
        val r0 = max(0, floor((poseY - reach) / ch).toInt())
        val r1 = min(rows - 1, floor((poseY + reach) / ch).toInt())

        for (r in r0..r1) {
            for (c in c0..c1) {
                val wx = c * cw
                val wy = r * ch
                ink.glyphs = null
                val center = sampleKoi(wx + cw * 0.5f, wy + ch * 0.5f)
                var hits = if (center) 1 else 0
                var ir = ink.r
                var ig = ink.g
                var ib = ink.b
                var kind = ink.kind
                var glyphs = ink.glyphs
                var au = ink.au
                var av = ink.av

                var kIdx = 0
                while (kIdx < SUBSAMPLES.size) {
                    ink.glyphs = null
                    if (sampleKoi(wx + SUBSAMPLES[kIdx] * cw, wy + SUBSAMPLES[kIdx + 1] * ch)) {
                        if (hits == 0) {
                            ir = ink.r
                            ig = ink.g
                            ib = ink.b
                            kind = ink.kind
                            glyphs = ink.glyphs
                            au = ink.au
                            av = ink.av
                        }
                        hits++
                    }
                    kIdx += 2
                }
                if (hits == 0) continue
                val coverage = hits / 5f
                val i = r * cols + c
                val solid = center && coverage >= 0.6f
                if (!solid && cellFlag[i] == CELL_SOLID) continue

                var bright = 1f + (KoiMath.hash3(c, r, floor(time * 6f).toInt()) - 0.5f) * 0.06f
                if (solid && kind == KoiInkKinds.INK_SHIMMER) {
                    bright *= 1f - 0.4f * KoiDefaults.SHIMMER +
                        KoiDefaults.SHIMMER * sin(time * 2.2f + au * 9f + av * 6f + f.heading * 2f)
                }
                ir *= bright
                ig *= bright
                ib *= bright

                val keyUnsigned = (KoiMath.hash3((au * L / (cw * 0.9f)).roundToInt(), (av * L / (cw * 0.9f)).roundToInt(), f.id) * 4294967295.0).toLong()
                val key = (keyUnsigned and 0xFFFF_FFFFL).toInt()
                val keyU = keyUnsigned

                if (!solid) {
                    val set = if (coverage >= 0.5f) EDGE_HEAVY else EDGE_LIGHT
                    cellFlag[i] = CELL_SOFT
                    cellColor[i] = fade(ir, ig, ib, min(1f, fog + 0.55f - 0.45f * coverage))
                    cellGlyph[i] = set[((keyU ushr 8) % set.length.toLong()).toInt()]
                    continue
                }

                if (kind == KoiInkKinds.INK_GLOW) {
                    if (cellFlag[i] == CELL_SOLID) continue
                    val lum = (0.3f * ir + 0.59f * ig + 0.11f * ib) / 255f
                    val set = glyphs ?: GLOW_RAMP
                    cellFlag[i] = CELL_SOFT
                    cellColor[i] = fade(ir, ig, ib, fog)
                    cellGlyph[i] = if (glyphs != null) {
                        set[((keyU ushr 8) % set.length.toLong()).toInt()]
                    } else {
                        set[KoiMath.clampInt(floor(lum * set.length).toInt(), 0, set.length - 1)]
                    }
                    continue
                }

                cellFlag[i] = CELL_SOLID
                val roll = KoiMath.hash3(key, floor(time * 2.4f + (keyU % 997L) / 97f).toInt(), 7)
                if (kind == KoiInkKinds.INK_GLASS) {
                    cellFill[i] = fade(ir, ig, ib, min(1f, 0.62f + fog * 0.38f))
                    val set = glyphs ?: SCALE_RAMP
                    cellColor[i] = if (roll < KoiDefaults.SPARKLE) {
                        packRgb(SPARKLES[(keyU % SPARKLES.size.toLong()).toInt()])
                    } else {
                        fade(ir, ig, ib, fog)
                    }
                    cellGlyph[i] = set[((keyU ushr 8) % set.length.toLong()).toInt()]
                    continue
                }

                val fill = fade(ir, ig, ib, fog)
                cellFill[i] = fill
                val fr = ((fill ushr 16) and 0xFF).toFloat()
                val fg = ((fill ushr 8) and 0xFF).toFloat()
                val fb = (fill and 0xFF).toFloat()

                val set: String
                val gr: Float
                val gg: Float
                val gb: Float
                when (kind) {
                    KoiInkKinds.INK_BODY -> {
                        set = glyphs ?: BODY_GLYPHS
                        gr = fr * 1.6f + 44f
                        gg = fg * 1.6f + 40f
                        gb = fb * 1.6f + 36f
                    }
                    KoiInkKinds.INK_DARK -> {
                        set = glyphs ?: DARK_GLYPHS
                        gr = fr * 1.7f + 34f
                        gg = fg * 1.7f + 30f
                        gb = fb * 1.7f + 30f
                    }
                    KoiInkKinds.INK_SPOT -> {
                        set = glyphs ?: SPOT_GLYPHS
                        gr = fr * 0.4f
                        gg = fg * 0.4f
                        gb = fb * 0.4f
                    }
                    else -> {
                        set = glyphs ?: SCALE_RAMP
                        gr = fr * 0.42f
                        gg = fg * 0.42f
                        gb = fb * 0.42f
                    }
                }

                val glyph: Char = if (glyphs != null || (kind != KoiInkKinds.INK_SCALE && kind != KoiInkKinds.INK_SHIMMER)) {
                    set[((keyU ushr 8) % set.length.toLong()).toInt()]
                } else {
                    val lum = (0.3f * fr + 0.59f * fg + 0.11f * fb) / 255f
                    val jitter = (((keyU ushr 4) % 3L) - 1L).toInt()
                    val gIdx = KoiMath.clampInt(floor((1f - lum) * (set.length - 0.01f)).toInt() + jitter, 0, set.length - 1)
                    set[gIdx]
                }
                cellGlyph[i] = glyph
                val glints = when (kind) {
                    KoiInkKinds.INK_SHIMMER -> KoiDefaults.SPARKLE
                    KoiInkKinds.INK_SCALE -> KoiDefaults.SPARKLE / 3f
                    else -> 0f
                }
                cellColor[i] = if (roll < glints) {
                    packRgb(SPARKLES[(keyU % SPARKLES.size.toLong()).toInt()])
                } else {
                    packArgb(gr, gg, gb)
                }
            }
        }

        // Sharp eyes near s = 0.09
        val eyeAcross = KoiSpecies.halfWidth(0.09f) * 0.55f * L
        if (2f * eyeAcross >= cw) {
            val along = 0.09f * total
            var i = 0
            while (i < nodes - 2 && arc[i + 1] < along) i++
            val sl = (arc[i + 1] - arc[i]).let { if (it < 1e-5f) 1f else it }
            val q = (along - arc[i]) / sl
            val dx = (spine[i * 2 + 2] - spine[i * 2]) / sl
            val dy = (spine[i * 2 + 3] - spine[i * 2 + 1]) / sl
            val hx = spine[i * 2] + dx * q * sl
            val hy = spine[i * 2 + 1] + dy * q * sl
            spot(hx - dy * eyeAcross, hy + dx * eyeAcross, '\u25CF', KoiSpecies.GLINT, KoiSpecies.EYE, fog)
            spot(hx + dy * eyeAcross, hy - dx * eyeAcross, '\u25CF', KoiSpecies.GLINT, KoiSpecies.EYE, fog)
        }

        // Shed swimming trail behind tail
        shed(spine[(nodes - 2) * 2], spine[(nodes - 2) * 2 + 1], 0.02f * f.depth)
    }
}

/**
 * Full-bleed ASCII Koi pond Canvas implementing desktop's KoiEngine + AsciiRenderer + Flock 1:1.
 * Tap anywhere on the empty background to sprinkle food pellets (at which koi swim) and dismiss focus.
 */
@Composable
fun KoiPondCanvas(
    isDark: Boolean,
    calm: Boolean,
    onTapBackground: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current.density
    val flock = remember { KoiFlockEngine() }
    val renderer = remember { KoiAsciiRenderer().apply { setTheme(isDark) } }

    LaunchedEffect(isDark) {
        renderer.setTheme(isDark)
    }

    var tickCount by remember { mutableLongStateOf(0L) }
    var lastDt by remember { mutableLongStateOf(16_000_000L) }

    LaunchedEffect(calm) {
        if (calm) {
            if (flock.width > 0f && flock.height > 0f) {
                flock.step(0.016f)
                tickCount++
            }
            return@LaunchedEffect
        }
        val step = 1f / 60f
        var acc = 0f
        var lastNs = 0L
        while (true) {
            withFrameNanos { ns ->
                if (lastNs != 0L) {
                    val dt = ((ns - lastNs) / 1_000_000_000f).coerceIn(0.001f, 0.1f)
                    if (flock.width > 0f && flock.height > 0f) {
                        acc += dt
                        var steps = 0
                        while (acc >= step && steps < 4) {
                            flock.step(step)
                            acc -= step
                            steps++
                        }
                        if (steps == 4) acc = 0f
                        lastDt = (dt * 1_000_000_000f).toLong()
                        tickCount++
                    }
                }
                lastNs = ns
            }
        }
    }

    Canvas(
        modifier = modifier
            .fillMaxSize()
            .pointerInput(calm, density) {
                detectTapGestures { offset ->
                    onTapBackground()
                    if (!calm) {
                        flock.tap(offset.x / density, offset.y / density)
                    }
                }
            },
    ) {
        val wDp = size.width / density
        val hDp = size.height / density
        if (wDp < 1f || hDp < 1f) return@Canvas
        if (abs(flock.width - wDp) > 0.5f || abs(flock.height - hDp) > 0.5f) {
            flock.resize(wDp, hDp)
            renderer.resize(wDp, hDp)
            if (flock.creatures.isNotEmpty() && tickCount == 0L) {
                flock.step(0.016f)
            }
        }
        @Suppress("UNUSED_EXPRESSION")
        tickCount
        val dt = (lastDt / 1_000_000_000f).coerceIn(0.001f, 0.05f)
        renderer.render(drawContext.canvas.nativeCanvas, density, flock, if (calm) 0f else dt)
    }
}
