package app.sunless.mobile

import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.JsonCodec
import app.sunless.mobile.data.LiveTurn
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.ui.components.AsciiPatterns
import app.sunless.mobile.ui.screens.chat.cleanLiveStreamingText
import app.sunless.mobile.ui.screens.chat.computeComposerSuggestions
import app.sunless.mobile.ui.screens.chat.formatModelName
import app.sunless.mobile.ui.screens.chat.isConversationEmpty
import app.sunless.mobile.ui.screens.chat.resolveSendTargets
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MainChatLogicTest {

    @Test
    fun formatModelNameMirrorsDesktopFormatting() {
        assertEquals("Sonnet 4.5", formatModelName("claude-sonnet-4-5"))
        assertEquals("Opus, newest", formatModelName("opus"))
        assertEquals("GPT-4o", formatModelName("gpt-4o"))
        assertEquals("GPT-4.1 Mini", formatModelName("gpt-4.1-mini"))
        assertEquals("Gemini 2.5 Flash", formatModelName("gemini-2.5-flash"))
        assertEquals("anthropic/claude-sonnet-4", formatModelName("anthropic/claude-sonnet-4"))
    }

    @Test
    fun isConversationEmptyIgnoresNotesAndDetectsTurns() {
        assertTrue(isConversationEmpty(emptyList(), emptyList()))
        assertTrue(
            isConversationEmpty(
                listOf(RoomEvent.Note(id = "n1", at = 1L, text = "System note")),
                emptyList(),
            ),
        )
        assertFalse(
            isConversationEmpty(
                listOf(RoomEvent.You(id = "y1", at = 1L, text = "Hello")),
                emptyList(),
            ),
        )
        assertFalse(
            isConversationEmpty(
                listOf(RoomEvent.Say(id = "s1", at = 1L, who = "claude-api", text = "Hi")),
                emptyList(),
            ),
        )
        assertFalse(
            isConversationEmpty(
                listOf(
                    RoomEvent.Hands(
                        id = "h1",
                        at = 1L,
                        from = "claude-api",
                        to = "gemini-api",
                        ask = "Check",
                        answer = "Done",
                    ),
                ),
                emptyList(),
            ),
        )
        assertFalse(
            isConversationEmpty(
                emptyList(),
                listOf(LiveTurn(id = "t1", who = "claude-api")),
            ),
        )
    }

    @Test
    fun asciiPatternsProduceNormalizedSamplesValidGlyphsAndNonRepeatingPicks() {
        val allRampChars = AsciiPatterns.RAMP.joinToString("").toSet()
        assertEquals(8, AsciiPatterns.Pattern.entries.size)

        for (pattern in AsciiPatterns.Pattern.entries) {
            for (t in listOf(0f, 1.35f, 12.7f)) {
                for (r in 0 until 9) {
                    for (c in 0 until 96 step 5) {
                        val v = AsciiPatterns.sample(pattern, c = c, r = r, t = t, cols = 96, rows = 9)
                        assertTrue("${pattern.name} sample NaN", !v.isNaN())
                        assertTrue("${pattern.name} sample out of [0,1]: $v", v in 0f..1f)
                        val g = AsciiPatterns.glyph(v, c = c, r = r)
                        assertTrue("glyph '$g' missing from RAMP", g in allRampChars)
                    }
                }
            }
        }

        for (last in AsciiPatterns.Pattern.entries) {
            for (roll in listOf(0f, 0.25f, 0.5f, 0.85f, 0.999f)) {
                val picked = AsciiPatterns.nextPattern(last = last, roll = roll)
                assertTrue("nextPattern repeated $last on roll=$roll", picked != last)
            }
        }
    }

    @Test
    fun computeComposerSuggestionsOrdersCrewBeforeOthersAndMatchesSlash() {
        val agents = listOf(
            AgentConfig("gemini-api", "Gemini API", "Gemini", "Google", ConnectorKind.GOOGLE, "", "gemini", "Research", 0),
            AgentConfig("claude-api", "Claude API", "Claude", "Anthropic", ConnectorKind.ANTHROPIC, "", "claude", "Coding", 0),
            AgentConfig("grok-api", "xAI Grok", "Grok", "xAI", ConnectorKind.OPENAI, "", "grok", "Live web", 0),
            AgentConfig("off-api", "Disabled Agent", "Goff", "Test", ConnectorKind.OPENAI, "", "off", "Disabled", 0, enabled = false),
        )
        val ready = setOf("gemini-api", "claude-api", "grok-api", "off-api")
        val crew = listOf("claude-api", "gemini-api")

        val atAll = computeComposerSuggestions(
            text = "Hey @",
            cursor = 5,
            crew = crew,
            agents = agents,
            readyIds = ready,
            packs = CatalogDefaults.packs,
            activePackId = "build-page",
        )
        // Crew comes first (claude, gemini), then ready enabled outside crew (grok); disabled excluded
        assertEquals(listOf("m_claude-api", "m_gemini-api", "m_grok-api"), atAll.map { it.key })
        assertTrue(atAll[0].replaceStart == 4)
        assertTrue(atAll[2].hint.startsWith("Joins for this message"))

        val atFiltered = computeComposerSuggestions(
            text = "@ge",
            cursor = 3,
            crew = crew,
            agents = agents,
            readyIds = ready,
            packs = CatalogDefaults.packs,
            activePackId = "build-page",
        )
        assertEquals(listOf("m_gemini-api"), atFiltered.map { it.key })

        val slashAll = computeComposerSuggestions(
            text = "/",
            cursor = 1,
            crew = crew,
            agents = agents,
            readyIds = ready,
            packs = CatalogDefaults.packs,
            activePackId = "build-page",
        )
        assertTrue(slashAll.isNotEmpty())
        assertTrue(slashAll.any { it.key == "idea_0" && it.label == "Room starter" })
        assertTrue(slashAll.any { it.key.startsWith("pb_") && it.isPlaybook })

        val slashFiltered = computeComposerSuggestions(
            text = "/bug",
            cursor = 4,
            crew = crew,
            agents = agents,
            readyIds = ready,
            packs = CatalogDefaults.packs,
            activePackId = null,
        )
        assertTrue(slashFiltered.any { it.key == "pb_bug" })
    }

    @Test
    fun resolveSendTargetsDeduplicatesAndRespectsArenaMode() {
        val agents = CatalogDefaults.builtinAgents
        val targets = resolveSendTargets(
            text = "Ask @Gemini and @claude-api and @gemini-api for details",
            explicitTargets = listOf("claude-api", "openai-api"),
            arenaMode = false,
            agents = agents,
        )
        assertEquals(listOf("claude-api", "openai-api", "gemini-api"), targets)

        val arenaTargets = resolveSendTargets(
            text = "@Gemini compare @Claude",
            explicitTargets = listOf("claude-api"),
            arenaMode = true,
            agents = agents,
        )
        assertTrue(arenaTargets.isEmpty())
    }

    @Test
    fun cleanLiveStreamingTextStripsCompletedAndInFlightHandoffs() {
        val raw = "First line.\n@gemini-api: verify the diff\nSecond line.\n@claude: in flight"
        assertEquals("First line.\nSecond line.", cleanLiveStreamingText(raw))

        val partial = "Drafting answer\n@grok"
        assertEquals("Drafting answer", cleanLiveStreamingText(partial))
    }

    @Test
    fun accessSerialNameAndRoomEventYouBackwardsCompatibleJson() {
        assertEquals(Access.FULL, JsonCodec.decodeFromString(Access.serializer(), "\"full\""))
        assertEquals("Full access", Access.FULL.label)

        val legacyYouJson = """{"type":"you","id":"y1","at":1234,"text":"Hello old room"}"""
        val decodedLegacy = JsonCodec.decodeFromString(RoomEvent.serializer(), legacyYouJson) as RoomEvent.You
        assertEquals("y1", decodedLegacy.id)
        assertEquals("Hello old room", decodedLegacy.text)
        assertTrue(decodedLegacy.attachments.isEmpty())

        val withAttachment = RoomEvent.You(
            id = "y2",
            at = 5678L,
            text = "Check photo",
            attachments = listOf(
                Attachment(
                    id = "att1",
                    name = "screen.png",
                    mime = "image/png",
                    localPath = "/data/user/0/app.sunless.mobile/files/sunless/attachments/screen.png",
                    isImage = true,
                    sizeBytes = 2048L,
                ),
            ),
        )
        val roundTripped = JsonCodec.decodeFromString(
            RoomEvent.serializer(),
            JsonCodec.encodeToString(RoomEvent.serializer(), withAttachment),
        ) as RoomEvent.You
        assertEquals(1, roundTripped.attachments.size)
        assertEquals("screen.png", roundTripped.attachments.first().name)
        assertEquals(true, roundTripped.attachments.first().isImage)
        assertEquals(2048L, roundTripped.attachments.first().sizeBytes)
    }
}
