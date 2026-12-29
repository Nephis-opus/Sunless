package app.sunless.mobile.ui

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.core.content.FileProvider
import androidx.documentfile.provider.DocumentFile
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.AntigravityPool
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.CatalogModelSpec
import app.sunless.mobile.data.Category
import app.sunless.mobile.data.CodexPool
import app.sunless.mobile.data.Connector
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.CookieStackOutcome
import app.sunless.mobile.data.OAuthPools
import app.sunless.mobile.data.Ledger
import app.sunless.mobile.data.MemoryBlock
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.data.Settings
import app.sunless.mobile.data.Store
import app.sunless.mobile.data.WorkspaceBookmark
import app.sunless.mobile.engine.AntigravityAuthUiState
import app.sunless.mobile.engine.AntigravityLoopbackSession
import app.sunless.mobile.engine.AntigravityOAuth
import app.sunless.mobile.engine.CodexAuthUiState
import app.sunless.mobile.engine.CodexOAuth
import app.sunless.mobile.engine.DevicePollOutcome
import app.sunless.mobile.engine.FunnelState
import app.sunless.mobile.engine.GatewayService
import app.sunless.mobile.engine.GatewayState
import app.sunless.mobile.engine.LocalGatewayServer
import app.sunless.mobile.engine.RoomEngine
import app.sunless.mobile.orbit.OrbitController
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.engine.SseClient
import app.sunless.mobile.engine.TailscaleFunnelManager
import app.sunless.mobile.ui.screens.MessageSearchHit
import app.sunless.mobile.ui.screens.searchEventsForQuery
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.charset.StandardCharsets
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

class MainViewModel(app: Application) : AndroidViewModel(app) {

    private val appCtx = app.applicationContext
    val engine = RoomEngine(appCtx)
    val orbit = OrbitController(viewModelScope) { toast(it) }
    val snackbarHostState = SnackbarHostState()

    val settings: StateFlow<Settings> = Store.settings.flow
    val rooms: StateFlow<List<RoomMeta>> = Store.rooms.flow
    val ledger: StateFlow<Ledger> = Store.ledger.flow
    val runtimes: StateFlow<Map<String, RoomRuntime>> = engine.runtimes
    val eventsVersion: StateFlow<Long> = engine.eventsVersion

    private val _vaultVersion = MutableStateFlow(0L)
    val vaultVersion: StateFlow<Long> = _vaultVersion.asStateFlow()

    private val _activeTab = MutableStateFlow("room")
    val activeTab: StateFlow<String> = _activeTab.asStateFlow()

    private val _activeRoomId = MutableStateFlow<String?>(
        Store.rooms.value.firstOrNull { !it.archived }?.id,
    )
    val activeRoomId: StateFlow<String?> = _activeRoomId.asStateFlow()

    private val _sharedIncomingText = MutableStateFlow<String?>(null)
    val sharedIncomingText: StateFlow<String?> = _sharedIncomingText.asStateFlow()

    private val _testingAgentId = MutableStateFlow<String?>(null)
    val testingAgentId: StateFlow<String?> = _testingAgentId.asStateFlow()

    private val _testResults = MutableStateFlow<Map<String, Result<List<String>>>>(emptyMap())
    val testResults: StateFlow<Map<String, Result<List<String>>>> = _testResults.asStateFlow()

    private val _agentModels = MutableStateFlow<Map<String, List<String>>>(emptyMap())
    val agentModels: StateFlow<Map<String, List<String>>> = _agentModels.asStateFlow()

    private val _checkingAllAgents = MutableStateFlow(false)
    val checkingAllAgents: StateFlow<Boolean> = _checkingAllAgents.asStateFlow()

    private val _agentNotes = MutableStateFlow<Map<String, String>>(emptyMap())
    val agentNotes: StateFlow<Map<String, String>> = _agentNotes.asStateFlow()

    private val _cookieVersion = MutableStateFlow(0L)
    val cookieVersion: StateFlow<Long> = _cookieVersion.asStateFlow()

    private val _agyPool = MutableStateFlow(OAuthPools.loadAntigravity(Store.vault))
    val agyPool: StateFlow<AntigravityPool> = _agyPool.asStateFlow()

    private val _codexPool = MutableStateFlow(OAuthPools.loadCodex(Store.vault))
    val codexPool: StateFlow<CodexPool> = _codexPool.asStateFlow()

    private val _checkingCookies = MutableStateFlow(false)
    val checkingCookies: StateFlow<Boolean> = _checkingCookies.asStateFlow()

    private val _loadingLiveModels = MutableStateFlow(false)
    val loadingLiveModels: StateFlow<Boolean> = _loadingLiveModels.asStateFlow()

    private val _kimiLiveModels = MutableStateFlow<List<CatalogModelSpec>>(emptyList())
    val kimiLiveModels: StateFlow<List<CatalogModelSpec>> = _kimiLiveModels.asStateFlow()

    private val _kimiLiveError = MutableStateFlow<String?>(null)
    val kimiLiveError: StateFlow<String?> = _kimiLiveError.asStateFlow()

    private val _orbitCounts = MutableStateFlow<Map<String, Int>>(emptyMap())
    val orbitCounts: StateFlow<Map<String, Int>> = _orbitCounts.asStateFlow()

    fun updateOrbitCounts(counts: Map<String, Int>) {
        _orbitCounts.value = counts
    }

    private val _orbitUnreadNotifs = MutableStateFlow(0)
    val orbitUnreadNotifs: StateFlow<Int> = _orbitUnreadNotifs.asStateFlow()

    fun updateOrbitUnreadNotifs(count: Int) {
        _orbitUnreadNotifs.value = count.coerceAtLeast(0)
    }

    private val _orbitActionEvent = MutableStateFlow<Pair<Long, String>?>(null)
    val orbitActionEvent: StateFlow<Pair<Long, String>?> = _orbitActionEvent.asStateFlow()

    fun triggerOrbitAction(action: String) {
        _orbitActionEvent.value = System.nanoTime() to action
    }

    fun consumeOrbitAction(id: Long) {
        if (_orbitActionEvent.value?.first == id) {
            _orbitActionEvent.value = null
        }
    }

    private val _testingOAuthProvider = MutableStateFlow<String?>(null)
    val testingOAuthProvider: StateFlow<String?> = _testingOAuthProvider.asStateFlow()

    private val _browserUrl = MutableStateFlow("https://www.kimi.ai/")
    val browserUrl: StateFlow<String> = _browserUrl.asStateFlow()

    val gatewayState: StateFlow<GatewayState> = LocalGatewayServer.state
    val funnelState: StateFlow<FunnelState> = TailscaleFunnelManager.state

    private val _codexAuthState = MutableStateFlow<CodexAuthUiState>(CodexAuthUiState.Idle)
    val codexAuthState: StateFlow<CodexAuthUiState> = _codexAuthState.asStateFlow()
    private var codexAuthJob: Job? = null
    private var activeCodexSession: app.sunless.mobile.engine.DeviceCodeSession? = null

    private val _antigravityAuthState = MutableStateFlow<AntigravityAuthUiState>(AntigravityAuthUiState.Idle)
    val antigravityAuthState: StateFlow<AntigravityAuthUiState> = _antigravityAuthState.asStateFlow()
    private var antigravityAuthJob: Job? = null
    private var activeAntigravitySession: AntigravityLoopbackSession? = null

    init {
        migrateLegacyAntigravitySonarSettings()
        if (Store.settings.value.onboarded) {
            ensureActiveRoom()
        }
        syncPoolAgentModels()
        viewModelScope.launch {
            var first = true
            OAuthPools.agyPoolVersion.collect {
                if (first) {
                    first = false
                } else {
                    _agyPool.value = OAuthPools.loadAntigravity(Store.vault)
                    syncPoolAgentModels()
                }
            }
        }
        if (Store.settings.value.onboarded) {
            refreshModelsCatalog(silent = true)
        }
    }

    private fun migrateLegacyAntigravitySonarSettings() {
        val sonarRe = Regex("""^agy-gemini-4-hydrogen-sonar-(low|medium|high)$""", RegexOption.IGNORE_CASE)
        fun migrateId(id: String): String {
            val m = sonarRe.matchEntire(id.trim()) ?: return id
            return "agy-gemini-4-hydrogen-${m.groupValues[1].lowercase()}"
        }
        Store.settings.update { s ->
            val curAgy = s.models["antigravity-oauth"]
            val nextAgy = curAgy?.let(::migrateId)
            val nextActive = migrateId(s.activeModelId)
            val nextModels = if (nextAgy != null && nextAgy != curAgy) {
                s.models + ("antigravity-oauth" to nextAgy)
            } else {
                s.models
            }
            if (nextModels == s.models && nextActive == s.activeModelId) s
            else s.copy(models = nextModels, activeModelId = nextActive)
        }
    }

