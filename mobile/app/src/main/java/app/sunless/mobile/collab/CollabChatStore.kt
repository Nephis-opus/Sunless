package app.sunless.mobile.collab

import android.content.Context
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File

/**
 * Persistent local JSON store for E2EE collab room chat threads & messages.
 * Mirrors desktop/electron/collab/chatStore.ts JSON shapes so CollabChatPanel works 1:1.
 */
class CollabChatStore(context: Context) {
    private val file = File(File(context.filesDir, "collab").apply { mkdirs() }, "chats.json")
    private val lock = Any()
    private val threads = LinkedHashMap<String, JsonObject>()
    private val messages = LinkedHashMap<String, MutableList<JsonObject>>()

    init {
        loadLocked()
    }

    private fun loadLocked() {
        runCatching {
            if (!file.exists()) return
            val root = CollabCrypto.json.parseToJsonElement(file.readText()).jsonObject
            root["threads"]?.jsonObject?.forEach { (k, v) ->
                (v as? JsonObject)?.let { threads[k] = it }
            }
            root["messages"]?.jsonObject?.forEach { (k, v) ->
                val list = mutableListOf<JsonObject>()
                v.jsonArray.forEach { item -> (item as? JsonObject)?.let { list.add(it) } }
                messages[k] = list
            }
        }
    }

    private fun saveLocked() {
        runCatching {
            val out = buildJsonObject {
                put("threads", buildJsonObject { threads.forEach { (k, v) -> put(k, v) } })
                put("messages", buildJsonObject {
                    messages.forEach { (k, v) -> put(k, JsonArray(v)) }
                })
            }
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(out.toString())
            if (!tmp.renameTo(file)) {
                file.writeText(out.toString())
                tmp.delete()
            }
        }
    }

    fun listThreads(): JsonArray = synchronized(lock) {
        val sorted = threads.values.sortedWith(
            compareByDescending<JsonObject> { it["pinned"]?.jsonPrimitive?.booleanOrNull == true }
                .thenByDescending { it["lastAt"]?.jsonPrimitive?.longOrNull ?: 0L },
        )
        JsonArray(sorted)
    }

    fun getMessages(roomKey: String): JsonArray = synchronized(lock) {
        JsonArray(messages[roomKey]?.toList().orEmpty())
    }

