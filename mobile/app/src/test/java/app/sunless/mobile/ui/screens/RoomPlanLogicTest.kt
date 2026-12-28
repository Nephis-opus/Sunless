package app.sunless.mobile.ui.screens

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.MemoryBlock
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.Usage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RoomPlanLogicTest {

    private fun fakeAgent(id: String, short: String) = AgentConfig(
        id = id,
        name = short,
        short = short,
        maker = "",
        kind = ConnectorKind.OPENAI,
        baseUrl = "",
        mark = id,
        good = "",
        accentHex = 0xFFFFFFFF,
    )

    @Test
    fun extractPlan_parsesChecklistCreditsOwnersAndClosesPartialTicks() {
        val crew = listOf(fakeAgent("claude-api", "Claude"), fakeAgent("codex", "Codex"))
        val events = listOf(
            RoomEvent.Say(
                id = "e1",
                at = 100L,
                who = "claude-api",
                text = """
                    Here is our plan:
                    - [ ] Write the hero section (Claude)
                    - [ ] Add telemetry collector (@codex)
                    - [ ] Ship verification suite
                """.trimIndent(),
            ),
            RoomEvent.Hands(
                id = "e2",
                at = 200L,
                from = "claude-api",
                to = "codex",
                ask = "Finish collector",
                answer = "- [x] Add telemetry collector\n- [x] Write the hero",
            ),
        )

        val steps = RoomPlanLogic.extractPlan(events, crew)
        assertEquals(3, steps.size)
        assertEquals("Write the hero section (Claude)", steps[0].text)
        assertTrue(steps[0].done)
        assertEquals("codex", steps[0].who)

        assertTrue(steps[1].done)
        assertEquals("codex", steps[1].who)

        assertFalse(steps[2].done)
        assertEquals("claude-api", steps[2].who)
    }

    @Test
    fun extractPlan_foldsRepeatedChecklistsWithinSingleMessageAndPreservesPreviousOwner() {
        val crew = listOf(fakeAgent("claude-api", "Claude"), fakeAgent("gemini-api", "Gemini"))
        val events = listOf(
            RoomEvent.Say(
                id = "e1",
                at = 100L,
                who = "claude-api",
                text = """
                    - [ ] Design schema
                    - [ ] Build UI
                    - [ ] Run checks

                    Update:
                    - [x] Design schema
                """.trimIndent(),
            ),
            RoomEvent.Say(
                id = "e2",
                at = 200L,
                who = "gemini-api",
                text = """
                    - [x] Design schema
                    - [x] Build UI
                    - [ ] Run checks
                """.trimIndent(),
            ),
        )

        val steps = RoomPlanLogic.extractPlan(events, crew)
        assertEquals(3, steps.size)
        assertTrue(steps[0].done)
        assertEquals("claude-api", steps[0].who) // first completer kept
        assertTrue(steps[1].done)
        assertEquals("gemini-api", steps[1].who)
        assertFalse(steps[2].done)
    }

    @Test
    fun sortMemoryBlocks_andBehindCrewIds_matchDesktopOrder() {
        val blocks = listOf(
            MemoryBlock(id = "n1", title = "Note old", text = "old", at = 10),
            MemoryBlock(id = "f1", title = "files", text = "a.kt", at = 20, v = 2),
            MemoryBlock(id = "b1", title = "brief", text = "main goal", at = 5, v = 1),
            MemoryBlock(id = "n2", title = "Note new", text = "new", at = 30),
            MemoryBlock(id = "d1", title = "decisions", text = "use compose", at = 15, v = 3),
        )
        val sorted = RoomPlanLogic.sortMemoryBlocks(blocks)
        assertEquals(listOf("b1", "d1", "f1", "n2", "n1"), sorted.map { it.id })

        val seen = mapOf(
            "claude-api" to mapOf("b1" to 1, "d1" to 3),
            "gemini-api" to mapOf("b1" to 1, "d1" to 2), // behind on v=3
        )
        assertEquals(
            listOf("gemini-api"),
            RoomPlanLogic.behindCrewIds(blocks[4], listOf("claude-api", "gemini-api"), seen),
        )
    }

    @Test
    fun buildReceipt_groupsByAgentSortsByCostAndTracksCacheTimestamp() {
        val events = listOf(
            RoomEvent.Say(
                id = "s1",
                at = 1_000L,
                who = "ollama",
                text = "hi",
                usage = Usage(input = 100, output = 50, cost = 0.0),
                ms = 800,
            ),
            RoomEvent.Say(
                id = "s2",
                at = 2_000L,
                who = "claude-api",
                text = "plan",
                usage = Usage(input = 500, output = 200, cached = 400, cost = 0.02),
                ms = 1200,
            ),
            RoomEvent.Hands(
                id = "h1",
                at = 3_000L,
                from = "claude-api",
                to = "claude-api",
                ask = "check",
                answer = "done",
                usage = Usage(input = 300, output = 100, written = 250, cost = 0.03),
                ms = 900,
            ),
        )
        val summary = RoomPlanLogic.buildReceipt(events)
        assertEquals(2, summary.rows.size)
        assertEquals("claude-api", summary.rows[0].agentId)
        assertEquals(2, summary.rows[0].turns)
        assertEquals(0.05, summary.rows[0].cost, 1e-6)
        assertEquals(3_000L, summary.rows[0].lastCacheAt)
        assertEquals("ollama", summary.rows[1].agentId)
        assertEquals("free", RoomPlanLogic.formatCost(summary.rows[1].cost))
        assertEquals("\$0.05", RoomPlanLogic.formatCost(summary.totalCost))
    }
}
