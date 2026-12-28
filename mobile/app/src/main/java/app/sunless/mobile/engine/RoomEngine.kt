package app.sunless.mobile.engine

import android.content.Context
import android.util.Base64
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.Act
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.Category
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.DayStat
import app.sunless.mobile.data.LiveTurn
import app.sunless.mobile.data.MemoryBlock
import app.sunless.mobile.data.PendingApproval
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.data.Spent
import app.sunless.mobile.data.Store
import app.sunless.mobile.data.Usage
import app.sunless.mobile.data.effectiveToday
import app.sunless.mobile.data.mergeWith
import app.sunless.mobile.data.rolloverAndMergeUsage
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

data class RoomRuntime(
    val turns: List<LiveTurn> = emptyList(),
    val pending: PendingApproval? = null,
    val busy: Boolean = false,
)

class RoomEngine(private val appContext: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeJobs = ConcurrentHashMap<String, Job>()
    private val approvals = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()
    private val runtimeMap = ConcurrentHashMap<String, RoomRuntime>()

    private val _runtimes = MutableStateFlow<Map<String, RoomRuntime>>(emptyMap())
    val runtimes: StateFlow<Map<String, RoomRuntime>> = _runtimes.asStateFlow()

    private val _eventsVersion = MutableStateFlow(0L)
    val eventsVersion: StateFlow<Long> = _eventsVersion.asStateFlow()

    fun uid(): String = UUID.randomUUID().toString().replace("-", "").take(14)

    private data class TurnOutcome(
        val ok: Boolean,
        val err: String? = null,
        val spentUntil: Long? = null,
    )

    private data class PromptEnv(
        val workspaceSnapshot: String,
        val promptToolSpec: String,
        val promptUserPrimer: String,
    )

    private data class ToolLoopResult(
        val text: String,
        val acts: List<Act>,
        val usage: Usage,
        val error: String?,
        val spentUntilMs: Long?,
        val emittedImages: Int = 0,
    )

    private fun canMakeImage(agent: AgentConfig): Boolean {
        if (agent.kind == ConnectorKind.CODEX_OAUTH) return true
        if (Store.vault.has("openai-api") || Store.vault.has("codex-oauth")) return true
        return Store.settings.value.connectors.any { it.kind == ConnectorKind.CODEX_OAUTH && Store.vault.has(it.id) }
    }

    private suspend fun saveAndEmitGeneratedImage(
        meta: RoomMeta,
        by: String,
        forWho: String,
        img: GeneratedImage,
    ): Boolean {
        val bytes = runCatching { Base64.decode(img.base64, Base64.DEFAULT) }.getOrNull()
            ?.takeIf { it.isNotEmpty() } ?: return false
        val ext = when {
            img.mime.contains("webp", ignoreCase = true) -> "webp"
            img.mime.contains("jpeg", ignoreCase = true) || img.mime.contains("jpg", ignoreCase = true) -> "jpg"
            img.mime.contains("gif", ignoreCase = true) -> "gif"
            else -> "png"
        }
        val slug = img.prompt.lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .split('-')
            .filter { it.isNotBlank() }
            .take(5)
            .joinToString("-")
            .ifBlank { "image" }
        val dir = File(appContext.filesDir, "hysails/images/${meta.id}")
        dir.mkdirs()
        var outFile = File(dir, "$slug.$ext")
        var n = 2
        while (outFile.exists()) {
            outFile = File(dir, "$slug-$n.$ext")
            n++
        }
        runCatching { outFile.writeBytes(bytes) }.getOrElse { return false }

        var workspacePath: String? = null
        if (meta.access != Access.PLAN) {
            if (!meta.workspaceUri.isNullOrBlank()) {
                workspacePath = WorkspaceExplorer.writeBinaryFile(
                    context = appContext,
                    treeUriStr = meta.workspaceUri,
                    relativePath = "images/${outFile.name}",
                    bytes = bytes,
                    mime = img.mime,
                ).getOrNull()
            } else if (meta.access == Access.FULL && DeviceStorage.hasAllFilesAccess(appContext)) {
                workspacePath = DeviceStorage.writeBinaryFile(
                    relativePath = "Pictures/Sunless/${outFile.name}",
                    bytes = bytes,
                ).getOrNull()
            }
        }

        Store.appendEvent(
            meta.id,
            RoomEvent.Image(
                id = uid(),
                at = System.currentTimeMillis(),
                by = by,
                forWho = forWho,
                prompt = img.prompt,
                localPath = outFile.absolutePath,
                mime = img.mime,
                workspacePath = workspacePath,
            ),
        )
        _eventsVersion.value += 1
        return true
    }

    private suspend fun preparePromptEnv(
        meta: RoomMeta,
        agent: AgentConfig,
        tools: List<kotlinx.serialization.json.JsonObject>,
    ): PromptEnv {
        val hasWorkspace = !meta.workspaceUri.isNullOrBlank() || meta.access == Access.FULL
        val workspaceSnapshot = if (hasWorkspace) {
            AndroidTools.workspaceSnapshot(appContext, meta.workspaceUri, meta.access)
        } else {
            ""
        }
        val usePromptProtocol = (agent.promptTools || agent.kind == ConnectorKind.OLLAMA) && tools.isNotEmpty()
        val promptToolSpec = if (usePromptProtocol) {
            PromptToolProtocol.renderInstructions(
                tools = tools,
                workspaceLabel = meta.workspaceLabel ?: if (meta.access == Access.FULL) "Phone storage (/storage/emulated/0)" else null,
                hasWorkspace = hasWorkspace,
                workspaceTreeSummary = workspaceSnapshot,
            )
        } else {
            ""
        }
        val promptUserPrimer = if (usePromptProtocol) {
            PromptToolProtocol.compactUserPrimer(
                tools = tools,
                workspaceLabel = meta.workspaceLabel ?: if (meta.access == Access.FULL) "Phone storage (/storage/emulated/0)" else null,
                hasWorkspace = hasWorkspace,
                workspaceTreeSummary = workspaceSnapshot,
            )
        } else {
            ""
        }
        return PromptEnv(workspaceSnapshot, promptToolSpec, promptUserPrimer)
    }

    private suspend fun executeRoomTool(
        meta: RoomMeta,
        agent: AgentConfig,
        tc: ToolCall,
        onAskCrewmate: suspend (targetRaw: String, question: String) -> String,
    ): ToolOutcome = AndroidTools.runTool(
        context = appContext,
        name = tc.name,
        args = tc.args,
        access = meta.access,
        workspaceUri = meta.workspaceUri,
        onRemember = { title, blockText ->
            Store.rooms.update { list ->
                list.map { r ->
                    if (r.id != meta.id) r
                    else {
                        val cleanTitle = title.trim().ifEmpty { "Note" }
                        val now = System.currentTimeMillis()
                        val existing = r.blocks.firstOrNull { it.title.equals(cleanTitle, ignoreCase = true) }
                        val blockId = existing?.id ?: uid()
                        val nextV = (existing?.v ?: 0) + 1
                        val nextBlock = MemoryBlock(
                            id = blockId,
                            title = cleanTitle,
                            text = blockText,
                            by = agent.id,
                            at = now,
                            v = nextV,
                        )
                        val nextBlocks = if (existing != null) {
                            r.blocks.map { if (it.id == existing.id) nextBlock else it }
                        } else {
                            r.blocks + nextBlock
                        }
                        val agentSeen = r.seen[agent.id].orEmpty() + (blockId to nextV)
                        r.copy(blocks = nextBlocks, seen = r.seen + (agent.id to agentSeen))
                    }
                }
            }
        },
        onAskCrewmate = onAskCrewmate,
        onRequestApproval = { toolName, detail, kind ->
            val aid = uid()
            val def = CompletableDeferred<Boolean>()
            approvals[aid] = def
            updateRuntime(meta.id) { it.copy(pending = PendingApproval(aid, agent.short, toolName, detail, kind)) }
            Notifier.notifyApprovalNeeded(meta.id, meta.name, agent.short, toolName)
            val ok = def.await()
            updateRuntime(meta.id) { it.copy(pending = null) }
            ok
        },
    )

    private suspend fun runToolLoop(
        meta: RoomMeta,
        agent: AgentConfig,
        apiKey: String,
        model: String,
        system: String,
        history: MutableList<ChatMessage>,
        tools: List<kotlinx.serialization.json.JsonObject>,
        promptUserPrimer: String,
        maxRounds: Int,
        liveId: String,
        liveKind: String = "say",
        liveFrom: String? = null,
        liveAsk: String? = null,
        arenaId: String? = null,
        started: Long,
        onAskCrewmate: suspend (targetRaw: String, question: String) -> String,
    ): ToolLoopResult {
        val acts = mutableListOf<Act>()
        val finalText = StringBuilder()
        var totalUsage = Usage()
        var lastError: String? = null
        var spentUntilMs: Long? = null
        var emittedImages = 0

        for (round in 0 until maxRounds) {
            val streamBuf = StringBuilder()
            var lastPush = 0L
            val res = SseClient.streamTurn(
                agent = agent,
                apiKey = apiKey,
                model = model,
                system = system,
                messages = history,
                tools = tools,
                promptUserPrimer = promptUserPrimer,
            ) { chunk ->
                streamBuf.append(chunk)
                val now = System.currentTimeMillis()
                if (now - lastPush >= 32L) {
                    lastPush = now
                    val visible = PromptToolProtocol.stripToolTagsForDisplay(streamBuf.toString())
                    val combined = if (finalText.isNotEmpty() && visible.isNotEmpty() && !finalText.endsWith("\n")) {
                        finalText.toString() + "\n\n" + visible
                    } else {
                        finalText.toString() + visible
                    }
                    updateTurn(
                        meta.id,
                        LiveTurn(
                            id = liveId,
                            who = agent.id,
                            kind = liveKind,
                            from = liveFrom,
                            ask = liveAsk,
                            arena = arenaId,
                            text = combined,
                            acts = acts.toList(),
                            now = "Streaming…",
                            started = started,
                        ),
                    )
                }
            }

            if (res.text.isNotEmpty()) {
                if (finalText.isNotEmpty() && !finalText.endsWith("\n")) finalText.append("\n\n")
                finalText.append(res.text)
            }
            for (img in res.images) {
                if (saveAndEmitGeneratedImage(meta, agent.id, liveFrom ?: agent.id, img)) {
                    emittedImages++
                }
            }
            totalUsage = totalUsage.mergeWith(res.usage)
            if (res.spentUntilMs != null) {
                spentUntilMs = res.spentUntilMs
                val reason = res.spentReason ?: res.error ?: "Rate limit hit"
                Store.ledger.update { cur ->
                    cur.copy(spent = cur.spent + (agent.id to Spent(until = res.spentUntilMs, reason = reason)))
                }
            }
            if (res.error != null) {
                lastError = res.error
                break
            }
            if (res.toolCalls.isEmpty()) break

            history += ChatMessage(role = "assistant", text = res.text, toolCalls = res.toolCalls)

            for (tc in res.toolCalls) {
                updateTurn(
                    meta.id,
                    LiveTurn(
                        id = liveId,
                        who = agent.id,
                        kind = liveKind,
                        from = liveFrom,
                        ask = liveAsk,
                        arena = arenaId,
                        text = finalText.toString(),
                        acts = acts.toList(),
                        now = "Running ${tc.name}…",
                        started = started,
                    ),
                )
                val outcome = executeRoomTool(meta, agent, tc, onAskCrewmate)
                outcome.act?.let { acts += it }
                for (img in outcome.images) {
                    if (saveAndEmitGeneratedImage(meta, agent.id, liveFrom ?: agent.id, img)) {
                        emittedImages++
                    }
                }
                history += ChatMessage(role = "tool", text = outcome.content, toolCallId = tc.id, toolName = tc.name)
            }
        }
        return ToolLoopResult(
            text = finalText.toString().trim(),
            acts = acts,
            usage = totalUsage,
            error = lastError,
            spentUntilMs = spentUntilMs,
            emittedImages = emittedImages,
        )
    }

    fun allAgents(): List<AgentConfig> {
        val s = Store.settings.value
        val custom = s.connectors.map { c ->
            val host = runCatching {
                java.net.URI(c.baseUrl.trim()).host?.removePrefix("www.")?.ifBlank { null }
            }.getOrNull()
            AgentConfig(
                id = c.id,
                name = c.name,
                short = c.name.ifBlank { "Custom" },
                maker = host ?: "Custom",
                kind = c.kind,
                baseUrl = c.baseUrl,
                mark = RouterAndPrices.logoOf(c),
                good = c.good,
                accentHex = c.accentHex,
                builtin = false,
                model = c.model.ifBlank { s.models[c.id].orEmpty() },
                promptTools = c.promptTools,
            )
        }
        val base = if (s.demoMode) {
            CatalogDefaults.demoAgents + CatalogDefaults.builtinAgents
        } else {
            CatalogDefaults.builtinAgents
        }
        return (base + custom).map { a ->
            val picked = s.models[a.id]
            val withModel = if (!picked.isNullOrBlank()) a.copy(model = picked) else a
            withModel.copy(enabled = a.id !in s.disabled)
        }
    }

    fun readyAgentIds(): Set<String> {
        val now = System.currentTimeMillis()
        val dayKey = Store.todayKey(now)
        val s = Store.settings.value
        val l = Store.ledger.value
        val todayMap = l.effectiveToday(dayKey)
        return allAgents().filter { a ->
            if (!a.enabled) return@filter false
            if ((l.spent[a.id]?.until ?: 0L) > now) return@filter false
            val budget = s.budgets[a.id] ?: 0.0
            if (budget > 0.0 && (todayMap[a.id]?.cost ?: 0.0) >= budget) return@filter false
            when {
                a.kind == ConnectorKind.DEMO -> true
                a.kind == ConnectorKind.OLLAMA -> a.baseUrl.isNotBlank()
                a.id == "aistudio" -> Store.cookies.credentials("aistudio").isNotEmpty()
                a.id == "kimi-oauth" -> Store.vault.has(a.id) || Store.cookies.credentials("kimi").isNotEmpty()
                a.id == "gemini-api" -> Store.vault.has(a.id) || Store.cookies.credentials("gemini").any { it.token.startsWith("AIza") }
                a.builtin -> Store.vault.has(a.id)
                else -> a.baseUrl.isNotBlank()
            }
        }.map { it.id }.toSet()
    }

    fun stopRoom(roomId: String) {
        activeJobs.remove(roomId)?.cancel()
        approvals.values.forEach { it.complete(false) }
        approvals.clear()
        updateRuntime(roomId) { RoomRuntime() }
    }

    fun resolveApproval(approvalId: String, allow: Boolean) {
        approvals.remove(approvalId)?.complete(allow)
    }

    fun knownAgents(): List<AgentConfig> =
        (allAgents() + CatalogDefaults.demoAgents).distinctBy { it.id }

    fun send(
        roomId: String,
        text: String,
        targets: List<String> = emptyList(),
        arena: Boolean = false,
        attachments: List<Attachment> = emptyList(),
    ) {
        val clean = text.trim()
        if (clean.isEmpty() && attachments.isEmpty()) return
        val meta = Store.rooms.value.firstOrNull { it.id == roomId } ?: return
        if (clean.startsWith("!") && attachments.isEmpty()) {
            val shellCmd = clean.removePrefix("!").trim()
            if (shellCmd.isEmpty()) return
            val youEvent = RoomEvent.You(
                id = uid(),
                at = System.currentTimeMillis(),
                text = clean,
                category = Category.CODE,
            )
            Store.appendEvent(roomId, youEvent)
            touchRoom(roomId, clean)
            _eventsVersion.value += 1

            activeJobs.remove(roomId)?.cancel()
            val job = scope.launch {
                val started = System.currentTimeMillis()
                updateRuntime(roomId) { it.copy(busy = true) }
                try {
                    val outcome = WorkspaceShell.run(
                        context = appContext,
                        workspaceUri = meta.workspaceUri,
                        rawCommand = shellCmd,
                        access = meta.access,
                        onRequestApproval = { toolName, detail, kind ->
                            val aid = uid()
                            val def = CompletableDeferred<Boolean>()
                            approvals[aid] = def
                            updateRuntime(meta.id) { it.copy(pending = PendingApproval(aid, "Shell", toolName, detail, kind)) }
                            val ok = def.await()
                            updateRuntime(meta.id) { it.copy(pending = null) }
                            ok
                        },
                    )
                    val ok = (outcome.act as? Act.Tool)?.ok ?: true
                    val fence = if ("```" in outcome.content) "~~~~" else "```"
                    val body = if (ok) "$fence\n${outcome.content}\n$fence" else ""
                    Store.appendEvent(
                        roomId,
                        RoomEvent.Say(
                            id = uid(),
                            at = System.currentTimeMillis(),
                            who = "Shell",
                            text = body,
                            acts = listOfNotNull(outcome.act),
                            error = if (ok) null else outcome.content,
                            ms = (System.currentTimeMillis() - started).coerceAtLeast(1L),
                        ),
                    )
                    _eventsVersion.value += 1
                } finally {
                    updateRuntime(roomId) { RoomRuntime() }
                    activeJobs.remove(roomId)
                }
            }
            activeJobs[roomId] = job
            return
        }

        val finalText = clean.ifEmpty { "Have a look at the attached files." }
        val cat = RouterAndPrices.classify(finalText)
        val readySet = readyAgentIds() + CatalogDefaults.demoAgents.map { it.id }
        val crew = meta.crew.filter { it in readySet }.ifEmpty {
            if (meta.demo) listOf("demo-claude", "demo-gemini", "demo-codex") else meta.crew
        }
        val names = knownAgents().associate { it.id to it.short }

        val youEvent = RoomEvent.You(
            id = uid(),
            at = System.currentTimeMillis(),
            text = finalText,
            to = targets,
            arena = arena,
            category = cat,
            attachments = attachments,
        )
        Store.appendEvent(roomId, youEvent)
        touchRoom(roomId, finalText)
        _eventsVersion.value += 1

        activeJobs.remove(roomId)?.cancel()
        val job = scope.launch {
            updateRuntime(roomId) { it.copy(busy = true) }
            try {
                if (arena && crew.size > 1) {
                    runArena(meta, crew, cat, names)
                    Notifier.notifyRoomFinished(meta.id, meta.name)
                } else {
                    val chosenIds = if (targets.isNotEmpty()) {
                        targets
                    } else {
                        val namedIds = ContextBuilder.detectAddressedCrew(finalText, crew, knownAgents())
                        if (namedIds.isNotEmpty()) {
                            namedIds
                        } else {
                            val s = Store.settings.value
                            val lead = if (s.routeMode == "best") {
                                RouterAndPrices.route(
                                    ratings = Store.ledger.value.ratings,
                                    cat = cat,
                                    candidateIds = crew,
                                    freeBonusIds = allAgents().filter { it.kind == ConnectorKind.DEMO || it.kind == ConnectorKind.OLLAMA }.map { it.id }.toSet(),
                                )
                            } else {
                                crew.firstOrNull()
                            }
                            listOfNotNull(lead ?: crew.firstOrNull())
                        }
                    }
                    val allowHandoffs = chosenIds.size <= 1
                    chosenIds.forEach { leadId ->
                        runLeadTurn(
                            meta = meta,
                            leadId = leadId,
                            names = names,
                            allowFallback = targets.isEmpty() && chosenIds.size == 1,
                            allowCrewHandoffs = allowHandoffs,
                        )
                    }
                    Notifier.notifyRoomFinished(
                        roomId = meta.id,
                        roomName = meta.name,
                        agentName = chosenIds.singleOrNull()?.let { id -> names[id] },
                    )
                }
            } finally {
                updateRuntime(roomId) { RoomRuntime() }
                activeJobs.remove(roomId)
            }
        }
        activeJobs[roomId] = job
    }

    fun pickArenaWinner(roomId: String, arenaId: String, winnerId: String, category: Category) {
        val evs = Store.events(roomId)
        val contenders = evs.filterIsInstance<RoomEvent.Say>().filter { it.arena == arenaId }.map { it.who }.distinct()
        val losers = contenders.filter { it != winnerId }
        Store.ledger.update { l ->
            l.copy(
                ratings = RouterAndPrices.score(l.ratings, category, winnerId, losers),
                arenaWins = l.arenaWins + (winnerId to ((l.arenaWins[winnerId] ?: 0) + 1)),
            )
        }
        Store.appendEvent(
            roomId,
            RoomEvent.Pick(id = uid(), at = System.currentTimeMillis(), arena = arenaId, who = winnerId),
        )
        _eventsVersion.value += 1
    }

    private suspend fun runArena(
        meta: RoomMeta,
        crew: List<String>,
        @Suppress("UNUSED_PARAMETER") cat: Category,
        names: Map<String, String>,
    ) = coroutineScope {
        val arenaId = uid()
        crew.take(3).map { who ->
            async {
                executeSingleAgent(
                    meta = meta,
                    agentId = who,
                    names = names,
                    arenaId = arenaId,
                    hops = AtomicInteger(0),
                    allowTools = false,
                    allowCrewHandoffs = false,
                )
            }
        }.awaitAll()
    }

    private suspend fun runLeadTurn(
        meta: RoomMeta,
        leadId: String,
        names: Map<String, String>,
        allowFallback: Boolean,
        allowCrewHandoffs: Boolean = true,
    ) {
        val tried = linkedSetOf<String>()
        var currentId: String? = leadId
        while (currentId != null && tried.size <= (meta.crew.size + 1)) {
            tried += currentId
            val outcome = executeSingleAgent(
                meta = meta,
                agentId = currentId,
                names = names,
                arenaId = null,
                hops = AtomicInteger(0),
                allowTools = true,
                allowCrewHandoffs = allowCrewHandoffs,
            )
            if (outcome.ok || !allowFallback) break
            val ready = readyAgentIds()
            val nextId = meta.crew.firstOrNull { it !in tried && it in ready } ?: break
            val failedShort = names[currentId] ?: currentId
            val nextShort = names[nextId] ?: nextId
            val reasonText = if (outcome.spentUntil != null) {
                "$failedShort hit a limit — handing off to $nextShort"
            } else {
                "$failedShort failed — handing off to $nextShort"
            }
            Store.appendEvent(
                meta.id,
                RoomEvent.Note(
                    id = uid(),
                    at = System.currentTimeMillis(),
                    text = reasonText,
                    tone = "warn",
                ),
            )
            _eventsVersion.value += 1
            currentId = nextId
        }
    }

    private suspend fun executeSingleAgent(
        meta: RoomMeta,
        agentId: String,
        names: Map<String, String>,
        arenaId: String?,
        hops: AtomicInteger,
        allowTools: Boolean,
        allowCrewHandoffs: Boolean,
    ): TurnOutcome {
        val agents = knownAgents()
        val agent = agents.firstOrNull { it.id == agentId }
            ?: return TurnOutcome(ok = false, err = "Unknown agent")
        val crewConfigs = meta.crew.mapNotNull { id -> agents.firstOrNull { it.id == id } }
        val pack = CatalogDefaults.packs.firstOrNull { it.id == meta.packId }
        val s = Store.settings.value

        val liveId = uid()
        val started = System.currentTimeMillis()
        updateTurn(meta.id, LiveTurn(id = liveId, who = agentId, arena = arenaId, now = "Thinking…", started = started))

        val events = Store.events(meta.id)
        val hasWorkspace = !meta.workspaceUri.isNullOrBlank() || meta.access == Access.FULL
        val tools = if (allowTools) {
            AndroidTools.schemasJson(
                hasWorkspace = hasWorkspace,
                hasCrew = crewConfigs.size > 1 && allowCrewHandoffs,
                canMakeImage = canMakeImage(agent),
                fullPhoneAccess = meta.access == Access.FULL,
            )
        } else {
            emptyList()
        }
        val env = preparePromptEnv(meta, agent, tools)
        val system = ContextBuilder.protocol(
            meta = meta,
            me = agent,
            crew = crewConfigs,
            pack = pack,
            habitIds = s.habits,
            mainId = agent.id,
            workspaceSnapshot = env.workspaceSnapshot,
            promptToolSpec = env.promptToolSpec,
            allowHandoffs = allowCrewHandoffs,
        )
        val history = ContextBuilder.conversationBlocks(events, names).toMutableList()

        val apiKey = Store.vault.get(agent.id).ifBlank {
            when (agent.id) {
                "kimi-oauth" -> Store.cookies.credentials("kimi").firstOrNull()?.token.orEmpty()
                "gemini-api" -> Store.cookies.credentials("gemini").firstOrNull { it.token.startsWith("AIza") }?.token.orEmpty()
                else -> ""
            }
        }
        val hasStackedKimi = agent.id == "kimi-oauth" && Store.cookies.credentials("kimi").isNotEmpty()
        val hasStackedAiStudio = agent.kind == ConnectorKind.AISTUDIO && Store.cookies.credentials("aistudio").isNotEmpty()
        if (agent.kind != ConnectorKind.DEMO && agent.kind != ConnectorKind.OLLAMA && apiKey.isBlank() && !hasStackedKimi && !hasStackedAiStudio && agent.builtin) {
            val errMsg = when (agent.kind) {
                ConnectorKind.CODEX_OAUTH ->
                    "Not signed in to ${agent.short}. Sign in with ChatGPT under Agents first."
                ConnectorKind.ANTIGRAVITY_OAUTH ->
                    "Not signed in to ${agent.short}. Sign in with Google under Agents first."
                ConnectorKind.AISTUDIO ->
                    "No AI Studio session stacked. Grab one from Browser or paste cookies under Cookie stacker."
                else ->
                    "No API key saved for ${agent.short}. Add one under Agents or turn on Demo crew."
            }
            Store.appendEvent(
                meta.id,
                RoomEvent.Say(id = uid(), at = System.currentTimeMillis(), who = agentId, text = "", error = errMsg, arena = arenaId),
            )
            _eventsVersion.value += 1
            removeTurn(meta.id, liveId)
            return TurnOutcome(ok = false, err = errMsg)
        }

        val loop = runToolLoop(
            meta = meta,
            agent = agent,
            apiKey = apiKey,
            model = agent.model.ifBlank { s.models[agent.id] ?: "gpt-4o" },
            system = system,
            history = history,
            tools = tools,
            promptUserPrimer = env.promptUserPrimer,
            maxRounds = 6,
            liveId = liveId,
            arenaId = arenaId,
            started = started,
            onAskCrewmate = { targetRaw, question ->
                if (hops.incrementAndGet() > MAX_HOPS) {
                    "Max crew handoff depth reached."
                } else {
                    runCrewmateBriefing(meta, agent, targetRaw, question, names)
                }
            },
        )

        val sayText = loop.text
        val elapsed = System.currentTimeMillis() - started
        if (sayText.isNotBlank() || loop.acts.isNotEmpty() || loop.error != null || loop.emittedImages == 0) {
            val sayEvent = RoomEvent.Say(
                id = uid(),
                at = System.currentTimeMillis(),
                who = agentId,
                text = sayText,
                acts = loop.acts,
                usage = loop.usage,
                arena = arenaId,
                error = loop.error,
                ms = elapsed,
            )
            Store.appendEvent(meta.id, sayEvent)
        }
        recordUsage(meta.id, agentId, loop.usage)
        if (loop.error == null) recordMemorySync(meta.id, agentId)
        touchRoom(meta.id, sayText.ifBlank { if (loop.emittedImages > 0) "Generated image" else loop.error.orEmpty() })
        _eventsVersion.value += 1
        removeTurn(meta.id, liveId)

        // Fallback standalone `@handle: question` handoff detection if agent wrote inline tags instead of tool call
        if (allowCrewHandoffs && loop.error == null) {
            val inlineAsks = ContextBuilder.parseAtHandoffs(sayText, meta.crew.filter { it != agentId }, agents)
            for ((mateId, ask) in inlineAsks) {
                if (hops.incrementAndGet() <= MAX_HOPS) {
                    runCrewmateBriefing(meta, agent, mateId, ask, names)
                }
            }
        }
        return TurnOutcome(ok = loop.error == null, err = loop.error, spentUntil = loop.spentUntilMs)
    }

    private suspend fun runCrewmateBriefing(
        meta: RoomMeta,
        fromAgent: AgentConfig,
        targetRaw: String,
        question: String,
        names: Map<String, String>,
    ): String {
        val agents = knownAgents()
        val mate = agents.firstOrNull { a ->
            a.id.equals(targetRaw, ignoreCase = true) ||
                a.short.equals(targetRaw, ignoreCase = true) ||
                a.mark.equals(targetRaw, ignoreCase = true)
        } ?: agents.firstOrNull { it.id in meta.crew && it.id != fromAgent.id }
            ?: return "Crewmate '$targetRaw' is not in this room."

        val turnId = uid()
        val start = System.currentTimeMillis()
        updateTurn(
            meta.id,
            LiveTurn(id = turnId, who = mate.id, kind = "hands", from = fromAgent.id, ask = question, now = "Helping ${fromAgent.short}…", started = start),
        )
        val latestMeta = Store.rooms.value.firstOrNull { it.id == meta.id } ?: meta
        val pack = CatalogDefaults.packs.firstOrNull { it.id == latestMeta.packId }
        val s = Store.settings.value
        val crewConfigs = latestMeta.crew.mapNotNull { id -> agents.firstOrNull { it.id == id } }
        val hasWorkspace = !latestMeta.workspaceUri.isNullOrBlank() || latestMeta.access == Access.FULL
        val tools = AndroidTools.schemasJson(
            hasWorkspace = hasWorkspace,
            hasCrew = false,
            canMakeImage = canMakeImage(mate),
            fullPhoneAccess = latestMeta.access == Access.FULL,
        )
        val env = preparePromptEnv(latestMeta, mate, tools)
        val system = ContextBuilder.protocol(
            meta = latestMeta,
            me = mate,
            crew = crewConfigs,
            pack = pack,
            habitIds = s.habits,
            mainId = fromAgent.id,
            workspaceSnapshot = env.workspaceSnapshot,
            promptToolSpec = env.promptToolSpec,
            allowHandoffs = false,
        )
        val recentHistory = ContextBuilder.conversationBlocks(Store.events(latestMeta.id), names)
            .takeLast(6)
            .toMutableList()
        recentHistory += ChatMessage(
            role = "user",
            text = ContextBuilder.crewBriefing(latestMeta, fromAgent.short, question),
        )

        val loop = runToolLoop(
            meta = latestMeta,
            agent = mate,
            apiKey = Store.vault.get(mate.id),
            model = mate.model.ifBlank { s.models[mate.id] ?: "gemini-2.5-flash" },
            system = system,
            history = recentHistory,
            tools = tools,
            promptUserPrimer = env.promptUserPrimer,
            maxRounds = 4,
            liveId = turnId,
            liveKind = "hands",
            liveFrom = fromAgent.id,
            liveAsk = question,
            started = start,
            onAskCrewmate = { _, _ -> "Nested crewmate handoffs are disabled inside a handoff." },
        )
        val answer = loop.text.ifEmpty { loop.error ?: "(no reply)" }
        Store.appendEvent(
            meta.id,
            RoomEvent.Hands(
                id = uid(),
                at = System.currentTimeMillis(),
                from = fromAgent.id,
                to = mate.id,
                ask = question,
                answer = answer,
                usage = loop.usage,
                error = loop.error,
                ms = System.currentTimeMillis() - start,
            ),
        )
        recordUsage(latestMeta.id, mate.id, loop.usage)
        if (loop.error == null) recordMemorySync(latestMeta.id, mate.id)
        _eventsVersion.value += 1
        removeTurn(latestMeta.id, turnId)
        return answer
    }

    private fun recordMemorySync(roomId: String, agentId: String) {
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id != roomId || r.blocks.isEmpty()) r
                else {
                    val prevSeen = r.seen[agentId].orEmpty()
                    val unseen = r.blocks.filter { prevSeen[it.id] != it.v }
                    val fullChars = r.blocks.sumOf { (it.title.length + it.text.length + 6).toLong() }
                    val sentChars = unseen.sumOf { (it.title.length + it.text.length + 6).toLong() }
                    val nextSeen = r.seen + (agentId to r.blocks.associate { it.id to it.v })
                    r.copy(
                        seen = nextSeen,
                        savedFull = r.savedFull + fullChars,
                        savedSent = r.savedSent + sentChars,
                    )
                }
            }
        }
    }

    private fun touchRoom(roomId: String, preview: String) {
        val clean = preview.replace("\n", " ").trim().take(90)
        val firstLineTitle = preview.lineSequence().firstOrNull()?.trim()?.take(44)?.ifBlank { null }
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id == roomId) {
                    val nextName = if (r.name == "New chat" && firstLineTitle != null) firstLineTitle else r.name
                    r.copy(name = nextName, updated = System.currentTimeMillis(), lastPreview = clean.ifEmpty { r.lastPreview })
                } else r
            }
        }
    }

    private fun recordUsage(roomId: String, agentId: String, u: Usage) {
        val dayKey = Store.todayKey()
        Store.ledger.update { cur ->
            cur.rolloverAndMergeUsage(dayKey = dayKey, agentId = agentId, u = u, roomId = roomId)
        }
    }

    private fun updateTurn(roomId: String, turn: LiveTurn) {
        updateRuntime(roomId) { cur ->
            val idx = cur.turns.indexOfFirst { it.id == turn.id }
            val next = cur.turns.toMutableList()
            if (idx >= 0) next[idx] = turn else next.add(turn)
            cur.copy(turns = next, busy = true)
        }
    }

    private fun removeTurn(roomId: String, turnId: String) {
        updateRuntime(roomId) { cur ->
            cur.copy(turns = cur.turns.filterNot { it.id == turnId })
        }
    }

    private fun updateRuntime(roomId: String, transform: (RoomRuntime) -> RoomRuntime) {
        val next = runtimeMap.compute(roomId) { _, cur -> transform(cur ?: RoomRuntime()) }!!
        _runtimes.value = runtimeMap.toMap()
    }

    companion object {
        private const val MAX_HOPS = 24
    }
}
