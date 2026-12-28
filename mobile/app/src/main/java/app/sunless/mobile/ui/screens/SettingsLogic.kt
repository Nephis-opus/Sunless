package app.sunless.mobile.ui.screens

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.ConnectorKind

/**
 * Pure state helpers for the HySails mobile Settings screen.
 */
object SettingsLogic {

    data class Choice(val id: String, val label: String)

    val themeModeChoices: List<Choice> = listOf(
        Choice("dark", "Dark"),
        Choice("light", "Light"),
        Choice("dusk", "Dusk"),
        Choice("oled", "OLED"),
    )

    /**
     * Agents eligible to appear in Default crew and Main agent pickers.
     */
    fun usableDefaultAgents(
        agents: List<AgentConfig>,
        readyIds: Set<String>,
        demoMode: Boolean,
    ): List<AgentConfig> = agents.filter { agent ->
        agent.enabled &&
            agent.id in readyIds &&
            (demoMode || agent.kind != ConnectorKind.DEMO)
    }

    /**
     * Toggles [agentId] in [current]. When [minOneIn] is supplied and non-empty,
     * prevents removing the last remaining usable agent so new rooms stay staffed.
     */
    fun toggleDefaultCrew(
        current: List<String>,
        agentId: String,
        minOneIn: Set<String>? = null,
    ): List<String> {
        if (agentId !in current) return current + agentId
        val next = current - agentId
        if (!minOneIn.isNullOrEmpty() && next.none { it in minOneIn }) {
            return current
        }
        return next
    }

    /**
     * Promotes [agentId] to lead position (index 0) and switches routing to `"order"`,
     * or passes `null` to return to `"best"` (`Auto (Elo)`).
     */
    fun promoteMainAgent(
        currentCrew: List<String>,
        agentId: String?,
    ): Pair<List<String>, String> {
        if (agentId == null) return currentCrew to "best"
        val nextCrew = listOf(agentId) + currentCrew.filter { it != agentId }
        return nextCrew to "order"
    }

    /**
     * Returns which agent chip is selected under Main agent (`null` means `Auto (Elo)`).
     */
    fun resolvedMainAgentId(
        routeMode: String,
        defaultCrew: List<String>,
        usable: List<AgentConfig>,
    ): String? {
        if (routeMode != "order") return null
        val usableIds = usable.mapTo(HashSet()) { it.id }
        return defaultCrew.firstOrNull { it in usableIds } ?: usable.firstOrNull()?.id
    }

    /**
     * Extracts a compact host label from a connector URL for hairline rows.
     */
    fun shortHost(url: String): String = url
        .removePrefix("https://")
        .removePrefix("http://")
        .substringBefore('/')
        .ifBlank { url }

    /**
     * Compacts long internal Android paths while preserving the trailing directory segments.
     */
    fun shortPathLabel(path: String, maxChars: Int = 40): String {
        if (path.length <= maxChars) return path
        val parts = path.split('/').filter { it.isNotEmpty() }
        if (parts.size <= 2) return "…/${path.takeLast((maxChars - 2).coerceAtLeast(1))}"
        val tail = parts.takeLast(2).joinToString("/")
        val candidate = "…/$tail"
        return if (candidate.length <= maxChars) candidate
        else "…/${tail.takeLast((maxChars - 2).coerceAtLeast(1))}"
    }
}
