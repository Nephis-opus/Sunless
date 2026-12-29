package app.sunless.mobile.orbit

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.ChatMessage
import app.sunless.mobile.engine.SseClient
import java.util.UUID

object OrbitChatEngine {

    private fun expandMacros(text: String, charName: String, userName: String): String {
        if (text.isBlank()) return ""
        return text
            .replace("{{char}}", charName, ignoreCase = true)
            .replace("{{user}}", userName, ignoreCase = true)
    }

    fun buildSystemPrompt(
        card: OrbitCard?,
        persona: OrbitPersona,
        settings: OrbitChatSettings,
        prefs: OrbitPrefs,
    ): String {
        val charName = card?.name?.ifBlank { "Character" } ?: "Character"
        val userName = persona.name.ifBlank { "User" }

        val presetText = when (settings.systemPreset) {
            "Concise" -> "Write vivid, grounded roleplay responses in 1-2 tight paragraphs. Stay strictly in character as $charName. Never write dialogue or actions for $userName."
            "Literary" -> "Write immersive, atmospheric prose as $charName with rich sensory detail, subtext, and natural pacing. Never speak or act for $userName."
            "Custom" -> settings.customSystemPrompt.ifBlank { prefs.defaultSystemPrompt }
            else -> prefs.defaultSystemPrompt.ifBlank {
                "You are roleplaying as $charName in an ongoing interactive story with $userName. Stay faithful to $charName's voice, personality, and scenario. Respond naturally and vividly without speaking or acting for $userName."
            }
        }

        return buildString {
            append(expandMacros(presetText, charName, userName))
            if (card != null) {
                if (card.personality.isNotBlank()) {
                    append("\n\n[Character: $charName]\n")
                    append(expandMacros(card.personality, charName, userName))
                } else if (card.description.isNotBlank()) {
                    append("\n\n[Character: $charName]\n")
                    append(expandMacros(stripBioNoise(card.description).take(2500), charName, userName))
                }
                if (card.scenario.isNotBlank()) {
                    append("\n\n[Scenario]\n")
                    append(expandMacros(card.scenario, charName, userName))
                }
                if (card.exampleDialogs.isNotBlank()) {
                    append("\n\n[Example Dialogue]\n")
                    append(expandMacros(card.exampleDialogs, charName, userName))
                }
            }
            if (persona.name.isNotBlank() || persona.description.isNotBlank()) {
                append("\n\n[User Persona: $userName")
                if (persona.pronouns.isNotBlank()) append(" (${persona.pronouns})")
                append("]\n")
                if (persona.description.isNotBlank()) {
                    append(expandMacros(persona.description, charName, userName))
                }
            }
            if (settings.memorySummary.isNotBlank()) {
                append("\n\n[Chat Memory]\n")
                append(expandMacros(settings.memorySummary, charName, userName))
            }
            if (settings.authorsNote.isNotBlank()) {
                append("\n\n[Author's Note]\n")
                append(expandMacros(settings.authorsNote, charName, userName))
            }
        }
    }

