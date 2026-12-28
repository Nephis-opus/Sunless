package app.sunless.mobile

import androidx.compose.ui.graphics.Color
import app.sunless.mobile.data.Settings
import app.sunless.mobile.ui.components.AsciiGlyphs
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.Haptics
import app.sunless.mobile.ui.theme.PaletteMaker
import app.sunless.mobile.ui.theme.Palettes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HapticsAndPaletteTest {

    @Test
    fun fourteenPalettesResolveAcrossAllFourModes() {
        assertEquals(14, Palettes.all.size)
        val modes = listOf("light", "dark", "dusk", "oled")
        for (spec in Palettes.all) {
            for (mode in modes) {
                val cs = spec.resolve(mode)
                assertTrue("${spec.id}/$mode red NaN", !cs.primary.red.isNaN())
                assertTrue("${spec.id}/$mode bg NaN", !cs.background.red.isNaN())
                if (mode == "oled") {
                    assertEquals("${spec.id} oled black bg", Color.Black, cs.background)
                    assertEquals("${spec.id} oled black lowest", Color.Black, cs.surfaceContainerLowest)
                }
            }
            val darkCs = spec.resolve("dark")
            val duskCs = spec.resolve("dusk")
            assertTrue("${spec.id} dusk lifts dark surface", duskCs.background.red >= darkCs.background.red)
        }
    }

    @Test
    fun paletteMakerSolvesLightAndDarkContrastAndUsesLru() {
        val seedA = Color(0xFF3186FF)
        val seedB = Color(0xFFA3E635)
        val dark = PaletteMaker.scheme(seedA, seedB, curve = "vivid", dark = true)
        val light = PaletteMaker.scheme(seedA, seedB, curve = "soft", dark = false)
        assertTrue(dark.background.red < 0.2f)
        assertTrue(light.background.red > 0.85f)
        assertEquals(Color(0xFFFFFFFF), light.onPrimary)
        // LRU hit sanity check
        val darkAgain = PaletteMaker.scheme(seedA, seedB, curve = "vivid", dark = true)
        assertEquals(dark, darkAgain)
    }

    @Test
    fun hapticWaveformsMatchTimingsAndScaleDownInCalmMode() {
        for (pattern in H.entries) {
            val normal = Haptics.patternFor(pattern, reduced = false)
            val calm = Haptics.patternFor(pattern, reduced = true)
            assertEquals("${pattern.name} timings/amplitudes length", normal.timings.size, normal.amplitudes.size)
            assertTrue("${pattern.name} non-empty", normal.timings.isNotEmpty())
            assertTrue("${pattern.name} amplitudes valid", normal.amplitudes.all { it in 0..255 })
            assertTrue("${pattern.name} has vibration pulse", normal.amplitudes.any { it > 0 })
            assertTrue(
                "${pattern.name} calm max amplitude <= normal",
                calm.amplitudes.max() <= normal.amplitudes.max(),
            )
        }
    }

    @Test
    fun hysailsMonochromeSchemeMatchesDesktopTokens() {
        assertEquals("singularity", Settings().paletteId)

        val dark = PaletteMaker.hysailsScheme("dark")
        assertEquals(Color(0xFF080807), dark.background)
        assertEquals(Color(0xFFF2F0EA), dark.onBackground)
        assertEquals(Color(0xFFF2F0EA), dark.primary)
        assertEquals(Color(0xFF080807), dark.onPrimary)
        assertEquals(Color(0xFF0E0E0D), dark.surfaceContainerLow)
        assertEquals(Color(0xFFF2542D), dark.error)

        val light = PaletteMaker.hysailsScheme("light")
        assertEquals(Color(0xFFEFEEE9), light.background)
        assertEquals(Color(0xFF0E0E0D), light.onBackground)
        assertEquals(Color(0xFF0E0E0D), light.primary)
        assertEquals(Color(0xFFEFEEE9), light.onPrimary)

        val oled = PaletteMaker.hysailsScheme("oled")
        assertEquals(Color.Black, oled.background)
        assertEquals(Color.Black, oled.surfaceContainerLowest)

        val dusk = PaletteMaker.hysailsScheme("dusk")
        assertTrue(dusk.background.red > dark.background.red)
    }

    @Test
    fun asciiGlyphsBuildDesktopHysailsWordMatrix() {
        val m = AsciiGlyphs.dots("HYSAILS")
        assertEquals(41, m.width)
        assertEquals(7, m.height)
        assertTrue(m.dots.isNotEmpty())
        assertTrue(m.dots.all { (x, y) -> x in 0 until m.width && y in 0 until m.height })
    }
}
