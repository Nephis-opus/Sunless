package app.sunless.mobile.ui.screens

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.LiveTurn
import app.sunless.mobile.data.MemoryBlock
import app.sunless.mobile.data.PendingApproval
import app.sunless.mobile.data.RoomEvent
import java.util.Locale

data class PlanStep(
    val text: String,
    val done: Boolean,
    val who: String,
)

data class ReceiptRow(
    val agentId: String,
    val turns: Int,
    val tokens: Long,
    val cost: Double,
    val ms: Long,
    val lastCacheAt: Long,
)

data class ReceiptSummary(
    val rows: List<ReceiptRow>,
    val totalCost: Double,
    val totalTokens: Long,
)

enum class PanelStatusTone { IDLE, RUN, WAIT }

data class PanelStatus(
    val tone: PanelStatusTone,
    val label: String,
)

object RoomPlanLogic {

    const val CACHE_TTL_MS = 5 * 60_000L

    private val CHECKLIST_ITEM = Regex("""^\s*[-*]\s+\[( |x|X)]\s+(.+?)\s*$""")
    private val TAG_PAREN = Regex("""\(([^)]*)\)""")
    private val AT_HANDLE = Regex("""@([\w-]+)""")
    private val BLOCK_ORDER = mapOf(
        "brief" to 0,
        "decisions" to 1,
        "files" to 2,
    )

    private data class MutableItem(
        val text: String,
        var check: Boolean,
    )

    private fun key(s: String): String = s.lowercase()
        .replace(Regex("[^a-z0-9 ]"), "")
        .replace(Regex("\\s+"), " ")
        .trim()
        .take(32)

    private fun same(a: String, b: String): Boolean {
        val x = key(a)
        val y = key(b)
        return x.isNotEmpty() && y.isNotEmpty() && (x.startsWith(y) || y.startsWith(x))
    }

    private fun named(text: String, crew: List<AgentConfig>): String? {
        val tags = TAG_PAREN.findAll(text).map { it.groupValues[1].lowercase() }.toList()
        val at = AT_HANDLE.find(text.lowercase())?.groupValues?.getOrNull(1)
        return crew.firstOrNull { a ->
            val shortClean = a.short.lowercase().replace(Regex("[^\\w ]"), "").trim()
            val wordRe = if (shortClean.isNotEmpty()) Regex("\\b${Regex.escape(shortClean)}\\b") else null
            at.equals(a.id, ignoreCase = true) ||
                (wordRe != null && tags.any { t -> wordRe.containsMatchIn(t) })
        }?.id
    }

    private fun whole(items: List<MutableItem>): Boolean =
        items.size >= 3 || items.count { !it.check } >= 2

    private fun foldChecklists(lists: List<MutableList<MutableItem>>): List<MutableList<MutableItem>> {
        val kept = mutableListOf<MutableList<MutableItem>>()
        for (items in lists) {
            if (items.isEmpty()) continue
            fun sharedCount(into: List<MutableItem>): Int =
                items.count { i -> into.any { j -> same(i.text, j.text) } }

            val covered = kept.firstOrNull { into -> sharedCount(into) == items.size }
            if (covered != null) {
                for (i in items) {
                    val hit = covered.firstOrNull { j -> same(j.text, i.text) }
                    if (hit != null) hit.check = i.check
                }
                continue
            }
            val fuller = kept.firstOrNull { into ->
                val sh = sharedCount(into)
                sh >= 2 && sh * 2 >= into.size
            }
            if (fuller != null) {
                fuller.clear()
                items.forEach { fuller.add(it.copy()) }
                continue
            }
            kept.add(items)
        }
        return kept
    }

    private fun checklists(text: String): List<MutableItem> {
        val lists = mutableListOf<MutableList<MutableItem>>()
        var open = false
        for (line in text.split('\n')) {
            val m = CHECKLIST_ITEM.matchEntire(line)
            if (m != null) {
                if (!open) lists.add(mutableListOf())
                lists.last().add(MutableItem(text = m.groupValues[2], check = m.groupValues[1] != " "))
                open = true
            } else if (line.trim().isNotEmpty()) {
                open = false
            }
        }
        val folded = foldChecklists(lists)
        return folded.lastOrNull(::whole) ?: folded.lastOrNull().orEmpty()
    }

    /**
     * Ports PC `shared/plan.ts` `plan(events, crew)` 1:1.
     */
    fun extractPlan(events: List<RoomEvent>, crew: List<AgentConfig> = emptyList()): List<PlanStep> {
        var steps = emptyList<PlanStep>()
        for (e in events) {
            steps = advancePlan(steps, e, crew)
        }
        return steps
    }