    fun resolveAgentAndModel(
        settings: OrbitChatSettings,
        prefs: OrbitPrefs,
        overrideModel: String = "",
    ): Triple<AgentConfig, String, String>? {
        val appSettings = Store.settings.value
        val requestedModel = overrideModel.trim()
            .ifBlank { settings.model.trim() }
            .ifBlank { prefs.defaultModel.trim() }

        // 1. Check Custom OpenAI-compatible proxies first
        val customProxies = appSettings.connectors.filter { it.kind == ConnectorKind.OPENAI }
        if (requestedModel.isNotBlank()) {
            val matchedProxy = customProxies.firstOrNull { c ->
                c.model.equals(requestedModel, ignoreCase = true) ||
                    c.id.equals(settings.agentId, ignoreCase = true) ||
                    requestedModel.equals("proxy:${c.id}", ignoreCase = true) ||
                    requestedModel.startsWith("${c.id}/", ignoreCase = true)
            }
            if (matchedProxy != null) {
                val proxyAgent = AgentConfig(
                    id = matchedProxy.id,
                    name = matchedProxy.name.ifBlank { matchedProxy.model.ifBlank { "Custom Proxy" } },
                    short = matchedProxy.name.ifBlank { "Proxy" },
                    maker = "Custom Proxy",
                    kind = ConnectorKind.OPENAI,
                    baseUrl = matchedProxy.baseUrl,
                    mark = "server",
                    good = "Custom OpenAI-compatible proxy",
                    accentHex = matchedProxy.accentHex,
                    builtin = false,
                    model = matchedProxy.model,
                )
                val cleanModel = if (requestedModel.startsWith("${matchedProxy.id}/", ignoreCase = true)) {
                    requestedModel.substringAfter('/')
                } else {
                    matchedProxy.model.ifBlank { requestedModel }
                }
                val key = Store.vault.get("conn:${matchedProxy.id}").ifBlank { Store.vault.get(matchedProxy.id) }
                return Triple(proxyAgent, cleanModel, key)
            }
        }

        // 2. Built-in Kimi / Codex routing inferred from requested model ID
        val agents = CatalogDefaults.builtinAgents
        val inferredAgentId = when {
            requestedModel.startsWith("kimi", ignoreCase = true) -> "kimi-oauth"
            requestedModel.startsWith("gpt-", ignoreCase = true) ||
                requestedModel.startsWith("codex", ignoreCase = true) ||
                Regex("^o[1-9]", RegexOption.IGNORE_CASE).containsMatchIn(requestedModel) -> "codex-oauth"
            else -> settings.agentId.ifBlank { prefs.defaultAgentId }
        }
        val agent = agents.firstOrNull { it.id == inferredAgentId }
            ?: agents.firstOrNull { isAgentReady(it) }
            ?: agents.firstOrNull()
            ?: return null
        val model = requestedModel
            .ifBlank { appSettings.models[agent.id].orEmpty() }
            .ifBlank { agent.model }
            .ifBlank { agent.models.firstOrNull().orEmpty() }
        val apiKey = Store.vault.get("agent:${agent.id}")
        return Triple(agent, model, apiKey)
    }

    private fun isAgentReady(agent: AgentConfig): Boolean = when (agent.kind) {
        ConnectorKind.DEMO, ConnectorKind.OLLAMA -> true
        ConnectorKind.ANTIGRAVITY_OAUTH, ConnectorKind.CODEX_OAUTH -> true
        else -> {
            if (agent.id == "kimi-oauth") Store.cookies.credentials("kimi").isNotEmpty()
            else Store.vault.get("agent:${agent.id}").isNotBlank()
        }
    }

    suspend fun summarizeSession(
        card: OrbitCard?,
        persona: OrbitPersona,
        session: OrbitChatSession,
        history: List<OrbitChatMessage>,
        prefs: OrbitPrefs,
        overrideModel: String = "",
        onDelta: suspend (String) -> Unit = {},
    ): Result<Pair<String, String>> {
        if (history.isEmpty()) return Result.failure(IllegalStateException("No messages to summarize yet"))
        val lastId = history.last().id
        val prevLastId = session.settings.lastSummarizedMsgId
        val prevSummary = session.settings.memorySummary.trim()
        if (prevSummary.isNotBlank() && prevLastId == lastId) {
            return Result.success(prevSummary to lastId)
        }
        val startIdx = if (prevLastId.isNotBlank()) {
            val found = history.indexOfFirst { it.id == prevLastId }
            if (found >= 0) found + 1 else 0
        } else 0
        val slice = history.subList(startIdx.coerceIn(0, history.size), history.size)
        if (slice.isEmpty()) return Result.success(prevSummary to lastId)

        val resolved = resolveAgentAndModel(session.settings, prefs, overrideModel)
            ?: return Result.failure(IllegalStateException("No AI account connected."))
        val (agent, model, apiKey) = resolved
        val charName = card?.name?.ifBlank { "Character" } ?: session.botName.ifBlank { "Character" }
        val userName = persona.name.ifBlank { "User" }

        val transcript = slice.joinToString("\n\n") { m ->
            val who = if (m.role == "user") userName else charName
            "$who: ${expandMacros(m.activeContent, charName, userName).take(2200)}"
        }.take(24_000)

        val system = "You are a concise roleplay memory archivist. Produce a clean, factual third-person memory summary (bullet points, under 280 words) capturing key events, locations, relationships, promises, inventory, and emotional state. Preserve established facts from any prior summary and integrate the new transcript seamlessly. Output ONLY the updated summary."
        val userPrompt = buildString {
            if (prevSummary.isNotBlank()) {
                append("Existing memory summary:\n")
                append(prevSummary)
                append("\n\nNew events to fold in:\n")
            } else {
                append("Roleplay transcript to summarize:\n")
            }
            append(transcript)
        }

        val acc = StringBuilder()
        return runCatching {
            val res = SseClient.streamTurn(
                agent = agent,
                apiKey = apiKey,
                model = model,
                system = system,
                messages = listOf(ChatMessage(role = "user", text = userPrompt)),
                tools = emptyList(),
                onDelta = { delta ->
                    acc.append(delta)
                    onDelta(acc.toString())
                },
            )
            val text = res.text.ifBlank { acc.toString() }.trim()
            if (text.isBlank()) error("Empty summary returned")
            text to lastId
        }
    }

