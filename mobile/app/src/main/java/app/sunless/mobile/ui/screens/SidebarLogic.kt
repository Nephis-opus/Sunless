package app.sunless.mobile.ui.screens

import app.sunless.mobile.data.Pack
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.ui.screens.chat.MobilePlaybook
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Compact relative timestamp matching HySails Desktop (`src/lib/desk.ts` `ago()`):
 * `< 45s` -> `now`, `< 60m` -> `Nm`, `< 24h` -> `Nh`, `< 7d` -> `Nd`, else `MMM d`.
 */
fun formatCompactAgo(updatedMs: Long, nowMs: Long = System.currentTimeMillis()): String {
    val s = ((nowMs - updatedMs).coerceAtLeast(0L)) / 1000.0
    return when {
        s < 45.0 -> "now"
        s < 3600.0 -> "${s.div(60.0).roundToInt().coerceAtLeast(1)}m"
        s < 86400.0 -> "${s.div(3600.0).roundToInt().coerceAtLeast(1)}h"
        s < 604800.0 -> "${s.div(86400.0).roundToInt().coerceAtLeast(1)}d"
        else -> SimpleDateFormat("MMM d", Locale.US).format(Date(updatedMs))
    }
}

data class PartitionedRooms(
    val active: List<RoomMeta>,
    val archived: List<RoomMeta>,
)

/**
 * Splits rooms 1:1 matching Desktop (`src/App.tsx`):
 * Pinned active rooms lead (newest updated first), then unpinned active rooms (newest updated first),
 * and archived rooms form a separate collapsible section.
 */
fun partitionSidebarRooms(rooms: List<RoomMeta>): PartitionedRooms {
    val active = rooms
        .filter { !it.archived }
        .sortedWith(
            compareByDescending<RoomMeta> { it.pinned }
                .thenByDescending { it.updated },
        )
    val archived = rooms
        .filter { it.archived }
        .sortedByDescending { it.updated }
    return PartitionedRooms(active = active, archived = archived)
}

enum class SearchGroup(val label: String) {
    ROOMS("Rooms"),
    MESSAGES("Messages"),
    PLAYBOOKS("Playbooks"),
    GO_TO("Go to"),
    ACTIONS("Actions"),
}

data class MessageSearchHit(
    val roomId: String,
    val roomName: String,
    val eventId: String,
    val snippet: String,
    val at: Long,
)

sealed interface SearchAction {
    data object NewRoom : SearchAction
    data class OpenRoom(val roomId: String) : SearchAction
    data class NavigateTab(val tabId: String) : SearchAction
    data class CreateFromPack(val packId: String) : SearchAction
    data class CreateFromPlaybook(val title: String, val prompt: String) : SearchAction
    data object ToggleTheme : SearchAction
    data class SetDefaultAccess(val modeName: String) : SearchAction
}

data class SearchEntry(
    val key: String,
    val group: SearchGroup,
    val label: String,
    val hint: String,
    val action: SearchAction,
)

/**
 * Extracts a concise single-line snippet centered around the first search term.
 */
private fun snippetAround(raw: String, tokens: List<String>): String {
    val flat = raw.replace(Regex("""\s+"""), " ").trim()
    if (flat.length <= 96) return flat
    val firstTok = tokens.firstOrNull { flat.contains(it, ignoreCase = true) } ?: return flat.take(93) + "…"
    val idx = flat.indexOf(firstTok, ignoreCase = true).coerceAtLeast(0)
    val start = (idx - 28).coerceAtLeast(0)
    val end = (start + 96).coerceAtMost(flat.length)
    val prefix = if (start > 0) "…" else ""
    val suffix = if (end < flat.length) "…" else ""
    return "$prefix${flat.substring(start, end).trim()}$suffix"
}

/**
 * Full-history search across room transcripts matching Desktop's `search` index behavior.
 */
fun searchEventsForQuery(
    rooms: List<RoomMeta>,
    eventsByRoom: (String) -> List<RoomEvent>,
    query: String,
    limit: Int = 8,
): List<MessageSearchHit> {
    val trimmed = query.trim()
    if (trimmed.length < 2) return emptyList()
    val tokens = trimmed.lowercase().split(Regex("""\s+""")).filter { it.isNotEmpty() }
    if (tokens.isEmpty()) return emptyList()

    val hits = mutableListOf<MessageSearchHit>()
    val sortedRooms = rooms.sortedByDescending { it.updated }
    for (room in sortedRooms) {
        val events = eventsByRoom(room.id)
        for (i in events.indices.reversed()) {
            val ev = events[i]
            val body = when (ev) {
                is RoomEvent.You -> ev.text
                is RoomEvent.Say -> ev.text
                is RoomEvent.Hands -> "${ev.ask}\n${ev.answer}"
                is RoomEvent.Note -> ev.text
                is RoomEvent.Image -> ev.prompt.ifBlank { "Generated image" }
                is RoomEvent.Pick -> ""
            }
            if (body.isBlank()) continue
            val lower = body.lowercase()
            if (tokens.all { lower.contains(it) }) {
                hits += MessageSearchHit(
                    roomId = room.id,
                    roomName = room.name,
                    eventId = ev.id,
                    snippet = snippetAround(body, tokens),
                    at = ev.at,
                )
                break
            }
        }
        if (hits.size >= limit) break
    }
    return hits.take(limit)
}