    private fun advancePlan(
        steps: List<PlanStep>,
        e: RoomEvent,
        crew: List<AgentConfig>,
    ): List<PlanStep> {
        val (who, rawText) = when (e) {
            is RoomEvent.Say -> e.who to e.text
            is RoomEvent.Hands -> e.to to e.answer
            else -> return steps
        }
        val items = checklists(rawText)
        if (items.isEmpty()) return steps
        if (whole(items)) {
            val before = steps.associateBy { key(it.text) }
            return items.map { i ->
                val prev = before[key(i.text)]
                val done = i.check || (prev?.done == true)
                val owner = named(i.text, crew)
                    ?: when {
                        prev?.done == true -> prev.who
                        done -> who
                        else -> prev?.who ?: who
                    }
                PlanStep(text = i.text, done = done, who = owner)
            }
        }
        val next = steps.toMutableList()
        for (i in items) {
            val idx = next.indexOfFirst { same(it.text, i.text) }
            if (idx >= 0 && i.check) {
                next[idx] = next[idx].copy(done = true, who = who)
            } else if (idx < 0 && !i.check && next.isNotEmpty()) {
                next.add(PlanStep(text = i.text, done = false, who = who))
            }
        }
        return next
    }

    fun sortMemoryBlocks(blocks: List<MemoryBlock>): List<MemoryBlock> =
        blocks.sortedWith(
            compareBy<MemoryBlock> { BLOCK_ORDER[it.title.lowercase()] ?: 3 }
                .thenByDescending { it.at },
        )

    fun estimateTokens(text: String): Int =
        if (text.isEmpty()) 0 else (text.length + 3) / 4

    fun behindCrewIds(
        block: MemoryBlock,
        crewIds: List<String>,
        seen: Map<String, Map<String, Int>>,
    ): List<String> = crewIds.filter { cid -> seen[cid]?.get(block.id) != block.v }

    fun savedDeltaTokens(savedFull: Long, savedSent: Long): Long =
        ((savedFull - savedSent).coerceAtLeast(0L) + 3L) / 4L

    fun buildReceipt(events: List<RoomEvent>): ReceiptSummary {
        data class Acc(
            var turns: Int = 0,
            var tokens: Long = 0,
            var cost: Double = 0.0,
            var ms: Long = 0,
            var lastCacheAt: Long = 0,
        )
        val byAgent = linkedMapOf<String, Acc>()
        for (e in events) {
            val (who, usage, ms) = when (e) {
                is RoomEvent.Say -> Triple(e.who, e.usage, e.ms)
                is RoomEvent.Hands -> Triple(e.to, e.usage, e.ms)
                else -> continue
            }
            if (usage == null) continue
            val tok = usage.input + usage.output + usage.cached + usage.written
            if (tok <= 0L && usage.cost <= 0.0) continue
            val acc = byAgent.getOrPut(who) { Acc() }
            acc.turns += 1
            acc.tokens += tok
            acc.cost += usage.cost
            acc.ms += ms
            if ((usage.cached > 0L || usage.written > 0L) && e.at > acc.lastCacheAt) {
                acc.lastCacheAt = e.at
            }
        }
        val rows = byAgent.entries
            .map { (id, a) ->
                ReceiptRow(
                    agentId = id,
                    turns = a.turns,
                    tokens = a.tokens,
                    cost = a.cost,
                    ms = a.ms,
                    lastCacheAt = a.lastCacheAt,
                )
            }
            .sortedWith(compareByDescending<ReceiptRow> { it.cost }.thenByDescending { it.tokens })
        return ReceiptSummary(
            rows = rows,
            totalCost = rows.sumOf { it.cost },
            totalTokens = rows.sumOf { it.tokens },
        )
    }

    fun panelStatus(
        pending: PendingApproval?,
        liveTurns: List<LiveTurn>,
        hasEvents: Boolean,
    ): PanelStatus = when {
        pending != null -> PanelStatus(PanelStatusTone.WAIT, "Waiting for you")
        liveTurns.isNotEmpty() -> PanelStatus(
            PanelStatusTone.RUN,
            liveTurns.first().now.ifBlank { "Working…" },
        )
        hasEvents -> PanelStatus(PanelStatusTone.IDLE, "Quiet")
        else -> PanelStatus(PanelStatusTone.IDLE, "Ready when you are")
    }

    fun formatCost(cost: Double): String = when {
        cost <= 0.0 -> "free"
        cost < 0.01 -> String.format(Locale.US, "$%.3f", cost)
        else -> String.format(Locale.US, "$%.2f", cost)
    }

    fun formatTokens(tokens: Long): String = when {
        tokens < 1_000L -> tokens.toString()
        tokens < 10_000L -> String.format(Locale.US, "%.1fk", tokens / 1_000.0)
        tokens < 1_000_000L -> "${(tokens / 1_000.0).toInt()}k"
        else -> String.format(Locale.US, "%.1fM", tokens / 1_000_000.0)
    }

    fun formatSeconds(ms: Long): String {
        val sec = (ms / 1_000.0).coerceAtLeast(0.0)
        return when {
            sec < 10.0 -> String.format(Locale.US, "%.1fs", sec)
            else -> "${sec.toInt()}s"
        }
    }

    fun formatMmSs(remainingMs: Long): String {
        val totalSec = (remainingMs.coerceAtLeast(0L) / 1_000L).toInt()
        val m = totalSec / 60
        val s = totalSec % 60
        return String.format(Locale.US, "%d:%02d", m, s)
    }
}
