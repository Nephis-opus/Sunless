package app.sunless.mobile.engine

import app.sunless.mobile.data.Access
import app.sunless.mobile.data.Act
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.Pack
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta

object ContextBuilder {
    const val STEP = 12
    private const val BUDGET = 24_000

    fun protocol(
        meta: RoomMeta,
        me: AgentConfig,
        crew: List<AgentConfig>,
        pack: Pack?,
        habitIds: List<String>,
        mainId: String,
        workspaceSnapshot: String = "",
        promptToolSpec: String = "",
        allowHandoffs: Boolean = true,
    ): String {
        val accessLine = when (meta.access) {
            Access.PLAN -> "Plan. Read only: do not write files or fetch URLs unless inspecting approved read-only resources."
            Access.ASK -> "Ask. Read files freely; writes and web fetches require the person's approval."
            Access.WORKSPACE -> "Auto. Read and write inside the user's selected Android SAF workspace."
            Access.FULL -> "Full. Full phone storage access (/storage/emulated/0) and shell without asking. Keep destructive actions safe. Note: Android OS restricts /storage/emulated/0/Android/data and /Android/obb without root; inform the user simply if they ask for those restricted paths."
        }
        val mates = crew.filter { it.id != me.id }.map {
            "- @${it.id} (${it.short}, ${it.maker}): ${it.good}"
        }
        val habits = CatalogDefaults.habits.filter { it.id in habitIds }.map { "- ${it.rule}" }

        return buildList {
            add("You are ${me.short}, collaborating inside a HySails mobile room with the user and other AI agents.")
            val workspaceDesc = meta.workspaceLabel ?: if (meta.access == Access.FULL) "Phone storage (/storage/emulated/0)" else "In-app only (no folder attached)"
            add("Room: ${meta.name}. Workspace: $workspaceDesc. Access: $accessLine")
            if (mates.isNotEmpty()) {
                add("Your crew:\n${mates.joinToString("\n")}")
            } else {
                add("You are working solo in this room.")
            }
            add(
                buildList {
                    add("How the room works:")
                    if (mates.isNotEmpty() && mainId == me.id && allowHandoffs) {
                        add("- You are the lead agent. Handle tasks directly unless a crewmate is clearly stronger, then call ask_crewmate or write a standalone line '@agent-id: question'.")
                    }
                    if (mates.isNotEmpty()) {
                        add("- Crewmate replies (both ask_crewmate handoffs and prior turns in the room) are already visible to the user in chat. Never quote, paraphrase, or repeat what another agent said—only give your own reply or synthesis.")
                    }
                    if (meta.access == Access.FULL) {
                        add("- In Full access mode, you have access to phone storage (/storage/emulated/0) and installed apps (`list_apps`, `uninstall_app`). Note that Android OS protects Android/data and Android/obb without root; if a task asks for them, inform the user directly that Android OS restricts Android/data without root.")
                    }
                    add("- Save enduring decisions or key notes via the remember tool so crewmates get shared memory without replaying the whole thread.")
                    add("- When building visual web pages or interactive widgets, provide a complete ```html fenced block (or write_file *.html) so the phone shows a 1-tap live preview.")
                    add("- Keep replies mobile-scannable: lead with the answer, avoid filler.")
                }.joinToString("\n"),
            )
            if (promptToolSpec.isNotBlank()) {
                add(promptToolSpec)
            } else if (workspaceSnapshot.isNotBlank()) {
                val snapLabel = meta.workspaceLabel ?: if (meta.access == Access.FULL) "Phone storage (/storage/emulated/0)" else "attached folder"
                add("Workspace files ($snapLabel):\n$workspaceSnapshot")
            }
            add(A2UIParser.PROMPT_SPEC)
            if (pack != null) add("Room focus (${pack.name}): ${pack.brief}")
            if (habits.isNotEmpty()) add("User habits:\n${habits.joinToString("\n")}")
            val prevSeen = meta.seen[me.id].orEmpty()
            val unseen = meta.blocks.filter { prevSeen[it.id] != it.v }.takeLast(10)
            if (unseen.isNotEmpty()) {
                val memLines = unseen.joinToString("\n") { "- [${it.title}]: ${it.text}" }
                add("Updated shared room memory (delta since your last turn):\n$memLines")
            }
        }.joinToString("\n\n")
    }

