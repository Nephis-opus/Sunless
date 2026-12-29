package app.sunless.mobile.orbit

import android.util.Base64
import app.sunless.mobile.data.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

private const val EXTRAS_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
private val EXTRAS_JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

private fun enc(v: String): String = URLEncoder.encode(v, StandardCharsets.UTF_8.name())

private fun webCookieHeader(origin: String): String =
    runCatching { android.webkit.CookieManager.getInstance().getCookie(origin) }.getOrNull().orEmpty()

private fun safeHttps(v: String?): String {
    val s = v?.trim().orEmpty()
    return if (s.startsWith("https://", ignoreCase = true)) s else ""
}

private fun resolveCardAvatarUrl(rawUrl: String?): String {
    val u = rawUrl?.trim().orEmpty()
    if (u.isEmpty() || u == "null" || u == "none" || u == "undefined") return ""
    if (u.startsWith("http://", true) || u.startsWith("https://", true) || u.startsWith("data:image/")) {
        return u.replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "https://")
    }
    return "https://ella.janitorai.com/bot-avatars/${u.trimStart('/')}"
}

object OrbitExtrasClient {

    private suspend fun requestJanitorDirect(
        client: OrbitClient,
        url: String,
        origin: String = "https://janitorai.com",
        method: String = "GET",
        jsonBody: String? = null,
    ): Triple<JsonElement?, Int, String?> = withContext(Dispatchers.IO) {
        val tok = client.ensureFreshToken()
        val rb = Request.Builder()
            .url(url)
            .header("User-Agent", EXTRAS_UA)
            .header("Accept", "application/json, text/plain, */*")
            .header("Origin", origin)
            .header("Referer", "$origin/")
        val ck = webCookieHeader(origin)
        if (ck.isNotBlank()) rb.header("Cookie", ck)
        if (!tok.isNullOrBlank()) rb.header("Authorization", "Bearer $tok")
        when (method.uppercase()) {
            "POST" -> rb.post((jsonBody ?: "{}").toRequestBody(EXTRAS_JSON_MEDIA))
            "PATCH" -> rb.patch((jsonBody ?: "{}").toRequestBody(EXTRAS_JSON_MEDIA))
            "PUT" -> rb.put((jsonBody ?: "{}").toRequestBody(EXTRAS_JSON_MEDIA))
            "DELETE" -> if (jsonBody != null) rb.delete(jsonBody.toRequestBody(EXTRAS_JSON_MEDIA)) else rb.delete()
            else -> rb.get()
        }
        runCatching {
            Net.client.newCall(rb.build()).execute().use { resp ->
                val text = resp.body.string()
                if (!resp.isSuccessful) {
                    return@use Triple(null, resp.code, "HTTP ${resp.code}")
                }
                if (text.isBlank()) return@use Triple(JsonObject(emptyMap()), resp.code, null)
                val el = runCatching { orbitJson.parseToJsonElement(text) }.getOrNull()
                Triple(el, resp.code, null)
            }
        }.getOrElse { e ->
            Triple(null, 0, e.message ?: "Network error")
        }
    }

    private suspend fun requestFoldersApi(
        client: OrbitClient,
        path: String,
        method: String = "GET",
        jsonBody: String? = null,
    ): Triple<JsonElement?, Int, String?> {
        val (el, code, err) = client.requestMirrorsDetailed(path, method = method, jsonBody = jsonBody, requireAuth = true)
        if (code in 200..299 && err == null) return Triple(el, code, null)
        if (code == 0 || code == 404 || code == 405) {
            return requestJanitorDirect(
                client = client,
                url = "https://janitorai.com/hampter$path",
                method = method,
                jsonBody = jsonBody,
            )
        }
        return Triple(el, code, err)
    }

    // ---- 1. Blocks (synced with JanitorAI /profiles/mine) ----

    private fun normalizeBlockList(raw: JsonElement?): JsonObject {
        val o = raw as? JsonObject
        fun strList(key: String): List<String> =
            (o?.get(key) as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull?.trim()?.takeIf { s -> s.isNotEmpty() } }?.distinct().orEmpty()
        fun tagList(): List<JsonElement> =
            (o?.get("tags") as? JsonArray)?.mapNotNull { el ->
                val p = el as? JsonPrimitive ?: return@mapNotNull null
                val s = p.contentOrNull?.trim().orEmpty()
                if (s.isEmpty()) null else p
            }.orEmpty()
        return buildJsonObject {
            putJsonArray("bots") { strList("bots").forEach { add(JsonPrimitive(it)) } }
            putJsonArray("creators") { strList("creators").forEach { add(JsonPrimitive(it)) } }
            putJsonArray("keywords") { strList("keywords").forEach { add(JsonPrimitive(it)) } }
            put("tags", JsonArray(tagList()))
        }
    }

    suspend fun getBlockList(client: OrbitClient): JsonObject? {
        val (el, code, _) = client.requestMirrorsDetailed("/profiles/mine", method = "GET", requireAuth = true)
        if (code !in 200..299 || el !is JsonObject) return null
        val root = (el["data"] as? JsonObject) ?: el
        return normalizeBlockList(root["block_list"])
    }