    private fun syncPoolAgentModels() {
        val next = _agentModels.value.toMutableMap()
        val activeAgy = ModelCatalog.activeAntigravityAccount(_agyPool.value)
        if (activeAgy != null) {
            val effectivePlan = activeAgy.planOverride?.takeIf { it.isNotBlank() } ?: activeAgy.plan
            val avail = if (activeAgy.models.isNotEmpty()) {
                ModelCatalog.canonicalizeAntigravityModels(activeAgy.models, effectivePlan)
            } else {
                ModelCatalog.filterAntigravityModelsByPlan(ModelCatalog.ANTIGRAVITY_CATALOG_MODELS, effectivePlan)
            }
            if (avail.isNotEmpty()) next["antigravity-oauth"] = avail
        } else {
            next.remove("antigravity-oauth")
        }
        val activeCodex = ModelCatalog.activeCodexAccount(_codexPool.value)
        if (activeCodex != null && activeCodex.models.isNotEmpty()) {
            val cleanCodex = activeCodex.models.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
            if (cleanCodex.isNotEmpty()) next["codex-oauth"] = cleanCodex
        } else if (activeCodex == null) {
            next.remove("codex-oauth")
        }
        val savedCodex = Store.settings.value.models["codex-oauth"]
        if (!savedCodex.isNullOrBlank() && ModelCatalog.isRemovedCodexPlaceholder(savedCodex)) {
            Store.settings.update { s -> s.copy(models = s.models - "codex-oauth") }
        }
        _agentModels.value = next
    }

    fun allAgents(): List<AgentConfig> = engine.allAgents()

    fun readyAgentIds(): Set<String> = engine.readyAgentIds()

    fun eventsFor(roomId: String): List<RoomEvent> = Store.events(roomId)

    suspend fun searchMessages(query: String): List<MessageSearchHit> = withContext(Dispatchers.IO) {
        searchEventsForQuery(
            rooms = Store.rooms.value,
            eventsByRoom = { id -> Store.events(id) },
            query = query,
            limit = 8,
        )
    }

    fun setAccessForActiveRoom(modeId: String) {
        val targetAccess = when (modeId) {
            "plan" -> Access.PLAN
            "ask" -> Access.ASK
            "full" -> Access.FULL
            else -> Access.WORKSPACE
        }
        val roomId = _activeRoomId.value
        if (roomId != null) {
            setRoomAccess(roomId, targetAccess)
            toast("Mode: ${targetAccess.label}")
        }
    }

    fun setTab(tab: String) {
        if (tab == "room") {
            ensureActiveRoom()
        }
        _activeTab.value = tab
    }

    fun openRoom(roomId: String) {
        _activeRoomId.value = roomId
        _activeTab.value = "room"
    }

    fun ensureActiveRoom() {
        val currentId = _activeRoomId.value
        val activeList = Store.rooms.value.filter { !it.archived }
        if (currentId != null && activeList.any { it.id == currentId }) return
        val first = activeList.firstOrNull()
        if (first != null) {
            _activeRoomId.value = first.id
        } else {
            createBlankChat(switchTab = false)
        }
    }

    private fun defaultChatCrew(isDemo: Boolean = false): List<String> {
        val ready = readyAgentIds()
        val s = Store.settings.value
        val validIds = CatalogDefaults.builtinAgents.mapTo(HashSet()) { it.id }
        val preferred = s.defaultCrew.filter { it in ready && it in validIds }
        if (preferred.isNotEmpty()) return preferred
        val readyValid = ready.filter { it in validIds }
        if (readyValid.isNotEmpty()) return readyValid
        return s.defaultCrew.filter { it in validIds }.ifEmpty { listOf("kimi-oauth", "codex-oauth") }
    }

    fun createBlankChat(switchTab: Boolean = true, packId: String? = null): RoomMeta {
        val s = Store.settings.value
        val id = engine.uid()
        val now = System.currentTimeMillis()
        val meta = RoomMeta(
            id = id,
            name = "New chat",
            created = now,
            updated = now,
            crew = defaultChatCrew(s.demoMode),
            access = Access.WORKSPACE,
            packId = packId,
            workspaceUri = s.defaultWorkspaceUri,
            workspaceLabel = s.defaultWorkspaceLabel,
            demo = s.demoMode,
        )
        Store.rooms.update { cur -> listOf(meta) + cur }
        _activeRoomId.value = id
        if (switchTab) _activeTab.value = "room"
        return meta
    }

    fun createRoom(
        name: String,
        crew: List<String>,
        access: Access = Access.WORKSPACE,
        packId: String? = null,
        workspaceUri: String? = Store.settings.value.defaultWorkspaceUri,
        workspaceLabel: String? = Store.settings.value.defaultWorkspaceLabel,
        starterPrompt: String? = null,
        isDemo: Boolean = false,
    ): RoomMeta {
        val id = engine.uid()
        val now = System.currentTimeMillis()
        val chosenCrew = crew.ifEmpty { defaultChatCrew(isDemo || Store.settings.value.demoMode) }
        val meta = RoomMeta(
            id = id,
            name = name.trim().ifEmpty { "New chat" },
            created = now,
            updated = now,
            crew = chosenCrew,
            access = access,
            packId = packId,
            workspaceUri = workspaceUri,
            workspaceLabel = workspaceLabel,
            demo = isDemo,
        )
        Store.rooms.update { cur -> listOf(meta) + cur }
        _activeRoomId.value = id
        _activeTab.value = "room"
        if (!starterPrompt.isNullOrBlank()) {
            engine.send(id, starterPrompt.trim())
        }
        return meta
    }

    fun togglePin(roomId: String) {
        Store.rooms.update { list ->
            list.map { if (it.id == roomId) it.copy(pinned = !it.pinned) else it }
        }
    }

    fun setArchived(roomId: String, archived: Boolean) {
        Store.rooms.update { list ->
            list.map { if (it.id == roomId) it.copy(archived = archived) else it }
        }
        if (archived && _activeRoomId.value == roomId) {
            _activeRoomId.value = null
            ensureActiveRoom()
        }
    }

    fun deleteRoom(roomId: String) {
        engine.stopRoom(roomId)
        Store.deleteRoom(roomId)
        if (_activeRoomId.value == roomId) {
            _activeRoomId.value = null
            ensureActiveRoom()
        }
    }

    fun setRoomAccess(roomId: String, access: Access) {
        Store.rooms.update { list ->
            list.map { if (it.id == roomId) it.copy(access = access) else it }
        }
    }