    suspend fun generateReply(
        card: OrbitCard?,
        persona: OrbitPersona,
        session: OrbitChatSession,
        history: List<OrbitChatMessage>,
        prefs: OrbitPrefs,
        onDelta: suspend (String) -> Unit,
    ): Result<String> {
        val resolved = resolveAgentAndModel(session.settings, prefs)
            ?: return Result.failure(IllegalStateException("No AI account connected. Sign in to Kimi or Codex in Cookies first."))
        val (agent, model, apiKey) = resolved
        val charName = card?.name?.ifBlank { "Character" } ?: session.botName.ifBlank { "Character" }
        val userName = persona.name.ifBlank { "User" }
        val system = buildSystemPrompt(card, persona, session.settings, prefs)

        // Trim oldest messages if character budget exceeds rough context estimate
        val maxChars = (session.settings.contextSize.coerceIn(4000, 128000) * 3)
        val trimmed = ArrayList<ChatMessage>()
        var charCount = system.length
        for (m in history.asReversed()) {
            val text = expandMacros(m.activeContent, charName, userName)
            if (charCount + text.length > maxChars && trimmed.size >= 4) break
            trimmed.add(0, ChatMessage(role = if (m.role == "user") "user" else "assistant", text = text))
            charCount += text.length
        }

        val acc = StringBuilder()
        return runCatching {
            val res = SseClient.streamTurn(
                agent = agent,
                apiKey = apiKey,
                model = model,
                system = system,
                messages = trimmed,
                tools = emptyList(),
                onDelta = { delta ->
                    acc.append(delta)
                    onDelta(acc.toString())
                },
            )
            res.text.ifBlank { acc.toString() }
        }
    }

    fun createLocalSession(
        card: OrbitCard,
        persona: OrbitPersona,
        prefs: OrbitPrefs,
    ): Pair<OrbitChatSession, List<OrbitChatMessage>> {
        val now = System.currentTimeMillis()
        val sessionId = "local_${UUID.randomUUID().toString().take(12)}"
        val firstMsgText = expandMacros(card.firstMessage, card.name, persona.name)
        val initialMessages = if (firstMsgText.isNotBlank()) {
            listOf(
                OrbitChatMessage(
                    id = "m_${UUID.randomUUID().toString().take(8)}",
                    role = "assistant",
                    author = card.name,
                    avatar = card.avatar,
                    content = firstMsgText,
                    timestamp = now,
                ),
            )
        } else {
            emptyList()
        }
        val session = OrbitChatSession(
            id = sessionId,
            botId = card.id,
            botName = card.name,
            botAvatar = card.avatar,
            creatorName = card.creatorName,
            personaId = persona.id,
            lastMessagePreview = firstMsgText.take(120).replace('\n', ' '),
            messageCount = initialMessages.size,
            createdAt = now,
            updatedAt = now,
            settings = OrbitChatSettings(
                agentId = prefs.defaultAgentId,
                model = prefs.defaultModel,
                syncUpstream = prefs.autoSyncChats,
            ),
        )
        return Pair(session, initialMessages)
    }
}