fun buildSidebarSearchEntries(
    rooms: List<RoomMeta>,
    runtimes: Map<String, RoomRuntime>,
    packs: List<Pack>,
    playbooks: List<MobilePlaybook>,
    isDark: Boolean,
    waitingCount: Int,
    nowMs: Long = System.currentTimeMillis(),
): List<SearchEntry> {
    val partitioned = partitionSidebarRooms(rooms)
    val orderedRooms = partitioned.active + partitioned.archived

    val roomEntries = orderedRooms.map { r ->
        val rt = runtimes[r.id]
        val hint = when {
            rt?.pending != null -> "needs you"
            rt?.busy == true -> "working"
            r.archived -> "archived · ${formatCompactAgo(r.updated, nowMs)}"
            else -> formatCompactAgo(r.updated, nowMs)
        }
        SearchEntry(
            key = "r_${r.id}",
            group = SearchGroup.ROOMS,
            label = r.name,
            hint = hint,
            action = SearchAction.OpenRoom(r.id),
        )
    }

    val goToEntries = buildList {
        add(SearchEntry("g_orbit", SearchGroup.GO_TO, "Orbit", "Discover, Library & RP", SearchAction.NavigateTab("orbit:discover")))
        add(SearchEntry("g_creator", SearchGroup.GO_TO, "Creator Hub", "Characters, Scripts & Templates", SearchAction.NavigateTab("creator:characters")))
        add(SearchEntry("g_loregate", SearchGroup.GO_TO, "Loregate", "Watch, Wiki & Music", SearchAction.NavigateTab("loregate")))
        add(SearchEntry("g_browser", SearchGroup.GO_TO, "Browser", "Built-in web browser", SearchAction.NavigateTab("browser")))
        add(SearchEntry("g_models", SearchGroup.GO_TO, "Models", "Catalog & reasoning tiers", SearchAction.NavigateTab("models")))
        add(SearchEntry("g_cookies", SearchGroup.GO_TO, "Cookie stacker", "Stack Gemini, Kimi, Antigravity & Codex accounts", SearchAction.NavigateTab("cookies")))
        add(SearchEntry("g_access", SearchGroup.GO_TO, "Access", "Local OpenAI /v1 phone gateway", SearchAction.NavigateTab("access")))
        if (waitingCount > 0) {
            add(SearchEntry("g_waiting", SearchGroup.GO_TO, "Needs you", "$waitingCount waiting", SearchAction.NavigateTab("waiting")))
        }
        add(SearchEntry("g_agents", SearchGroup.GO_TO, "Agents", "Connected agents, models & budgets", SearchAction.NavigateTab("crew")))
        add(SearchEntry("g_settings", SearchGroup.GO_TO, "Settings", "Theme, defaults & tools", SearchAction.NavigateTab("settings")))
    }

    val playbookEntries = packs.map { p ->
        SearchEntry(
            key = "pack_${p.id}",
            group = SearchGroup.PLAYBOOKS,
            label = p.name,
            hint = p.line,
            action = SearchAction.CreateFromPack(p.id),
        )
    } + playbooks.map { pb ->
        SearchEntry(
            key = "pb_${pb.id}",
            group = SearchGroup.PLAYBOOKS,
            label = pb.name,
            hint = "${pb.field} · ${pb.line}",
            action = SearchAction.CreateFromPlaybook(pb.name, pb.prompt),
        )
    }

    val actionEntries = listOf(
        SearchEntry("a_new", SearchGroup.ACTIONS, "New room", "Start a fresh chat", SearchAction.NewRoom),
        SearchEntry(
            key = "a_theme",
            group = SearchGroup.ACTIONS,
            label = if (isDark) "Switch to light" else "Switch to dark",
            hint = "Appearance",
            action = SearchAction.ToggleTheme,
        ),
        SearchEntry("a_mode_plan", SearchGroup.ACTIONS, "Mode: Plan", "Read and plan only", SearchAction.SetDefaultAccess("plan")),
        SearchEntry("a_mode_ask", SearchGroup.ACTIONS, "Mode: Ask", "Changes wait for your OK", SearchAction.SetDefaultAccess("ask")),
        SearchEntry("a_mode_auto", SearchGroup.ACTIONS, "Mode: Auto", "Free inside the folder", SearchAction.SetDefaultAccess("workspace")),
        SearchEntry("a_mode_full", SearchGroup.ACTIONS, "Mode: Full access", "Full device folder access", SearchAction.SetDefaultAccess("full")),
    )

    return roomEntries + goToEntries + playbookEntries + actionEntries
}

/**
 * Filters commands + transcript hits and orders groups identically to Desktop `Palette.tsx`.
 */
fun filterSidebarSearch(
    entries: List<SearchEntry>,
    hits: List<MessageSearchHit>,
    query: String,
): List<SearchEntry> {
    val needle = query.trim().lowercase()
    val tokens = if (needle.isEmpty()) emptyList() else needle.split(Regex("""\s+""")).filter { it.isNotEmpty() }

    val matchedEntries = if (tokens.isEmpty()) {
        val roomsCap = entries.filter { it.group == SearchGroup.ROOMS }.take(6)
        entries.filter { it.group != SearchGroup.ROOMS } + roomsCap
    } else {
        entries.filter { e ->
            val haystack = "${e.label} ${e.hint}".lowercase()
            tokens.all { haystack.contains(it) }
        }
    }

    val hitEntries = hits.take(8).map { h ->
        SearchEntry(
            key = "hit_${h.roomId}_${h.eventId}",
            group = SearchGroup.MESSAGES,
            label = h.snippet,
            hint = h.roomName,
            action = SearchAction.OpenRoom(h.roomId),
        )
    }

    val combined = matchedEntries + hitEntries
    return SearchGroup.entries.flatMap { group -> combined.filter { it.group == group } }
}