    fun toggleRoomCrew(roomId: String, agentId: String) {
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id != roomId) r
                else {
                    val next = if (agentId in r.crew) {
                        if (r.crew.size > 1) r.crew - agentId else r.crew
                    } else {
                        r.crew + agentId
                    }
                    r.copy(crew = next)
                }
            }
        }
    }

    fun promoteRoomLead(roomId: String, agentId: String) {
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id != roomId) r
                else {
                    val next = listOf(agentId) + r.crew.filter { it != agentId }
                    r.copy(crew = next)
                }
            }
        }
        Store.settings.update { s -> s.copy(routeMode = "order") }
        val short = allAgents().firstOrNull { it.id == agentId }?.short ?: agentId
        toast("$short set as Main")
    }

    fun updateMemoryBlock(
        roomId: String,
        blockId: String,
        newText: String?,
        newTitle: String? = null,
    ) {
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id != roomId) r
                else if (newText == null) {
                    val target = r.blocks.firstOrNull { it.id == blockId }
                    if (target?.title.equals("brief", ignoreCase = true)) {
                        r
                    } else {
                        r.copy(blocks = r.blocks.filterNot { it.id == blockId })
                    }
                } else {
                    val clean = newText.trim()
                    val now = System.currentTimeMillis()
                    r.copy(
                        blocks = r.blocks.map { b ->
                            if (b.id != blockId) b
                            else b.copy(
                                title = newTitle?.trim()?.ifEmpty { b.title } ?: b.title,
                                text = clean,
                                at = now,
                                v = b.v + 1,
                            )
                        },
                    )
                }
            }
        }
    }

    fun pinMessageToMemory(
        roomId: String,
        who: String,
        text: String,
    ) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        val title = if (who == "you") {
            "Pinned note"
        } else {
            val short = allAgents().firstOrNull { it.id == who }?.short ?: who
            "Pinned from $short"
        }
        val blockId = "mem_${UUID.randomUUID().toString().replace("-", "").take(10)}"
        val now = System.currentTimeMillis()
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id != roomId) r
                else r.copy(
                    blocks = r.blocks + MemoryBlock(
                        id = blockId,
                        title = title,
                        text = clean.take(2_000),
                        by = who,
                        at = now,
                        v = 1,
                    ),
                )
            }
        }
        toast("Pinned to shared memory")
    }

    fun resolveTreeLabel(uri: Uri): String {
        val last = uri.lastPathSegment?.substringAfterLast(':')?.ifBlank { null }
        val docName = runCatching { DocumentFile.fromTreeUri(appCtx, uri)?.name }.getOrNull()
        if (!docName.isNullOrBlank()) return docName
        return runCatching {
            appCtx.contentResolver.query(uri, null, null, null, null)?.use { c ->
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) c.getString(idx) else null
            }
        }.getOrNull() ?: last ?: "Selected Folder"
    }

    fun setWorkspace(roomId: String?, uri: Uri?) {
        val uriStr = uri?.toString()
        val label = if (uri != null) resolveTreeLabel(uri) else null
        if (!uriStr.isNullOrBlank() && !label.isNullOrBlank()) {
            recordRecentWorkspace(WorkspaceBookmark(uri = uriStr, label = label))
        }
        if (roomId == null) {
            Store.settings.update {
                it.copy(defaultWorkspaceUri = uriStr, defaultWorkspaceLabel = label)
            }
            toast(if (label != null) "Default workspace: $label" else "Default workspace cleared")
        } else {
            Store.rooms.update { list ->
                list.map { r ->
                    if (r.id == roomId) r.copy(workspaceUri = uriStr, workspaceLabel = label) else r
                }
            }
            toast(if (label != null) "Folder: $label" else "Folder detached")
        }
    }

    fun selectRecentWorkspace(roomId: String, bookmark: WorkspaceBookmark) {
        val ok = if (bookmark.uri.startsWith("content://")) {
            runCatching {
                DocumentFile.fromTreeUri(appCtx, Uri.parse(bookmark.uri))?.canRead() == true
            }.getOrDefault(false)
        } else true
        if (!ok) {
            Store.settings.update { s ->
                s.copy(recentWorkspaces = s.recentWorkspaces.filterNot { it.uri == bookmark.uri })
            }
            toast("Folder permission expired — pick folder again")
            return
        }
        recordRecentWorkspace(bookmark)
        Store.rooms.update { list ->
            list.map { r ->
                if (r.id == roomId) r.copy(workspaceUri = bookmark.uri, workspaceLabel = bookmark.label) else r
            }
        }
        toast("Folder: ${bookmark.label}")
    }

    private fun recordRecentWorkspace(bookmark: WorkspaceBookmark) {
        Store.settings.update { s ->
            val updated = (listOf(bookmark) + s.recentWorkspaces.filterNot { it.uri == bookmark.uri }).take(6)
            s.copy(recentWorkspaces = updated)
        }
    }

    fun sendPrompt(
        roomId: String,
        text: String,
        targets: List<String> = emptyList(),
        arena: Boolean = false,
        attachments: List<Attachment> = emptyList(),
    ) {
        engine.send(roomId, text, targets, arena, attachments)
    }

    fun stopRoom(roomId: String) = engine.stopRoom(roomId)

    fun resolveApproval(approvalId: String, allow: Boolean) = engine.resolveApproval(approvalId, allow)

    fun pickWinner(roomId: String, arenaId: String, winnerId: String, cat: Category) {
        engine.pickArenaWinner(roomId, arenaId, winnerId, cat)
        toast("Recorded Elo preference in ${cat.label}")
    }

    fun saveApiKey(agentId: String, key: String) {
        Store.vault.set(agentId, key)
        _vaultVersion.value += 1
        _agentNotes.value = _agentNotes.value - agentId
        if (key.isNotBlank()) {
            val l = Store.ledger.value
            if (agentId in l.spent) {
                Store.ledger.update { cur -> cur.copy(spent = cur.spent - agentId) }
            }
        }
        toast(if (key.isBlank()) "Key removed" else "Key saved")
    }

    fun setAgentModel(agentId: String, model: String) {
        val clean = model.trim()
        Store.settings.update { s ->
            val updatedConnectors = s.connectors.map { c ->
                if (c.id == agentId) c.copy(model = clean) else c
            }
            val nextModels = if (clean.isEmpty()) s.models - agentId else s.models + (agentId to clean)
            s.copy(
                models = nextModels,
                connectors = updatedConnectors,
            )
        }
    }

    fun setAgentDefaultModel(agentId: String, modelId: String, openNewRoom: Boolean = false) {
        val cleanId = modelId.trim()
        if (cleanId.isEmpty()) return
        Store.settings.update { s ->
            s.copy(
                activeModelId = cleanId,
                models = s.models + (agentId to cleanId),
            )
        }
        if (openNewRoom) {
            val room = createBlankChat(switchTab = true)
            Store.rooms.update { list ->
                list.map { r ->
                    if (r.id != room.id) r
                    else r.copy(crew = listOf(agentId) + r.crew.filter { it != agentId })
                }
            }
            toast("Selected ${ModelCatalog.prettyName(cleanId)} for new room")
        } else {
            toast("Default model set to $cleanId")
        }
    }

    fun selectActiveModel(spec: CatalogModelSpec) {
        val targetAgent = spec.agentId ?: when (spec.provider) {
            "aistudio" -> "aistudio"
            "antigravity" -> "antigravity-oauth"
            "codex" -> "codex-oauth"
            "gemini" -> "gemini-api"
            "kimi" -> "kimi-oauth"
            else -> null
        }
        if (targetAgent != null) {
            setAgentDefaultModel(targetAgent, spec.id, openNewRoom = false)
        } else {
            Store.settings.update { s -> s.copy(activeModelId = spec.id) }
            toast("Model selected · ${spec.name}")
        }
    }

    fun refreshModelsCatalog(silent: Boolean = false) {
        if (_loadingLiveModels.value) return
        viewModelScope.launch {
            _loadingLiveModels.value = true
            _kimiLiveError.value = null
            try {
                val ready = readyAgentIds()
                // 1. Live Kimi models from kimi.ai ConfigService/GetAvailableModels
                val firstKimiTok = Store.cookies.credentials("kimi").firstOrNull()?.token
                runCatching {
                    app.sunless.mobile.engine.KimiEngine.fetchLiveModelSpecs(firstKimiTok, forceRefresh = !silent)
                }.onSuccess { specs ->
                    if (specs.isNotEmpty()) {
                        _kimiLiveModels.value = specs
                        val ids = specs.map { it.id }
                        _agentModels.value = _agentModels.value + ("kimi-oauth" to ids)
                        val curKimi = Store.settings.value.models["kimi-oauth"]
                        if (curKimi.isNullOrBlank() || (curKimi !in ids && curKimi.startsWith("kimi-k3.1"))) {
                            val picked = ids.firstOrNull { it == "kimi-k3-agent-high" }
                                ?: ids.firstOrNull { it.endsWith("-high", ignoreCase = true) }
                                ?: ids.first()
                            Store.settings.update { s ->
                                s.copy(
                                    models = s.models + ("kimi-oauth" to picked),
                                    activeModelId = if (s.activeModelId == curKimi) picked else s.activeModelId,
                                )
                            }
                        }
                    }
                }.onFailure { err ->
                    _kimiLiveError.value = err.message ?: "Could not load Kimi models."
                }

                // 2. ChatGPT / Codex active account models & quota
                val curCodex = OAuthPools.loadCodex(Store.vault)
                if (curCodex.accounts.isNotEmpty()) {
                    val codexAgent = allAgents().firstOrNull { it.id == "codex-oauth" }
                    if (codexAgent != null) {
                        val activeEntry = ModelCatalog.activeCodexAccount(curCodex)
                        if (activeEntry != null) {
                            SseClient.testCodexConnection(
                                codexAgent,
                                CodexOAuth.encodeBundle(activeEntry.bundle),
                            ).onSuccess { check ->
                                val pool = OAuthPools.upsertCodex(
                                    vault = Store.vault,
                                    bundle = activeEntry.bundle,
                                    check = check,
                                    setActive = false,
                                )
                                _codexPool.value = pool
                                val cleanCodex = check.models.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
                                val merged = (cleanCodex.ifEmpty { codexAgent.models }).distinct()
                                if (merged.isNotEmpty()) {
                                    _agentModels.value = _agentModels.value + (codexAgent.id to merged)
                                }
                            }
                        }
                    }
                }

                // 3. Custom connectors (if any)
                val otherTargets = allAgents().filter { a ->
                    !a.builtin &&
                        a.kind != ConnectorKind.DEMO &&
                        a.kind != ConnectorKind.ANTIGRAVITY_OAUTH &&
                        a.kind != ConnectorKind.CODEX_OAUTH &&
                        a.id in ready
                }
                if (otherTargets.isNotEmpty()) {
                    val results = coroutineScope {
                        otherTargets.map { agent ->
                            async {
                                val key = Store.vault.get(agent.id)
                                agent to SseClient.testConnection(agent, key)
                            }
                        }.awaitAll()
                    }
                    val nextModels = _agentModels.value.toMutableMap()
                    for ((agent, res) in results) {
                        res.onSuccess { fetched ->
                            val merged = (fetched + agent.models).distinct()
                            if (merged.isNotEmpty()) nextModels[agent.id] = merged
                        }
                    }
                    _agentModels.value = nextModels
                }
                _vaultVersion.value += 1
                if (!silent) toast("Models refreshed")
            } finally {
                _loadingLiveModels.value = false
            }
        }
    }

    private fun enforceAntigravityPlanFallback(rawModels: List<String>, plan: String?) {
        val canonical = if (rawModels.isNotEmpty()) {
            ModelCatalog.canonicalizeAntigravityModels(rawModels, plan)
        } else {
            ModelCatalog.filterAntigravityModelsByPlan(ModelCatalog.ANTIGRAVITY_CATALOG_MODELS, plan)
        }
        if (canonical.isEmpty()) return
        val curModel = Store.settings.value.models["antigravity-oauth"]
        val picked = ModelCatalog.pickAntigravityFallbackModel(curModel, canonical)
        if (picked != null && picked != curModel) {
            Store.settings.update { s ->
                s.copy(
                    models = s.models + ("antigravity-oauth" to picked),
                    activeModelId = if (s.activeModelId == curModel) picked else s.activeModelId,
                )
            }
        }
    }

    fun addCookieBatch(provider: String, raw: String): CookieStackOutcome {
        val outcome = Store.cookies.addBatch(provider, raw)
        _cookieVersion.value += 1L
        val msg = buildString {
            append("${outcome.added} added")
            if (outcome.updated > 0) append(", ${outcome.updated} updated")
            if (outcome.skipped > 0) append(", ${outcome.skipped} skipped")
        }
        toast(msg)
        return outcome
    }

    fun removeCookie(id: String) {
        Store.cookies.remove(id)
        _cookieVersion.value += 1L
        toast("Account removed")
    }

    fun clearCookieProvider(provider: String) {
        Store.cookies.clearProvider(provider)
        _cookieVersion.value += 1L
        toast("Cleared $provider stack")
    }

    fun checkAiStudioCookies() {
        val creds = Store.cookies.credentials("aistudio")
        if (creds.isEmpty()) {
            toast("No AI Studio accounts stacked")
            return
        }
        viewModelScope.launch {
            _checkingCookies.value = true
            try {
                val res = app.sunless.mobile.engine.AiStudioEngine.checkAccounts(
                    creds = creds,
                    onStatus = { id, status, warn -> Store.cookies.markStatus(id, status, warn) },
                    onRefreshToken = { id, nextTok -> Store.cookies.rotateToken(id, nextTok) },
                    onMeta = { id, patch -> Store.cookies.updateMeta(id, patch) },
                )
                if (res.models.isNotEmpty()) {
                    _agentModels.value = _agentModels.value + ("aistudio" to res.models)
                    val cur = Store.settings.value.models["aistudio"]
                    if (cur.isNullOrBlank() || cur !in res.models) {
                        val picked = res.models.firstOrNull { Regex("^(?:ais-)?gemini-helium-high$", RegexOption.IGNORE_CASE).matches(it) }
                            ?: res.models.firstOrNull { Regex("^(?:ais-)?gemini-4-hydrogen-high$", RegexOption.IGNORE_CASE).matches(it) }
                            ?: res.models.firstOrNull { it.endsWith("-high", ignoreCase = true) }
                            ?: res.models.first()
                        Store.settings.update { s -> s.copy(models = s.models + ("aistudio" to picked)) }
                    }
                }
                _cookieVersion.value += 1L
                toast("AI Studio checked: ${res.working}/${res.total} working (${res.models.size} models)")
            } finally {
                _checkingCookies.value = false
            }
        }
    }

    fun setCookieAccountActive(id: String, name: String) {
        if (Store.cookies.setActive(id)) {
            _cookieVersion.value += 1L
            toast("Pinned $name")
        }
    }

    fun checkKimiCookies() {
        val creds = Store.cookies.credentials("kimi")
        if (creds.isEmpty()) {
            toast("No Kimi accounts stacked")
            return
        }
        viewModelScope.launch {
            _checkingCookies.value = true
            try {
                val res = app.sunless.mobile.engine.KimiEngine.checkAccounts(
                    accounts = creds.map { it.record.id to it.token },
                    onStatus = { id, status, warn -> Store.cookies.markStatus(id, status, warn) },
                    onRotate = { id, nextTok -> Store.cookies.rotateToken(id, nextTok) },
                    onMeta = { id, patch -> Store.cookies.updateMeta(id, patch) },
                )
                if (res.liveModels.isNotEmpty()) {
                    val specs = app.sunless.mobile.engine.KimiEngine.buildKimiModelSpecs(res.liveModels)
                    if (specs.isNotEmpty()) {
                        _kimiLiveModels.value = specs
                        _kimiLiveError.value = null
                        _agentModels.value = _agentModels.value + ("kimi-oauth" to specs.map { it.id })
                    }
                }
                _cookieVersion.value += 1L
                toast("${res.working}/${res.total} accounts ready")
            } finally {
                _checkingCookies.value = false
            }
        }
    }

    /**
     * Completes a built-in kimi.ai WebView sign-in: cleans token, verifies via KimiEngine,
     * stacks into CookieVault, hydrates live Kimi models, and reports outcome.
     */
    fun completeKimiWebSignIn(
        rawToken: String,
        email: String? = null,
        onDone: (ok: Boolean, message: String) -> Unit,
    ) {
        val cleaned = app.sunless.mobile.engine.KimiEngine.cleanKimiToken(rawToken)
        if (cleaned.length < 20) {
            onDone(false, "Could not capture a valid Kimi token")
            return
        }
        viewModelScope.launch {
            val hadExisting = Store.cookies.list("kimi").isNotEmpty()
            val checkRes = app.sunless.mobile.engine.KimiEngine.checkAccount(cleaned)
            val finalToken = checkRes.getOrNull()?.rotatedToken?.takeIf { it.isNotBlank() } ?: cleaned
            val outcome = Store.cookies.addBatch("kimi", finalToken)
            val parsed = app.sunless.mobile.data.CookieParser.parseCredential("kimi", finalToken)
            val storedRec = Store.cookies.list("kimi").firstOrNull {
                parsed != null && it.identifier == parsed.identifier
            } ?: Store.cookies.list("kimi").firstOrNull()
            val cleanEmail = email?.trim()?.takeIf { it.contains('@') }

            if (checkRes.isSuccess) {
                val info = checkRes.getOrThrow()
                storedRec?.let { rec ->
                    Store.cookies.markStatus(rec.id, "active", null)
                    val metaPatch = buildMap {
                        if (info.liveModels.isNotEmpty()) put("model_count", info.liveModels.size.toString())
                        if (cleanEmail != null) put("email", cleanEmail)
                    }
                    if (metaPatch.isNotEmpty()) Store.cookies.updateMeta(rec.id, metaPatch)
                }
                if (info.liveModels.isNotEmpty()) {
                    val specs = app.sunless.mobile.engine.KimiEngine.buildKimiModelSpecs(info.liveModels)
                    if (specs.isNotEmpty()) {
                        _kimiLiveModels.value = specs
                        _kimiLiveError.value = null
                        _agentModels.value = _agentModels.value + ("kimi-oauth" to specs.map { it.id })
                    }
                }
                _cookieVersion.value += 1L
                val msg = when {
                    cleanEmail != null -> "Kimi connected: $cleanEmail"
                    hadExisting && outcome.added > 0 -> "Kimi account added to stack"
                    else -> "Signed in with Kimi"
                }
                toast(msg)
                onDone(true, msg)
            } else {
                val warn = checkRes.exceptionOrNull()?.message ?: "Session verification failed"
                storedRec?.let { rec ->
                    Store.cookies.markStatus(rec.id, "warning", warn)
                    if (cleanEmail != null) Store.cookies.updateMeta(rec.id, mapOf("email" to cleanEmail))
                }
                _cookieVersion.value += 1L
                val msg = "Kimi saved with warning: $warn"
                toast(msg)
                onDone(true, msg)
            }
        }
    }

    fun importCookiesBackupJson(rawJson: String) {
        runCatching { Store.cookies.importAllBackupJson(rawJson) }
            .onSuccess { res ->
                _cookieVersion.value += 1L
                val total = res.added + res.updated
                toast(if (total > 0) "Imported $total account${if (total == 1) "" else "s"}" else "No new accounts imported")
                if (total > 0) refreshModelsCatalog(silent = true)
            }
            .onFailure { err ->
                toast("Import failed: ${err.message ?: "invalid JSON"}")
            }
    }

    fun exportCookiesBackupJson(): String = Store.cookies.exportAllBackupJson()

    fun useOAuthAccount(provider: String, id: String, label: String) {
        when (provider) {
            "antigravity" -> {
                val updatedPool = OAuthPools.useAntigravity(Store.vault, id)
                _agyPool.value = updatedPool
                syncPoolAgentModels()
                ModelCatalog.activeAntigravityAccount(updatedPool)?.let { active ->
                    val effectivePlan = active.planOverride?.takeIf { it.isNotBlank() } ?: active.plan
                    enforceAntigravityPlanFallback(active.models, effectivePlan)
                }
                _vaultVersion.value += 1
                refreshOAuthPool("antigravity")
                toast("Switched Antigravity to $label")
            }
            "codex" -> {
                val updatedPool = OAuthPools.useCodex(Store.vault, id)
                _codexPool.value = updatedPool
                syncPoolAgentModels()
                _vaultVersion.value += 1
                refreshOAuthPool("codex")
                toast("Switched Codex to $label")
            }
        }
    }

    fun removeOAuthAccount(provider: String, id: String, label: String) {
        when (provider) {
            "antigravity" -> {
                val updated = OAuthPools.removeAntigravity(Store.vault, id)
                _agyPool.value = updated
                syncPoolAgentModels()
                ModelCatalog.activeAntigravityAccount(updated)?.let { active ->
                    val effectivePlan = active.planOverride?.takeIf { it.isNotBlank() } ?: active.plan
                    enforceAntigravityPlanFallback(active.models, effectivePlan)
                }
                _vaultVersion.value += 1
                if (updated.accounts.isEmpty()) _agentNotes.value = _agentNotes.value - "antigravity-oauth"
                toast("Removed $label")
            }
            "codex" -> {
                val updated = OAuthPools.removeCodex(Store.vault, id)
                _codexPool.value = updated
                syncPoolAgentModels()
                _vaultVersion.value += 1
                if (updated.accounts.isEmpty()) _agentNotes.value = _agentNotes.value - "codex-oauth"
                toast("Removed $label")
            }
        }
    }

    fun signOutAllOAuth(provider: String) {
        when (provider) {
            "antigravity" -> {
                signOutAntigravity()
                _agyPool.value = AntigravityPool()
                OAuthPools.saveAntigravity(Store.vault, AntigravityPool())
                syncPoolAgentModels()
            }
            "codex" -> {
                signOutCodex()
                _codexPool.value = CodexPool()
                OAuthPools.saveCodex(Store.vault, CodexPool())
                syncPoolAgentModels()
            }
        }
    }

    fun setAntigravityPlanOverride(id: String, planOverride: String?) {
        val updated = OAuthPools.setAntigravityPlanOverride(Store.vault, id, planOverride)
        _agyPool.value = updated
        syncPoolAgentModels()
        ModelCatalog.activeAntigravityAccount(updated)?.let { active ->
            val effectivePlan = active.planOverride?.takeIf { it.isNotBlank() } ?: active.plan
            enforceAntigravityPlanFallback(active.models, effectivePlan)
        }
        _vaultVersion.value += 1
        refreshOAuthPool("antigravity")
        toast(if (planOverride == null) "Plan reset to Auto detect" else "Plan pinned to ${AntigravityOAuth.planDisplayLabel(planOverride)}")
    }

    fun refreshOAuthPool(provider: String, silent: Boolean = false) {
        viewModelScope.launch {
            if (!silent) _testingOAuthProvider.value = provider
            try {
                if (provider == "antigravity") {
                    val curPool = OAuthPools.loadAntigravity(Store.vault)
                    val agAgent = allAgents().firstOrNull { it.id == "antigravity-oauth" } ?: return@launch
                    if (curPool.accounts.isEmpty()) {
                        _agyPool.value = curPool
                        if (!silent) toast("Sign in with Google first")
                        return@launch
                    }
                    coroutineScope {
                        curPool.accounts.map { entry ->
                            async {
                                val res = SseClient.testAntigravityConnection(
                                    agAgent,
                                    AntigravityOAuth.encodeBundle(entry.bundle),
                                    entry.planOverride,
                                )
                                res.onSuccess { check ->
                                    val pool = OAuthPools.upsertAntigravity(
                                        vault = Store.vault,
                                        bundle = check.updatedBundle,
                                        check = check,
                                        setActive = false,
                                    )
                                    _agyPool.value = pool
                                    if (entry.id == pool.activeId) {
                                        val avail = ModelCatalog.canonicalizeAntigravityModels(check.models, check.plan)
                                        if (avail.isNotEmpty()) _agentModels.value = _agentModels.value + (agAgent.id to avail)
                                        enforceAntigravityPlanFallback(check.models, check.plan)
                                        _testResults.value = _testResults.value + (agAgent.id to Result.success(check.models))
                                        check.note?.let { _agentNotes.value = _agentNotes.value + (agAgent.id to it) }
                                    }
                                }.onFailure { err ->
                                    if (!silent) {
                                        _agyPool.value = OAuthPools.markAntigravityError(Store.vault, entry.id, err.message ?: "Connection failed")
                                    }
                                }
                            }
                        }.awaitAll()
                    }
                    syncPoolAgentModels()
                    _vaultVersion.value += 1
                    val readyCount = _agyPool.value.accounts.count { it.ready }
                    if (!silent) toast("Antigravity: $readyCount/${_agyPool.value.accounts.size} ready")
                } else if (provider == "codex") {
                    val curPool = OAuthPools.loadCodex(Store.vault)
                    val codexAgent = allAgents().firstOrNull { it.id == "codex-oauth" } ?: return@launch
                    if (curPool.accounts.isEmpty()) {
                        _codexPool.value = curPool
                        toast("Sign in with ChatGPT first")
                        return@launch
                    }
                    coroutineScope {
                        curPool.accounts.map { entry ->
                            async {
                                val res = SseClient.testCodexConnection(codexAgent, CodexOAuth.encodeBundle(entry.bundle))
                                res.onSuccess { check ->
                                    val pool = OAuthPools.upsertCodex(
                                        vault = Store.vault,
                                        bundle = entry.bundle,
                                        check = check,
                                        setActive = false,
                                    )
                                    _codexPool.value = pool
                                    if (entry.id == pool.activeId) {
                                        val cleanCodex = check.models.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
                                        val merged = cleanCodex.ifEmpty { codexAgent.models }.distinct()
                                        if (merged.isNotEmpty()) _agentModels.value = _agentModels.value + (codexAgent.id to merged)
                                        _testResults.value = _testResults.value + (codexAgent.id to Result.success(cleanCodex))
                                        check.note?.let { _agentNotes.value = _agentNotes.value + (codexAgent.id to it) }
                                    }
                                }.onFailure { err ->
                                    _codexPool.value = OAuthPools.markCodexError(Store.vault, entry.id, err.message ?: "Connection failed")
                                }
                            }
                        }.awaitAll()
                    }
                    _vaultVersion.value += 1
                    val readyCount = _codexPool.value.accounts.count { it.ready }
                    toast("Codex: $readyCount/${_codexPool.value.accounts.size} ready")
                }
            } finally {
                _testingOAuthProvider.value = null
            }
        }
    }

    fun startGateway(port: Int = Store.settings.value.gatewayPort) {
        val cleanPort = port.coerceIn(1024, 65535)
        Store.settings.update { it.copy(gatewayPort = cleanPort) }
        GatewayService.startLan(getApplication(), cleanPort)
        toast("Gateway listening on :$cleanPort/v1")
    }

    fun stopGateway() {
        GatewayService.stopLan(getApplication())
        toast("Gateway stopped")
    }

    fun setGatewayToken(token: String) {
        Store.settings.update { it.copy(gatewayToken = token.trim()) }
        toast(if (token.isBlank()) "Gateway auth token cleared" else "Gateway Bearer token updated")
    }

    fun refreshGatewayAddresses() {
        LocalGatewayServer.refreshAddresses()
        TailscaleFunnelManager.refreshStatus(getApplication())
    }

    fun startTailscaleFunnel(port: Int = Store.settings.value.gatewayPort) {
        val cleanPort = port.coerceIn(1024, 65535)
        Store.settings.update { it.copy(gatewayPort = cleanPort) }
        GatewayService.startFunnel(getApplication(), cleanPort)
        toast("Starting Tailscale Funnel on :$cleanPort")
    }

    fun stopTailscaleFunnel() {
        GatewayService.stopFunnel(getApplication())
        toast("Tailscale Funnel stopped")
    }

    fun resetTailscaleIdentity() {
        GatewayService.stopFunnel(getApplication())
        TailscaleFunnelManager.resetIdentity(getApplication())
        toast("Tailscale node reset — sign in again to relink")
    }

    fun openBrowser(url: String) {
        _browserUrl.value = url
        _activeTab.value = "browser"
    }

    fun setAgentBudget(agentId: String, usd: Double) {
        val next = if (usd.isFinite() && usd > 0.0) (usd * 100.0).roundToInt() / 100.0 else 0.0
        Store.settings.update { s ->
            val map = if (next > 0.0) s.budgets + (agentId to next) else s.budgets - agentId
            s.copy(budgets = map)
        }
        toast(if (next > 0.0) "Daily budget set to $${String.format(java.util.Locale.US, "%.2f", next)}" else "Daily budget removed")
    }

    fun toggleAgentDisabled(agentId: String) {
        var nowEnabled = true
        Store.settings.update { s ->
            val next = if (agentId in s.disabled) {
                nowEnabled = true
                s.disabled - agentId
            } else {
                nowEnabled = false
                s.disabled + agentId
            }
            s.copy(disabled = next)
        }
        val short = allAgents().firstOrNull { it.id == agentId }?.short ?: agentId
        toast(if (nowEnabled) "$short turned on" else "$short turned off")
    }

    fun clearAgentSpent(agentId: String) {
        Store.ledger.update { cur -> cur.copy(spent = cur.spent - agentId) }
        val short = allAgents().firstOrNull { it.id == agentId }?.short ?: agentId
        toast("Cleared limit for $short")
    }

    fun updateConnectorMark(agentId: String, mark: String) {
        Store.settings.update { s ->
            s.copy(
                connectors = s.connectors.map { c ->
                    if (c.id == agentId) c.copy(mark = mark) else c
                },
            )
        }
    }

    suspend fun testConnectorDraft(connector: Connector, apiKey: String): Result<List<String>> {
        val draftAgent = AgentConfig(
            id = connector.id,
            name = connector.name.ifBlank { "Custom" },
            short = connector.name.ifBlank { "Custom" },
            maker = "Custom",
            kind = connector.kind,
            baseUrl = connector.baseUrl,
            mark = connector.mark,
            good = connector.good,
            accentHex = connector.accentHex,
            builtin = false,
            model = connector.model,
        )
        return SseClient.testConnection(draftAgent, apiKey.trim())
    }

    fun fetchAgentModels(agent: AgentConfig) {
        if (agent.kind == ConnectorKind.ANTIGRAVITY_OAUTH) {
            syncPoolAgentModels()
            val key = Store.vault.get(agent.id)
            if (key.isBlank()) return
            val active = ModelCatalog.activeAntigravityAccount(_agyPool.value)
            viewModelScope.launch {
                val res = SseClient.testAntigravityConnection(agent, key, active?.planOverride)
                res.onSuccess { check ->
                    val pool = OAuthPools.upsertAntigravity(
                        vault = Store.vault,
                        bundle = check.updatedBundle,
                        check = check,
                        setActive = false,
                    )
                    _agyPool.value = pool
                    val avail = ModelCatalog.canonicalizeAntigravityModels(check.models, check.plan)
                    if (avail.isNotEmpty()) {
                        _agentModels.value = _agentModels.value + (agent.id to avail)
                    }
                    enforceAntigravityPlanFallback(check.models, check.plan)
                }
            }
            return
        }

        if (agent.kind == ConnectorKind.CODEX_OAUTH) {
            syncPoolAgentModels()
            val key = Store.vault.get(agent.id)
            if (key.isBlank()) return
            val active = ModelCatalog.activeCodexAccount(_codexPool.value)
            viewModelScope.launch {
                val res = SseClient.testCodexConnection(agent, key)
                res.onSuccess { check ->
                    if (active != null) {
                        _codexPool.value = OAuthPools.upsertCodex(
                            vault = Store.vault,
                            bundle = active.bundle,
                            check = check,
                            setActive = false,
                        )
                    }
                    val cleanCodex = check.models.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
                    val merged = cleanCodex.ifEmpty { agent.models }.distinct()
                    if (merged.isNotEmpty()) {
                        _agentModels.value = _agentModels.value + (agent.id to merged)
                    }
                }
            }
            return
        }

        val knownFromTests = _testResults.value[agent.id]?.getOrNull().orEmpty()
        val seeded = (knownFromTests + agent.models + listOfNotNull(agent.model.takeIf { it.isNotBlank() })).distinct()
        if (_agentModels.value[agent.id].isNullOrEmpty() && seeded.isNotEmpty()) {
            _agentModels.value = _agentModels.value + (agent.id to seeded)
        }
        val key = Store.vault.get(agent.id)
        val canQueryRemote = agent.kind == ConnectorKind.OLLAMA ||
            agent.kind == ConnectorKind.DEMO ||
            key.isNotBlank() ||
            (!agent.builtin && agent.baseUrl.isNotBlank())
        if (!canQueryRemote) return

        viewModelScope.launch {
            val res = SseClient.testConnection(agent, key)
            res.onSuccess { fetched ->
                val merged = (fetched + agent.models)
                    .filterNot {
                        agent.kind == ConnectorKind.GOOGLE && AntigravityOAuth.isLegacyGeminiModel(it)
                    }
                    .distinct()
                if (merged.isNotEmpty()) {
                    _agentModels.value = _agentModels.value + (agent.id to merged)
                }
            }
        }
    }

    fun addOrUpdateConnector(
        connector: Connector,
        apiKey: String,
        clearKey: Boolean = false,
        knownModels: List<String> = emptyList(),
    ) {
        val cleanKey = apiKey.trim()
        val wasExisting = Store.settings.value.connectors.any { it.id == connector.id }
        Store.settings.update { s ->
            val next = if (wasExisting) {
                s.connectors.map { if (it.id == connector.id) connector else it }
            } else {
                s.connectors + connector
            }
            val nextModels = if (connector.model.isNotBlank()) {
                s.models + (connector.id to connector.model)
            } else {
                s.models - connector.id
            }
            s.copy(
                connectors = next,
                models = nextModels,
            )
        }
        if (clearKey) {
            Store.vault.set(connector.id, "")
            _vaultVersion.value += 1
        } else if (cleanKey.isNotBlank()) {
            Store.vault.set(connector.id, cleanKey)
            _vaultVersion.value += 1
        }
        if (knownModels.isNotEmpty()) {
            _agentModels.value = _agentModels.value + (connector.id to knownModels.distinct())
            _testResults.value = _testResults.value + (connector.id to Result.success(knownModels.distinct()))
        }
        _agentNotes.value = _agentNotes.value - connector.id
        toast(if (wasExisting) "${connector.name} updated" else "${connector.name} added to your agents")
    }

    fun removeConnector(id: String) {
        val removedName = Store.settings.value.connectors.firstOrNull { it.id == id }?.name
        Store.vault.set(id, "")
        _vaultVersion.value += 1
        Store.settings.update { s ->
            s.copy(
                connectors = s.connectors.filterNot { it.id == id },
                defaultCrew = s.defaultCrew - id,
                budgets = s.budgets - id,
                disabled = s.disabled - id,
                models = s.models - id,
            )
        }
        _agentNotes.value = _agentNotes.value - id
        _testResults.value = _testResults.value - id
        _agentModels.value = _agentModels.value - id
        toast(if (removedName != null) "Removed $removedName" else "Removed connector")
    }

    fun checkAllAgents() {
        if (_checkingAllAgents.value) return
        val targets = allAgents().filter { a ->
            a.kind != ConnectorKind.DEMO &&
                (Store.vault.has(a.id) || (!a.builtin && a.baseUrl.isNotBlank()))
        }
        if (targets.isEmpty()) {
            toast("No agents to check yet")
            return
        }
        viewModelScope.launch {
            _checkingAllAgents.value = true
            try {
                val results = coroutineScope {
                    targets.map { agent ->
                        async {
                            val key = Store.vault.get(agent.id)
                            agent to SseClient.testConnection(agent, key)
                        }
                    }.awaitAll()
                }
                val nextTest = _testResults.value.toMutableMap()
                val nextModels = _agentModels.value.toMutableMap()
                val nextNotes = _agentNotes.value.toMutableMap()
                for ((agent, res) in results) {
                    nextTest[agent.id] = res
                    res.onSuccess { fetched ->
                        if (agent.kind == ConnectorKind.ANTIGRAVITY_OAUTH) {
                            val active = ModelCatalog.activeAntigravityAccount(_agyPool.value)
                            val effectivePlan = active?.let { it.planOverride?.takeIf { p -> p.isNotBlank() } ?: it.plan }
                            val canonical = ModelCatalog.canonicalizeAntigravityModels(fetched, effectivePlan)
                            if (canonical.isNotEmpty()) nextModels[agent.id] = canonical
                            enforceAntigravityPlanFallback(fetched, effectivePlan)
                        } else {
                            val merged = (fetched + agent.models).distinct()
                            if (merged.isNotEmpty()) nextModels[agent.id] = merged
                        }
                        nextNotes[agent.id] = if (fetched.isNotEmpty()) {
                            "Connected · ${fetched.size} models"
                        } else {
                            "Connected"
                        }
                    }.onFailure { err ->
                        nextNotes[agent.id] = err.message ?: "Connection failed"
                    }
                }
                _testResults.value = nextTest
                _agentModels.value = nextModels
                _agentNotes.value = nextNotes
                toast("Checked again")
            } finally {
                _checkingAllAgents.value = false
            }
        }
    }

    fun testConnection(agent: AgentConfig, overrideKey: String? = null) {
        viewModelScope.launch {
            _testingAgentId.value = agent.id
            val key = overrideKey ?: Store.vault.get(agent.id)
            if (agent.kind == ConnectorKind.CODEX_OAUTH) {
                val codexRes = SseClient.testCodexConnection(agent, key)
                _testResults.value = _testResults.value + (agent.id to codexRes.map { it.models })
                _testingAgentId.value = null
                _vaultVersion.value += 1
                codexRes.onSuccess { check ->
                    val cleanCodex = check.models.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
                    val merged = cleanCodex.ifEmpty { agent.models }.distinct()
                    if (merged.isNotEmpty()) {
                        _agentModels.value = _agentModels.value + (agent.id to merged)
                    }
                    val curModel = Store.settings.value.models[agent.id]
                    if (curModel.isNullOrBlank() && merged.isNotEmpty()) {
                        setAgentModel(agent.id, merged.first())
                    }
                    val prefix = check.note ?: "Connected"
                    val note = if (cleanCodex.isNotEmpty()) "$prefix · ${cleanCodex.size} models" else prefix
                    _agentNotes.value = _agentNotes.value + (agent.id to note)
                    toast(note)
                }.onFailure { err ->
                    val msg = err.message ?: "Connection failed"
                    _agentNotes.value = _agentNotes.value + (agent.id to msg)
                    toast(msg)
                }
                return@launch
            }
            if (agent.kind == ConnectorKind.ANTIGRAVITY_OAUTH) {
                val active = ModelCatalog.activeAntigravityAccount(_agyPool.value)
                val agRes = SseClient.testAntigravityConnection(agent, key, active?.planOverride)
                _testResults.value = _testResults.value + (agent.id to agRes.map { it.models })
                _testingAgentId.value = null
                _vaultVersion.value += 1
                agRes.onSuccess { check ->
                    clearAgentSpent(agent.id)
                    _agyPool.value = OAuthPools.upsertAntigravity(
                        vault = Store.vault,
                        bundle = check.updatedBundle,
                        check = check,
                        setActive = false,
                    )
                    syncPoolAgentModels()
                    val avail = ModelCatalog.canonicalizeAntigravityModels(check.models, check.plan)
                    if (avail.isNotEmpty()) {
                        _agentModels.value = _agentModels.value + (agent.id to avail)
                    }
                    enforceAntigravityPlanFallback(check.models, check.plan)
                    val prefix = check.note?.takeIf { it.isNotBlank() } ?: "Connected"
                    val note = if (check.models.isNotEmpty()) "$prefix · ${check.models.size} models" else prefix
                    _agentNotes.value = _agentNotes.value + (agent.id to note)
                    toast(note)
                }.onFailure { err ->
                    val msg = err.message ?: "Google Antigravity connection failed"
                    _agentNotes.value = _agentNotes.value + (agent.id to msg)
                    toast(msg)
                }
                return@launch
            }
            val res = SseClient.testConnection(agent, key)
            _testResults.value = _testResults.value + (agent.id to res)
            _testingAgentId.value = null
            res.onSuccess { fetched ->
                val merged = (fetched + agent.models).distinct()
                if (merged.isNotEmpty()) {
                    _agentModels.value = _agentModels.value + (agent.id to merged)
                }
                val curModel = Store.settings.value.models[agent.id]
                if (curModel.isNullOrBlank() && fetched.isNotEmpty()) {
                    setAgentModel(agent.id, fetched.first())
                }
                val note = if (fetched.isNotEmpty()) "Connected · ${fetched.size} models" else "Connected"
                _agentNotes.value = _agentNotes.value + (agent.id to note)
                toast(note)
            }.onFailure { err ->
                val msg = err.message ?: "Connection failed"
                _agentNotes.value = _agentNotes.value + (agent.id to msg)
                toast(msg)
            }
        }
    }

    private suspend fun finishCodexAuthorization(authorizationCode: String, codeVerifier: String): Boolean {
        val bundle = CodexOAuth.exchangeAuthorizationCode(
            authorizationCode = authorizationCode,
            codeVerifier = codeVerifier,
        ).getOrElse { err ->
            val msg = err.message ?: "Token exchange failed"
            _codexAuthState.value = CodexAuthUiState.Failed(msg)
            toast(msg)
            return false
        }
        _codexPool.value = OAuthPools.upsertCodex(Store.vault, bundle, setActive = true)
        _vaultVersion.value += 1
        activeCodexSession = null
        _codexAuthState.value = CodexAuthUiState.Idle
        _agentNotes.value = _agentNotes.value - "codex-oauth"
        toast("Signed in with ChatGPT")
        refreshOAuthPool("codex")
        return true
    }

    fun pollCodexNow() {
        val session = activeCodexSession ?: return
        viewModelScope.launch {
            when (val outcome = CodexOAuth.pollDeviceTokenOnce(session)) {
                is DevicePollOutcome.Authorized -> {
                    if (finishCodexAuthorization(outcome.authorizationCode, outcome.codeVerifier)) {
                        codexAuthJob?.cancel()
                        codexAuthJob = null
                    }
                }
                is DevicePollOutcome.Error -> {
                    activeCodexSession = null
                    _codexAuthState.value = CodexAuthUiState.Failed(outcome.message)
                    codexAuthJob?.cancel()
                    codexAuthJob = null
                    toast(outcome.message)
                }
                is DevicePollOutcome.TransientError -> {
                    _codexAuthState.value = CodexAuthUiState.WaitingForBrowser(
                        userCode = session.userCode,
                        verifyUrl = session.verifyUrl,
                        detail = "Reconnecting… finish sign-in in browser or tap Check now.",
                    )
                }
                is DevicePollOutcome.Pending, is DevicePollOutcome.SlowDown -> {
                    _codexAuthState.value = CodexAuthUiState.WaitingForBrowser(
                        userCode = session.userCode,
                        verifyUrl = session.verifyUrl,
                    )
                }
            }
        }
    }

    fun startCodexSignIn(onReadyToOpen: ((verifyUrl: String, userCode: String) -> Unit)? = null) {
        codexAuthJob?.cancel()
        codexAuthJob = viewModelScope.launch {
            _codexAuthState.value = CodexAuthUiState.RequestingCode
            val session = CodexOAuth.startDeviceAuth().getOrElse { err ->
                val msg = err.message ?: "Could not start ChatGPT sign-in"
                _codexAuthState.value = CodexAuthUiState.Failed(msg)
                toast(msg)
                return@launch
            }
            activeCodexSession = session
            _codexAuthState.value = CodexAuthUiState.WaitingForBrowser(
                userCode = session.userCode,
                verifyUrl = session.verifyUrl,
            )
            onReadyToOpen?.invoke(session.verifyUrl, session.userCode)

            var intervalSec = session.intervalSec
            val deadline = System.currentTimeMillis() + 600_000L
            while (isActive && System.currentTimeMillis() < deadline && activeCodexSession != null) {
                delay(intervalSec * 1000L)
                if (activeCodexSession == null) break
                when (val outcome = CodexOAuth.pollDeviceTokenOnce(session)) {
                    is DevicePollOutcome.Pending -> {
                        _codexAuthState.value = CodexAuthUiState.WaitingForBrowser(
                            userCode = session.userCode,
                            verifyUrl = session.verifyUrl,
                        )
                    }
                    is DevicePollOutcome.TransientError -> {
                        // Android background/HyperOS network restrictions pause polling while in the browser;
                        // stay in WaitingForBrowser and keep retrying when foregrounded.
                        _codexAuthState.value = CodexAuthUiState.WaitingForBrowser(
                            userCode = session.userCode,
                            verifyUrl = session.verifyUrl,
                            detail = "Waiting for network… tap Check now once you've signed in.",
                        )
                    }
                    is DevicePollOutcome.SlowDown -> {
                        intervalSec = (intervalSec + outcome.extraSec).coerceAtMost(30L)
                    }
                    is DevicePollOutcome.Error -> {
                        activeCodexSession = null
                        _codexAuthState.value = CodexAuthUiState.Failed(outcome.message)
                        toast(outcome.message)
                        return@launch
                    }
                    is DevicePollOutcome.Authorized -> {
                        finishCodexAuthorization(outcome.authorizationCode, outcome.codeVerifier)
                        return@launch
                    }
                }
            }
            if (isActive && activeCodexSession != null) {
                activeCodexSession = null
                val msg = "ChatGPT sign-in timed out. Try again."
                _codexAuthState.value = CodexAuthUiState.Failed(msg)
                toast(msg)
            }
        }
    }

    fun cancelCodexSignIn() {
        codexAuthJob?.cancel()
        codexAuthJob = null
        activeCodexSession = null
        _codexAuthState.value = CodexAuthUiState.Idle
    }

    fun signOutCodex() {
        cancelCodexSignIn()
        saveApiKey("codex-oauth", "")
        _agentNotes.value = _agentNotes.value - "codex-oauth"
        toast("Signed out of ChatGPT")
    }

    fun startAntigravitySignIn(
        customClientId: String = "",
        customClientSecret: String = "",
        onOpenBrowser: (String) -> Unit,
    ) {
        antigravityAuthJob?.cancel()
        runCatching { activeAntigravitySession?.serverSocket?.close() }
        activeAntigravitySession = null

        antigravityAuthJob = viewModelScope.launch {
            _antigravityAuthState.value = AntigravityAuthUiState.Starting
            val session = withContext(Dispatchers.IO) {
                AntigravityOAuth.startLoopbackSession(
                    customClientId = customClientId,
                    customClientSecret = customClientSecret,
                )
            }
            activeAntigravitySession = session
            _antigravityAuthState.value = AntigravityAuthUiState.WaitingForBrowser(
                authUrl = session.authUrl,
                redirectUri = session.redirectUri,
            )
            onOpenBrowser(session.authUrl)

            val callbackRes = withContext(Dispatchers.IO) {
                AntigravityOAuth.awaitLoopbackCode(session)
            }
            if (!isActive || activeAntigravitySession !== session) return@launch
            callbackRes.onSuccess { code ->
                finishAntigravityAuthorization(code, session)
            }.onFailure { err ->
                runCatching { session.serverSocket?.close() }
                activeAntigravitySession = null
                val msg = err.message ?: "Google sign-in timed out. Paste the callback URL or token below."
                _antigravityAuthState.value = AntigravityAuthUiState.Failed(msg)
                toast(msg)
            }
        }
    }

    fun submitAntigravityCallbackOrToken(
        rawInput: String,
        customClientId: String = "",
        customClientSecret: String = "",
    ) {
        val trimmed = rawInput.trim()
        if (trimmed.isBlank()) {
            toast("Paste callback URL, JSON creds, or token first")
            return
        }
        val directBundle = AntigravityOAuth.decodeBundle(trimmed)
        if (directBundle != null) {
            antigravityAuthJob?.cancel()
            antigravityAuthJob = null
            runCatching { activeAntigravitySession?.serverSocket?.close() }
            activeAntigravitySession = null
            val patched = directBundle.copy(
                clientId = directBundle.clientId.ifBlank { customClientId.trim() },
                clientSecret = directBundle.clientSecret.ifBlank { customClientSecret.trim() },
            )
            _agyPool.value = OAuthPools.upsertAntigravity(Store.vault, patched, setActive = true)
            _vaultVersion.value += 1
            _antigravityAuthState.value = AntigravityAuthUiState.Idle
            _agentNotes.value = _agentNotes.value - "antigravity-oauth"
            toast("Linked Google Antigravity credentials")
            refreshOAuthPool("antigravity")
            return
        }

        val session = activeAntigravitySession
        val parsed = AntigravityOAuth.parseCallbackQuery(trimmed, expectedState = session?.state)
        parsed.onFailure { err ->
            val msg = err.message ?: "Unrecognized callback URL or token"
            _antigravityAuthState.value = AntigravityAuthUiState.Failed(msg)
            toast(msg)
        }.onSuccess { code ->
            if (session == null) {
                val msg = "Start Google sign-in first before pasting an authorization code."
                _antigravityAuthState.value = AntigravityAuthUiState.Failed(msg)
                toast(msg)
                return@onSuccess
            }
            antigravityAuthJob?.cancel()
            antigravityAuthJob = viewModelScope.launch {
                finishAntigravityAuthorization(code, session)
            }
        }
    }

    private suspend fun finishAntigravityAuthorization(
        code: String,
        session: AntigravityLoopbackSession,
    ) {
        _antigravityAuthState.value = AntigravityAuthUiState.Exchanging
        runCatching { session.serverSocket?.close() }
        val bundle = AntigravityOAuth.exchangeAuthorizationCode(code, session).getOrElse { err ->
            activeAntigravitySession = null
            val msg = err.message ?: "Google token exchange failed"
            _antigravityAuthState.value = AntigravityAuthUiState.Failed(msg)
            toast(msg)
            return
        }
        _agyPool.value = OAuthPools.upsertAntigravity(Store.vault, bundle, setActive = true)
        _vaultVersion.value += 1
        activeAntigravitySession = null
        _antigravityAuthState.value = AntigravityAuthUiState.Idle
        _agentNotes.value = _agentNotes.value - "antigravity-oauth"
        toast("Signed in with Google (Antigravity)")
        refreshOAuthPool("antigravity")
    }

    fun cancelAntigravitySignIn() {
        antigravityAuthJob?.cancel()
        antigravityAuthJob = null
        runCatching { activeAntigravitySession?.serverSocket?.close() }
        activeAntigravitySession = null
        _antigravityAuthState.value = AntigravityAuthUiState.Idle
    }

    fun signOutAntigravity() {
        cancelAntigravitySignIn()
        saveApiKey("antigravity-oauth", "")
        _agentNotes.value = _agentNotes.value - "antigravity-oauth"
        _testResults.value = _testResults.value - "antigravity-oauth"
        toast("Signed out of Google (Antigravity)")
    }

    fun clearTestResult(agentId: String) {
        _testResults.value = _testResults.value - agentId
        _agentNotes.value = _agentNotes.value - agentId
    }

    fun updateSettings(transform: (Settings) -> Settings) {
        Store.settings.update(transform)
    }

    fun toggleHabit(habitId: String) {
        Store.settings.update { s ->
            val next = if (habitId in s.habits) s.habits - habitId else s.habits + habitId
            s.copy(habits = next)
        }
    }

    fun finishOnboarding(
        demoMode: Boolean,
        paletteId: String,
        themeMode: String,
        workspaceUri: String?,
        workspaceLabel: String?,
        profileName: String = "",
        profileAvatarB64: String = "",
        look: String = "singularity",
    ) {
        Store.settings.update { s ->
            s.copy(
                onboarded = true,
                demoMode = demoMode,
                paletteId = paletteId,
                look = look,
                themeMode = themeMode,
                profileName = profileName.ifBlank { s.profileName },
                profileAvatarB64 = profileAvatarB64.ifBlank { s.profileAvatarB64 },
                defaultWorkspaceUri = workspaceUri ?: s.defaultWorkspaceUri,
                defaultWorkspaceLabel = workspaceLabel ?: s.defaultWorkspaceLabel,
            )
        }
        if (Store.rooms.value.none { !it.archived }) {
            createBlankChat(switchTab = true)
        } else {
            ensureActiveRoom()
            _activeTab.value = "room"
        }
    }

    fun consumeSharedText(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        _sharedIncomingText.value = clean
        ensureActiveRoom()
        if (Store.settings.value.onboarded) {
            _activeTab.value = "room"
        }
    }

    fun clearSharedText() {
        _sharedIncomingText.value = null
    }

    fun createCameraCaptureTarget(): Pair<Uri, File> {
        val camDir = File(appCtx.cacheDir, "camera").apply { mkdirs() }
        val cutoff = System.currentTimeMillis() - 3_600_000L
        camDir.listFiles()?.forEach { old ->
            if (old.lastModified() < cutoff) old.delete()
        }
        val file = File(camDir, "cam_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(appCtx, "${appCtx.packageName}.fileprovider", file)
        return uri to file
    }

    suspend fun importCapturedPhoto(file: File): Attachment? = withContext(Dispatchers.IO) {
        if (!file.exists() || file.length() <= 0L) return@withContext null
        val attDir = File(appCtx.filesDir, "sunless/attachments").apply { mkdirs() }
        val id = UUID.randomUUID().toString().replace("-", "").take(12)
        val dest = File(attDir, "${id}_photo.jpg")
        val ok = downscaleAndOrientImage(
            openStream = { file.inputStream() },
            destFile = dest,
        )
        file.delete()
        if (!ok) {
            dest.delete()
            return@withContext null
        }
        Attachment(
            id = id,
            name = "photo_${id.take(4)}.jpg",
            mime = "image/jpeg",
            localPath = dest.absolutePath,
            isImage = true,
            sizeBytes = dest.length(),
        )
    }

    suspend fun importAttachmentsFromUris(uris: List<Uri>): List<Attachment> = withContext(Dispatchers.IO) {
        val attDir = File(appCtx.filesDir, "sunless/attachments").apply { mkdirs() }
        val cr = appCtx.contentResolver
        val out = mutableListOf<Attachment>()

        for (uri in uris) {
            val id = UUID.randomUUID().toString().replace("-", "").take(12)
            val displayName = queryDisplayName(uri) ?: "attachment_${id.take(4)}"
            val safeName = displayName.replace(Regex("""[^A-Za-z0-9._-]"""), "_").takeLast(64)
            val ext = safeName.substringAfterLast('.', "").lowercase()
            val detectedMime = cr.getType(uri)
                ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                ?: "application/octet-stream"
            val isImage = detectedMime.startsWith("image/")

            if (isImage) {
                val dest = File(attDir, "${id}_${safeName.substringBeforeLast('.', safeName)}.jpg")
                val encodedOk = downscaleAndOrientImage(
                    openStream = { cr.openInputStream(uri) },
                    destFile = dest,
                )
                if (encodedOk && dest.length() > 0L) {
                    out += Attachment(
                        id = id,
                        name = displayName,
                        mime = "image/jpeg",
                        localPath = dest.absolutePath,
                        isImage = true,
                        sizeBytes = dest.length(),
                    )
                    continue
                } else {
                    dest.delete()
                }
            }

            val dest = File(attDir, "${id}_$safeName")
            val copied = runCatching {
                cr.openInputStream(uri)?.use { inp ->
                    FileOutputStream(dest).use { outStream ->
                        val maxCopyBytes = 15L * 1024L * 1024L
                        val buf = ByteArray(8192)
                        var total = 0L
                        while (true) {
                            val n = inp.read(buf)
                            if (n <= 0) break
                            if (total + n > maxCopyBytes) {
                                error("File exceeds 15 MB limit")
                            }
                            outStream.write(buf, 0, n)
                            total += n
                        }
                    }
                    true
                } ?: false
            }.getOrDefault(false)

            if (copied && dest.length() > 0L) {
                out += Attachment(
                    id = id,
                    name = displayName,
                    mime = detectedMime,
                    localPath = dest.absolutePath,
                    isImage = isImage,
                    sizeBytes = dest.length(),
                )
            } else {
                dest.delete()
            }
        }
        out
    }

    private fun queryDisplayName(uri: Uri): String? {
        val queried = runCatching {
            appCtx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) c.getString(idx) else null
            }
        }.getOrNull()
        if (!queried.isNullOrBlank()) return queried
        return uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')?.ifBlank { null }
    }

    private fun downscaleAndOrientImage(
        openStream: () -> InputStream?,
        destFile: File,
    ): Boolean = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        openStream()?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: return false
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return false

        val maxDim = 1600
        var sample = 1
        while ((bounds.outWidth / (sample * 2)) >= maxDim || (bounds.outHeight / (sample * 2)) >= maxDim) {
            sample *= 2
        }

        val orientation = openStream()?.use { inp ->
            runCatching {
                ExifInterface(inp).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = openStream()?.use { BitmapFactory.decodeStream(it, null, decodeOpts) } ?: return false

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
        }
        val rotatedW = if (orientation == ExifInterface.ORIENTATION_ROTATE_90 ||
            orientation == ExifInterface.ORIENTATION_ROTATE_270 ||
            orientation == ExifInterface.ORIENTATION_TRANSPOSE ||
            orientation == ExifInterface.ORIENTATION_TRANSVERSE
        ) decoded.height else decoded.width
        val rotatedH = if (rotatedW == decoded.height) decoded.width else decoded.height
        val longest = max(rotatedW, rotatedH)
        if (longest > maxDim) {
            val scale = maxDim.toFloat() / longest.toFloat()
            matrix.postScale(scale, scale)
        }

        val finalBmp = if (!matrix.isIdentity) {
            val target = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
            if (target !== decoded) decoded.recycle()
            target
        } else if (longest > maxDim) {
            val scale = maxDim.toFloat() / longest.toFloat()
            val nw = (decoded.width * scale).roundToInt().coerceAtLeast(1)
            val nh = (decoded.height * scale).roundToInt().coerceAtLeast(1)
            val scaled = Bitmap.createScaledBitmap(decoded, nw, nh, true)
            if (scaled !== decoded) decoded.recycle()
            scaled
        } else {
            decoded
        }

        FileOutputStream(destFile).use { out ->
            finalBmp.compress(Bitmap.CompressFormat.JPEG, 85, out)
        }
        finalBmp.recycle()
        true
    }.getOrDefault(false)

    fun saveHtmlToWorkspace(roomId: String?, filename: String, html: String) {
        val uriStr = roomId?.let { id -> Store.rooms.value.firstOrNull { it.id == id }?.workspaceUri }
            ?: Store.settings.value.defaultWorkspaceUri
        if (uriStr.isNullOrBlank()) {
            toast("Attach a workspace folder first to save HTML files")
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            val ok = runCatching {
                val root = DocumentFile.fromTreeUri(appCtx, Uri.parse(uriStr)) ?: error("Folder unavailable")
                val target = root.findFile(filename) ?: root.createFile("text/html", filename)
                    ?: error("Cannot create $filename")
                appCtx.contentResolver.openOutputStream(target.uri, "wt")?.use { out ->
                    out.write(html.toByteArray(StandardCharsets.UTF_8))
                } ?: error("Stream error")
            }
            ok.onSuccess { toast("Saved $filename to workspace") }
                .onFailure { toast("Save failed: ${it.message}") }
        }
    }

    fun toast(message: String) {
        viewModelScope.launch {
            snackbarHostState.currentSnackbarData?.dismiss()
            snackbarHostState.showSnackbar(
                message = message,
                duration = SnackbarDuration.Short,
            )
        }
    }
}