    suspend fun updateBlockList(client: OrbitClient, patch: JsonObject): JsonObject {
        val current = getBlockList(client)
            ?: return buildJsonObject {
                put("ok", false)
                put("error", "Could not read current block list from JanitorAI.")
            }
        val merged = normalizeBlockList(
            buildJsonObject {
                put("bots", patch["bots"] ?: current["bots"] ?: JsonArray(emptyList()))
                put("creators", patch["creators"] ?: current["creators"] ?: JsonArray(emptyList()))
                put("keywords", patch["keywords"] ?: current["keywords"] ?: JsonArray(emptyList()))
                put("tags", patch["tags"] ?: current["tags"] ?: JsonArray(emptyList()))
            },
        )
        val body = buildJsonObject { put("block_list", merged) }.toString()
        val (el, code, err) = client.requestMirrorsDetailed("/profiles/mine", method = "PATCH", jsonBody = body, requireAuth = true)
        if (code !in 200..299) {
            return buildJsonObject {
                put("ok", false)
                put("error", err ?: "JanitorAI rejected block list update (HTTP $code)")
            }
        }
        val saved = ((el as? JsonObject)?.get("block_list"))?.let { normalizeBlockList(it) } ?: merged
        return buildJsonObject {
            put("ok", true)
            put("blockList", saved)
        }
    }