    fun upsertMessage(
        roomKey: String,
        msg: JsonObject,
        title: String = "",
        kind: String = "",
        code: String = "",
    ): Pair<JsonObject, JsonObject> = synchronized(lock) {
        val id = msg["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val list = messages.getOrPut(roomKey) { mutableListOf() }
        val existingIdx = list.indexOfFirst { it["id"]?.jsonPrimitive?.contentOrNull == id }
        val normalized = buildJsonObject {
            msg.forEach { (k, v) -> put(k, v) }
            put("roomKey", roomKey)
            if (!msg.containsKey("reactions")) put("reactions", JsonArray(emptyList()))
        }
        if (existingIdx >= 0) {
            list[existingIdx] = normalized
        } else {
            list.add(normalized)
            if (list.size > 400) list.removeAt(0)
        }
        val prevThread = threads[roomKey]
        val at = normalized["at"]?.jsonPrimitive?.longOrNull ?: System.currentTimeMillis()
        val preview = normalized["text"]?.jsonPrimitive?.contentOrNull.orEmpty().take(120)
        val sender = normalized["senderName"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val thread = buildJsonObject {
            put("roomKey", roomKey)
            put("title", title.ifBlank { prevThread?.get("title")?.jsonPrimitive?.contentOrNull ?: "Shared Room" })
            put("kind", kind.ifBlank { prevThread?.get("kind")?.jsonPrimitive?.contentOrNull ?: "watch" })
            if (code.isNotBlank()) put("code", code)
            else prevThread?.get("code")?.let { put("code", it) }
            put("pinned", prevThread?.get("pinned")?.jsonPrimitive?.booleanOrNull == true)
            put("lastAt", maxOf(at, prevThread?.get("lastAt")?.jsonPrimitive?.longOrNull ?: 0L))
            put("lastText", preview)
            put("lastSender", sender)
            put("count", list.size)
        }
        threads[roomKey] = thread
        saveLocked()
        Pair(normalized, thread)
    }

    fun mergeHistory(roomKey: String, incoming: List<JsonObject>, title: String, kind: String, code: String): JsonArray =
        synchronized(lock) {
            for (m in incoming) {
                val id = m["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (id.isNotBlank()) upsertMessage(roomKey, m, title, kind, code)
            }
            JsonArray(messages[roomKey]?.toList().orEmpty())
        }

    fun applyReaction(roomKey: String, messageId: String, emoji: String, userId: String, add: Boolean): JsonArray? =
        synchronized(lock) {
            val list = messages[roomKey] ?: return null
            val idx = list.indexOfFirst { it["id"]?.jsonPrimitive?.contentOrNull == messageId }
            if (idx < 0) return null
            val msg = list[idx]
            val reactions = (msg["reactions"] as? JsonArray).orEmpty().toMutableList()
            val rIdx = reactions.indexOfFirst {
                (it as? JsonObject)?.get("emoji")?.jsonPrimitive?.contentOrNull == emoji
            }
            val currentUsers = if (rIdx >= 0) {
                ((reactions[rIdx] as JsonObject)["userIds"] as? JsonArray).orEmpty()
                    .mapNotNull { it.jsonPrimitive.contentOrNull }
                    .toMutableList()
            } else {
                mutableListOf()
            }
            if (add) {
                if (!currentUsers.contains(userId)) currentUsers.add(userId)
            } else {
                currentUsers.remove(userId)
            }
            if (rIdx >= 0) {
                if (currentUsers.isEmpty()) reactions.removeAt(rIdx)
                else reactions[rIdx] = buildJsonObject {
                    put("emoji", emoji)
                    put("userIds", buildJsonArray { currentUsers.forEach { add(JsonPrimitive(it)) } })
                }
            } else if (currentUsers.isNotEmpty()) {
                reactions.add(buildJsonObject {
                    put("emoji", emoji)
                    put("userIds", buildJsonArray { currentUsers.forEach { add(JsonPrimitive(it)) } })
                })
            }
            val nextArr = JsonArray(reactions)
            list[idx] = buildJsonObject {
                msg.forEach { (k, v) -> if (k != "reactions") put(k, v) }
                put("reactions", nextArr)
            }
            saveLocked()
            return nextArr
        }

    fun markDeleted(roomKey: String, messageId: String, userId: String): Boolean = synchronized(lock) {
        val list = messages[roomKey] ?: return false
        val idx = list.indexOfFirst { it["id"]?.jsonPrimitive?.contentOrNull == messageId }
        if (idx < 0) return false
        val msg = list[idx]
        if (msg["senderId"]?.jsonPrimitive?.contentOrNull != userId) return false
        list[idx] = buildJsonObject {
            msg.forEach { (k, v) -> put(k, v) }
            put("deleted", true)
            put("text", "")
        }
        saveLocked()
        true
    }

    fun deleteThread(roomKey: String): Boolean = synchronized(lock) {
        val removed = threads.remove(roomKey) != null || messages.remove(roomKey) != null
        if (removed) saveLocked()
        removed
    }

    fun togglePin(roomKey: String): JsonObject? = synchronized(lock) {
        val prev = threads[roomKey] ?: return null
        val pinned = !(prev["pinned"]?.jsonPrimitive?.booleanOrNull == true)
        val next = buildJsonObject {
            prev.forEach { (k, v) -> if (k != "pinned") put(k, v) }
            put("pinned", pinned)
        }
        threads[roomKey] = next
        saveLocked()
        next
    }
}