    private fun formatActs(acts: List<Act>): String {
        if (acts.isEmpty()) return ""
        val summary = acts.takeLast(8).joinToString("; ") { a ->
            when (a) {
                is Act.Edit -> "edited ${a.path}"
                is Act.Tool -> "${a.name} ${a.detail}"
                is Act.AgentStep -> "asked @${a.to}: ${a.task}"
            }
        }
        return "\n  [$summary]"
    }

    /**
     * Converts room events into fixed-step cache-friendly history chunks (oldest first),
     * matching HySails's STEP=12 windowing so prefix KV caches stay hot across turns.
     */
    fun conversationBlocks(
        events: List<RoomEvent>,
        agentNames: Map<String, String>,
    ): List<ChatMessage> {
        val recentAttachedYouIds = events.asReversed()
            .asSequence()
            .filterIsInstance<RoomEvent.You>()
            .filter { it.attachments.isNotEmpty() }
            .take(3)
            .map { it.id }
            .toSet()

        val raw = events.mapNotNull { e ->
            when (e) {
                is RoomEvent.You -> {
                    if (e.attachments.isEmpty() || e.id in recentAttachedYouIds) {
                        ChatMessage(role = "user", text = e.text, attachments = e.attachments)
                    } else {
                        val note = e.attachments.joinToString(", ") { it.name }
                        ChatMessage(role = "user", text = "${e.text}\n[Previously attached: $note]")
                    }
                }
                is RoomEvent.Say -> {
                    if (e.error != null && e.text.isBlank()) null
                    else ChatMessage(role = "assistant", text = "${agentNames[e.who] ?: e.who}: ${e.text}${formatActs(e.acts)}")
                }
                is RoomEvent.Hands -> {
                    val f = agentNames[e.from] ?: e.from
                    val t = agentNames[e.to] ?: e.to
                    ChatMessage(role = "assistant", text = "$t answered $f (\"${e.ask}\"): ${e.answer}${formatActs(e.acts)}")
                }
                is RoomEvent.Pick -> ChatMessage(role = "user", text = "[User preferred ${agentNames[e.who] ?: e.who}'s response]")
                is RoomEvent.Image -> ChatMessage(role = "assistant", text = "${agentNames[e.by] ?: e.by} generated an image${if (e.prompt.isNotBlank()) ": ${e.prompt.take(160)}" else ""}")
                is RoomEvent.Note -> null
            }
        }
        if (raw.isEmpty()) return emptyList()

        // Drop oldest STEP-sized blocks if total characters exceed prompt budget
        var startIdx = 0
        var total = raw.sumOf { it.text.length }
        while (total > BUDGET && startIdx + STEP < raw.size) {
            for (i in startIdx until (startIdx + STEP)) {
                total -= raw[i].text.length
            }
            startIdx += STEP
        }
        return raw.subList(startIdx, raw.size)
    }

    fun crewBriefing(
        meta: RoomMeta,
        fromName: String,
        question: String,
    ): String = buildString {
        append("Briefing from $fromName in room \"${meta.name}\":\n\n")
        if (meta.blocks.isNotEmpty()) {
            append("Shared room memory:\n")
            meta.blocks.takeLast(10).forEach { b ->
                append("- ${b.title}: ${b.text}\n")
            }
            append("\n")
        }
        append("Request:\n$question")
    }

    fun extractHtmlBlock(markdown: String): String? {
        val m = Regex("""```(?:html|htm)\s*\n([\s\S]*?)```""", RegexOption.IGNORE_CASE).find(markdown)
            ?: return null
        val code = m.groupValues[1].trim()
        return code.takeIf { it.length > 40 }
    }

    /** Finds standalone `@handle: question` lines inside an agent's output. */
    fun parseAtHandoffs(text: String, crewIds: List<String>, agents: List<AgentConfig>): List<Pair<String, String>> {
        val out = mutableListOf<Pair<String, String>>()
        val lineRe = Regex("""^@([A-Za-z0-9._-]+)\s*:\s*(.+)$""")
        for (line in text.lines()) {
            val m = lineRe.matchEntire(line.trim()) ?: continue
            val token = m.groupValues[1].lowercase()
            val ask = m.groupValues[2].trim()
            if (ask.isEmpty()) continue
            val resolved = crewIds.firstOrNull { id ->
                id.equals(token, ignoreCase = true) ||
                    agents.firstOrNull { it.id == id }?.let {
                        it.short.equals(token, ignoreCase = true) ||
                            it.mark.equals(token, ignoreCase = true)
                    } == true
            }
            if (resolved != null) out += resolved to ask
        }
        return out.take(2)
    }