    suspend fun getCreatorBlockStatus(client: OrbitClient, creatorId: String): JsonObject {
        val list = getBlockList(client) ?: return buildJsonObject {
            put("ok", false)
            put("blocked", false)
            putJsonArray("creators") {}
        }
        val creators = (list["creators"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
        val blocked = creatorId.isNotBlank() && creators.any { it.equals(creatorId, ignoreCase = true) }
        return buildJsonObject {
            put("ok", true)
            put("blocked", blocked)
            putJsonArray("creators") { creators.forEach { add(JsonPrimitive(it)) } }
        }
    }

    suspend fun setCreatorBlocked(client: OrbitClient, creatorId: String, blocked: Boolean): JsonObject {
        val cleanId = creatorId.trim()
        if (cleanId.isEmpty()) {
            return buildJsonObject {
                put("ok", false)
                put("blocked", false)
                putJsonArray("creators") {}
                put("error", "Missing creator ID.")
            }
        }
        val current = getBlockList(client) ?: return buildJsonObject {
            put("ok", false)
            put("blocked", !blocked)
            putJsonArray("creators") {}
            put("error", "Could not read current block list from JanitorAI.")
        }
        val curCreators = (current["creators"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
        val nextCreators = if (blocked) {
            (curCreators + cleanId).distinctBy { it.lowercase() }
        } else {
            curCreators.filterNot { it.equals(cleanId, ignoreCase = true) }
        }
        val res = updateBlockList(
            client,
            buildJsonObject {
                putJsonArray("creators") { nextCreators.forEach { add(JsonPrimitive(it)) } }
            },
        )
        val ok = res["ok"]?.jsonPrimitive?.booleanOrNull == true
        return buildJsonObject {
            put("ok", ok)
            put("blocked", if (ok) blocked else !blocked)
            putJsonArray("creators") { nextCreators.forEach { add(JsonPrimitive(it)) } }
            if (!ok) res["error"]?.jsonPrimitive?.contentOrNull?.let { put("error", it) }
        }
    }

    // ---- 2. Notifications ----

    suspend fun fetchNotifications(
        client: OrbitClient,
        limit: Int = 15,
        offset: Int = 0,
        archived: Boolean = false,
    ): JsonObject {
        val uid = client.getActiveAccount()?.userId?.trim().orEmpty()
        if (uid.isEmpty()) {
            return buildJsonObject {
                put("ok", false)
                putJsonArray("items") {}
                put("unreadCount", 0)
                put("hasMore", false)
                put("offset", offset)
                put("limit", limit)
                put("error", "Sign in to JanitorAI to view notifications.")
            }
        }
        val safeLimit = limit.coerceIn(1, 50)
        val safeOffset = offset.coerceAtLeast(0)
        val url = "https://janitorai.com/notifs/api/notifications/${enc(uid)}?archived=$archived&limit=$safeLimit&offset=$safeOffset"
        val (el, code, err) = requestJanitorDirect(client, url)
        if (code !in 200..299 || el == null) {
            return buildJsonObject {
                put("ok", false)
                putJsonArray("items") {}
                put("unreadCount", 0)
                put("hasMore", false)
                put("offset", safeOffset)
                put("limit", safeLimit)
                put("error", err ?: "Notifications unavailable ($code)")
            }
        }
        val obj = el as? JsonObject
        val rawArr = (obj?.get("notifications") as? JsonArray)
            ?: (obj?.get("items") as? JsonArray)
            ?: (obj?.get("data") as? JsonArray)
            ?: (el as? JsonArray)
            ?: JsonArray(emptyList())
        val items = buildJsonArray {
            for (item in rawArr) {
                val n = item as? JsonObject ?: continue
                val id = n.str("id", "_id")
                if (id.isBlank()) continue
                val meta = (n["metadata"] as? JsonObject) ?: (n["data"] as? JsonObject) ?: JsonObject(emptyMap())
                val actor = (n["actor"] as? JsonObject) ?: (n["sender"] as? JsonObject)
                val actorName = actor?.str("user_name", "username", "name").orEmpty()
                    .ifBlank { meta.str("actor_name", "username", "user_name", "author_name") }
                val actorAvatar = resolveCreatorAvatarUrl(
                    actor?.str("avatar", "avatar_url").orEmpty().ifBlank { meta.str("actor_avatar", "avatar") },
                )
                val botId = n.str("character_id", "bot_id").ifBlank { meta.str("character_id", "bot_id") }
                val botName = n.str("character_name", "bot_name").ifBlank { meta.str("character_name", "bot_name") }
                val botAvatar = resolveCardAvatarUrl(
                    n.str("character_avatar", "bot_avatar").ifBlank { meta.str("character_avatar", "bot_avatar") },
                )
                val read = n.boolVal("read", "is_read", "isRead") || n.str("read_at").isNotBlank()
                add(
                    buildJsonObject {
                        put("id", id)
                        put("type", n.str("type", "event_type", "kind").ifBlank { "notification" })
                        put("title", n.str("title", "subject").ifBlank { actorName.ifBlank { "Notification" } })
                        put("body", n.str("body", "message", "content", "text"))
                        put("read", read)
                        put("archived", n.boolVal("archived", "is_archived") || archived)
                        put("createdAt", n.str("created_at", "createdAt"))
                        if (actorName.isNotBlank()) put("actorName", actorName)
                        if (actorAvatar.isNotBlank()) put("actorAvatar", actorAvatar)
                        if (botId.isNotBlank()) put("botId", botId)
                        if (botName.isNotBlank()) put("botName", botName)
                        if (botAvatar.isNotBlank()) put("botAvatar", botAvatar)
                    },
                )
            }
        }
        val unread = obj?.intVal("unread_count", "unreadCount")
            ?: items.count { !(it as JsonObject).boolVal("read") }
        val hasMore = obj?.boolVal("has_more", "hasMore") ?: (items.size >= safeLimit)
        return buildJsonObject {
            put("ok", true)
            put("items", items)
            put("unreadCount", unread)
            put("hasMore", hasMore)
            put("offset", safeOffset)
            put("limit", safeLimit)
        }
    }

    suspend fun markAllNotificationsRead(client: OrbitClient): JsonObject {
        val uid = client.getActiveAccount()?.userId?.trim().orEmpty()
        if (uid.isEmpty()) return buildJsonObject { put("ok", false); put("error", "Sign in to JanitorAI first.") }
        val (_, code, err) = requestJanitorDirect(client, "https://janitorai.com/notifs/api/notifications/read-all/${enc(uid)}", method = "POST")
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Mark all read failed ($code)")
        }
    }

    suspend fun archiveAllNotifications(client: OrbitClient): JsonObject {
        val uid = client.getActiveAccount()?.userId?.trim().orEmpty()
        if (uid.isEmpty()) return buildJsonObject { put("ok", false); put("error", "Sign in to JanitorAI first.") }
        val (_, code, err) = requestJanitorDirect(client, "https://janitorai.com/notifs/api/notifications/archive-all/${enc(uid)}", method = "POST")
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Archive all failed ($code)")
        }
    }

    // ---- 3. Creator Search ----

    suspend fun searchCreators(client: OrbitClient, q: String, page: Int = 1, mode: String = "foryou"): JsonObject {
        val safePage = page.coerceAtLeast(1)
        val safeMode = if (mode == "all") "all" else "foryou"
        val qs = buildString {
            append("mode=").append(safeMode).append("&page=").append(safePage)
            if (q.isNotBlank()) append("&search=").append(enc(q.trim()))
        }
        val (el, code, err) = requestJanitorDirect(client, "https://janitorai.com/hampter/profiles/search?$qs")
        if (code !in 200..299 || el !is JsonObject) {
            return buildJsonObject {
                putJsonArray("items") {}
                put("total", 0)
                put("page", safePage)
                put("pageSize", 10)
                put("hasMore", false)
                put("offline", true)
                if (err != null) put("error", err)
            }
        }
        val rawList = (el["data"] as? JsonArray) ?: (el["items"] as? JsonArray) ?: JsonArray(emptyList())
        val items = buildJsonArray {
            for (row in rawList) {
                val c = row as? JsonObject ?: continue
                val id = c.str("id", "user_id")
                if (id.isBlank()) continue
                val username = c.str("user_name", "username", "name")
                val name = c.str("name", "user_name", "username").ifBlank { username }
                add(
                    buildJsonObject {
                        put("id", id)
                        put("name", name)
                        put("username", username.ifBlank { name })
                        put("avatar", resolveCreatorAvatarUrl(c.str("avatar", "avatar_url")))
                        put("bio", c.str("profile", "about_me", "bio"))
                        put("followers", c.intVal("follower_count", "followers_count", "followers"))
                        put("totalBots", c.intVal("character_count", "characters_count", "total_bots"))
                        put("isVerified", c.boolVal("is_verified", "verified"))
                    },
                )
            }
        }
        val total = el.intVal("total").takeIf { it > 0 } ?: items.size
        val size = el.intVal("size").takeIf { it > 0 } ?: 10
        return buildJsonObject {
            put("items", items)
            put("total", total)
            put("page", safePage)
            put("pageSize", size)
            put("hasMore", safePage * size < total)
            put("offline", false)
        }
    }

    // ---- 4. Chat Folders ----

    suspend fun listChatFolders(client: OrbitClient): JsonObject {
        val (el, code, err) = requestFoldersApi(client, "/chats/folders", "GET")
        if (code !in 200..299 || el == null) {
            return buildJsonObject {
                put("ok", false)
                putJsonArray("folders") {}
                put("error", err ?: "Failed to load chat folders ($code)")
            }
        }
        val arr = (el as? JsonArray)
            ?: ((el as? JsonObject)?.get("folders") as? JsonArray)
            ?: ((el as? JsonObject)?.get("items") as? JsonArray)
            ?: ((el as? JsonObject)?.get("data") as? JsonArray)
            ?: JsonArray(emptyList())
        val folders = buildJsonArray {
            for (item in arr) {
                val f = item as? JsonObject ?: continue
                val id = f.str("id", "folder_id")
                if (id.isBlank()) continue
                add(
                    buildJsonObject {
                        put("id", id)
                        put("name", f.str("name").ifBlank { "Folder" })
                        put("chatCount", f.intVal("chatCount", "chat_count", "count"))
                        put("createdAt", f.str("created_at", "createdAt"))
                        put("updatedAt", f.str("updated_at", "updatedAt"))
                    },
                )
            }
        }
        return buildJsonObject {
            put("ok", true)
            put("folders", folders)
        }
    }

    suspend fun createChatFolder(client: OrbitClient, name: String): JsonObject {
        val clean = name.trim()
        if (clean.isEmpty()) return buildJsonObject { put("ok", false); put("error", "Folder name is required.") }
        val body = buildJsonObject { put("name", clean) }.toString()
        val (el, code, err) = requestFoldersApi(client, "/chats/folders", "POST", body)
        if (code !in 200..299) return buildJsonObject { put("ok", false); put("error", err ?: "Failed to create folder") }
        val f = ((el as? JsonObject)?.get("folder") as? JsonObject)
            ?: ((el as? JsonObject)?.get("data") as? JsonObject)
            ?: (el as? JsonObject)
        val fid = f?.str("id", "folder_id").orEmpty()
        return buildJsonObject {
            put("ok", true)
            if (fid.isNotBlank()) {
                putJsonObject("folder") {
                    put("id", fid)
                    put("name", f?.str("name").orEmpty().ifBlank { clean })
                    put("chatCount", f?.intVal("chatCount", "chat_count") ?: 0)
                }
            }
        }
    }

    suspend fun renameChatFolder(client: OrbitClient, folderId: String, name: String): JsonObject {
        val clean = name.trim()
        if (folderId.isBlank() || clean.isEmpty()) return buildJsonObject { put("ok", false); put("error", "Missing folder ID or name.") }
        val body = buildJsonObject { put("name", clean) }.toString()
        val (_, code, err) = requestFoldersApi(client, "/chats/folders/${enc(folderId)}", "PATCH", body)
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Failed to rename folder")
        }
    }

    suspend fun deleteChatFolder(client: OrbitClient, folderId: String): JsonObject {
        if (folderId.isBlank()) return buildJsonObject { put("ok", false); put("error", "Missing folder ID.") }
        val (_, code, err) = requestFoldersApi(client, "/chats/folders/${enc(folderId)}", "DELETE")
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Failed to delete folder")
        }
    }

