package app.sunless.mobile.engine

import android.content.ContextWrapper
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.RoomMeta
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ContextBuilderHandoffTest {

    @Test
    fun detectAddressedCrewMatchesNamesInOrderWithoutPartialHits() {
        val agents = CatalogDefaults.builtinAgents
        val crew = listOf("codex-oauth", "kimi-oauth")

        assertEquals(
            listOf("kimi-oauth", "codex-oauth"),
            ContextBuilder.detectAddressedCrew("Sup kimi, sup codex", crew, agents),
        )
        assertEquals(
            listOf("codex-oauth", "kimi-oauth"),
            ContextBuilder.detectAddressedCrew("@codex check this with Kimi", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("Sup codexia and kimipro", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("Let's fix this bug", crew, agents),
        )
    }

    @Test
    fun detectAddressedCrewMatchesModelCodenamesAndCustomModels() {
        val kimiK3 = CatalogDefaults.builtinAgents.first { it.id == "kimi-oauth" }.copy(model = "kimi-k3.1-pro")
        val codexLuna = CatalogDefaults.builtinAgents.first { it.id == "codex-oauth" }.copy(model = "gpt-5.6-luna")
        val customOpus = AgentConfig(
            id = "custom-opus",
            name = "Custom Opus",
            short = "Custom",
            maker = "custom.ai",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://custom.ai/v1",
            mark = "server",
            good = "Custom endpoint",
            accentHex = 0xFF6366F1,
            builtin = false,
            model = "claude-opus-5-5",
        )
        val agents = listOf(kimiK3, codexLuna, customOpus)
        val crew = agents.map { it.id }

        assertEquals(
            listOf("kimi-oauth", "custom-opus"),
            ContextBuilder.detectAddressedCrew("Sup kimi, sup opus", crew, agents),
        )
        assertEquals(
            listOf("kimi-oauth", "codex-oauth"),
            ContextBuilder.detectAddressedCrew("hey kimi and luna check this", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("give me a quick pro flash preview", crew, agents),
        )
    }

    @Test
    fun protocolStatesCrewmateRepliesAreVisibleInChat() {
        val kimi = CatalogDefaults.builtinAgents.first { it.id == "kimi-oauth" }
        val codex = CatalogDefaults.builtinAgents.first { it.id == "codex-oauth" }
        val meta = RoomMeta(
            id = "r1",
            name = "Quint Sisters",
            created = 1L,
            updated = 1L,
            crew = listOf(kimi.id, codex.id),
        )

        val sys = ContextBuilder.protocol(
            meta = meta,
            me = kimi,
            crew = listOf(kimi, codex),
            pack = null,
            habitIds = emptyList(),
            mainId = kimi.id,
        )

        assertTrue(sys.contains("already visible to the user in chat"))
        assertTrue(sys.contains("Never quote, paraphrase, or repeat"))
    }

    @Test
    fun askCrewmateToolOutputFramesReplyAsVisibleToUser() = runBlocking {
        val fakeCtx = ContextWrapper(null)
        val out = AndroidTools.runTool(
            context = fakeCtx,
            name = "ask_crewmate",
            args = buildJsonObject {
                put("who", "codex")
                put("question", "Say hello")
            },
            access = Access.WORKSPACE,
            workspaceUri = null,
            onRemember = { _, _ -> },
            onAskCrewmate = { _, _ -> "Sup! How's it going?" },
            onRequestApproval = { _, _, _ -> true },
        )

        assertTrue(out.content.startsWith("[Shown visibly to the user in chat"))
        assertTrue(out.content.contains("Sup! How's it going?"))
    }
}
