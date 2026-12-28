package app.sunless.mobile.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure-Kotlin OKLCH + CIELAB L* perceptual tonal solver (inspired by Orion Store's PaletteMaker.kt).
 * - 22-step binary search for target luminance
 * - 14-step chroma sRGB gamut clip so generated Material 3 roles never clip into muddy neon
 * - 24-entry LRU cache for instant interactive slider scrubbing in PaletteStudio
 */
object PaletteMaker {

    private data class CacheKey(val primaryArgb: Long, val tertiaryArgb: Long, val curve: String, val dark: Boolean)

    private val lru = object : LinkedHashMap<CacheKey, ColorScheme>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<CacheKey, ColorScheme>?) = size > 24
    }

    fun scheme(
        primarySeed: Color,
        tertiarySeed: Color,
        curve: String = "balanced",
        dark: Boolean = true,
    ): ColorScheme {
        val key = CacheKey(primarySeed.value.toLong(), tertiarySeed.value.toLong(), curve, dark)
        synchronized(lru) { lru[key] }?.let { return it }

        val (pC, sC, tC, nC) = when (curve) {
            "soft" -> floatArrayOf(0.09f, 0.045f, 0.075f, 0.012f)
            "vivid" -> floatArrayOf(0.18f, 0.085f, 0.16f, 0.022f)
            else -> floatArrayOf(0.145f, 0.060f, 0.125f, 0.016f)
        }
        val (_, _, hP) = toOklch(primarySeed)
        val (_, _, hT) = toOklch(tertiarySeed)
        val hS = (hP + 18f) % 360f

        fun tone(hue: Float, chroma: Float, lStar: Int): Color = oklchTone(hue, chroma, lStar.toFloat())
        val errHue = 24f

        val cs = if (!dark) {
            lightColorScheme(
                primary = tone(hP, pC, 42),
                onPrimary = Color(0xFFFFFFFF),
                primaryContainer = tone(hP, pC * 0.92f, 90),
                onPrimaryContainer = tone(hP, pC * 0.85f, 18),
                inversePrimary = tone(hP, pC * 0.9f, 80),
                secondary = tone(hS, sC, 42),
                onSecondary = Color(0xFFFFFFFF),
                secondaryContainer = tone(hS, sC * 0.95f, 90),
                onSecondaryContainer = tone(hS, sC * 0.9f, 18),
                tertiary = tone(hT, tC, 40),
                onTertiary = Color(0xFFFFFFFF),
                tertiaryContainer = tone(hT, tC * 0.95f, 90),
                onTertiaryContainer = tone(hT, tC * 0.9f, 18),
                background = tone(hP, nC * 0.6f, 98),
                onBackground = tone(hP, nC, 12),
                surface = tone(hP, nC * 0.6f, 98),
                onSurface = tone(hP, nC, 12),
                surfaceVariant = tone(hP, nC * 1.4f, 90),
                onSurfaceVariant = tone(hP, nC * 1.3f, 32),
                surfaceTint = tone(hP, pC, 42),
                inverseSurface = tone(hP, nC, 18),
                inverseOnSurface = tone(hP, nC * 0.7f, 94),
                error = tone(errHue, 0.17f, 44),
                onError = Color(0xFFFFFFFF),
                errorContainer = tone(errHue, 0.12f, 90),
                onErrorContainer = tone(errHue, 0.17f, 18),
                outline = tone(hP, nC * 1.3f, 48),
                outlineVariant = tone(hP, nC * 1.2f, 80),
                scrim = Color(0xFF000000),
                surfaceBright = tone(hP, nC * 0.6f, 98),
                surfaceDim = tone(hP, nC * 0.8f, 87),
                surfaceContainerLowest = Color(0xFFFFFFFF),
                surfaceContainerLow = tone(hP, nC * 0.8f, 96),
                surfaceContainer = tone(hP, nC * 0.9f, 94),
                surfaceContainerHigh = tone(hP, nC * 1.0f, 92),
                surfaceContainerHighest = tone(hP, nC * 1.1f, 90),
                primaryFixed = tone(hP, pC * 0.92f, 90),
                primaryFixedDim = tone(hP, pC * 0.9f, 80),
                onPrimaryFixed = tone(hP, pC * 0.85f, 12),
                onPrimaryFixedVariant = tone(hP, pC * 0.9f, 30),
                secondaryFixed = tone(hS, sC * 0.95f, 90),
                secondaryFixedDim = tone(hS, sC * 0.9f, 80),
                onSecondaryFixed = tone(hS, sC * 0.9f, 14),
                onSecondaryFixedVariant = tone(hS, sC * 0.9f, 32),
                tertiaryFixed = tone(hT, tC * 0.95f, 90),
                tertiaryFixedDim = tone(hT, tC * 0.9f, 80),
                onTertiaryFixed = tone(hT, tC * 0.9f, 12),
                onTertiaryFixedVariant = tone(hT, tC * 0.9f, 28),
            )
        } else {
            darkColorScheme(
                primary = tone(hP, pC * 0.88f, 80),
                onPrimary = tone(hP, pC * 0.9f, 20),
                primaryContainer = tone(hP, pC * 0.95f, 30),
                onPrimaryContainer = tone(hP, pC * 0.85f, 90),
                inversePrimary = tone(hP, pC, 42),
                secondary = tone(hS, sC * 0.9f, 80),
                onSecondary = tone(hS, sC * 0.9f, 20),
                secondaryContainer = tone(hS, sC * 0.95f, 28),
                onSecondaryContainer = tone(hS, sC * 0.9f, 88),
                tertiary = tone(hT, tC * 0.88f, 84),
                onTertiary = tone(hT, tC * 0.9f, 22),
                tertiaryContainer = tone(hT, tC * 0.95f, 32),
                onTertiaryContainer = tone(hT, tC * 0.85f, 90),
                background = tone(hP, nC, 6),
                onBackground = tone(hP, nC * 0.9f, 90),
                surface = tone(hP, nC, 6),
                onSurface = tone(hP, nC * 0.9f, 90),
                surfaceVariant = tone(hP, nC * 1.4f, 18),
                onSurfaceVariant = tone(hP, nC * 1.2f, 74),
                surfaceTint = tone(hP, pC * 0.88f, 80),
                inverseSurface = tone(hP, nC * 0.7f, 94),
                inverseOnSurface = tone(hP, nC, 18),
                error = tone(errHue, 0.14f, 74),
                onError = tone(errHue, 0.16f, 18),
                errorContainer = tone(errHue, 0.16f, 28),
                onErrorContainer = tone(errHue, 0.12f, 90),
                outline = tone(hP, nC * 1.2f, 48),
                outlineVariant = tone(hP, nC * 1.3f, 28),
                scrim = Color(0xFF000000),
                surfaceBright = tone(hP, nC * 1.3f, 22),
                surfaceDim = tone(hP, nC, 5),
                surfaceContainerLowest = tone(hP, nC, 4),
                surfaceContainerLow = tone(hP, nC * 1.1f, 9),
                surfaceContainer = tone(hP, nC * 1.15f, 12),
                surfaceContainerHigh = tone(hP, nC * 1.2f, 15),
                surfaceContainerHighest = tone(hP, nC * 1.25f, 19),
                primaryFixed = tone(hP, pC * 0.92f, 90),
                primaryFixedDim = tone(hP, pC * 0.9f, 80),
                onPrimaryFixed = tone(hP, pC * 0.85f, 12),
                onPrimaryFixedVariant = tone(hP, pC * 0.9f, 30),
                secondaryFixed = tone(hS, sC * 0.95f, 90),
                secondaryFixedDim = tone(hS, sC * 0.9f, 80),
                onSecondaryFixed = tone(hS, sC * 0.9f, 14),
                onSecondaryFixedVariant = tone(hS, sC * 0.9f, 32),
                tertiaryFixed = tone(hT, tC * 0.95f, 90),
                tertiaryFixedDim = tone(hT, tC * 0.9f, 80),
                onTertiaryFixed = tone(hT, tC * 0.9f, 12),
                onTertiaryFixedVariant = tone(hT, tC * 0.9f, 28),
            )
        }
        synchronized(lru) { lru[key] = cs }
        return cs
    }

    /**
     * Exact Singularity Desktop ("ink on ground") monochrome token palette.
     * Matches src/styles.css: #080807 ground, #0E0E0D sheet, #161614 well, #F2F0EA ink (dark)
     * and #EFEEE9 ground, #FBFAF7 sheet, #F3F2EE well, #0E0E0D ink (light).
     */
    fun singularityScheme(mode: String = "dark"): ColorScheme = hysailsScheme(mode)

    fun hysailsScheme(mode: String = "dark"): ColorScheme {
        val darkBase = darkColorScheme(
            primary = Color(0xFFF2F0EA),
            onPrimary = Color(0xFF080807),
            primaryContainer = Color(0xFF161614),
            onPrimaryContainer = Color(0xFFF2F0EA),
            inversePrimary = Color(0xFF0E0E0D),
            secondary = Color(0xFFDCAB22),
            onSecondary = Color(0xFF080807),
            secondaryContainer = Color(0xFF1F1D16),
            onSecondaryContainer = Color(0xFFDCAB22),
            tertiary = Color(0xFFF2F0EA),
            onTertiary = Color(0xFF080807),
            tertiaryContainer = Color(0xFF161614),
            onTertiaryContainer = Color(0xFFF2F0EA),
            background = Color(0xFF080807),
            onBackground = Color(0xFFF2F0EA),
            surface = Color(0xFF0E0E0D),
            onSurface = Color(0xFFF2F0EA),
            surfaceVariant = Color(0xFF161614),
            onSurfaceVariant = Color(0x9EF2F0EA),
            surfaceTint = Color(0xFFF2F0EA),
            inverseSurface = Color(0xFFF2F0EA),
            inverseOnSurface = Color(0xFF080807),
            error = Color(0xFFF2542D),
            onError = Color(0xFF080807),
            errorContainer = Color(0xFF2B130D),
            onErrorContainer = Color(0xFFF2542D),
            outline = Color(0x26F2F0EA),
            outlineVariant = Color(0x17F2F0EA),
            scrim = Color(0xFF000000),
            surfaceBright = Color(0xFF1F1F1D),
            surfaceDim = Color(0xFF080807),
            surfaceContainerLowest = Color(0xFF080807),
            surfaceContainerLow = Color(0xFF0E0E0D),
            surfaceContainer = Color(0xFF161614),
            surfaceContainerHigh = Color(0xFF1B1B19),
            surfaceContainerHighest = Color(0xFF222220),
            primaryFixed = Color(0xFFF2F0EA),
            primaryFixedDim = Color(0xFFC8C6C0),
            onPrimaryFixed = Color(0xFF080807),
            onPrimaryFixedVariant = Color(0xFF1F1F1D),
            secondaryFixed = Color(0xFFDCAB22),
            secondaryFixedDim = Color(0xFFB38B1B),
            onSecondaryFixed = Color(0xFF080807),
            onSecondaryFixedVariant = Color(0xFF241D07),
            tertiaryFixed = Color(0xFFF2F0EA),
            tertiaryFixedDim = Color(0xFFC8C6C0),
            onTertiaryFixed = Color(0xFF080807),
            onTertiaryFixedVariant = Color(0xFF1F1F1D),
        )
        return when (mode) {
            "light" -> lightColorScheme(
                primary = Color(0xFF0E0E0D),
                onPrimary = Color(0xFFEFEEE9),
                primaryContainer = Color(0xFFE7E5DE),
                onPrimaryContainer = Color(0xFF0E0E0D),
                inversePrimary = Color(0xFFF2F0EA),
                secondary = Color(0xFFB98A0A),
                onSecondary = Color(0xFFFBFAF7),
                secondaryContainer = Color(0xFFF3EBD3),
                onSecondaryContainer = Color(0xFF5C4403),
                tertiary = Color(0xFF0E0E0D),
                onTertiary = Color(0xFFEFEEE9),
                tertiaryContainer = Color(0xFFF3F2EE),
                onTertiaryContainer = Color(0xFF0E0E0D),
                background = Color(0xFFEFEEE9),
                onBackground = Color(0xFF0E0E0D),
                surface = Color(0xFFFBFAF7),
                onSurface = Color(0xFF0E0E0D),
                surfaceVariant = Color(0xFFF3F2EE),
                onSurfaceVariant = Color(0x990E0E0D),
                surfaceTint = Color(0xFF0E0E0D),
                inverseSurface = Color(0xFF0E0E0D),
                inverseOnSurface = Color(0xFFEFEEE9),
                error = Color(0xFFE23D17),
                onError = Color(0xFFFBFAF7),
                errorContainer = Color(0xFFFBE2DC),
                onErrorContainer = Color(0xFF8C2109),
                outline = Color(0x260E0E0D),
                outlineVariant = Color(0x140E0E0D),
                scrim = Color(0xFF000000),
                surfaceBright = Color(0xFFFBFAF7),
                surfaceDim = Color(0xFFE6E4DD),
                surfaceContainerLowest = Color(0xFFFBFAF7),
                surfaceContainerLow = Color(0xFFF6F5F0),
                surfaceContainer = Color(0xFFF3F2EE),
                surfaceContainerHigh = Color(0xFFECEAE4),
                surfaceContainerHighest = Color(0xFFE5E3DC),
                primaryFixed = Color(0xFF0E0E0D),
                primaryFixedDim = Color(0xFF2B2B28),
                onPrimaryFixed = Color(0xFFEFEEE9),
                onPrimaryFixedVariant = Color(0xFFDAD8D1),
                secondaryFixed = Color(0xFFB98A0A),
                secondaryFixedDim = Color(0xFF8C6807),
                onSecondaryFixed = Color(0xFFFBFAF7),
                onSecondaryFixedVariant = Color(0xFFEBDDB6),
                tertiaryFixed = Color(0xFF0E0E0D),
                tertiaryFixedDim = Color(0xFF2B2B28),
                onTertiaryFixed = Color(0xFFEFEEE9),
                onTertiaryFixedVariant = Color(0xFFDAD8D1),
            )
            "dusk" -> darkBase.dusk()
            "oled" -> darkBase.oled()
            else -> darkBase
        }
    }

    /** Dusk variant: softly lifts dark surfaces toward onSurface (5%-10%) for lower nighttime contrast fatigue. */
    fun ColorScheme.dusk(): ColorScheme {
        val fg = onSurface
        return copy(
            background = lerp(background, fg, 0.065f),
            surface = lerp(surface, fg, 0.065f),
            surfaceDim = lerp(surfaceDim, fg, 0.06f),
            surfaceContainerLowest = lerp(surfaceContainerLowest, fg, 0.055f),
            surfaceContainerLow = lerp(surfaceContainerLow, fg, 0.075f),
            surfaceContainer = lerp(surfaceContainer, fg, 0.085f),
            surfaceContainerHigh = lerp(surfaceContainerHigh, fg, 0.095f),
            surfaceContainerHighest = lerp(surfaceContainerHighest, fg, 0.105f),
        )
    }

    /** OLED variant: forces pitch-black canvas & containerLowest while floating controls stand out via 1dp outline. */
    fun ColorScheme.oled(): ColorScheme = copy(
        background = Color.Black,
        surface = Color.Black,
        surfaceDim = Color.Black,
        surfaceContainerLowest = Color.Black,
        surfaceContainerLow = Color(0xFF0A0A0D),
        surfaceContainer = Color(0xFF101014),
        surfaceContainerHigh = Color(0xFF15151B),
        surfaceContainerHighest = Color(0xFF1C1C24),
    )

    fun oklchTone(hueDeg: Float, targetChroma: Float, targetLStar: Float): Color {
        val hRad = hueDeg * (PI / 180.0)
        var lo = 0.0
        var hi = 1.0
        var best = Color.Black
        // 22-step binary search to match CIELAB L*
        repeat(22) {
            val mid = (lo + hi) * 0.5
            val candidate = clipGamut(mid, targetChroma.toDouble(), hRad)
            val lStar = cielabL(candidate)
            best = candidate
            if (lStar < targetLStar) lo = mid else hi = mid
        }
        return best
    }

    private fun clipGamut(l: Double, c: Double, hRad: Double): Color {
        if (inSrgb(oklabToLinearSrgb(l, c * cos(hRad), c * sin(hRad)))) {
            return linearToComposeColor(oklabToLinearSrgb(l, c * cos(hRad), c * sin(hRad)))
        }
        var lo = 0.0
        var hi = c
        // 14-step chroma clip inside sRGB cube
        repeat(14) {
            val mid = (lo + hi) * 0.5
            val rgb = oklabToLinearSrgb(l, mid * cos(hRad), mid * sin(hRad))
            if (inSrgb(rgb)) lo = mid else hi = mid
        }
        return linearToComposeColor(oklabToLinearSrgb(l, lo * cos(hRad), lo * sin(hRad)))
    }

    private fun toOklch(color: Color): FloatArray {
        val lr = srgbToLinear(color.red.toDouble())
        val lg = srgbToLinear(color.green.toDouble())
        val lb = srgbToLinear(color.blue.toDouble())
        val l = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
        val m = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
        val s = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
        val okL = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
        val a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
        val b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
        val c = sqrt(a * a + b * b)
        val h = ((atan2(b, a) * 180.0 / PI) + 360.0) % 360.0
        return floatArrayOf(okL.toFloat(), c.toFloat(), h.toFloat())
    }

    private fun oklabToLinearSrgb(l: Double, a: Double, b: Double): DoubleArray {
        val l_ = l + 0.3963377774 * a + 0.2158037573 * b
        val m_ = l - 0.1055613458 * a - 0.0638541728 * b
        val s_ = l - 0.0894841775 * a - 1.2914855480 * b
        val l3 = l_ * l_ * l_
        val m3 = m_ * m_ * m_
        val s3 = s_ * s_ * s_
        return doubleArrayOf(
            +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
            -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
            -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3,
        )
    }

    private fun inSrgb(rgb: DoubleArray): Boolean =
        rgb[0] >= -1e-5 && rgb[0] <= 1.00001 &&
            rgb[1] >= -1e-5 && rgb[1] <= 1.00001 &&
            rgb[2] >= -1e-5 && rgb[2] <= 1.00001

    private fun linearToComposeColor(rgb: DoubleArray): Color = Color(
        red = linearToSrgb(rgb[0].coerceIn(0.0, 1.0)).toFloat(),
        green = linearToSrgb(rgb[1].coerceIn(0.0, 1.0)).toFloat(),
        blue = linearToSrgb(rgb[2].coerceIn(0.0, 1.0)).toFloat(),
    )

    private fun cielabL(c: Color): Double {
        val r = srgbToLinear(c.red.toDouble())
        val g = srgbToLinear(c.green.toDouble())
        val b = srgbToLinear(c.blue.toDouble())
        val y = 0.2126 * r + 0.7152 * g + 0.0722 * b
        return 116.0 * cbrt(y) - 16.0
    }

    private fun srgbToLinear(v: Double): Double =
        if (v <= 0.04045) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)

    private fun linearToSrgb(v: Double): Double =
        if (v <= 0.0031308) v * 12.92 else 1.055 * v.pow(1.0 / 2.4) - 0.055
}
