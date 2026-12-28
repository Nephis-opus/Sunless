package app.sunless.mobile.ui.screens

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.ConnectorKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SettingsLogicTest {

    private fun fakeAgent(
        id: String,
        kind: ConnectorKind = ConnectorKind.OPENAI,
        enabled: Boolean = true,
    ) = AgentConfig(
        id = id,
        name = id,
        short = id,
        maker = "",
        kind = kind,
        baseUrl = "",
        mark = "openai",
        good = "",
        accentHex = 0xFFFFFFFF,
        enabled = enabled,
    )

    @Test
    fun usableDefaultAgents_filtersDemoDisabledAndUnready() {
        val list = listOf(
            fakeAgent("gemini-api"),
            fakeAgent("claude-api"),
            fakeAgent("openai-api", enabled = false),
            fakeAgent("demo-claude", kind = ConnectorKind.DEMO),
        )
        val ready = setOf("gemini-api", "openai-api", "demo-claude")

        assertEquals(
            listOf("gemini-api"),
            SettingsLogic.usableDefaultAgents(list, readyIds = ready, demoMode = false).map { it.id },
        )
        assertEquals(
            listOf("gemini-api", "demo-claude"),
            SettingsLogic.usableDefaultAgents(list, readyIds = ready, demoMode = true).map { it.id },
        )
    }

    @Test
    fun toggleDefaultCrew_addsAndGuardsLastUsableMember() {
        val usable = setOf("gemini-api", "claude-api")
        val added = SettingsLogic.toggleDefaultCrew(listOf("gemini-api"), "claude-api", minOneIn = usable)
        assertEquals(listOf("gemini-api", "claude-api"), added)

        val removedOne = SettingsLogic.toggleDefaultCrew(added, "gemini-api", minOneIn = usable)
        assertEquals(listOf("claude-api"), removedOne)

        // Cannot drop the last remaining usable agent.
        val blockedLast = SettingsLogic.toggleDefaultCrew(removedOne, "claude-api", minOneIn = usable)
        assertEquals(listOf("claude-api"), blockedLast)
    }

    @Test
    fun promoteMainAgent_handlesOrderPromotionAndAutoElo() {
        val (crewOrder, modeOrder) = SettingsLogic.promoteMainAgent(
            currentCrew = listOf("gemini-api", "openai-api"),
            agentId = "claude-api",
        )
        assertEquals("order", modeOrder)
        assertEquals(listOf("claude-api", "gemini-api", "openai-api"), crewOrder)

        val (crewAuto, modeAuto) = SettingsLogic.promoteMainAgent(crewOrder, null)
        assertEquals("best", modeAuto)
        assertEquals(crewOrder, crewAuto)
    }

    @Test
    fun resolvedMainAgentId_respectsRouteMode() {
        val usable = listOf(fakeAgent("claude-api"), fakeAgent("openai-api"))
        assertNull(SettingsLogic.resolvedMainAgentId("best", listOf("claude-api"), usable))
        assertEquals(
            "openai-api",
            SettingsLogic.resolvedMainAgentId("order", listOf("stale-id", "openai-api"), usable),
        )
    }

    @Test
    fun shortHostAndPathLabel_formatCleanly() {
        assertEquals("api.example.com", SettingsLogic.shortHost("https://api.example.com/v1/chat"))

        val short = "/data/files/hysails"
        assertEquals(short, SettingsLogic.shortPathLabel(short))

        val longPath = "/data/user/0/app.sunless.mobile/files/hysails"
        assertEquals("…/files/hysails", SettingsLogic.shortPathLabel(longPath, maxChars = 30))
    }
}