    suspend fun listChatFolderItems(client: OrbitClient, folderId: String, page: Int = 1, pageSize: Int = 20): JsonObject {
        val safePage = page.coerceAtLeast(1)
        val safeSize = pageSize.coerceIn(1, 50)
        val (el, code, err) = requestFoldersApi(client, "/chats/folders/${enc(folderId)}/chats?page=$safePage&pageSize=$safeSize", "GET")
        if (code !in 200..299 || el == null) {
            return buildJsonObject {
                put("ok", false)
                put("folderId", folderId)
                putJsonArray("chatIds") {}
                putJsonArray("sessions") {}
                put("total", 0)
                put("page", safePage)
                put("pageSize", safeSize)
                put("hasMore", false)
                put("error", err ?: "Failed to load folder chats")
            }
        }
        val obj = el as? JsonObject
        val rawChats = (obj?.get("chats") as? JsonArray)
            ?: (obj?.get("data") as? JsonArray)
            ?: (obj?.get("items") as? JsonArray)
            ?: (el as? JsonArray)
            ?: JsonArray(emptyList())
        val chatIds = mutableListOf<Long>()
        val sessions = mutableListOf<OrbitChatSession>()
        val localByUpstream = client.store.getSessions().associateBy { it.upstreamChatId }
        for (item in rawChats) {
            val c = item as? JsonObject ?: continue
            val cid = c.longVal("id", "chat_id", "chatId") ?: 0L
            if (cid <= 0L) continue
            chatIds.add(cid)
            localByUpstream[cid]?.let { sessions.add(it) }
        }
        val total = obj?.intVal("total").takeIf { (it ?: 0) > 0 } ?: chatIds.size
        return buildJsonObject {
            put("ok", true)
            put("folderId", folderId)
            putJsonArray("chatIds") { chatIds.forEach { add(JsonPrimitive(it)) } }
            put("sessions", orbitJson.encodeToJsonElement(ListSerializer(OrbitChatSession.serializer()), sessions))
            put("total", total)
            put("page", safePage)
            put("pageSize", safeSize)
            put("hasMore", safePage * safeSize < total)
        }
    }

