package app.sunless.mobile.ui.screens.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.WorkspaceBookmark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.Sym
import kotlin.math.floor
import kotlin.math.min
import kotlin.random.Random

/**
 * 1:1 port of desktop/src/lib/heroDialogues.ts.
 */
object HeroDialogues {
    const val HERO_ROTATE_MS = 10_000L
    const val ASCII_DECODE_MS = 620L
    const val ASCII_SCRAMBLE_GLYPHS = ".:;+=*%#@!/\\|~"
    private const val SCRAMBLE_TAIL_LEN = 4

    val LINES: List<String> = listOf(
        // JJK & Shonen Anime
        "Nah, I'd win",
        "Stand proud, you're strong",
        "With this treasure I summon...",
        "Domain Expansion: Infinite Yap",
        "Domain Expansion: Malevolent Kitchen",
        "You are my specialz",

        // Anime Classics & Romcoms
        "Aura, kill yourself",
        "Himmel the Hero would've fixed this bug",
        "Frieren sleeping through 80 years of updates",
        "Get in the fucking robot, Shinji",
        "Shinji, crank that Soulja Boy",
        "All according to keikaku (keikaku means plan)",
        "El Psy Kongroo",
        "Steins;Gate was a documentary",
        "I reject my humanity, JoJo!",
        "KONO DIO DA!",
        "Is that a motherfucking JoJo reference?!",
        "Zasshu (Mongrel)",
        "Yorokobe Shounen",
        "I yearn for true gender equality",
        "EXPLOSION! \uD83D\uDCA5",
        "Watch Konosuba, Trust.",
        "Giga Drill Break!",
        "Row row fight the power!",
        "Bocchi just like me fr fr",
        "Omae wa mou shindeiru",
        "Ara ara, what do we have here?",
        "Tomboys for the win!",
        "Ore wa Ochinchin ga Daisuki Nandayo",

        // Gaming & Soulsborne
        "Hey you, you're finally awake",
        "Praise the Sun! \\[T]/",
        "Git gud, scrub",
        "You died. Again.",
        "Put these foolish ambitions to rest",
        "I am Malenia, Blade of Miquella",
        "Maidenless behavior detected",
        "Touch grace immediately",
        "Kept you waiting, huh?",
        "Nanomachines, son!",
        "Memes, the DNA of the soul",
        "The cake is a lie",
        "Protocol 3: Protect the Pilot",
        "Ah shit, here we go again",
        "Would you kindly?",
        "War. War never changes.",
        "Snake? Snake?! SNAAAAKE!",
        "Rush B, don't stop cyka",
        "Report jg diff, ff at 15",
        "Mid or feed, uninstall trash",
        "A corpse should be left well alone",
        "Cheeki Breeki I v Damke",
        "Clutch or kick",

        // TV Shows & Pop Culture
        "Say my name. (Heisenberg)",
        "Waltuh, put your dick away Waltuh",
        "Jesse, we need to cook",
        "Better Call Saul!",
        "I am the one who knocks!",
        "Lisan al-Gaib! As written!",
        "May thy knife chip and shatter",
        "Winter is coming",
        "Shut up and take my money!",
        "Good news, everyone!",

        // Internet & Dev Brainrot
        "Am I cooking, Chat?",
        "Who let bro cook in production?",
        "Bro think he the main character",
        "Bro is definitely not him",
        "Touch grass? In this economy?",
        "Certified yapper in the building",
        "Works on my machine, ship it",
        "Submitting PR and fleeing the country",
        "Sir, a second PR has hit production",
        "Zero bitches? Fascinating.",
        "Bait used to be believable",
        "Absolute cinema \u270B\uD83D\uDE14\uD83E\uDD1A",
        "We ball regardless",
        "Trust the process (I have no plan)",
        "The voices told me to refactor",
        "Terminal open, brain disconnected",
    )

    data class AsciiDecodeFrame(
        val settled: String,
        val tail: String,
        val done: Boolean,
    )

    fun pickIndex(previousIndex: Int = -1, rand: () -> Double = { Random.nextDouble() }): Int {
        val total = LINES.size
        if (total <= 1) return 0
        var idx = floor(rand() * total).toInt()
        if (idx < 0 || idx >= total) idx = 0
        if (idx == previousIndex) idx = (idx + 1) % total
        return idx
    }

    fun isCompact(line: String): Boolean =
        line.trim().split(Regex("\\s+")).count { it.isNotEmpty() } > 8

    private fun codepoints(str: String): List<String> {
        val out = ArrayList<String>(str.length)
        var i = 0
        while (i < str.length) {
            val cp = str.codePointAt(i)
            val count = Character.charCount(cp)
            out += str.substring(i, i + count)
            i += count
        }
        return out
    }

    fun computeDecodeFrame(target: String, progress: Float, step: Int): AsciiDecodeFrame {
        val chars = codepoints(target)
        val total = chars.size
        val p = if (progress.isFinite()) progress.coerceIn(0f, 1f) else 1f
        if (total == 0 || p >= 1f) {
            return AsciiDecodeFrame(settled = target, tail = "", done = true)
        }
        val cursor = min(total, floor(p * total).toInt())
        val settled = chars.subList(0, cursor).joinToString("")
        val previewEnd = min(total, cursor + SCRAMBLE_TAIL_LEN)
        val tailSb = StringBuilder()
        val glyphs = ASCII_SCRAMBLE_GLYPHS
        for (i in cursor until previewEnd) {
            val ch = chars[i]
            if (ch.isBlank()) {
                tailSb.append(ch)
            } else {
                val gi = (step * 7 + i * 13 + ch.hashCode().let { if (it < 0) -it else it }) % glyphs.length
                tailSb.append(glyphs[gi])
            }
        }
        return AsciiDecodeFrame(settled = settled, tail = tailSb.toString(), done = false)
    }
}

