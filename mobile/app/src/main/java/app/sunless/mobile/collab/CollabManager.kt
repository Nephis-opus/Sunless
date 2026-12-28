package app.sunless.mobile.collab

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Android E2EE Multiplayer & Room Chat manager speaking the exact same wire format
 * as Sunless Desktop (`desktop/electron/collab/manager.ts`) over sunless-relay.
 */
class CollabManager(
    context: Context,
    private val getProfile: () -> Pair<String, String>,
    private val onState: (JsonObject) -> Unit,
    private val onChatEvent: (JsonObject) -> Unit,
    private val onWatchEvent: (JsonObject) -> Unit = {},
) {
    companion object {
        const val DEFAULT_RELAY_URL = "wss://sunless-relay.insomniaczero.workers.dev"
        private const val HEARTBEAT_MS = 20_000L
        private const val PEER_STALE_MS = 45_000L
        private const val MAX_RECONNECT_MS = 15_000L
    }

    private val chatStore = CollabChatStore(context)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val prefs = context.getSharedPreferences("sunless_collab", Context.MODE_PRIVATE)
    private val selfId: String = prefs.getString("self_id", null)
        ?: UUID.randomUUID().toString().also { prefs.edit().putString("self_id", it).apply() }

    @Volatile private var ws: WebSocket? = null
    @Volatile private var manualClose = true
    @Volatile private var roomId = ""
    @Volatile private var inviteCode = ""
    @Volatile private var roomKey: ByteArray? = null
    @Volatile private var status = "idle"
    @Volatile private var role = "guest"
    @Volatile private var kind = ""
    @Volatile private var targetId = ""
    @Volatile private var targetName = ""
    @Volatile private var lastError = ""
    @Volatile private var myLocation: JsonObject? = null
    private val peers = ConcurrentHashMap<String, Pair<JsonObject, Long>>()
    private var heartbeatJob: Job? = null
    private var reconnectJob: Job? = null
    private var reconnectAttempt = 0

    fun getState(): JsonObject = buildJsonObject {
        put("active", roomId.isNotEmpty() && status != "idle" && status != "closed")
        put("status", status)
        put("role", role)
        put("code", inviteCode)
        put("kind", kind)
        put("targetId", targetId)
        put("targetName", targetName)
        put("selfId", selfId)
        put("relayUrl", DEFAULT_RELAY_URL)
        if (lastError.isNotEmpty()) put("error", lastError)
        val now = System.currentTimeMillis()
        val peerList = peers.values.filter { now - it.second < PEER_STALE_MS }.map { it.first }
        put("peers", JsonArray(peerList))
    }

    private fun emitState() = onState(getState())

    fun joinSession(raw: String): JsonObject {
        val code = CollabCrypto.parseInviteCode(raw)
            ?: return buildJsonObject { put("ok", false); put("error", "Invalid invite code or link.") }
        val creds = runCatching { CollabCrypto.deriveRoomCredentials(code) }.getOrElse {
            return buildJsonObject { put("ok", false); put("error", it.message ?: "Invalid invite code.") }
        }
        stopSession(false)
        manualClose = false
        inviteCode = code
        roomId = creds.roomId
        roomKey = creds.key
        role = "guest"
        status = "connecting"
        lastError = ""
        reconnectAttempt = 0
        emitState()
        openSocket()
        return buildJsonObject { put("ok", true); put("state", getState()) }
    }

    fun stopSession(closeForEveryone: Boolean = false) {
        manualClose = true
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        if (closeForEveryone && ws != null) {
            sendEncrypted("bye", buildJsonObject { put("t", "bye"); put("peerId", selfId) }, close = true)
        }
        ws?.close(1000, "closed")
        ws = null
        peers.clear()
        roomId = ""
        roomKey = null
        status = "idle"
        lastError = ""
        emitState()
    }

    private fun openSocket() {
        if (manualClose || roomId.isEmpty() || roomKey == null) return
        val encoded = URLEncoder.encode(roomId, "UTF-8")
        val req = Request.Builder().url("$DEFAULT_RELAY_URL/ws?room=$encoded").build()
        ws = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                reconnectAttempt = 0
                status = "connected"
                lastError = ""
                emitState()
                val (name, avatar) = getProfile()
                sendEncrypted(
                    "hello",
                    buildJsonObject {
                        put("t", "hello")
                        put("peer", buildJsonObject {
                            put("id", selfId)
                            put("name", name.ifBlank { "Phone" })
                            put("avatar", avatar)
                            put("role", role)
                            put("editingField", "")
                            myLocation?.let { put("location", it) }
                            put("lastSeen", System.currentTimeMillis())
                        })
                    },
                )
                startHeartbeat()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handleRelayMessage(text)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (manualClose) return
                status = "reconnecting"
                lastError = t.message.orEmpty()
                emitState()
                scheduleReconnect()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (manualClose) return
                status = "reconnecting"
                emitState()
                scheduleReconnect()
            }
        })
    }

    private fun startHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (isActive && !manualClose) {
                delay(HEARTBEAT_MS)
                val (name, avatar) = getProfile()
                sendEncrypted(
                    "presence",
                    buildJsonObject {
                        put("t", "presence")
                        put("peerId", selfId)
                        put("name", name.ifBlank { "Phone" })
                        put("avatar", avatar)
                        put("role", role)
                        put("editingField", "")
                        myLocation?.let { put("location", it) }
                    },
                )
                val now = System.currentTimeMillis()
                val removed = peers.entries.removeIf { now - it.value.second >= PEER_STALE_MS }
                if (removed) emitState()
            }
        }
    }

    private fun scheduleReconnect() {
        reconnectJob?.cancel()
        val delayMs = minOf(MAX_RECONNECT_MS, 1500L * (1 shl minOf(reconnectAttempt, 4)))
        reconnectAttempt++
        reconnectJob = scope.launch {
            delay(delayMs)
            if (!manualClose) openSocket()
        }
    }

    private fun sendEncrypted(kindName: String, inner: JsonObject, close: Boolean = false) {
        val sock = ws ?: return
        val key = roomKey ?: return
        val rid = roomId
        runCatching {
            val box = CollabCrypto.sealObject(key, inner, rid)
            val env = buildJsonObject {
                put("t", "env")
                put("sender", selfId)
                put("kind", kindName)
                put("data", CollabCrypto.encodeBox(box))
                if (close) put("close", true)
            }
            sock.send(env.toString())
        }
    }

    private fun handleRelayMessage(raw: String) {
        val key = roomKey ?: return
        val rid = roomId
        val parsed = runCatching { CollabCrypto.json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
        if (parsed["t"]?.jsonPrimitive?.contentOrNull != "env") return
        val env = parsed["env"]?.jsonObject ?: return
        val sender = env["sender"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (sender.isEmpty() || sender == selfId) return
        val dataStr = env["data"]?.jsonPrimitive?.contentOrNull ?: return
        val box = runCatching { CollabCrypto.decodeBox(dataStr) }.getOrNull() ?: return
        val plain = runCatching { CollabCrypto.openJsonString(key, box, rid) }.getOrNull() ?: return
        val msg = runCatching { CollabCrypto.json.parseToJsonElement(plain).jsonObject }.getOrNull() ?: return
        handleInnerMessage(sender, msg)
    }

    private fun handleInnerMessage(senderId: String, msg: JsonObject) {
        when (msg["t"]?.jsonPrimitive?.contentOrNull) {
            "hello" -> {
                val p = msg["peer"]?.jsonObject ?: return
                val id = p["id"]?.jsonPrimitive?.contentOrNull ?: senderId
                peers[id] = Pair(p, System.currentTimeMillis())
                emitState()
            }
            "presence" -> {
                val id = msg["peerId"]?.jsonPrimitive?.contentOrNull ?: senderId
                val peer = buildJsonObject {
                    put("id", id)
                    put("name", msg["name"]?.jsonPrimitive?.contentOrNull ?: "Friend")
                    put("avatar", msg["avatar"]?.jsonPrimitive?.contentOrNull ?: "")
                    put("role", msg["role"]?.jsonPrimitive?.contentOrNull ?: "guest")
                    put("editingField", msg["editingField"]?.jsonPrimitive?.contentOrNull ?: "")
                    msg["location"]?.let { put("location", it) }
                    put("lastSeen", System.currentTimeMillis())
                }
                peers[id] = Pair(peer, System.currentTimeMillis())
                emitState()
            }
            "bye" -> {
                val id = msg["peerId"]?.jsonPrimitive?.contentOrNull ?: senderId
                peers.remove(id)
                emitState()
            }
            "chat_msg" -> {
                val m = msg["message"]?.jsonObject ?: return
                val title = msg["roomTitle"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val (saved, thread) = chatStore.upsertMessage(roomId, m, title, kind, inviteCode)
                onChatEvent(buildJsonObject {
                    put("type", "message")
                    put("roomKey", roomId)
                    put("message", saved)
                    put("isRemote", saved["senderId"]?.jsonPrimitive?.contentOrNull != selfId)
                    put("thread", thread)
                })
            }
            "chat_history" -> {
                val arr = msg["messages"]?.jsonArray?.mapNotNull { it as? JsonObject }.orEmpty()
                val title = msg["roomTitle"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val merged = chatStore.mergeHistory(roomId, arr, title, kind, inviteCode)
                onChatEvent(buildJsonObject {
                    put("type", "history")
                    put("roomKey", roomId)
                    put("messages", merged)
                })
            }
            "chat_react" -> {
                val mid = msg["messageId"]?.jsonPrimitive?.contentOrNull ?: return
                val emoji = msg["emoji"]?.jsonPrimitive?.contentOrNull ?: return
                val uid = msg["userId"]?.jsonPrimitive?.contentOrNull ?: return
                val add = msg["add"]?.jsonPrimitive?.booleanOrNull == true
                val next = chatStore.applyReaction(roomId, mid, emoji, uid, add) ?: return
                onChatEvent(buildJsonObject {
                    put("type", "reaction")
                    put("roomKey", roomId)
                    put("messageId", mid)
                    put("reactions", next)
                })
            }
            "chat_delete" -> {
                val mid = msg["messageId"]?.jsonPrimitive?.contentOrNull ?: return
                val uid = msg["userId"]?.jsonPrimitive?.contentOrNull ?: return
                if (chatStore.markDeleted(roomId, mid, uid)) {
                    onChatEvent(buildJsonObject {
                        put("type", "delete")
                        put("roomKey", roomId)
                        put("messageId", mid)
                    })
                }
            }
            "chat_typing" -> {
                onChatEvent(buildJsonObject {
                    put("type", "typing")
                    put("roomKey", roomId)
                    put("peerId", senderId)
                    put("typing", msg["typing"]?.jsonPrimitive?.booleanOrNull == true)
                })
            }
            "watch_patch" -> {
                (msg["watch"] as? JsonObject)?.let { onWatchEvent(it) }
            }
        }
    }

    fun updateLocation(loc: JsonObject?) {
        myLocation = loc
        if (roomId.isNotEmpty() && status == "connected") {
            val (name, avatar) = getProfile()
            sendEncrypted(
                "presence",
                buildJsonObject {
                    put("t", "presence")
                    put("peerId", selfId)
                    put("name", name.ifBlank { "Phone" })
                    put("avatar", avatar)
                    put("role", role)
                    put("editingField", "")
                    loc?.let { put("location", it) }
                },
            )
        }
    }

    fun pushWatch(watch: JsonObject) {
        if (roomId.isNotEmpty() && status == "connected") {
            sendEncrypted("watch", buildJsonObject { put("t", "watch_patch"); put("watch", watch) })
        }
    }

    fun listChatThreads(): JsonArray = chatStore.listThreads()
    fun getChatMessages(rk: String?): JsonArray = chatStore.getMessages(rk?.takeIf { it.isNotBlank() } ?: roomId)
    fun deleteChatThread(rk: String): Boolean = chatStore.deleteThread(rk)
    fun togglePinThread(rk: String): JsonObject? = chatStore.togglePin(rk)

    fun sendChat(text: String, replyToId: String?, rk: String?): JsonObject {
        val targetRoom = rk?.takeIf { it.isNotBlank() } ?: roomId
        val clean = text.trim().take(2000)
        if (targetRoom.isEmpty() || clean.isEmpty()) {
            return buildJsonObject { put("ok", false); put("error", "Join a room to send a message.") }
        }
        val (name, avatar) = getProfile()
        val msg = buildJsonObject {
            put("id", UUID.randomUUID().toString())
            put("roomKey", targetRoom)
            put("senderId", selfId)
            put("senderName", name.ifBlank { "Phone" })
            put("senderAvatar", avatar)
            put("senderRole", role)
            put("text", clean)
            put("reactions", JsonArray(emptyList()))
            put("at", System.currentTimeMillis())
        }
        val (saved, thread) = chatStore.upsertMessage(targetRoom, msg, targetName, kind, inviteCode)
        if (targetRoom == roomId && status == "connected") {
            sendEncrypted("chat", buildJsonObject {
                put("t", "chat_msg")
                put("message", saved)
                put("roomTitle", targetName)
            })
        }
        onChatEvent(buildJsonObject {
            put("type", "message")
            put("roomKey", targetRoom)
            put("message", saved)
            put("isRemote", false)
            put("thread", thread)
        })
        return buildJsonObject { put("ok", true); put("message", saved) }
    }

    fun toggleReaction(messageId: String, emoji: String, rk: String?): JsonObject {
        val targetRoom = rk?.takeIf { it.isNotBlank() } ?: roomId
        if (targetRoom.isEmpty()) return buildJsonObject { put("ok", false) }
        val existing = chatStore.getMessages(targetRoom)
            .firstOrNull { (it as? JsonObject)?.get("id")?.jsonPrimitive?.contentOrNull == messageId } as? JsonObject
        val already = (existing?.get("reactions") as? JsonArray).orEmpty().any { r ->
            val obj = r as? JsonObject ?: return@any false
            obj["emoji"]?.jsonPrimitive?.contentOrNull == emoji &&
                (obj["userIds"] as? JsonArray).orEmpty().any { it.jsonPrimitive.contentOrNull == selfId }
        }
        val add = !already
        val next = chatStore.applyReaction(targetRoom, messageId, emoji, selfId, add) ?: return buildJsonObject { put("ok", false) }
        if (targetRoom == roomId && status == "connected") {
            sendEncrypted("chat_react", buildJsonObject {
                put("t", "chat_react")
                put("messageId", messageId)
                put("emoji", emoji)
                put("userId", selfId)
                put("add", add)
            })
        }
        onChatEvent(buildJsonObject {
            put("type", "reaction")
            put("roomKey", targetRoom)
            put("messageId", messageId)
            put("reactions", next)
        })
        return buildJsonObject { put("ok", true); put("reactions", next) }
    }

    fun deleteMessage(messageId: String, rk: String?): JsonObject {
        val targetRoom = rk?.takeIf { it.isNotBlank() } ?: roomId
        if (!chatStore.markDeleted(targetRoom, messageId, selfId)) return buildJsonObject { put("ok", false) }
        if (targetRoom == roomId && status == "connected") {
            sendEncrypted("chat_delete", buildJsonObject {
                put("t", "chat_delete")
                put("messageId", messageId)
                put("userId", selfId)
            })
        }
        onChatEvent(buildJsonObject {
            put("type", "delete")
            put("roomKey", targetRoom)
            put("messageId", messageId)
        })
        return buildJsonObject { put("ok", true) }
    }

    fun setTyping(typing: Boolean) {
        if (roomId.isNotEmpty() && status == "connected") {
            sendEncrypted("chat_typing", buildJsonObject {
                put("t", "chat_typing")
                put("typing", typing)
            })
        }
    }
}