    suspend fun addChatsToFolder(client: OrbitClient, folderId: String, chatIds: List<Long>): JsonObject {
        val cleanIds = chatIds.filter { it > 0L }.distinct()
        if (folderId.isBlank() || cleanIds.isEmpty()) return buildJsonObject { put("ok", false); put("error", "Missing folder or chats.") }
        val body = buildJsonObject { putJsonArray("chatIds") { cleanIds.forEach { add(JsonPrimitive(it)) } } }.toString()
        val (_, code, err) = requestFoldersApi(client, "/chats/folders/${enc(folderId)}/chats", "POST", body)
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Failed to add chats to folder")
        }
    }

    suspend fun removeChatFromFolder(client: OrbitClient, folderId: String, chatId: Long): JsonObject {
        if (folderId.isBlank() || chatId <= 0L) return buildJsonObject { put("ok", false); put("error", "Missing folder or chat ID.") }
        val (_, code, err) = requestFoldersApi(client, "/chats/folders/${enc(folderId)}/chats/$chatId", "DELETE")
        return buildJsonObject {
            put("ok", code in 200..299)
            if (code !in 200..299) put("error", err ?: "Failed to remove chat from folder")
        }
    }

    // ---- 5. Persona Groups & Avatar Upload ----

    suspend fun createPersonaGroup(client: OrbitClient, name: String, color: String, description: String): JsonObject {
        val clean = name.trim()
        if (clean.isEmpty()) return personaPayload(client, ok = false, error = "Group name is required.")
        val body = buildJsonObject {
            put("name", clean)
            put("color", color.ifBlank { "#6b7280" })
            put("description", description)
        }.toString()
        val (el, code, err) = requestFoldersApi(client, "/persona-groups", "POST", body)
        if (code !in 200..299) return personaPayload(client, ok = false, error = err ?: "Failed to create persona group.")
        val raw = ((el as? JsonObject)?.get("group") as? JsonObject)
            ?: ((el as? JsonObject)?.get("data") as? JsonObject)
            ?: (el as? JsonObject)
        val gid = raw?.str("id", "group_id").orEmpty().ifBlank { "pg_${java.util.UUID.randomUUID().toString().take(8)}" }
        val group = OrbitPersonaGroup(
            id = gid,
            name = raw?.str("name").orEmpty().ifBlank { clean },
            color = raw?.str("color").orEmpty().ifBlank { color.ifBlank { "#6b7280" } },
        )
        client.store.upsertPersonaGroup(group)
        return personaPayload(client, ok = true, group = group)
    }

    suspend fun renamePersonaGroup(client: OrbitClient, groupId: String, name: String, color: String, description: String): JsonObject {
        val clean = name.trim()
        if (groupId.isBlank() || clean.isEmpty()) return personaPayload(client, ok = false, error = "Missing group ID or name.")
        val existing = client.store.getPersonaGroups().firstOrNull { it.id == groupId }
        val nextColor = color.ifBlank { existing?.color ?: "#6b7280" }
        val body = buildJsonObject {
            put("name", clean)
            put("color", nextColor)
            put("description", description)
        }.toString()
        val (_, code, err) = requestFoldersApi(client, "/persona-groups/${enc(groupId)}", "PATCH", body)
        if (code !in 200..299) return personaPayload(client, ok = false, error = err ?: "Failed to rename group.")
        val updated = OrbitPersonaGroup(id = groupId, name = clean, color = nextColor, order = existing?.order ?: 0)
        client.store.upsertPersonaGroup(updated)
        return personaPayload(client, ok = true, group = updated)
    }

    suspend fun deletePersonaGroup(client: OrbitClient, groupId: String): JsonObject {
        if (groupId.isBlank()) return personaPayload(client, ok = false, error = "Missing group ID.")
        val (_, code, err) = requestFoldersApi(client, "/persona-groups/${enc(groupId)}", "DELETE")
        if (code !in 200..299) return personaPayload(client, ok = false, error = err ?: "Failed to delete group.")
        client.store.removePersonaGroup(groupId)
        return personaPayload(client, ok = true)
    }

    private fun personaPayload(
        client: OrbitClient,
        ok: Boolean,
        group: OrbitPersonaGroup? = null,
        error: String? = null,
    ): JsonObject = buildJsonObject {
        put("ok", ok)
        if (group != null) put("group", orbitJson.encodeToJsonElement(OrbitPersonaGroup.serializer(), group))
        put("items", orbitJson.encodeToJsonElement(ListSerializer(OrbitPersona.serializer()), client.store.getPersonas()))
        put("activeId", client.store.getActivePersona().id)
        put("groups", orbitJson.encodeToJsonElement(ListSerializer(OrbitPersonaGroup.serializer()), client.store.getPersonaGroups()))
        if (!error.isNullOrBlank()) put("error", error)
    }

    suspend fun uploadPersonaImage(client: OrbitClient, base64: String, filename: String, mimeType: String): JsonObject =
        withContext(Dispatchers.IO) {
            val cleanB64 = base64.replace(Regex("^data:[^;]+;base64,"), "").trim()
            if (cleanB64.isEmpty()) return@withContext buildJsonObject { put("ok", false); put("error", "Empty image payload") }
            val bytes = runCatching { Base64.decode(cleanB64, Base64.DEFAULT) }.getOrNull()
                ?: return@withContext buildJsonObject { put("ok", false); put("error", "Invalid base64 image") }
            if (bytes.size > 10 * 1024 * 1024) {
                return@withContext buildJsonObject { put("ok", false); put("error", "Image must be under 10 MB") }
            }
            val cleanMime = mimeType.substringBefore(';').trim().lowercase().takeIf { it.startsWith("image/") } ?: "image/webp"
            val ext = when {
                cleanMime.contains("gif") -> "gif"
                cleanMime.contains("png") -> "png"
                cleanMime.contains("jpeg") || cleanMime.contains("jpg") -> "jpg"
                else -> "webp"
            }
            val safeName = filename.ifBlank { "avatar.$ext" }
            val reqBody = buildJsonObject {
                put("contentType", cleanMime)
                put("fileName", safeName)
                put("uploadType", "avatar")
            }.toString()
            val (el, code, err) = client.requestMirrorsDetailed("/upload/uploadFile", method = "POST", jsonBody = reqBody, requireAuth = true)
            if (code !in 200..299 || el !is JsonObject) {
                return@withContext buildJsonObject { put("ok", false); put("error", err ?: "Failed to request upload URL ($code)") }
            }
            val signedUrl = el.str("url", "signedUrl")
            val uploadedFilename = el.str("filename", "fileName", "key")
            if (signedUrl.isBlank()) {
                return@withContext buildJsonObject { put("ok", false); put("error", "Missing signed upload URL") }
            }
            val putOk = runCatching {
                val putReq = Request.Builder()
                    .url(signedUrl)
                    .header("Content-Type", cleanMime)
                    .put(bytes.toRequestBody(cleanMime.toMediaType()))
                    .build()
                Net.client.newCall(putReq).execute().use { it.isSuccessful }
            }.getOrDefault(false)
            if (!putOk) {
                return@withContext buildJsonObject { put("ok", false); put("error", "Image upload PUT failed") }
            }
            val avatarUrl = if (uploadedFilename.startsWith("http")) {
                uploadedFilename
            } else if (uploadedFilename.isNotBlank()) {
                "https://ella.janitorai.com/avatars/${uploadedFilename.trimStart('/')}"
            } else {
                ""
            }
            buildJsonObject {
                put("ok", true)
                put("avatarUrl", avatarUrl)
                put("filename", uploadedFilename)
            }
        }

    // ---- 6. Review GIFs ----

    suspend fun resolveReviewGif(client: OrbitClient, contentType: String, slug: String): JsonElement {
        val ct = contentType.trim().lowercase().takeIf { it in setOf("gif", "sticker", "clip", "meme") } ?: "gif"
        val cleanSlug = slug.trim()
        if (cleanSlug.isEmpty() || cleanSlug.length > 160 || !Regex("^[a-zA-Z0-9._-]+$").matches(cleanSlug)) return JsonNull
        val (el, code, _) = client.requestMirrorsDetailed("/reviews/gifs/item/${enc(ct)}/${enc(cleanSlug)}", method = "GET")
        if (code !in 200..299 || el !is JsonObject) return JsonNull
        val d = (el["data"] as? JsonObject) ?: el
        val anim = safeHttps(d.str("animatedUrl", "animated_url", "url", "gif_url"))
        val prev = safeHttps(d.str("previewUrl", "preview_url")).ifBlank { anim }
        val still = safeHttps(d.str("stillUrl", "still_url")).ifBlank { prev }
        if (anim.isBlank() && prev.isBlank()) return JsonNull
        return buildJsonObject {
            put("slug", cleanSlug)
            put("contentType", ct)
            put("title", d.str("title", "name"))
            put("animatedUrl", anim.ifBlank { prev })
            put("previewUrl", prev.ifBlank { anim })
            put("stillUrl", still)
            put("width", d.intVal("width"))
            put("height", d.intVal("height"))
            put("previewWidth", d.intVal("previewWidth", "preview_width"))
            put("previewHeight", d.intVal("previewHeight", "preview_height"))
        }
    }

    // ---- 7. Datacat Archive (Deleted Bots Search & Pull) ----

    suspend fun fetchDatacatArchive(params: JsonObject?): JsonObject = withContext(Dispatchers.IO) {
        val limit = (params?.intVal("limit")?.takeIf { it > 0 } ?: 24).coerceIn(1, 48)
        val offset = (params?.intVal("offset") ?: 0).coerceAtLeast(0)
        val sort = params?.str("sort").orEmpty().takeIf { it in setOf("fresh", "popular", "rating", "chats") } ?: "fresh"
        val search = params?.str("search").orEmpty().trim()
        val tag = params?.str("tag").orEmpty().trim().lowercase()
        val hideDegraded = params?.get("hideDegraded")?.jsonPrimitive?.booleanOrNull != false

        val qs = buildString {
            append("limit=").append(limit)
            append("&offset=").append(offset)
            append("&summary=1&skipCount=1&sort=").append(sort)
            if (hideDegraded) append("&hideDegraded=1")
            if (tag.isNotBlank() && tag != "all") append("&tags=").append(enc(tag))
            if (search.isNotBlank()) append("&search=").append(enc(search))
        }

        val url = "https://datacat.live/api/characters/recent-public?$qs"
        val res = runCatching {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", EXTRAS_UA)
                .header("Accept", "application/json")
                .header("Referer", "https://datacat.live/")
                .build()
            Net.client.newCall(req).execute().use { resp ->
                resp.code to resp.body.string()
            }
        }.getOrElse { e ->
            return@withContext buildJsonObject {
                put("ok", false)
                putJsonArray("items") {}
                put("count", 0)
                put("hasMore", false)
                put("offset", offset)
                put("limit", limit)
                put("error", e.message ?: "Could not reach Datacat archive")
            }
        }

        val (code, text) = res
        val root = runCatching { orbitJson.parseToJsonElement(text).jsonObject }.getOrNull()
        if (code !in 200..299 || root == null || root["success"]?.jsonPrimitive?.booleanOrNull == false) {
            return@withContext buildJsonObject {
                put("ok", false)
                putJsonArray("items") {}
                put("count", 0)
                put("hasMore", false)
                put("offset", offset)
                put("limit", limit)
                put("status", code)
                put("error", root?.str("error", "message").orEmpty().ifBlank { "Datacat archive unavailable (HTTP $code)" })
            }
        }

        val rawList = (root["characters"] as? JsonArray)
            ?: (root["items"] as? JsonArray)
            ?: (root["data"] as? JsonArray)
            ?: JsonArray(emptyList())

        val items = buildJsonArray {
            for (el in rawList) {
                val c = el as? JsonObject ?: continue
                val rawId = c.str("id", "character_id", "uuid").trim().lowercase()
                if (rawId.isEmpty()) continue
                val avatarRaw = c.str("avatar", "avatar_url", "image", "image_url")
                val avatar = if (avatarRaw.startsWith("http")) avatarRaw
                else if (avatarRaw.isNotBlank()) "https://ella.janitorai.com/bot-avatars/${avatarRaw.trimStart('/')}"
                else ""
                val tags = (c["tags"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull?.trim()?.takeIf { t -> t.isNotEmpty() } }.orEmpty()
                add(
                    buildJsonObject {
                        put("id", "datacat:$rawId")
                        put("rawId", rawId)
                        put("name", c.str("name", "title").ifBlank { "Archived character" })
                        put("chatName", c.str("chat_name", "chatName"))
                        put("avatar", avatar)
                        put("creatorId", c.str("creator_id", "creatorId", "user_id"))
                        put("creatorName", c.str("creator_name", "creatorName", "creator_username", "author"))
                        put("description", c.str("description", "summary"))
                        put("isNsfw", c.boolVal("is_nsfw", "isNsfw", "nsfw"))
                        put("totalTokens", c.intVal("total_tokens", "totalTokens", "tokens"))
                        put("permanentTokens", c.intVal("permanent_tokens", "permanentTokens"))
                        put("chats", c.intVal("chats", "total_chats", "chat_count"))
                        put("messages", c.intVal("messages", "total_messages", "message_count"))
                        c["score"]?.jsonPrimitive?.doubleOrNull?.let { put("score", it) }
                        put("hasJannyRecovery", c.boolVal("has_janny_recovery", "hasJannyRecovery"))
                        put("ultraRecovered", c.boolVal("ultra_recovered", "ultraRecovered"))
                        put("createdAt", c.str("created_at", "createdAt"))
                        put("extractedAt", c.str("extracted_at", "extractedAt"))
                        putJsonArray("tags") { tags.forEach { add(JsonPrimitive(it)) } }
                    },
                )
            }
        }
        val hasMore = root["hasMore"]?.jsonPrimitive?.booleanOrNull ?: (items.size >= limit)
        buildJsonObject {
            put("ok", true)
            put("items", items)
            put("count", root.intVal("count", "total").takeIf { it > 0 } ?: items.size)
            put("hasMore", hasMore)
            put("offset", offset)
            put("limit", limit)
        }
    }

    suspend fun pullDatacatCard(
        client: OrbitClient,
        rawInput: String,
        namespace: Boolean,
        preview: JsonObject?,
    ): JsonObject = withContext(Dispatchers.IO) {
        val rawId = rawInput.trim().lowercase().removePrefix("datacat:")
        if (rawId.isEmpty()) return@withContext buildJsonObject { put("ok", false); put("error", "Missing character ID") }
        val storageId = if (namespace) "datacat:$rawId" else rawId
        val existing = client.store.getCard(storageId)

        // Try fetching full archived character JSON from Datacat API
        var fetched: JsonObject? = null
        for (ep in listOf(
            "https://datacat.live/api/characters/${enc(rawId)}",
            "https://datacat.live/api/character/${enc(rawId)}",
        )) {
            val res = runCatching {
                val req = Request.Builder()
                    .url(ep)
                    .header("User-Agent", EXTRAS_UA)
                    .header("Accept", "application/json")
                    .header("Referer", "https://datacat.live/")
                    .build()
                Net.client.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val obj = orbitJson.parseToJsonElement(r.body.string()).jsonObject
                    (obj["character"] as? JsonObject) ?: (obj["data"] as? JsonObject) ?: obj
                }
            }.getOrNull()
            if (res != null && (res.str("personality", "first_message", "scenario", "description", "name").isNotBlank())) {
                fetched = res
                break
            }
        }

        val name = fetched?.str("name", "title").orEmpty()
            .ifBlank { preview?.str("name").orEmpty() }
            .ifBlank { existing?.name.orEmpty() }
            .ifBlank { "Archived Bot" }
        val avatar = fetched?.str("avatar", "avatar_url").orEmpty()
            .ifBlank { preview?.str("avatar").orEmpty() }
            .ifBlank { existing?.avatar.orEmpty() }
        val desc = fetched?.str("description", "summary").orEmpty()
            .ifBlank { preview?.str("description").orEmpty() }
            .ifBlank { existing?.description.orEmpty() }
        val personality = fetched?.str("personality", "char_persona").orEmpty()
            .ifBlank { existing?.personality.orEmpty() }
        val scenario = fetched?.str("scenario", "world_scenario").orEmpty()
            .ifBlank { existing?.scenario.orEmpty() }
        val firstMessage = fetched?.str("first_message", "first_mes", "firstMessage").orEmpty()
            .ifBlank { existing?.firstMessage.orEmpty() }
        val exampleDialogs = fetched?.str("example_dialogs", "mes_example", "exampleDialogs").orEmpty()
            .ifBlank { existing?.exampleDialogs.orEmpty() }

        val card = OrbitCard(
            id = storageId,
            name = name,
            avatar = if (avatar.startsWith("http")) avatar else resolveCardAvatarUrl(avatar),
            description = desc,
            personality = personality,
            scenario = scenario,
            firstMessage = firstMessage,
            exampleDialogs = exampleDialogs,
            creatorId = fetched?.str("creator_id", "creatorId").orEmpty()
                .ifBlank { preview?.str("creatorId").orEmpty() }
                .ifBlank { existing?.creatorId.orEmpty() },
            creatorName = fetched?.str("creator_name", "creatorName").orEmpty()
                .ifBlank { preview?.str("creatorName").orEmpty() }
                .ifBlank { existing?.creatorName.orEmpty() },
            isNsfw = fetched?.boolVal("is_nsfw", "isNsfw") ?: preview?.boolVal("isNsfw") ?: existing?.isNsfw ?: false,
            totalTokens = fetched?.intVal("total_tokens", "totalTokens") ?: preview?.intVal("totalTokens") ?: existing?.totalTokens ?: 0,
            totalChats = fetched?.intVal("chats", "total_chats") ?: preview?.intVal("chats") ?: existing?.totalChats ?: 0,
            totalMessages = fetched?.intVal("messages", "total_messages") ?: preview?.intVal("messages") ?: existing?.totalMessages ?: 0,
            definitionVisible = personality.isNotBlank() || firstMessage.isNotBlank() || scenario.isNotBlank(),
            definitionPrivate = personality.isBlank() && firstMessage.isBlank() && scenario.isBlank(),
            isUnmasked = personality.isNotBlank() || firstMessage.isNotBlank(),
        )
        val saved = client.store.upsertCard(card)
        buildJsonObject {
            put("ok", true)
            put("bot", orbitJson.encodeToJsonElement(OrbitCard.serializer(), saved))
        }
    }

    // ---- 8. Custom OpenAI Proxy Models Discovery ----

    suspend fun fetchOpenAiProxyModels(baseUrl: String, apiKey: String): JsonObject = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        if (!cleanBase.startsWith("http://", true) && !cleanBase.startsWith("https://", true)) {
            return@withContext buildJsonObject { put("ok", false); putJsonArray("models") {}; put("error", "Invalid base URL") }
        }
        val modelsUrl = if (cleanBase.endsWith("/models", true)) cleanBase
        else if (cleanBase.endsWith("/v1", true)) "$cleanBase/models"
        else "$cleanBase/v1/models"
        runCatching {
            val rb = Request.Builder().url(modelsUrl).header("Accept", "application/json")
            if (apiKey.isNotBlank()) rb.header("Authorization", "Bearer $apiKey")
            Net.client.newCall(rb.build()).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return@use buildJsonObject { put("ok", false); putJsonArray("models") {}; put("error", "HTTP ${resp.code}") }
                }
                val root = orbitJson.parseToJsonElement(resp.body.string()).jsonObject
                val data = (root["data"] as? JsonArray) ?: (root["models"] as? JsonArray) ?: JsonArray(emptyList())
                val ids = data.mapNotNull { el ->
                    when (el) {
                        is JsonPrimitive -> el.contentOrNull?.trim()
                        is JsonObject -> el.str("id", "name").trim()
                        else -> null
                    }?.takeIf { it.isNotEmpty() }
                }.distinct()
                buildJsonObject {
                    put("ok", true)
                    putJsonArray("models") { ids.forEach { add(JsonPrimitive(it)) } }
                }
            }
        }.getOrElse { e ->
            buildJsonObject { put("ok", false); putJsonArray("models") {}; put("error", e.message ?: "Failed to fetch models") }
        }
    }
}