    private val genericMarks = setOf("server", "custom", "demo")
    private val genericModelTokens = setOf(
        "pro", "flash", "lite", "mini", "nano", "medium", "high", "low",
        "fast", "turbo", "free", "latest", "beta", "alpha", "preview",
        "experimental", "exp", "thinking", "reasoning", "instruct", "chat",
        "base", "model", "models", "api", "oauth", "custom", "server",
        "demo", "open", "ai", "studio", "gpt",
    )
    private val tokenSplitRe = Regex("""[\s/:._\-()]+""")
    private val sizeTokenRe = Regex("""^\d+[bkmt]$""", RegexOption.IGNORE_CASE)

    /**
     * Detects crewmates explicitly named in [text] (by agent name/id/mark, active model id,
     * or distinctive model codenames like `argon`, `opus`, `luna`, `kimi`) in mention order.
     */
    fun detectAddressedCrew(text: String, crewIds: List<String>, agents: List<AgentConfig>): List<String> {
        if (text.isBlank() || crewIds.size <= 1) return emptyList()

        val aliasesByAgent = crewIds.associateWith { id ->
            val cfg = agents.firstOrNull { it.id == id }
            val weights = linkedMapOf<String, Int>()
            fun addAlias(raw: String, w: Int) {
                val key = raw.trim().lowercase()
                if (key.length < 2) return
                val prev = weights[key] ?: 0
                if (w > prev) weights[key] = w
            }

            addAlias(id, 3)
            if (cfg != null) {
                addAlias(cfg.short, 3)
                addAlias(cfg.name, 3)
                val mark = cfg.mark.trim().lowercase()
                if (mark.isNotBlank() && mark !in genericMarks) addAlias(mark, 3)

                val model = cfg.model.trim()
                if (model.isNotBlank()) {
                    addAlias(model, 2)
                    val stripped = model.substringAfter('/').substringBefore(':').trim()
                    addAlias(stripped, 2)
                }

                listOf(cfg.model, cfg.short, cfg.name).forEach { source ->
                    source.split(tokenSplitRe).forEach { tok ->
                        val low = tok.trim().lowercase()
                        val hasLetter = low.any { it in 'a'..'z' }
                        if (low.length >= 2 && hasLetter && !sizeTokenRe.matches(low) && low !in genericModelTokens) {
                            addAlias(low, 1)
                        }
                    }
                }
            }
            weights
        }

        // Map each alias to its best owner(s) so exact short/id beats sub-token matches.
        val allAliases = aliasesByAgent.values.flatMap { it.keys }.distinct()
        data class Hit(val start: Int, val end: Int, val agentId: String, val len: Int, val weight: Int)

        val candidates = mutableListOf<Hit>()
        for (alias in allAliases) {
            val maxWeight = aliasesByAgent.values.maxOf { it[alias] ?: 0 }
            val owners = crewIds.filter { (aliasesByAgent[it]?.get(alias) ?: 0) == maxWeight }
            val chosenOwner = owners.firstOrNull() ?: continue
            val re = Regex("""(?<![A-Za-z0-9_])@?${Regex.escape(alias)}(?![A-Za-z0-9_])""", RegexOption.IGNORE_CASE)
            re.findAll(text).forEach { m ->
                candidates += Hit(m.range.first, m.range.last + 1, chosenOwner, alias.length, maxWeight)
            }
        }

        // Claim longer/more-specific spans first so `gemini-4-argon` isn't double-claimed by `gemini`.
        val claimed = mutableListOf<IntRange>()
        val selected = mutableListOf<Pair<Int, String>>()
        candidates.sortedWith(compareByDescending<Hit> { it.len }.thenByDescending { it.weight }.thenBy { it.start })
            .forEach { hit ->
                val overlaps = claimed.any { hit.start < it.last + 1 && hit.end > it.first }
                if (!overlaps) {
                    claimed += hit.start until hit.end
                    selected += hit.start to hit.agentId
                }
            }

        return selected.sortedBy { it.first }.map { it.second }.distinct()
    }
}
