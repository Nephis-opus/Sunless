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
        val crew = listOf("codex-oauth", "antigravity-oauth", "claude-api")

        assertEquals(
            listOf("antigravity-oauth", "codex-oauth"),
            ContextBuilder.detectAddressedCrew("Sup antigravity, sup codex", crew, agents),
        )
        assertEquals(
            listOf("codex-oauth", "antigravity-oauth"),
            ContextBuilder.detectAddressedCrew("@codex check this with Antigravity", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("Sup codexia and antigravitypro", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("Let's fix this bug", crew, agents),
        )
    }

    @Test
    fun detectAddressedCrewMatchesModelCodenamesAndCustomModels() {
        val agyArgon = CatalogDefaults.builtinAgents.first { it.id == "antigravity-oauth" }.copy(model = "gemini-4-argon")
        val claudeOpus = CatalogDefaults.builtinAgents.first { it.id == "claude-api" }.copy(model = "claude-opus-5-5")
        val codexLuna = CatalogDefaults.builtinAgents.first { it.id == "codex-oauth" }.copy(model = "gpt-5.6-luna")
        val customKimi = AgentConfig(
            id = "custom-kimi",
            name = "OpenRouter Custom",
            short = "OpenRouter Custom",
            maker = "openrouter.ai",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://openrouter.ai/api/v1",
            mark = "server",
            good = "Custom endpoint",
            accentHex = 0xFF6366F1,
            builtin = false,
            model = "moonshotai/kimi-k2:free",
        )
        val agents = listOf(agyArgon, claudeOpus, codexLuna, customKimi)
        val crew = agents.map { it.id }

        assertEquals(
            listOf("antigravity-oauth", "claude-api"),
            ContextBuilder.detectAddressedCrew("Sup argon, sup opus", crew, agents),
        )
        assertEquals(
            listOf("custom-kimi", "codex-oauth"),
            ContextBuilder.detectAddressedCrew("hey kimi and luna check this", crew, agents),
        )
        assertEquals(
            emptyList<String>(),
            ContextBuilder.detectAddressedCrew("give me a quick pro flash preview", crew, agents),
        )
        // Exact short name owner beats sub-token match on another agent's model
        val geminiApi = CatalogDefaults.builtinAgents.first { it.id == "gemini-api" }
        assertEquals(
            listOf("gemini-api", "antigravity-oauth"),
            ContextBuilder.detectAddressedCrew("gemini and argon compare", listOf("gemini-api", "antigravity-oauth"), listOf(geminiApi, agyArgon)),
        )
        // Longer full-model match claims its span so sub-token `gemini` doesn't double-fire `gemini-api`
        assertEquals(
            listOf("antigravity-oauth"),
            ContextBuilder.detectAddressedCrew("ask gemini-4-argon", listOf("gemini-api", "antigravity-oauth"), listOf(geminiApi, agyArgon)),
        )
    }

    @Test
    fun protocolStatesCrewmateRepliesAreVisibleInChat() {
        val antigravity = CatalogDefaults.builtinAgents.first { it.id == "antigravity-oauth" }
        val codex = CatalogDefaults.builtinAgents.first { it.id == "codex-oauth" }
        val meta = RoomMeta(
            id = "r1",
            name = "Quint Sisters",
            created = 1L,
            updated = 1L,
            crew = listOf(antigravity.id, codex.id),
        )

        val sys = ContextBuilder.protocol(
            meta = meta,
            me = antigravity,
            crew = listOf(antigravity, codex),
            pack = null,
            habitIds = emptyList(),
            mainId = antigravity.id,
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
