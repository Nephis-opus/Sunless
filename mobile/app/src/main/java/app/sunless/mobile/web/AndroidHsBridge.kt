package app.sunless.mobile.web

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import app.sunless.mobile.BuildConfig
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.Connector
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.Store
import app.sunless.mobile.collab.CollabManager
import app.sunless.mobile.engine.GatewayService
import app.sunless.mobile.engine.KimiEngine
import app.sunless.mobile.engine.TailscaleFunnelManager
import app.sunless.mobile.orbit.LoregateAnimeClient
import app.sunless.mobile.orbit.OrbitCard
import app.sunless.mobile.orbit.OrbitChatEngine
import app.sunless.mobile.orbit.OrbitChatMessage
import app.sunless.mobile.orbit.OrbitChatSession
import app.sunless.mobile.orbit.OrbitChatSettings
import app.sunless.mobile.orbit.OrbitExtrasClient
import app.sunless.mobile.orbit.OrbitLibraryFolder
import app.sunless.mobile.orbit.OrbitPersona
import app.sunless.mobile.orbit.OrbitSearchParams
import app.sunless.mobile.data.Net
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import app.sunless.mobile.orbit.boolVal
import app.sunless.mobile.orbit.intVal
import app.sunless.mobile.orbit.longVal
import app.sunless.mobile.orbit.orbitJson
import app.sunless.mobile.orbit.str
import app.sunless.mobile.ui.MainViewModel
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class AndroidHsBridge(
    private val context: Context,
    private val vm: MainViewModel,
    private val webViewProvider: () -> WebView?,
    private val onRequestOrbitLogin: (freshAccount: Boolean, onResult: (String?) -> Unit) -> Unit,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val pendingResults = ConcurrentHashMap<String, String>()
    private var orbitStreamJob: Job? = null
    private val accountSwitchInFlight = AtomicBoolean(false)
    private val coversCache = ConcurrentHashMap<String, Pair<JsonObject, Long>>()
    val collabManager = CollabManager(
        context = context.applicationContext,
        getProfile = {
            val s = Store.settings.value
            val acct = vm.orbit.client.getActiveAccount()
            val name = acct?.username?.ifBlank { null } ?: s.profileName.ifBlank { "Phone" }
            val avatar = acct?.avatar.orEmpty()
            Pair(name, avatar)
        },
        onState = { st -> emit("collab:state", st) },
        onChatEvent = { evt -> emit("collab:chat", evt) },
        onWatchEvent = { w -> emit("collab:watch", w) },
    )

    init {
        TailscaleFunnelManager.refreshStatus(context)
        scope.launch {
            TailscaleFunnelManager.state.collect {
                emit("access", buildAccessStatusJson())
            }
        }
        // Push live room updates to the web UI whenever Store.rooms changes
        scope.launch {
            Store.rooms.flow.collect {
                emit("rooms", buildRoomsJson())
            }
        }
        scope.launch {
            vm.eventsVersion.collect {
                val activeId = vm.activeRoomId.value ?: return@collect
                val events = Store.events(activeId)
                val last = events.lastOrNull() ?: return@collect
                emit(
                    "room:event",
                    buildJsonObject {
                        put("room", activeId)
                        put("event", roomEventToJson(last))
                    },
                )
            }
        }
    }

    fun dispose() {
        orbitStreamJob?.cancel()
        collabManager.stopSession(false)
        scope.cancel()
    }

    fun emit(channel: String, payload: JsonElement) {
        val chJson = orbitJson.encodeToString(String.serializer(), channel)
        val valJson = orbitJson.encodeToString(JsonElement.serializer(), payload)
        mainHandler.post {
            webViewProvider()?.evaluateJavascript("window.__hsEmit && window.__hsEmit($chJson, $valJson);", null)
        }
    }

    fun emitCurrentAccessStatus() {
        TailscaleFunnelManager.refreshStatus(context)
        emit("access", buildAccessStatusJson())
    }

    @JavascriptInterface
    fun haptic() {
        mainHandler.post {
            runCatching {
                webViewProvider()?.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            }
        }
    }

    @JavascriptInterface
    fun takeResult(reqId: String): String = pendingResults.remove(reqId) ?: "null"

    private fun resolveJs(reqId: String, ok: Boolean, payload: JsonElement) {
        val idJson = orbitJson.encodeToString(String.serializer(), reqId)
        val valJson = orbitJson.encodeToString(JsonElement.serializer(), payload)
        pendingResults[reqId] = valJson
        mainHandler.post {
            webViewProvider()?.evaluateJavascript("window.__hsResolveId && window.__hsResolveId($idJson, $ok);", null)
        }
    }

    @JavascriptInterface
    fun invoke(reqId: String, channel: String, argsJson: String) {
        scope.launch {
            try {
                val args = runCatching { orbitJson.parseToJsonElement(argsJson).jsonArray }
                    .getOrDefault(JsonArray(emptyList()))
                val result = dispatch(channel, args)
                resolveJs(reqId, true, result)
            } catch (t: Throwable) {
                resolveJs(reqId, false, JsonPrimitive(t.message ?: "Bridge error on $channel"))
            }
        }
    }

    private suspend fun dispatch(channel: String, args: JsonArray): JsonElement {
        return when (channel) {
            // ---- Core Environment & Settings ----
            "env" -> buildJsonObject {
                put("home", context.filesDir.absolutePath)
                put("platform", "android")
                put("version", BuildConfig.VERSION_NAME)
                put("cwd", Store.dataDir.absolutePath)
                put("data", Store.dataDir.absolutePath)
            }

            "settings" -> buildSettingsJson()

            "settings:set" -> {
                val patch = args.getOrNull(0) as? JsonObject
                if (patch != null) {
                    vm.updateSettings { s ->
                        var next = s
                        patch["theme"]?.jsonPrimitive?.contentOrNull?.let { t ->
                            next = next.copy(themeMode = if (t == "light") "light" else "dark")
                        }
                        patch["look"]?.jsonPrimitive?.contentOrNull?.let { l ->
                            next = next.copy(look = l)
                        }
                        (patch["models"] as? JsonObject)?.let { mObj ->
                            val merged = next.models.toMutableMap()
                            mObj.forEach { (k, v) -> v.jsonPrimitive.contentOrNull?.let { merged[k] = it } }
                            next = next.copy(models = merged)
                        }
                        (patch["disabled"] as? JsonArray)?.let { dArr ->
                            next = next.copy(disabled = dArr.mapNotNull { it.jsonPrimitive.contentOrNull })
                        }
                        (patch["defaultCrew"] as? JsonArray)?.let { cArr ->
                            next = next.copy(defaultCrew = cArr.mapNotNull { it.jsonPrimitive.contentOrNull })
                        }
                        next
                    }
                }
                val out = buildSettingsJson()
                emit("settings", out)
                out
            }

            "agents", "agents:refresh" -> {
                val out = buildAgentsJson()
                emit("agents", out)
                out
            }

            "agents:models" -> {
                val agentId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val ag = CatalogDefaults.builtinAgents.firstOrNull { it.id == agentId }
                buildJsonArray {
                    ag?.models?.forEach { add(JsonPrimitive(it)) }
                }
            }

            "keys" -> buildJsonObject {
                CatalogDefaults.builtinAgents.forEach { ag ->
                    put(ag.id, Store.vault.get("agent:${ag.id}").isNotBlank())
                }
            }

            "keys:set" -> {
                val id = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val secret = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (id.isNotBlank()) {
                    Store.vault.set("agent:$id", secret)
                    emit("agents", buildAgentsJson())
                }
                JsonPrimitive(true)
            }

            "skills", "packs", "notices", "search" -> JsonArray(emptyList())

            "remote:status", "access:status" -> {
                TailscaleFunnelManager.refreshStatus(context)
                buildAccessStatusJson()
            }

            "access:provider" -> {
                // Android exclusively uses bundled userspace Tailscale Funnel (no cloudflared on Android)
                TailscaleFunnelManager.refreshStatus(context)
                buildAccessStatusJson()
            }

            "access:install" -> {
                TailscaleFunnelManager.refreshStatus(context)
                buildAccessStatusJson()
            }

            "access:login" -> {
                val port = Store.settings.value.gatewayPort.coerceIn(1024, 65535)
                TailscaleFunnelManager.refreshStatus(context)
                val cur = TailscaleFunnelManager.state.value
                if (cur.state != "online" && cur.state != "starting" && cur.state != "needs_login") {
                    GatewayService.startFunnel(context, port)
                }
                // Wait briefly for authUrl or online state, then launch Tailscale auth URL in browser
                var waited = 0
                while (waited < 7000) {
                    val st = TailscaleFunnelManager.state.value
                    if (st.state == "online" || st.authUrl.isNotBlank() || st.state == "error") break
                    delay(250L)
                    waited += 250
                }
                val finalSt = TailscaleFunnelManager.state.value
                if (finalSt.authUrl.isNotBlank() && finalSt.state != "online") {
                    mainHandler.post {
                        runCatching {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(finalSt.authUrl))
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(intent)
                        }
                    }
                }
                buildAccessStatusJson()
            }

            "access:start" -> {
                val port = Store.settings.value.gatewayPort.coerceIn(1024, 65535)
                TailscaleFunnelManager.refreshStatus(context)
                val cur = TailscaleFunnelManager.state.value
                if (cur.state != "online" && cur.state != "starting") {
                    GatewayService.startFunnel(context, port)
                }
                var waited = 0
                while (waited < 5000) {
                    val st = TailscaleFunnelManager.state.value
                    if (st.state == "online" || st.authUrl.isNotBlank() || st.state == "error") break
                    delay(250L)
                    waited += 250
                }
                val finalSt = TailscaleFunnelManager.state.value
                if (finalSt.authUrl.isNotBlank() && finalSt.state != "online") {
                    mainHandler.post {
                        runCatching {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(finalSt.authUrl))
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(intent)
                        }
                    }
                }
                buildAccessStatusJson()
            }

            "discord:presence" -> JsonPrimitive(true)

            "zoom:get", "zoom:reset", "zoom:set", "zoom:step" -> buildJsonObject {
                put("level", 2.5)
                put("defaultLevel", 2.5)
            }

            "orbit:notifs:badge" -> {
                val count = args.getOrNull(0)?.jsonPrimitive?.intOrNull ?: 0
                vm.updateOrbitUnreadNotifs(count)
                JsonPrimitive(true)
            }

            "orbit:counts" -> {
                val obj = args.getOrNull(0) as? JsonObject
                if (obj != null) {
                    val counts = mapOf(
                        "chats" to obj.intVal("chats"),
                        "following" to obj.intVal("following"),
                        "library" to obj.intVal("library"),
                        "personas" to obj.intVal("personas"),
                    )
                    vm.updateOrbitCounts(counts)
                }
                JsonPrimitive(true)
            }

            // ---- Rooms ----
            "rooms" -> buildRoomsJson()

            "room" -> {
                val id = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val meta = Store.rooms.value.firstOrNull { it.id == id }
                if (meta == null) {
                    JsonNull
                } else {
                    val events = Store.events(id)
                    buildJsonObject {
                        put("meta", roomMetaToJson(meta))
                        putJsonArray("events") { events.forEach { add(roomEventToJson(it)) } }
                        putJsonArray("blocks") {}
                    }
                }
            }

            "room:new" -> {
                val opts = args.getOrNull(0) as? JsonObject
                val name = opts?.str("name").orEmpty().ifBlank { "New room" }
                val crew = (opts?.get("crew") as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
                    .ifEmpty { Store.settings.value.defaultCrew }
                val meta = vm.createRoom(name = name, crew = crew, access = Access.WORKSPACE)
                emit("rooms", buildRoomsJson())
                buildJsonObject { put("id", meta.id) }
            }

            "room:send" -> {
                val roomId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val text = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (roomId.isNotBlank() && text.isNotBlank()) {
                    vm.openRoom(roomId)
                    vm.sendPrompt(roomId, text)
                }
                JsonPrimitive(true)
            }

            "room:stop" -> {
                val roomId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (roomId.isNotBlank()) vm.stopRoom(roomId)
                JsonPrimitive(true)
            }

            "room:rename" -> {
                val roomId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val name = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (roomId.isNotBlank() && name.isNotBlank()) {
                    Store.rooms.update { list -> list.map { if (it.id == roomId) it.copy(name = name) else it } }
                }
                JsonPrimitive(true)
            }

            "room:delete" -> {
                val roomId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (roomId.isNotBlank()) vm.deleteRoom(roomId)
                JsonPrimitive(true)
            }

            "room:archive" -> {
                val roomId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val archived = args.getOrNull(1)?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() ?: true
                if (roomId.isNotBlank()) vm.setArchived(roomId, archived)
                JsonPrimitive(true)
            }

            // ---- Orbit Accounts (with PC-parity concurrency locks, stream abort, & Syncing Orbit progress) ----
            "orbit:account:status" -> buildOrbitAccountStatusJson()

            "orbit:accounts:list" -> buildOrbitSavedAccountsJson()

            "orbit:account:connect" -> {
                val raw = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (raw.isEmpty()) {
                    buildJsonObject {
                        put("ok", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "Paste a JanitorAI session JSON or token first.")
                    }
                } else if (!accountSwitchInFlight.compareAndSet(false, true)) {
                    buildJsonObject {
                        put("ok", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "An account switch is already in progress.")
                    }
                } else {
                    try {
                        abortActiveOrbitChat()
                        emitLoginProgress(true, "Connecting JanitorAI session…", 5, reset = true)
                        val res = vm.orbit.client.addOrUpdateAccount(raw, source = "pasted")
                        if (res.isSuccess) {
                            runCatching { vm.orbit.client.hydrateActiveAccountProfile() }
                            runCatching {
                                vm.orbit.client.syncAccountState { label, pct ->
                                    emitLoginProgress(true, label, pct)
                                }
                            }
                            emitLoginProgress(true, "Opening Orbit…", 100)
                            buildJsonObject {
                                put("ok", true)
                                put("status", buildOrbitAccountStatusJson())
                                put("accounts", buildOrbitSavedAccountsJson())
                            }
                        } else {
                            emitLoginProgress(false, "", 0)
                            buildJsonObject {
                                put("ok", false)
                                put("status", buildOrbitAccountStatusJson())
                                put("accounts", buildOrbitSavedAccountsJson())
                                put("error", res.exceptionOrNull()?.message ?: "Invalid session")
                            }
                        }
                    } catch (e: Throwable) {
                        emitLoginProgress(false, "", 0)
                        buildJsonObject {
                            put("ok", false)
                            put("status", buildOrbitAccountStatusJson())
                            put("accounts", buildOrbitSavedAccountsJson())
                            put("error", e.message ?: "Failed to connect session.")
                        }
                    } finally {
                        accountSwitchInFlight.set(false)
                    }
                }
            }

            "orbit:account:switch" -> {
                val uid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (uid.isEmpty()) {
                    buildJsonObject {
                        put("ok", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "Missing account id.")
                    }
                } else if (!accountSwitchInFlight.compareAndSet(false, true)) {
                    buildJsonObject {
                        put("ok", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "Account switch already in progress.")
                    }
                } else {
                    try {
                        abortActiveOrbitChat()
                        emitLoginProgress(true, "Switching Orbit account…", 5, reset = true)
                        vm.orbit.client.switchAccount(uid)
                        val freshTok = runCatching { vm.orbit.client.ensureFreshToken() }.getOrNull()
                        val st = buildOrbitAccountStatusJson()
                        val isExpired = st["expired"]?.jsonPrimitive?.booleanOrNull == true
                        if (freshTok.isNullOrBlank() || isExpired) {
                            emitLoginProgress(false, "", 0)
                            buildJsonObject {
                                put("ok", false)
                                put("needsReconnect", true)
                                put("status", st)
                                put("accounts", buildOrbitSavedAccountsJson())
                                put("error", "Saved session expired. Sign in again to reconnect.")
                            }
                        } else {
                            runCatching { vm.orbit.client.hydrateActiveAccountProfile() }
                            runCatching {
                                vm.orbit.client.syncAccountState { label, pct ->
                                    emitLoginProgress(true, label, pct)
                                }
                            }
                            emitLoginProgress(true, "Opening Orbit…", 100)
                            buildJsonObject {
                                put("ok", true)
                                put("status", buildOrbitAccountStatusJson())
                                put("accounts", buildOrbitSavedAccountsJson())
                            }
                        }
                    } catch (e: Throwable) {
                        emitLoginProgress(false, "", 0)
                        buildJsonObject {
                            put("ok", false)
                            put("status", buildOrbitAccountStatusJson())
                            put("accounts", buildOrbitSavedAccountsJson())
                            put("error", e.message ?: "Account switch failed.")
                        }
                    } finally {
                        accountSwitchInFlight.set(false)
                    }
                }
            }

            "orbit:account:remove" -> {
                val uid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (!accountSwitchInFlight.compareAndSet(false, true)) {
                    buildJsonObject {
                        put("ok", false)
                        put("wasActive", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "Wait for the current account switch to finish.")
                    }
                } else {
                    try {
                        val wasActive = uid.isNotEmpty() && uid == vm.orbit.client.getActiveAccount()?.userId
                        if (wasActive) abortActiveOrbitChat()
                        vm.orbit.client.removeAccount(uid)
                        buildJsonObject {
                            put("ok", true)
                            put("wasActive", wasActive)
                            put("status", buildOrbitAccountStatusJson())
                            put("accounts", buildOrbitSavedAccountsJson())
                        }
                    } finally {
                        accountSwitchInFlight.set(false)
                    }
                }
            }

            "orbit:account:disconnect" -> {
                abortActiveOrbitChat()
                vm.orbit.client.switchAccount(null)
                buildOrbitAccountStatusJson()
            }

            "orbit:account:login" -> {
                if (accountSwitchInFlight.get()) {
                    buildJsonObject {
                        put("ok", false)
                        put("status", buildOrbitAccountStatusJson())
                        put("accounts", buildOrbitSavedAccountsJson())
                        put("error", "An account switch is already in progress.")
                    }
                } else {
                    val opts = args.getOrNull(0) as? JsonObject
                    val fresh = opts?.boolVal("freshAccount") ?: true
                    val deferred = CompletableDeferred<String?>()
                    mainHandler.post {
                        onRequestOrbitLogin(fresh) { raw -> deferred.complete(raw) }
                    }
                    val raw = deferred.await()
                    if (!raw.isNullOrBlank()) {
                        if (!accountSwitchInFlight.compareAndSet(false, true)) {
                            buildJsonObject {
                                put("ok", false)
                                put("status", buildOrbitAccountStatusJson())
                                put("accounts", buildOrbitSavedAccountsJson())
                                put("error", "An account switch is already in progress.")
                            }
                        } else {
                            try {
                                abortActiveOrbitChat()
                                emitLoginProgress(true, "Connecting JanitorAI session…", 5, reset = true)
                                val res = vm.orbit.client.addOrUpdateAccount(raw, source = "webview")
                                if (res.isSuccess) {
                                    runCatching { vm.orbit.client.hydrateActiveAccountProfile() }
                                    runCatching {
                                        vm.orbit.client.syncAccountState { label, pct ->
                                            emitLoginProgress(true, label, pct)
                                        }
                                    }
                                    emitLoginProgress(true, "Opening Orbit…", 100)
                                    buildJsonObject {
                                        put("ok", true)
                                        put("status", buildOrbitAccountStatusJson())
                                        put("accounts", buildOrbitSavedAccountsJson())
                                        put("canceled", false)
                                    }
                                } else {
                                    emitLoginProgress(false, "", 0)
                                    buildJsonObject {
                                        put("ok", false)
                                        put("status", buildOrbitAccountStatusJson())
                                        put("accounts", buildOrbitSavedAccountsJson())
                                        put("canceled", false)
                                        put("error", res.exceptionOrNull()?.message ?: "Login failed")
                                    }
                                }
                            } catch (e: Throwable) {
                                emitLoginProgress(false, "", 0)
                                buildJsonObject {
                                    put("ok", false)
                                    put("status", buildOrbitAccountStatusJson())
                                    put("accounts", buildOrbitSavedAccountsJson())
                                    put("canceled", false)
                                    put("error", e.message ?: "Login sync failed")
                                }
                            } finally {
                                accountSwitchInFlight.set(false)
                            }
                        }
                    } else {
                        buildJsonObject {
                            put("ok", false)
                            put("status", buildOrbitAccountStatusJson())
                            put("accounts", buildOrbitSavedAccountsJson())
                            put("canceled", true)
                        }
                    }
                }
            }

            "orbit:account:sync" -> {
                // Silent background sync on Orbit mount (1:1 with PC — never triggers blocking login overlay)
                runCatching { vm.orbit.client.syncAccountState() }
                buildJsonObject {
                    put("ok", true)
                    put("status", buildOrbitAccountStatusJson())
                    put("importedFollowing", vm.orbit.store.getFollowingIds().size)
                    put("importedPersonas", vm.orbit.store.getPersonas().size)
                    put("importedFavorites", vm.orbit.store.getSavedIds().size)
                    put("importedMyCharacters", vm.orbit.store.getMyCharCards().size)
                    put("importedChats", vm.orbit.store.getSessions().size)
                }
            }

            "orbit:access:ensure" -> {
                TailscaleFunnelManager.refreshStatus(context)
                val ts = TailscaleFunnelManager.state.value
                var action = "none"
                if (ts.installed && ts.hasSavedIdentity && ts.state == "offline") {
                    val port = Store.settings.value.gatewayPort.coerceIn(1024, 65535)
                    GatewayService.startFunnel(context, port)
                    action = "starting"
                } else if (ts.state == "online") {
                    action = "online"
                } else if (ts.state == "starting") {
                    action = "starting"
                } else if (!ts.hasSavedIdentity) {
                    action = "needs_login"
                }
                buildJsonObject {
                    put("action", action)
                    put("status", buildAccessStatusJson())
                }
            }

            // ---- Orbit Read / Discover / Library / Following / Reviews ----
            "orbit:tags" -> {
                val tags = vm.orbit.client.listOfficialTags()
                orbitJson.encodeToJsonElement(
                    ListSerializer(app.sunless.mobile.orbit.OrbitOfficialTag.serializer()),
                    tags,
                )
            }

            "orbit:search" -> {
                val p = args.getOrNull(0) as? JsonObject
                val params = OrbitSearchParams(
                    search = p?.str("q", "search").orEmpty(),
                    sort = p?.str("sort").orEmpty().ifBlank { "trending24" },
                    mode = p?.str("mode").orEmpty().ifBlank { "all" },
                    tag = p?.str("tag", "tagName").orEmpty(),
                    tagId = p?.intVal("tag_id", "tagId")?.takeIf { it > 0 },
                    page = p?.intVal("page")?.takeIf { it > 0 } ?: 1,
                )
                val res = vm.orbit.client.searchCards(params)
                buildJsonObject {
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), res.cards))
                    put("total", res.total)
                    put("page", res.page)
                    put("hasMore", res.hasMore)
                    put("source", res.mirror.ifBlank { "janitorai_live" })
                    put("offline", res.offline)
                    if (res.error != null) put("error", res.error)
                }
            }

            "orbit:resolve" -> {
                val q = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val bot = vm.orbit.client.resolveQuery(q)
                buildJsonObject {
                    put("ok", bot != null)
                    if (bot != null) put("bot", orbitJson.encodeToJsonElement(OrbitCard.serializer(), bot))
                }
            }

            "orbit:bot" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                val card = if (botId.startsWith("datacat:", ignoreCase = true)) {
                    vm.orbit.store.getCard(botId)
                } else {
                    vm.orbit.client.fetchBotDetails(botId)
                }
                if (card != null) orbitJson.encodeToJsonElement(OrbitCard.serializer(), card) else JsonNull
            }

            "orbit:creators:search" -> {
                val p = args.getOrNull(0) as? JsonObject
                OrbitExtrasClient.searchCreators(
                    client = vm.orbit.client,
                    q = p?.str("q", "search").orEmpty(),
                    page = p?.intVal("page")?.takeIf { it > 0 } ?: 1,
                    mode = p?.str("mode").orEmpty().ifBlank { "foryou" },
                )
            }

            "orbit:notifications" -> {
                val p = args.getOrNull(0) as? JsonObject
                OrbitExtrasClient.fetchNotifications(
                    client = vm.orbit.client,
                    limit = p?.intVal("limit")?.takeIf { it > 0 } ?: 15,
                    offset = p?.intVal("offset") ?: 0,
                    archived = p?.boolVal("archived") ?: false,
                )
            }
            "orbit:notifications:readAll" -> OrbitExtrasClient.markAllNotificationsRead(vm.orbit.client)
            "orbit:notifications:archiveAll" -> OrbitExtrasClient.archiveAllNotifications(vm.orbit.client)

            "orbit:archive:list" -> OrbitExtrasClient.fetchDatacatArchive(args.getOrNull(0) as? JsonObject)

            "orbit:datacat:pullCard" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val opts = args.getOrNull(1) as? JsonObject
                OrbitExtrasClient.pullDatacatCard(
                    client = vm.orbit.client,
                    rawInput = botId,
                    namespace = opts?.boolVal("namespace") ?: false,
                    preview = opts?.get("preview") as? JsonObject,
                )
            }

            "orbit:block:get" -> {
                val list = OrbitExtrasClient.getBlockList(vm.orbit.client)
                if (list == null) {
                    buildJsonObject {
                        put("ok", false)
                        put("error", "Could not read block list from JanitorAI.")
                    }
                } else {
                    buildJsonObject {
                        put("ok", true)
                        put("blockList", list)
                    }
                }
            }
            "orbit:block:update" -> OrbitExtrasClient.updateBlockList(
                vm.orbit.client,
                (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap()),
            )
            "orbit:block:status" -> OrbitExtrasClient.getCreatorBlockStatus(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:block:set" -> OrbitExtrasClient.setCreatorBlocked(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.booleanOrNull == true,
            )

            "orbit:chats:folders" -> OrbitExtrasClient.listChatFolders(vm.orbit.client)
            "orbit:chats:folder:create" -> OrbitExtrasClient.createChatFolder(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:chats:folder:rename" -> OrbitExtrasClient.renameChatFolder(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:chats:folder:delete" -> OrbitExtrasClient.deleteChatFolder(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:chats:folder:items" -> OrbitExtrasClient.listChatFolderItems(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 1,
                args.getOrNull(2)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 20,
            )
            "orbit:chats:folder:addChats" -> OrbitExtrasClient.addChatsToFolder(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                (args.getOrNull(1) as? JsonArray)?.mapNotNull { it.jsonPrimitive.longOrNull }.orEmpty(),
            )
            "orbit:chats:folder:removeChat" -> OrbitExtrasClient.removeChatFromFolder(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.longOrNull ?: 0L,
            )

            "orbit:library:folders" -> orbitJson.encodeToJsonElement(
                ListSerializer(OrbitLibraryFolder.serializer()),
                vm.orbit.store.listLibraryFolders(),
            )
            "orbit:library:folder:create" -> {
                val created = vm.orbit.store.createLibraryFolder(args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty())
                buildJsonObject {
                    put("ok", true)
                    put("folder", orbitJson.encodeToJsonElement(OrbitLibraryFolder.serializer(), created))
                    put("folders", orbitJson.encodeToJsonElement(ListSerializer(OrbitLibraryFolder.serializer()), vm.orbit.store.listLibraryFolders()))
                }
            }
            "orbit:library:folder:rename" -> {
                val list = vm.orbit.store.renameLibraryFolder(
                    args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                    args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
                )
                orbitJson.encodeToJsonElement(ListSerializer(OrbitLibraryFolder.serializer()), list)
            }
            "orbit:library:folder:delete" -> {
                val list = vm.orbit.store.deleteLibraryFolder(args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty())
                orbitJson.encodeToJsonElement(ListSerializer(OrbitLibraryFolder.serializer()), list)
            }
            "orbit:library:folder:toggleBot" -> {
                val list = vm.orbit.store.toggleBotInLibraryFolder(
                    args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                    args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
                )
                orbitJson.encodeToJsonElement(ListSerializer(OrbitLibraryFolder.serializer()), list)
            }

            "orbit:persona:group:create" -> OrbitExtrasClient.createPersonaGroup(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(2)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:persona:group:rename" -> OrbitExtrasClient.renamePersonaGroup(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(2)?.jsonPrimitive?.contentOrNull.orEmpty(),
                args.getOrNull(3)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:persona:group:delete" -> OrbitExtrasClient.deletePersonaGroup(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "orbit:persona:uploadImage" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                OrbitExtrasClient.uploadPersonaImage(
                    client = vm.orbit.client,
                    base64 = p.str("base64"),
                    filename = p.str("filename"),
                    mimeType = p.str("mimeType"),
                )
            }

            "orbit:review:gif" -> OrbitExtrasClient.resolveReviewGif(
                vm.orbit.client,
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "gif" },
                args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )

            // ---- Custom OpenAI-compatible Proxies ----
            "proxy:list" -> buildCustomProxiesJson()
            "proxy:save" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                val name = p.str("name").trim().take(64)
                val baseUrl = p.str("baseUrl").trim().trimEnd('/')
                val model = p.str("model").trim().take(160)
                if (!baseUrl.startsWith("http://", true) && !baseUrl.startsWith("https://", true)) {
                    buildJsonObject { put("ok", false); put("error", "Enter a valid http:// or https:// base URL.") }
                } else if (model.isEmpty()) {
                    buildJsonObject { put("ok", false); put("error", "Enter or pick a model ID.") }
                } else {
                    val rawId = p.str("id").trim().replace(Regex("[^a-zA-Z0-9_-]"), "")
                    val id = rawId.ifBlank { "px_${UUID.randomUUID().toString().take(8)}" }
                    val nextConn = Connector(
                        id = id,
                        name = name.ifBlank { model },
                        kind = ConnectorKind.OPENAI,
                        baseUrl = baseUrl,
                        model = model,
                        mark = "server",
                        good = "Custom OpenAI-compatible proxy",
                    )
                    vm.updateSettings { s ->
                        val cur = s.connectors.toMutableList()
                        val idx = cur.indexOfFirst { it.id == id }
                        if (idx >= 0) cur[idx] = nextConn else cur.add(nextConn)
                        s.copy(connectors = cur)
                    }
                    if (p.boolVal("clearKey")) {
                        Store.vault.set("conn:$id", "")
                    } else {
                        val key = p.str("apiKey").trim()
                        if (key.isNotEmpty()) Store.vault.set("conn:$id", key)
                    }
                    val list = buildCustomProxiesJson()
                    emit("proxy:updated", list)
                    buildJsonObject { put("ok", true); put("id", id); put("proxies", list) }
                }
            }
            "proxy:delete" -> {
                val cleanId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (cleanId.isNotEmpty()) {
                    vm.updateSettings { s -> s.copy(connectors = s.connectors.filterNot { it.kind == ConnectorKind.OPENAI && it.id == cleanId }) }
                    Store.vault.set("conn:$cleanId", "")
                }
                val list = buildCustomProxiesJson()
                emit("proxy:updated", list)
                buildJsonObject { put("ok", cleanId.isNotEmpty()); put("proxies", list) }
            }
            "proxy:models" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                val id = p.str("id").trim()
                val savedKey = if (id.isNotEmpty()) Store.vault.get("conn:$id") else ""
                val key = p.str("apiKey").trim().ifBlank { savedKey }
                OrbitExtrasClient.fetchOpenAiProxyModels(p.str("baseUrl"), key)
            }

            "orbit:characters" -> {
                val q = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty().trim().lowercase()
                val list = vm.orbit.store.getMyCharCards().let { cards ->
                    if (q.isEmpty()) cards else cards.filter { it.name.lowercase().contains(q) }
                }
                orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list)
            }

            "orbit:characters:sync" -> {
                val list = vm.orbit.client.syncMyCharacters().getOrDefault(vm.orbit.store.getMyCharCards())
                orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list)
            }

            // ---- Orbit Exclusive Covers (read-only on Android) ----
            "orbit:covers:batch" -> {
                val ids = (args.getOrNull(0) as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull?.trim()?.lowercase() }
                    ?.filter { it.length >= 8 && !it.startsWith("datacat:") }
                    ?.distinct()
                    ?.take(64)
                    .orEmpty()
                val now = System.currentTimeMillis()
                val out = mutableMapOf<String, JsonElement>()
                val missing = mutableListOf<String>()
                for (id in ids) {
                    val hit = coversCache[id]
                    if (hit != null && hit.second > now) out[id] = hit.first else missing.add(id)
                }
                if (missing.isNotEmpty()) {
                    runCatching {
                        val payload = buildJsonObject { put("ids", JsonArray(missing.map { JsonPrimitive(it) })) }.toString()
                        val req = Request.Builder()
                            .url("https://sunless-covers.insomniaczero.workers.dev/covers/batch")
                            .post(payload.toRequestBody("application/json".toMediaType()))
                            .build()
                        Net.client.newCall(req).execute().use { res ->
                            if (res.isSuccessful) {
                                val root = orbitJson.parseToJsonElement(res.body.string()).jsonObject
                                val covers = root["covers"] as? JsonObject
                                covers?.forEach { (k, v) ->
                                    (v as? JsonObject)?.let {
                                        coversCache[k] = Pair(it, now + 120_000L)
                                        out[k] = it
                                    }
                                }
                            }
                        }
                    }
                }
                JsonObject(out)
            }
            "orbit:covers:me" -> buildJsonObject { put("ok", false); put("configured", false); put("mobileDisabled", true) }
            "orbit:covers:setToken", "orbit:covers:clearToken", "orbit:covers:upload", "orbit:covers:delete" ->
                buildJsonObject { put("ok", false); put("error", "Exclusive cover uploads are desktop-only.") }

            // ---- E2EE Multiplayer Collab & Room Chats ----
            "collab:state" -> collabManager.getState()
            "collab:join" -> collabManager.joinSession(args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty())
            "collab:stop" -> {
                val closeAll = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() ?: false
                collabManager.stopSession(closeAll)
                buildJsonObject { put("ok", true) }
            }
            "collab:host", "collab:revert", "collab:pushCharacter", "collab:pushScript", "collab:notifyEvent" ->
                buildJsonObject { put("ok", false); put("error", "Hosting Creator Hub sessions is desktop-only.") }
            "collab:field" -> JsonPrimitive(true)
            "collab:location" -> {
                collabManager.updateLocation(args.getOrNull(0) as? JsonObject)
                JsonPrimitive(true)
            }
            "collab:pushWatch" -> {
                (args.getOrNull(0) as? JsonObject)?.let { collabManager.pushWatch(it) }
                JsonPrimitive(true)
            }
            "collab:chat:threads" -> collabManager.listChatThreads()
            "collab:chat:messages" -> collabManager.getChatMessages(args.getOrNull(0)?.jsonPrimitive?.contentOrNull)
            "collab:chat:send" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                collabManager.sendChat(p.str("text"), p.str("replyToId").ifBlank { null }, p.str("roomKey").ifBlank { null })
            }
            "collab:chat:react" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                collabManager.toggleReaction(p.str("messageId"), p.str("emoji"), p.str("roomKey").ifBlank { null })
            }
            "collab:chat:delete" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                collabManager.deleteMessage(p.str("messageId"), p.str("roomKey").ifBlank { null })
            }
            "collab:chat:typing" -> {
                collabManager.setTyping(args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() == true)
                JsonPrimitive(true)
            }
            "collab:chat:deleteThread" -> JsonPrimitive(
                collabManager.deleteChatThread(args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()),
            )
            "collab:chat:pinThread" -> collabManager.togglePinThread(args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()) ?: JsonNull

            // ---- Creator Hub & Media Tools: gracefully disabled on Sunless Android ----
            "orbit:scripts:cached", "orbit:templates:list", "orbit:bio:list", "orbit:bot:scripts" ->
                JsonArray(emptyList())
            "orbit:character:draft:get", "orbit:character:edit:get" -> JsonNull
            "orbit:character:draft:clear", "orbit:character:edit:clear", "orbit:template:cancel",
            "orbit:bio:worker-cmd-reply", "orbit:webp:cancel" -> JsonPrimitive(true)
            "orbit:webp:defaultDir" -> JsonPrimitive(android.os.Environment.DIRECTORY_DOWNLOADS)
            "orbit:bot:unmask", "orbit:bot:exportJson", "orbit:bot:exportPng",
            "orbit:scripts:sync", "orbit:script:detail", "orbit:script:create", "orbit:script:update",
            "orbit:script:delete", "orbit:script:attach", "orbit:script:detach", "orbit:script:set-characters",
            "orbit:script:active", "orbit:script:debug-run",
            "orbit:character:create", "orbit:character:update", "orbit:character:delete",
            "orbit:character:draft:save", "orbit:character:edit:save", "orbit:character:edit:load",
            "orbit:character:settings", "orbit:character:uploadImage", "orbit:character:parsePng",
            "orbit:templates:save", "orbit:templates:delete", "orbit:template:doc:read",
            "orbit:template:doc:write", "orbit:template:doc:delete", "orbit:template:search-creators",
            "orbit:template:resolve-creator", "orbit:template:open-folder", "orbit:template:import-folder",
            "orbit:template:extract", "orbit:template:regenerate-doc",
            "orbit:bio:save", "orbit:bio:delete", "orbit:bio:save-asset", "orbit:bio:uploadMedia",
            "orbit:bio:export-png", "orbit:bio:ready", "orbit:strip:save",
            "orbit:webp:convert", "orbit:webp:pickDir", "orbit:webp:reveal",
            "orbit:media:list", "orbit:media:folder:create", "orbit:media:folder:rename",
            "orbit:media:folder:delete", "orbit:media:file:update", "orbit:media:file:delete", "orbit:media:upload",
            "orbit:music:search", "orbit:music:match", "orbit:soundcloud:resolve", "orbit:soundcloud:audio",
            "orbit:leaderboard", "orbit:leaderboard:rank" ->
                buildJsonObject { put("ok", false); put("mobileDisabled", true); put("error", "Available on Sunless Desktop.") }

            // ---- LoreGate: ANIME ONLY (Wiki & Spotify disabled on mobile) ----
            "loregate:discover" -> LoregateAnimeClient.fetchDiscover(
                force = args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() ?: false,
                adult = args.getOrNull(1)?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() ?: false,
            )
            "loregate:anime:detail" -> LoregateAnimeClient.fetchAnimeDetail(
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
            )
            "loregate:anime:episodes-meta" -> LoregateAnimeClient.fetchEpisodeMeta(
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
            )
            "loregate:ani:search" -> LoregateAnimeClient.searchAnime(
                query = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
                provider = args.getOrNull(1)?.jsonPrimitive?.contentOrNull ?: "hianime",
            )
            "loregate:ani:episodes" -> LoregateAnimeClient.fetchEpisodes(
                args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty(),
            )
            "loregate:ani:resolve" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                LoregateAnimeClient.resolveStream(
                    animeId = p.str("animeId"),
                    epNo = p.str("epNo").ifBlank { "1" },
                    epId = p.str("epId").takeIf { it.isNotBlank() },
                    mode = p.str("mode").ifBlank { "sub" },
                    quality = p.str("quality").ifBlank { "best" },
                )
            }
            "loregate:comments" -> {
                val p = (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap())
                LoregateAnimeClient.fetchComments(
                    animeTitle = p.str("animeTitle"),
                    epNo = p.str("epNo").ifBlank { "1" },
                    page = p.intVal("page").coerceAtLeast(1),
                    sort = p.str("sort").ifBlank { "top" },
                    slugOverride = p.str("slug").takeIf { it.isNotBlank() },
                )
            }
            "loregate:state:sync" -> LoregateAnimeClient.syncWatchState(
                (args.getOrNull(0) as? JsonObject) ?: JsonObject(emptyMap()),
            )
            "loregate:wiki:vaults", "loregate:wiki:files", "loregate:wiki:manga-pages" -> JsonArray(emptyList())
            "loregate:wiki:default-root" -> JsonPrimitive("")
            "loregate:wiki:active-jobs" -> buildJsonObject { put("extract", JsonArray(emptyList())); put("ai", JsonArray(emptyList())) }
            "loregate:spotify:status" -> buildJsonObject { put("connected", false); put("mobileDisabled", true) }
            "loregate:spotify:library", "loregate:spotify:tracks", "loregate:spotify:search" -> JsonArray(emptyList())
            "loregate:spotify:player", "loregate:music:local:state" -> buildJsonObject { put("ok", false); put("playing", false) }
            "loregate:wiki:discover", "loregate:wiki:scan", "loregate:wiki:start", "loregate:wiki:ai-start",
            "loregate:wiki:stop", "loregate:wiki:ai-stop", "loregate:wiki:pick-dir", "loregate:wiki:open-dir",
            "loregate:wiki:read", "loregate:wiki:search", "loregate:wiki:import-epub", "loregate:wiki:probe-media",
            "loregate:wiki:delete-sections", "loregate:wiki:delete-vault", "loregate:wiki:open-worker",
            "loregate:spotify:login", "loregate:spotify:disconnect", "loregate:spotify:save",
            "loregate:spotify:action", "loregate:spotify:lyrics", "loregate:spotify:launch-app",
            "loregate:music:local:play", "loregate:music:local:control", "loregate:shell:run", "loregate:shell:kill",
            "loregate:worker-cmd-reply" ->
                buildJsonObject { put("ok", false); put("error", "Not enabled on mobile (Anime only).") }

            "orbit:tags:suggest" -> {
                val prefix = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.client.suggestCustomTags(prefix))
            }

            "orbit:bot:import" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val patch = args.getOrNull(1) as? JsonObject
                val existing = vm.orbit.store.getCard(botId) ?: OrbitCard(id = botId)
                val updated = vm.orbit.store.upsertCard(
                    existing.copy(
                        personality = patch?.str("personality").orEmpty().ifBlank { existing.personality },
                        scenario = patch?.str("scenario").orEmpty().ifBlank { existing.scenario },
                        firstMessage = patch?.str("firstMessage").orEmpty().ifBlank { existing.firstMessage },
                        isUnmasked = true,
                        definitionPrivate = false,
                        definitionVisible = true,
                    ),
                )
                orbitJson.encodeToJsonElement(OrbitCard.serializer(), updated)
            }

            "orbit:bot:reviews", "orbit:reviews" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val page = args.getOrNull(1)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 1
                val size = args.getOrNull(2)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 10
                val sortBy = args.getOrNull(3)?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "likes" }
                val res = vm.orbit.client.fetchBotReviews(botId, page, size, sortBy)
                buildJsonObject {
                    put("ok", true)
                    put("botId", botId)
                    put("page", page)
                    put("size", size)
                    put("sortBy", sortBy)
                    putJsonObject("counts") {
                        put("likes", res.positiveCount)
                        put("dislikes", res.negativeCount)
                        put("total", res.total)
                    }
                    put("total", res.total)
                    put("hasMore", res.reviews.size >= size)
                    put("reviews", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitReview.serializer()), res.reviews))
                }
            }

            "orbit:review:replies" -> {
                val revId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val replies = vm.orbit.client.fetchReviewReplies(revId)
                buildJsonObject {
                    put("ok", true)
                    put("reviewId", revId)
                    put("replies", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitReviewReply.serializer()), replies))
                }
            }

            "orbit:review:create" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val content = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                val r = vm.orbit.client.postBotReview(botId, content)
                buildJsonObject {
                    put("ok", r.isSuccess)
                    r.getOrNull()?.let { rev ->
                        put("review", orbitJson.encodeToJsonElement(app.sunless.mobile.orbit.OrbitReview.serializer(), rev))
                    }
                    if (r.isFailure) put("error", r.exceptionOrNull()?.message ?: "Failed")
                }
            }

            "orbit:review:reply" -> {
                val revId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val content = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                val r = vm.orbit.client.postReviewReply(revId, content)
                buildJsonObject {
                    put("ok", r.isSuccess)
                    r.getOrNull()?.let { rep ->
                        put("reply", orbitJson.encodeToJsonElement(app.sunless.mobile.orbit.OrbitReviewReply.serializer(), rep))
                    }
                    if (r.isFailure) put("error", r.exceptionOrNull()?.message ?: "Failed")
                }
            }

            "orbit:review:like" -> {
                val kind = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "review" }
                val id = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                val r = vm.orbit.client.toggleReviewLike(kind, id)
                buildJsonObject {
                    put("ok", r.isSuccess)
                    r.getOrNull()?.let { put("liked", it) }
                    if (r.isFailure) put("error", r.exceptionOrNull()?.message ?: "Like failed")
                }
            }

            "orbit:creator" -> {
                val cid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val prof = vm.orbit.client.fetchCreatorProfile(cid)
                if (prof == null) JsonNull else buildJsonObject {
                    put("creator", orbitJson.encodeToJsonElement(app.sunless.mobile.orbit.OrbitCreator.serializer(), prof.creator))
                    put("bots", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), prof.bots))
                    put("totalBots", prof.totalBots)
                }
            }

            "orbit:library" -> {
                val q = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty().trim().lowercase()
                val list = vm.orbit.store.getSavedCards().let { cards ->
                    if (q.isEmpty()) cards else cards.filter { it.name.lowercase().contains(q) || it.creatorName.lowercase().contains(q) }
                }
                orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list)
            }

            "orbit:library:sync" -> {
                val list = vm.orbit.client.syncFavorites().getOrDefault(vm.orbit.store.getSavedCards())
                orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list)
            }

            "orbit:library:syncDetailed" -> {
                val res = vm.orbit.client.syncFavorites()
                val list = res.getOrDefault(vm.orbit.store.getSavedCards())
                buildJsonObject {
                    put("ok", res.isSuccess)
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list))
                    if (res.isFailure) put("error", res.exceptionOrNull()?.message ?: "Library sync failed")
                }
            }

            "orbit:characters:syncDetailed" -> {
                val res = vm.orbit.client.syncMyCharacters()
                val list = res.getOrDefault(vm.orbit.store.getMyCharCards())
                buildJsonObject {
                    put("ok", res.isSuccess)
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), list))
                    if (res.isFailure) put("error", res.exceptionOrNull()?.message ?: "Characters sync failed")
                }
            }

            "orbit:save" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val card = vm.orbit.store.getCard(botId) ?: vm.orbit.client.fetchBotDetails(botId)
                if (card != null) vm.orbit.client.saveFavorite(card)
                orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getSavedIds())
            }

            "orbit:saveDetailed" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val card = vm.orbit.store.getCard(botId) ?: vm.orbit.client.fetchBotDetails(botId)
                val ok = if (card != null) vm.orbit.client.saveFavorite(card) else false
                buildJsonObject {
                    put("ok", ok)
                    put("ids", orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getSavedIds()))
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), vm.orbit.store.getSavedCards()))
                }
            }

            "orbit:unsave" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (botId.isNotBlank()) vm.orbit.client.removeFavorite(botId)
                orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getSavedIds())
            }

            "orbit:unsaveDetailed" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val ok = if (botId.isNotBlank()) vm.orbit.client.removeFavorite(botId) else false
                buildJsonObject {
                    put("ok", ok)
                    put("ids", orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getSavedIds()))
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), vm.orbit.store.getSavedCards()))
                }
            }

            "orbit:following" -> buildJsonObject {
                put("ids", orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getFollowingIds()))
                put("creators", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitCreator.serializer()), vm.orbit.store.getFollowedCreators()))
            }

            "orbit:following:sync" -> {
                val creators = vm.orbit.client.syncFollowing().getOrDefault(vm.orbit.store.getFollowedCreators())
                buildJsonObject {
                    put("ids", orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getFollowingIds()))
                    put("creators", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitCreator.serializer()), creators))
                }
            }

            "orbit:following:feed" -> {
                val first = args.getOrNull(0)
                val page = when (first) {
                    is JsonObject -> first.intVal("page").takeIf { it > 0 } ?: 1
                    else -> first?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 1
                }
                val pageSize = (first as? JsonObject)?.intVal("pageSize")?.takeIf { it > 0 } ?: 20
                val res = vm.orbit.client.fetchFollowingFeed(page)
                buildJsonObject {
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), res.cards))
                    put("total", res.total)
                    put("page", res.page)
                    put("pageSize", pageSize)
                    put("hasMore", res.hasMore)
                    put("followingIds", orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getFollowingIds()))
                    put("source", "janitorai_live")
                }
            }

            "orbit:follow" -> {
                val cid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (cid.isNotBlank()) vm.orbit.client.followCreator(cid)
                orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getFollowingIds())
            }

            "orbit:unfollow" -> {
                val cid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (cid.isNotBlank()) vm.orbit.client.unfollowCreator(cid)
                orbitJson.encodeToJsonElement(ListSerializer(String.serializer()), vm.orbit.store.getFollowingIds())
            }

            "orbit:creator:bots" -> {
                val cid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val page = args.getOrNull(1)?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 1
                val sort = args.getOrNull(3)?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "latest" }
                val (bots, total) = vm.orbit.client.fetchCreatorBots(cid, page, sort)
                buildJsonObject {
                    put("bots", orbitJson.encodeToJsonElement(ListSerializer(OrbitCard.serializer()), bots))
                    put("total", total)
                    put("page", page)
                }
            }

            // ---- Orbit Personas ----
            "orbit:personas" -> buildJsonObject {
                put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitPersona.serializer()), vm.orbit.store.getPersonas()))
                put("activeId", vm.orbit.store.getActivePersona().id)
                put("groups", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitPersonaGroup.serializer()), vm.orbit.store.getPersonaGroups()))
            }

            "orbit:personas:sync" -> {
                val (items, groups) = vm.orbit.client.syncPersonas()
                buildJsonObject {
                    put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitPersona.serializer()), items))
                    put("activeId", vm.orbit.store.getActivePersona().id)
                    put("groups", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitPersonaGroup.serializer()), groups))
                }
            }

            "orbit:persona:save" -> {
                val o = args.getOrNull(0) as? JsonObject
                if (o != null) {
                    val p = OrbitPersona(
                        id = o.str("id").ifBlank { "p_${UUID.randomUUID().toString().take(8)}" },
                        name = o.str("name").ifBlank { "Traveler" },
                        avatar = o.str("avatar"),
                        pronouns = o.str("pronouns"),
                        description = o.str("description"),
                        appearance = o.str("description"),
                        groupId = o.str("groupId").takeIf { it.isNotBlank() },
                        isDefault = o.boolVal("isDefault"),
                        updatedAt = System.currentTimeMillis(),
                    )
                    vm.orbit.store.upsertPersona(p)
                    runCatching { vm.orbit.client.savePersonaUpstream(p) }
                }
                buildOrbitPersonasPayload()
            }

            "orbit:persona:activate" -> {
                val id = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (id.isNotBlank()) vm.orbit.store.setDefaultPersona(id)
                buildOrbitPersonasPayload()
            }

            "orbit:persona:delete" -> {
                val id = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                if (id.isNotBlank()) {
                    vm.orbit.store.deletePersona(id)
                    runCatching { vm.orbit.client.deletePersonaUpstream(id) }
                }
                buildOrbitPersonasPayload()
            }

            "orbit:sessions" -> orbitJson.encodeToJsonElement(
                ListSerializer(OrbitChatSession.serializer()),
                vm.orbit.store.getSessions(),
            )

            "orbit:sessions:sync" -> {
                val list = vm.orbit.client.syncChats(maxPages = 500).getOrDefault(vm.orbit.store.getSessions())
                orbitJson.encodeToJsonElement(ListSerializer(OrbitChatSession.serializer()), list)
            }

            "orbit:session:get" -> {
                val sid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val session = vm.orbit.store.getSession(sid)
                if (session == null) {
                    JsonNull
                } else {
                    var msgs = vm.orbit.store.getMessages(sid)
                    if (msgs.isEmpty() && session.upstreamChatId != null) {
                        msgs = vm.orbit.client.hydrateSessionUpstream(session)
                    }
                    buildJsonObject {
                        put("session", orbitJson.encodeToJsonElement(OrbitChatSession.serializer(), session))
                        put("messages", orbitJson.encodeToJsonElement(ListSerializer(OrbitChatMessage.serializer()), msgs))
                    }
                }
            }

            "orbit:session:create" -> {
                val botId = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val card = vm.orbit.store.getCard(botId) ?: vm.orbit.client.fetchBotDetails(botId)
                    ?: OrbitCard(id = botId, name = "Character")
                val persona = vm.orbit.store.getActivePersona()
                val (session, msgs) = OrbitChatEngine.createLocalSession(card, persona, vm.orbit.client.getPrefs())
                vm.orbit.store.upsertSession(session)
                vm.orbit.store.saveMessages(session.id, msgs)
                buildJsonObject {
                    put("session", orbitJson.encodeToJsonElement(OrbitChatSession.serializer(), session))
                    put("messages", orbitJson.encodeToJsonElement(ListSerializer(OrbitChatMessage.serializer()), msgs))
                }
            }

            "orbit:session:save" -> {
                val sObj = args.getOrNull(0) as? JsonObject
                val mArr = args.getOrNull(1) as? JsonArray
                val sid = sObj?.str("id").orEmpty()
                var savedSession: OrbitChatSession? = null
                if (sid.isNotBlank()) {
                    val cur = vm.orbit.store.getSession(sid)
                    if (cur != null) {
                        val setObj = sObj?.get("settings") as? JsonObject
                        val nextSettings = if (setObj != null) {
                            cur.settings.copy(
                                model = setObj.str("model").ifBlank { cur.settings.model },
                                temperature = setObj["temperature"]?.jsonPrimitive?.contentOrNull?.toFloatOrNull() ?: cur.settings.temperature,
                                maxTokens = setObj.intVal("maxTokens").takeIf { setObj.containsKey("maxTokens") } ?: cur.settings.maxTokens,
                                contextSize = setObj.intVal("contextSize").takeIf { it > 0 } ?: cur.settings.contextSize,
                                systemPreset = setObj.str("globalPromptPreset", "systemPreset").ifBlank { cur.settings.systemPreset },
                                customSystemPrompt = if (setObj.containsKey("customSystemPrompt")) setObj.str("customSystemPrompt") else cur.settings.customSystemPrompt,
                                memorySummary = if (setObj.containsKey("memorySummary")) setObj.str("memorySummary") else cur.settings.memorySummary,
                                authorsNote = if (setObj.containsKey("authorsNote")) setObj.str("authorsNote") else cur.settings.authorsNote,
                            )
                        } else cur.settings
                        val next = cur.copy(
                            personaId = sObj?.str("personaId").orEmpty().ifBlank { cur.personaId },
                            personaName = sObj?.str("personaName").orEmpty().ifBlank { cur.personaName },
                            personaAvatar = sObj?.str("personaAvatar").orEmpty().ifBlank { cur.personaAvatar },
                            summary = if (sObj?.containsKey("summary") == true) sObj.str("summary") else cur.summary,
                            greetingIdx = sObj?.intVal("greetingIdx") ?: cur.greetingIdx,
                            settings = nextSettings,
                            updatedAt = System.currentTimeMillis(),
                        )
                        vm.orbit.store.upsertSession(next)
                        savedSession = next
                    }
                    if (mArr != null) {
                        runCatching {
                            val parsedMsgs = orbitJson.decodeFromJsonElement(ListSerializer(OrbitChatMessage.serializer()), mArr)
                            vm.orbit.store.saveMessages(sid, parsedMsgs)
                        }
                    }
                }
                if (savedSession != null) orbitJson.encodeToJsonElement(OrbitChatSession.serializer(), savedSession) else JsonPrimitive(true)
            }

            "orbit:session:delete" -> {
                val sid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                vm.orbit.store.getSession(sid)?.let { vm.orbit.client.deleteSessionUpstream(it) }
                JsonPrimitive(true)
            }

            "orbit:chat:send" -> {
                val first = args.getOrNull(0)
                val sid: String
                val userText: String
                val overrideModel: String
                if (first is JsonObject) {
                    sid = first.str("sessionId")
                    userText = first.str("content", "text")
                    overrideModel = first.str("model")
                } else {
                    sid = first?.jsonPrimitive?.contentOrNull.orEmpty()
                    userText = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                    overrideModel = args.getOrNull(2)?.jsonPrimitive?.contentOrNull.orEmpty()
                }
                val baseSession = vm.orbit.store.getSession(sid)
                if (baseSession != null && userText.isNotBlank()) {
                    val session = if (overrideModel.isNotBlank()) {
                        baseSession.copy(settings = baseSession.settings.copy(model = overrideModel))
                    } else baseSession
                    val userMsg = OrbitChatMessage(
                        id = "m_${UUID.randomUUID().toString().take(8)}",
                        role = "user",
                        author = session.personaName.ifBlank { "You" },
                        avatar = session.personaAvatar,
                        content = userText,
                        timestamp = System.currentTimeMillis(),
                    )
                    val history = vm.orbit.store.getMessages(sid) + userMsg
                    vm.orbit.store.saveMessages(sid, history)
                    launchOrbitChatStream(session, history)
                }
                buildJsonObject { put("ok", true) }
            }

            "orbit:chat:regenerate" -> {
                val sid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val overrideModel = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                val baseSession = vm.orbit.store.getSession(sid)
                if (baseSession != null) {
                    val session = if (overrideModel.isNotBlank()) {
                        baseSession.copy(settings = baseSession.settings.copy(model = overrideModel))
                    } else baseSession
                    val msgs = vm.orbit.store.getMessages(sid)
                    val trimmed = if (msgs.lastOrNull()?.role == "assistant") msgs.dropLast(1) else msgs
                    launchOrbitChatStream(session, trimmed)
                }
                buildJsonObject { put("ok", true) }
            }

            "orbit:chat:stop" -> {
                abortActiveOrbitChat()
                JsonPrimitive(true)
            }

            "orbit:chat:summarize" -> {
                val sid = args.getOrNull(0)?.jsonPrimitive?.contentOrNull.orEmpty()
                val overrideModel = args.getOrNull(1)?.jsonPrimitive?.contentOrNull.orEmpty()
                val session = vm.orbit.store.getSession(sid)
                if (session == null) {
                    buildJsonObject { put("ok", false); put("error", "Orbit chat session not found") }
                } else {
                    var msgs = vm.orbit.store.getMessages(sid)
                    if (msgs.isEmpty() && session.upstreamChatId != null) {
                        msgs = vm.orbit.client.hydrateSessionUpstream(session)
                    }
                    val card = vm.orbit.store.getCard(session.botId)
                    val persona = vm.orbit.store.getPersonas().firstOrNull { it.id == session.personaId }
                        ?: vm.orbit.store.getActivePersona()
                    val t0 = System.currentTimeMillis()
                    val sumRes = OrbitChatEngine.summarizeSession(
                        card = card,
                        persona = persona,
                        session = session,
                        history = msgs,
                        prefs = vm.orbit.client.getPrefs(),
                        overrideModel = overrideModel,
                        onDelta = { partial ->
                            emit(
                                "orbit:chat:summary",
                                buildJsonObject {
                                    put("sessionId", sid)
                                    put("kind", "delta")
                                    put("content", partial)
                                },
                            )
                        },
                    )
                    if (sumRes.isSuccess) {
                        val (summary, lastId) = sumRes.getOrThrow()
                        val updated = session.copy(
                            summary = summary,
                            settings = session.settings.copy(
                                memorySummary = summary,
                                lastSummarizedMsgId = lastId,
                            ),
                            updatedAt = System.currentTimeMillis(),
                        )
                        vm.orbit.store.upsertSession(updated)
                        emit(
                            "orbit:chat:summary",
                            buildJsonObject {
                                put("sessionId", sid)
                                put("kind", "done")
                                put("summary", summary)
                                put("lastMsgId", lastId)
                            },
                        )
                        buildJsonObject {
                            put("ok", true)
                            put("summary", summary)
                            put("lastMsgId", lastId)
                            put("upToDate", false)
                            putJsonObject("timing") {
                                put("totalMs", System.currentTimeMillis() - t0)
                                put("msgCount", msgs.size)
                            }
                        }
                    } else {
                        buildJsonObject {
                            put("ok", false)
                            put("error", sumRes.exceptionOrNull()?.message ?: "Summarization failed")
                        }
                    }
                }
            }

            "orbit:models" -> {
                val kimiSpecs = vm.kimiLiveModels.value.ifEmpty {
                    runCatching {
                        KimiEngine.fetchLiveModelSpecs(Store.cookies.credentials("kimi").firstOrNull()?.token)
                    }.getOrDefault(emptyList())
                }
                val codexPool = vm.codexPool.value
                val kimiReady = Store.cookies.credentials("kimi").isNotEmpty()
                val codexReady = codexPool.accounts.isNotEmpty() || Store.vault.has("codex-oauth")
                val seen = LinkedHashSet<String>()
                buildJsonArray {
                    if (kimiReady || kimiSpecs.isNotEmpty()) {
                        for (spec in kimiSpecs) {
                            if (!seen.add(spec.id.lowercase())) continue
                            add(
                                buildJsonObject {
                                    put("id", spec.id)
                                    put("label", spec.name)
                                    put("provider", "Kimi")
                                    put("agentId", "kimi-oauth")
                                    put("ready", kimiReady)
                                },
                            )
                        }
                    }
                    val codexSpecs = ModelCatalog.MODEL_CATALOG.filter { it.provider == "codex" }
                    for (spec in codexSpecs) {
                        if (!seen.add(spec.id.lowercase())) continue
                        add(
                            buildJsonObject {
                                put("id", spec.id)
                                put("label", spec.name)
                                put("provider", "ChatGPT / Codex")
                                put("agentId", "codex-oauth")
                                put("ready", codexReady)
                            },
                        )
                    }
                    for (c in Store.settings.value.connectors.filter { it.kind == ConnectorKind.OPENAI }) {
                        val mid = c.model.trim()
                        if (mid.isEmpty() || !seen.add("proxy:${c.id}:${mid.lowercase()}")) continue
                        add(
                            buildJsonObject {
                                put("id", mid)
                                put("label", "${c.name.ifBlank { mid }} ($mid)")
                                put("provider", "Custom Proxy")
                                put("agentId", c.id)
                                put("ready", true)
                            },
                        )
                    }
                }
            }

            "orbit:info" -> {
                if (vm.orbit.client.getActiveAccount() != null) {
                    runCatching { vm.orbit.client.hydrateActiveAccountProfile() }
                }
                buildJsonObject {
                    put("account", buildOrbitAccountStatusJson())
                    put("accounts", buildOrbitSavedAccountsJson())
                    put("cards", vm.orbit.store.getAllCardsCount())
                    put("creators", vm.orbit.store.getAllCreatorsCount())
                    put("sessions", vm.orbit.store.getSessions().size)
                    put("platform", "android")
                }
            }

            // Safe fallback for unimplemented desktop-only channels
            else -> {
                if (channel.endsWith(":list") || channel.endsWith("s")) JsonArray(emptyList()) else JsonNull
            }
        }
    }

    private fun abortActiveOrbitChat() {
        orbitStreamJob?.cancel()
        orbitStreamJob = null
    }

    private fun buildAccessStatusJson(): JsonObject {
        val ts = TailscaleFunnelManager.state.value
        val online = ts.state == "online"
        return buildJsonObject {
            put("provider", "tailscale")
            put("installed", ts.installed)
            put("loggedIn", ts.hasSavedIdentity || online)
            put("state", ts.state)
            put("on", online)
            put("running", online || ts.state == "starting")
            put("port", ts.port)
            if (ts.publicUrl.isNotBlank()) put("publicUrl", ts.publicUrl)
            if (ts.endpointUrl.isNotBlank()) put("endpointUrl", ts.endpointUrl)
            if (ts.authUrl.isNotBlank()) put("authUrl", ts.authUrl)
            if (ts.nodeName.isNotBlank()) put("nodeName", ts.nodeName)
            if (ts.error.isNotBlank()) put("error", ts.error)
        }
    }

    private fun buildCustomProxiesJson(): JsonArray = buildJsonArray {
        for (c in Store.settings.value.connectors.filter { it.kind == ConnectorKind.OPENAI }) {
            add(
                buildJsonObject {
                    put("id", c.id)
                    put("name", c.name.ifBlank { c.model.ifBlank { "Custom Proxy" } })
                    put("baseUrl", c.baseUrl)
                    put("model", c.model)
                    put("hasKey", Store.vault.get("conn:${c.id}").isNotBlank() || Store.vault.get(c.id).isNotBlank())
                    put("enabled", true)
                },
            )
        }
    }

    private fun buildOrbitPersonasPayload(): JsonObject = buildJsonObject {
        put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitPersona.serializer()), vm.orbit.store.getPersonas()))
        put("activeId", vm.orbit.store.getActivePersona().id)
        put("groups", orbitJson.encodeToJsonElement(ListSerializer(app.sunless.mobile.orbit.OrbitPersonaGroup.serializer()), vm.orbit.store.getPersonaGroups()))
    }

    private fun emitLoginProgress(active: Boolean, label: String, progress: Int, reset: Boolean = false) {
        emit(
            "orbit:login:progress",
            buildJsonObject {
                put("active", active)
                put("label", label)
                put("progress", progress)
                put("reset", reset)
            },
        )
    }

    private fun launchOrbitChatStream(session: OrbitChatSession, history: List<OrbitChatMessage>) {
        orbitStreamJob?.cancel()
        val msgId = "m_${UUID.randomUUID().toString().take(8)}"
        orbitStreamJob = scope.launch {
            val card = vm.orbit.store.getCard(session.botId)
            val persona = vm.orbit.store.getPersonas().firstOrNull { it.id == session.personaId }
                ?: vm.orbit.store.getActivePersona()
            val res = OrbitChatEngine.generateReply(
                card = card,
                persona = persona,
                session = session,
                history = history,
                prefs = vm.orbit.client.getPrefs(),
                onDelta = { partial ->
                    emit(
                        "orbit:chat",
                        buildJsonObject {
                            put("sessionId", session.id)
                            put("kind", "delta")
                            put("messageId", msgId)
                            put("content", partial)
                        },
                    )
                },
            )
            res.onSuccess { full ->
                val assistantMsg = OrbitChatMessage(
                    id = msgId,
                    role = "assistant",
                    author = session.botName,
                    avatar = session.botAvatar,
                    content = full,
                    timestamp = System.currentTimeMillis(),
                )
                val finalHistory = history + assistantMsg
                vm.orbit.store.saveMessages(session.id, finalHistory)
                emit(
                    "orbit:chat",
                    buildJsonObject {
                        put("sessionId", session.id)
                        put("kind", "done")
                        put("messageId", msgId)
                        put("message", orbitJson.encodeToJsonElement(OrbitChatMessage.serializer(), assistantMsg))
                    },
                )
            }.onFailure { err ->
                emit(
                    "orbit:chat",
                    buildJsonObject {
                        put("sessionId", session.id)
                        put("kind", "error")
                        put("messageId", msgId)
                        put("error", err.message ?: "Generation failed")
                    },
                )
            }
        }
    }

    private fun buildSettingsJson(): JsonObject {
        val s = Store.settings.value
        return buildJsonObject {
            put("theme", if (s.isDark) "dark" else "light")
            put("look", s.look)
            put("notify", s.notify)
            putJsonObject("models") { s.models.forEach { (k, v) -> put(k, v) } }
            putJsonArray("disabled") { s.disabled.forEach { add(JsonPrimitive(it)) } }
            putJsonArray("defaultCrew") { s.defaultCrew.forEach { add(JsonPrimitive(it)) } }
        }
    }

    private fun buildAgentsJson(): JsonArray {
        val s = Store.settings.value
        return buildJsonArray {
            CatalogDefaults.builtinAgents.forEach { ag ->
                val ready = isAgentReady(ag)
                add(
                    buildJsonObject {
                        put("id", ag.id)
                        put("name", ag.name)
                        put("short", ag.short)
                        put("maker", ag.maker)
                        put("via", if (ag.kind == ConnectorKind.ANTIGRAVITY_OAUTH || ag.kind == ConnectorKind.CODEX_OAUTH) "oauth" else "api")
                        put("found", true)
                        put("ready", ready)
                        put("tools", ag.tools)
                        put("model", s.models[ag.id] ?: ag.model)
                        putJsonArray("models") { ag.models.forEach { add(JsonPrimitive(it)) } }
                        put("good", ag.good)
                        put("alphabet", ag.alphabet)
                        put("mark", ag.mark)
                    },
                )
            }
        }
    }

    private fun isAgentReady(ag: AgentConfig): Boolean = when (ag.kind) {
        ConnectorKind.DEMO, ConnectorKind.OLLAMA, ConnectorKind.ANTIGRAVITY_OAUTH, ConnectorKind.CODEX_OAUTH -> true
        else -> if (ag.id == "kimi-oauth") Store.cookies.credentials("kimi").isNotEmpty()
        else Store.vault.get("agent:${ag.id}").isNotBlank()
    }

    private fun buildRoomsJson(): JsonArray = buildJsonArray {
        Store.rooms.value.forEach { r -> add(roomMetaToJson(r)) }
    }

    private fun roomMetaToJson(r: app.sunless.mobile.data.RoomMeta): JsonObject = buildJsonObject {
        put("id", r.id)
        put("name", r.name)
        put("created", r.created)
        put("updated", r.updated)
        put("archived", r.archived)
        put("pinned", r.pinned)
        put("access", r.access.name.lowercase())
        putJsonArray("crew") { r.crew.forEach { add(JsonPrimitive(it)) } }
    }

    private fun roomEventToJson(ev: RoomEvent): JsonObject = when (ev) {
        is RoomEvent.You -> buildJsonObject {
            put("id", ev.id)
            put("at", ev.at)
            put("kind", "you")
            put("text", ev.text)
        }
        is RoomEvent.Say -> buildJsonObject {
            put("id", ev.id)
            put("at", ev.at)
            put("kind", "say")
            put("who", ev.who)
            put("text", ev.text)
            if (!ev.error.isNullOrBlank()) put("error", ev.error)
            putJsonArray("acts") {}
        }
        is RoomEvent.Note -> buildJsonObject {
            put("id", ev.id)
            put("at", ev.at)
            put("kind", "note")
            put("text", ev.text)
        }
        else -> buildJsonObject {
            put("id", ev.id)
            put("at", ev.at)
            put("kind", "note")
            put("text", "")
        }
    }

    private fun buildOrbitAccountStatusJson(): JsonObject {
        val acc = vm.orbit.client.getActiveAccount()
        val parsed = vm.orbit.client.getParsedActiveSession()
        val nowSec = System.currentTimeMillis() / 1000L
        val expMs = (parsed?.expiresAtSec ?: 0L) * 1000L
        val canRefresh = !parsed?.refreshToken.isNullOrBlank()
        val expired = parsed != null && parsed.expiresAtSec > 0L && parsed.expiresAtSec < nowSec && !canRefresh
        return buildJsonObject {
            put("connected", acc != null)
            put("expired", expired)
            put("canRefresh", canRefresh)
            if (acc != null) {
                put("userId", acc.userId)
                put("username", acc.username)
                put("email", acc.email)
                put("avatar", acc.avatar)
                if (expMs > 0L) put("expiresAt", expMs)
                put("source", acc.source)
            }
        }
    }

    private fun buildOrbitSavedAccountsJson(): JsonArray {
        val pool = vm.orbit.client.getPool()
        val nowSec = System.currentTimeMillis() / 1000L
        return buildJsonArray {
            pool.accounts.forEach { a ->
                val parsed = app.sunless.mobile.orbit.parseJanitorSessionInput(a.rawSession)
                val canRefresh = !parsed?.refreshToken.isNullOrBlank()
                val expired = parsed != null && parsed.expiresAtSec > 0L && parsed.expiresAtSec < nowSec && !canRefresh
                add(
                    buildJsonObject {
                        put("userId", a.userId)
                        put("username", a.username)
                        put("email", a.email)
                        put("avatar", a.avatar)
                        put("expired", expired)
                        put("canRefresh", canRefresh)
                        put("source", a.source)
                        put("active", a.userId == pool.activeUserId)
                        put("addedAt", a.addedAt)
                        put("lastUsedAt", a.lastUsedAt)
                    },
                )
            }
        }
    }
}
