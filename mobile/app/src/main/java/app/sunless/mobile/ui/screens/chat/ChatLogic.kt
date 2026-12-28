package app.sunless.mobile.ui.screens.chat

import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Ledger
import app.sunless.mobile.data.LiveTurn
import app.sunless.mobile.data.Pack
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.effectiveToday
import app.sunless.mobile.engine.RouterAndPrices
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class MobilePlaybook(
    val id: String,
    val name: String,
    val field: String,
    val line: String,
    val prompt: String,
)

val MOBILE_PLAYBOOKS: List<MobilePlaybook> = listOf(
    MobilePlaybook(
        id = "feature",
        name = "Build a feature",
        field = "Build",
        line = "Plan, build, test and show it working",
        prompt = "Build this: what I describe next.\n\nRead the context first, write a short checklist plan, build it in clean steps, and verify it works.",
    ),
    MobilePlaybook(
        id = "bug",
        name = "Fix a bug",
        field = "Fix",
        line = "Reproduce, find the root cause, fix and verify",
        prompt = "Fix this bug: what goes wrong.\n\nIdentify the root cause rather than a symptom, propose the smallest safe fix, and explain how to verify it.",
    ),
    MobilePlaybook(
        id = "review",
        name = "Review changes",
        field = "Ship",
        line = "Second pair of eyes for bugs, edge cases and risk",
        prompt = "Review these changes as a strict senior reviewer. Look for bugs, race conditions, lifecycle leaks, missing tests, and unclear names.",
    ),
    MobilePlaybook(
        id = "deep",
        name = "Deep research",
        field = "Research",
        line = "Structured answer, evidence, and open questions",
        prompt = "Research this topic deeply. Break it into 3–5 deciding questions, cite primary evidence, note disagreements, and finish with a crisp summary.",
    ),
    MobilePlaybook(
        id = "compare",
        name = "Compare options",
        field = "Research",
        line = "Decision criteria, trade-offs, clear recommendation",
        prompt = "Compare these options using concrete criteria, clear trade-offs, and a recommendation stating when each choice wins.",
    ),
    MobilePlaybook(
        id = "landing",
        name = "Interactive page",
        field = "Design",
        line = "Build a self-contained HTML preview in this chat",
        prompt = "Design a responsive, self-contained HTML+CSS+JS micro-app inside a ```html block so I can preview it live on device.",
    ),
    MobilePlaybook(
        id = "tests",
        name = "Add tests",
        field = "Test",
        line = "Cover critical behaviour and failure modes",
        prompt = "Write focused unit and edge-case tests covering the highest-risk behaviours and failure modes.",
    ),
    MobilePlaybook(
        id = "onboard",
        name = "Explain codebase",
        field = "Learn",
        line = "Architecture map, data flow, and where to start",
        prompt = "Explain this codebase clearly: core architecture, data flow between modules, key entry points, and subtle gotchas.",
    ),
    MobilePlaybook(
        id = "edit",
        name = "Tighten writing",
        field = "Write",
        line = "Clearer and shorter without losing the voice",
        prompt = "Edit this text for clarity and brevity while keeping the original voice. Remove filler and strengthen concrete phrasing.",
    ),
)

data class ComposerSuggestion(
    val key: String,
    val label: String,
    val hint: String,
    val insert: String,
    val replaceStart: Int,
    val mark: String? = null,
    val isPlaybook: Boolean = false,
)

/**
 * 1:1 port of modelName() from HySails Desktop (src/ui/ModelPicker.tsx).
 */
fun formatModelName(id: String): String = RouterAndPrices.modelName(id)

/**
 * Empty hero shows until the user or an agent speaks (ignores automatic system notes).
 */
fun isConversationEmpty(events: List<RoomEvent>, liveTurns: List<LiveTurn>): Boolean =
    liveTurns.isEmpty() && events.none { it is RoomEvent.You || it is RoomEvent.Say || it is RoomEvent.Hands || it is RoomEvent.Image }

fun shortAccessLabel(access: Access): String = when (access) {
    Access.FULL -> "Full"
    else -> access.label
}

