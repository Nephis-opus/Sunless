package app.sunless.mobile.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import app.sunless.mobile.ui.theme.PaletteMaker.dusk
import app.sunless.mobile.ui.theme.PaletteMaker.oled

data class PaletteSpec(
    val id: String,
    val label: String,
    val primarySeed: Color,
    val tertiarySeed: Color,
    val curve: String = "balanced",
) {
    fun resolve(mode: String): ColorScheme {
        val isLight = mode == "light"
        val base = PaletteMaker.scheme(primarySeed, tertiarySeed, curve, dark = !isLight)
        return when (mode) {
            "dusk" -> base.dusk()
            "oled" -> base.oled()
            else -> base
        }
    }
}

/** All 14 named Material 3 Expressive palettes modeled after Orion Store's palette line-up. */
object Palettes {
    val all: List<PaletteSpec> = listOf(
        PaletteSpec("orion", "Orion", Color(0xFF6366F1), Color(0xFFA3E635), "balanced"),
        PaletteSpec("ocean", "Ocean", Color(0xFF0EA5E9), Color(0xFF38BDF8), "balanced"),
        PaletteSpec("forest", "Forest", Color(0xFF16A34A), Color(0xFFA3E635), "balanced"),
        PaletteSpec("sunset", "Sunset", Color(0xFFF97316), Color(0xFFFACC15), "vivid"),
        PaletteSpec("rose", "Rose", Color(0xFFE11D48), Color(0xFFFB7185), "balanced"),
        PaletteSpec("mono", "Mono", Color(0xFF71717A), Color(0xFFA1A1AA), "soft"),
        PaletteSpec("grape", "Grape", Color(0xFF9333EA), Color(0xFFC084FC), "vivid"),
        PaletteSpec("mint", "Mint", Color(0xFF10B981), Color(0xFF2DD4BF), "balanced"),
        PaletteSpec("ember", "Ember", Color(0xFFEF4444), Color(0xFFFB923C), "vivid"),
        PaletteSpec("amber", "Amber", Color(0xFFD97706), Color(0xFFFDE047), "balanced"),
        PaletteSpec("cyber", "Cyber", Color(0xFF00E5FF), Color(0xFFFF2A85), "vivid"),
        PaletteSpec("midnight", "Midnight", Color(0xFF3B82F6), Color(0xFF818CF8), "soft"),
        PaletteSpec("lime", "Lime", Color(0xFF84CC16), Color(0xFF22D3EE), "balanced"),
        PaletteSpec("cocoa", "Cocoa", Color(0xFF92400E), Color(0xFFF59E0B), "soft"),
    )

    fun byId(id: String): PaletteSpec = all.firstOrNull { it.id == id } ?: all.first()
}
