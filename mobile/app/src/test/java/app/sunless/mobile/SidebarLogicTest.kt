package app.sunless.mobile

import app.sunless.mobile.data.Access
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.ui.screens.SearchGroup
import app.sunless.mobile.ui.screens.buildSidebarSearchEntries
import app.sunless.mobile.ui.screens.chat.MOBILE_PLAYBOOKS
import app.sunless.mobile.ui.screens.filterSidebarSearch
import app.sunless.mobile.ui.screens.formatCompactAgo
import app.sunless.mobile.ui.screens.partitionSidebarRooms
import app.sunless.mobile.ui.screens.searchEventsForQuery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SidebarLogicTest {

    @Test
    fun formatCompactAgoMatchesDesktopFormat() {
        val now = 1_700_000_000_000L
        assertEquals("now", formatCompactAgo(now - 10_000L, now))
        assertEquals("5m", formatCompactAgo(now - 5 * 60_000L, now))
        assertEquals("5h", formatCompactAgo(now - 5 * 3_600_000L, now))
        assertEquals("2d", formatCompactAgo(now - 2 * 86_400_000L, now))
    }

    @Test
    fun partitionSidebarRoomsPutsPinnedFirstAndSplitsArchived() {
        val rooms = listOf(
            RoomMeta(id = "r1", name = "Old unpinned", created = 1, updated = 100, crew = listOf("claude-api"), pinned = false, archived = false),
            RoomMeta(id = "r2", name = "Archived", created = 1, updated = 500, crew = listOf("claude-api"), pinned = true, archived = true),
            RoomMeta(id = "r3", name = "Recent unpinned", created = 1, updated = 400, crew = listOf("claude-api"), pinned = false, archived = false),
            RoomMeta(id = "r4", name = "Pinned older", created = 1, updated = 200, crew = listOf("claude-api"), pinned = true, archived = false),
        )
        val part = partitionSidebarRooms(rooms)
        assertEquals(listOf("r4", "r3", "r1"), part.active.map { it.id })
        assertEquals(listOf("r2"), part.archived.map { it.id })
    }

    @Test
    fun searchEventsFindsAcrossRoomsWithSnippetAndLimit() {
        val r1 = RoomMeta(id = "r1", name = "Launch Sprint", created = 1, updated = 300, crew = listOf("claude-api"))
        val r2 = RoomMeta(id = "r2", name = "Database Audit", created = 1, updated = 200, crew = listOf("gemini-api"))
        val events = mapOf(
            "r1" to listOf(
                RoomEvent.You(id = "e1", at = 100, text = "Check OAuth token refresh behavior"),
                RoomEvent.Say(id = "e2", at = 110, who = "claude-api", text = "Fixed the OAuth refresh race condition cleanly."),
            ),
            "r2" to listOf(
                RoomEvent.Hands(id = "e3", at = 200, from = "claude-api", to = "gemini-api", ask = "Audit oauth index", answer = "Looks clean"),
            ),
        )
        val hits = searchEventsForQuery(
            rooms = listOf(r1, r2),
            eventsByRoom = { events[it].orEmpty() },
            query = "oauth",
        )
        assertEquals(2, hits.size)
        assertEquals("r1", hits[0].roomId)
        assertEquals("e2", hits[0].eventId)
        assertTrue(hits[0].snippet.contains("OAuth", ignoreCase = true))
        assertEquals("r2", hits[1].roomId)
    }

    @Test
    fun filterSidebarSearchCapsInitialRoomsAndOrdersGroups() {
        val rooms = (1..10).map { i ->
            RoomMeta(
                id = "r$i",
                name = "Room $i",
                created = 1,
                updated = i.toLong() * 1000L,
                crew = listOf("claude-api"),
                access = Access.WORKSPACE,
            )
        }
        val entries = buildSidebarSearchEntries(
            rooms = rooms,
            runtimes = mapOf("r10" to RoomRuntime(busy = true)),
            packs = CatalogDefaults.packs,
            playbooks = MOBILE_PLAYBOOKS,
            isDark = true,
            waitingCount = 0,
            nowMs = 12_000L,
        )

        val initial = filterSidebarSearch(entries, emptyList(), "")
        val initialRooms = initial.filter { it.group == SearchGroup.ROOMS }
        assertEquals(6, initialRooms.size)
        assertEquals("working", initialRooms.first().hint)
        // Group ordering matches Desktop Palette: ROOMS -> GO_TO -> PLAYBOOKS -> ACTIONS
        val firstGoToIdx = initial.indexOfFirst { it.group == SearchGroup.GO_TO }
        val lastRoomIdx = initial.indexOfLast { it.group == SearchGroup.ROOMS }
        assertTrue(lastRoomIdx < firstGoToIdx)

        val filtered = filterSidebarSearch(entries, emptyList(), "cookie")
        assertTrue(filtered.any { it.label == "Cookie stacker" && it.group == SearchGroup.GO_TO })
        val filteredModels = filterSidebarSearch(entries, emptyList(), "models")
        assertTrue(filteredModels.any { it.label == "Models" && it.group == SearchGroup.GO_TO })
    }
}