fun unavailableReason(
    agent: AgentConfig,
    readyIds: Set<String>,
    ledger: Ledger? = null,
    budgets: Map<String, Double> = emptyMap(),
    nowMs: Long = System.currentTimeMillis(),
): String? {
    if (!agent.enabled) return "Turned off"
    val spent = ledger?.spent?.get(agent.id)
    if (spent != null && spent.until > nowMs) {
        val remainMin = ((spent.until - nowMs) / 60_000L).coerceAtLeast(1L)
        return "Limit (${remainMin}m left)"
    }
    val budget = budgets[agent.id] ?: 0.0
    val spentToday = ledger?.effectiveToday()?.get(agent.id)?.cost ?: 0.0
    if (budget > 0.0 && spentToday >= budget) return "Daily cap reached"
    if (agent.id !in readyIds) return "Not set up"
    return null
}

fun computeComposerSuggestions(
    text: String,
    cursor: Int,
    crew: List<String>,
    agents: List<AgentConfig>,
    readyIds: Set<String>,
    packs: List<Pack>,
    activePackId: String?,
): List<ComposerSuggestion> {
    val safeCursor = cursor.coerceIn(0, text.length)
    val before = text.substring(0, safeCursor)

    val mention = Regex("""(^|\s)@([\w-]*)$""").find(before)
    if (mention != null) {
        val q = mention.groupValues[2].lowercase()
        val byId = agents.associateBy { it.id }
        val inCrew = crew.mapNotNull { byId[it] }
        val others = agents.filter { it.id in readyIds && it.enabled && it.id !in crew }
        val start = safeCursor - mention.groupValues[2].length - 1
        return (inCrew + others)
            .filter { a ->
                a.id.lowercase().startsWith(q) ||
                    a.short.lowercase().startsWith(q) ||
                    a.name.lowercase().startsWith(q)
            }
            .take(8)
            .map { a ->
                val inRoom = a.id in crew
                ComposerSuggestion(
                    key = "m_${a.id}",
                    label = a.short,
                    hint = if (inRoom) a.good else "Joins for this message · ${a.good}",
                    insert = "@${a.id} ",
                    replaceStart = start,
                    mark = a.mark,
                )
            }
    }

    val slash = Regex("""^/([\w -]*)$""").find(before)
    if (slash != null) {
        val q = slash.groupValues[1].lowercase()
        val packIdeas = packs.firstOrNull { it.id == activePackId }?.ideas.orEmpty().mapIndexed { idx, idea ->
            ComposerSuggestion(
                key = "idea_$idx",
                label = "Room starter",
                hint = idea,
                insert = idea,
                replaceStart = 0,
                isPlaybook = true,
            )
        }
        val playbooks = MOBILE_PLAYBOOKS.map { p ->
            ComposerSuggestion(
                key = "pb_${p.id}",
                label = p.name,
                hint = "${p.field} · ${p.line}",
                insert = p.prompt,
                replaceStart = 0,
                isPlaybook = true,
            )
        }
        return (packIdeas + playbooks)
            .filter { s -> q.isBlank() || s.label.lowercase().contains(q) || s.hint.lowercase().contains(q) }
            .take(8)
    }

    return emptyList()
}

fun resolveSendTargets(
    text: String,
    explicitTargets: List<String>,
    arenaMode: Boolean,
    agents: List<AgentConfig>,
): List<String> {
    if (arenaMode) return emptyList()
    val mentioned = Regex("""(?:^|\s)@([A-Za-z0-9._-]+)""").findAll(text).mapNotNull { m ->
        val token = m.groupValues[1]
        agents.firstOrNull { a ->
            a.id.equals(token, ignoreCase = true) ||
                a.short.equals(token, ignoreCase = true) ||
                a.mark.equals(token, ignoreCase = true)
        }?.id
    }.toList()
    return (explicitTargets + mentioned).distinct()
}

/**
 * Strips inline `@handle: ...` crew handoff commands while a turn streams, matching Room.tsx.
 */
fun cleanLiveStreamingText(raw: String): String = raw
    .replace(Regex("""(^|\n)@[\w.-]+:[^\n]*(?=\n|$)"""), "")
    .replace(Regex("""(^|\n)@[\w.-]*:?[^\n]*$"""), "")
    .trimEnd()

fun formatClockTime(atMs: Long): String =
    SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(atMs))

fun formatElapsedClock(sinceMs: Long, nowMs: Long = System.currentTimeMillis()): String {
    val sec = ((nowMs - sinceMs) / 1000L).coerceAtLeast(0L)
    val m = sec / 60L
    val s = sec % 60L
    return "$m:${s.toString().padStart(2, '0')}"
}

fun formatCompactSize(bytes: Long): String = when {
    bytes <= 0L -> ""
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> "${(bytes / 1024L).coerceAtLeast(1L)} KB"
    else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
}