@Composable
fun AsciiHeadline(
    text: String,
    ink: Color,
    faint: Color,
    calm: Boolean,
    modifier: Modifier = Modifier,
) {
    var settled by remember(text) { mutableStateOf(if (calm) text else "") }
    var tail by remember(text) { mutableStateOf("") }

    LaunchedEffect(text, calm) {
        if (calm || text.isEmpty()) {
            settled = text
            tail = ""
            return@LaunchedEffect
        }
        var startNs = 0L
        var step = 0
        while (true) {
            var done = false
            withFrameNanos { frameNs ->
                if (startNs == 0L) startNs = frameNs
                val elapsedMs = (frameNs - startNs) / 1_000_000f
                val progress = elapsedMs / HeroDialogues.ASCII_DECODE_MS.toFloat()
                val frame = HeroDialogues.computeDecodeFrame(text, progress, step++)
                settled = frame.settled
                tail = frame.tail
                done = frame.done
            }
            if (done) break
        }
    }

    val compact = remember(text) { HeroDialogues.isCompact(text) }
    val styled: AnnotatedString = remember(settled, tail, ink, faint) {
        buildAnnotatedString {
            withStyle(SpanStyle(color = ink)) {
                append(settled)
            }
            if (tail.isNotEmpty()) {
                withStyle(
                    SpanStyle(
                        color = faint,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Normal,
                    ),
                ) {
                    append(tail)
                }
            }
        }
    }

    Text(
        text = styled,
        fontFamily = FontFamily.Serif,
        fontSize = if (compact) 23.sp else 28.sp,
        lineHeight = if (compact) 28.sp else 33.sp,
        letterSpacing = (-0.5).sp,
        fontWeight = FontWeight.Normal,
        modifier = modifier,
    )
}

@Composable
fun WorkspaceFolderChip(
    workspaceLabel: String?,
    recentWorkspaces: List<WorkspaceBookmark>,
    ink: Color,
    dim: Color,
    faint: Color,
    sheet: Color,
    line: Color,
    line2: Color,
    onPickFolder: () -> Unit,
    onSelectRecent: (WorkspaceBookmark) -> Unit,
    onClearFolder: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHaptics.current
    var expanded by remember { mutableStateOf(false) }

    Box(modifier = modifier) {
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(if (expanded) sheet else Color.Transparent)
                .clickable(role = Role.Button) {
                    haptics.play(H.SELECTION)
                    expanded = true
                }
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(
                imageVector = if (workspaceLabel != null) Sym.FolderCheck else Sym.Folder,
                contentDescription = null,
                tint = if (workspaceLabel != null) ink else dim,
                modifier = Modifier.size(14.dp),
            )
            Text(
                text = workspaceLabel ?: "New folder for this room",
                fontSize = 12.5.sp,
                fontWeight = if (workspaceLabel != null) FontWeight.Medium else FontWeight.Normal,
                color = if (workspaceLabel != null) ink else dim,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 200.dp),
            )
            Icon(
                imageVector = Sym.ChevronDown,
                contentDescription = "Choose workspace folder",
                tint = faint,
                modifier = Modifier.size(11.dp),
            )
        }

        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            modifier = Modifier
                .background(sheet)
                .border(1.dp, line2, RoundedCornerShape(10.dp))
                .widthIn(min = 210.dp, max = 280.dp),
        ) {
            if (workspaceLabel != null) {
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(
                                text = "This room only (no folder)",
                                fontSize = 13.sp,
                                color = ink,
                            )
                            Text(
                                text = "Detach $workspaceLabel",
                                fontFamily = FontFamily.Monospace,
                                fontSize = 10.5.sp,
                                color = faint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    },
                    onClick = {
                        expanded = false
                        haptics.play(H.SELECTION)
                        onClearFolder()
                    },
                )
            }
            if (recentWorkspaces.isNotEmpty()) {
                recentWorkspaces.forEach { bm ->
                    val isCurrent = bm.label == workspaceLabel
                    DropdownMenuItem(
                        leadingIcon = {
                            Icon(
                                imageVector = if (isCurrent) Sym.Check else Sym.Folder,
                                contentDescription = null,
                                tint = if (isCurrent) ink else dim,
                                modifier = Modifier.size(14.dp),
                            )
                        },
                        text = {
                            Text(
                                text = bm.label,
                                fontSize = 13.sp,
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                                color = ink,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        },
                        onClick = {
                            expanded = false
                            haptics.play(H.SELECTION)
                            onSelectRecent(bm)
                        },
                    )
                }
                HorizontalDivider(thickness = 1.dp, color = line)
            }
            DropdownMenuItem(
                leadingIcon = {
                    Icon(
                        imageVector = Sym.Folder,
                        contentDescription = null,
                        tint = ink,
                        modifier = Modifier.size(14.dp),
                    )
                },
                text = {
                    Text(
                        text = "Choose a folder\u2026",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                },
                onClick = {
                    expanded = false
                    haptics.play(H.SELECTION)
                    onPickFolder()
                },
            )
        }
    }
}
