package app.sunless.mobile.orbit

import android.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.nio.charset.StandardCharsets

const val JANITOR_CDN_URL = "https://ella.janitorai.com"
const val JANITOR_WEB_URL = "https://janitorai.com"
const val JANI_WEB_URL = "https://jani.com"
const val JANITOR_SUPABASE_URL = "https://mcmzxtzommpnxkynddbo.supabase.co"
const val JANITOR_SUPABASE_ANON_KEY =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1jbXp4dHpvbW1wbnhreW5kZGJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MjgzNzA3NDAsImV4cCI6MjA0Mzk0Njc0MH0.UfRPni4ga9Lmin8j0JjV5ouuK9bXp8tsqPJ8pMTDDAI"

const val ORBIT_INPAGE_SESSION_PROBE =
    "(() => { try { const scan = (st) => { if (!st) return null; for (let i = 0; i < st.length; i++) { const k = st.key(i); const v = st.getItem(k); if (!v || !v.includes('access_token')) continue; try { const j = JSON.parse(v); const s = j?.access_token ? j : (j?.currentSession?.access_token ? j.currentSession : (j?.session?.access_token ? j.session : null)); if (s?.access_token) return JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token || '', user: s.user || j?.user || null }); } catch {} } return null; }; const hit = scan(localStorage) || scan(sessionStorage); if (hit) return hit; if (document.cookie) { const pairs = document.cookie.split(';').map((s) => s.trim().split('=')); const chunks = pairs.filter(([k]) => /auth-token/i.test(k) && !/verifier|flow/i.test(k)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })); if (chunks.length) { let raw = decodeURIComponent(chunks.map(([, ...r]) => r.join('=')).join('')); if (raw.startsWith('base64-')) raw = atob(raw.slice(7).replace(/-/g, '+').replace(/_/g, '/')); return raw; } } } catch {} return null; })()"

val orbitJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    encodeDefaults = true
    coerceInputValues = true
}

@Serializable
data class OrbitGreeting(
    val id: String = "",
    val text: String = "",
)

@Serializable
data class OrbitCard(
    val id: String,
    val name: String = "Untitled",
    val avatar: String = "",
    val description: String = "",
    val personality: String = "",
    val scenario: String = "",
    val firstMessage: String = "",
    val greetings: List<OrbitGreeting> = emptyList(),
    val exampleDialogs: String = "",
    val creatorId: String = "",
    val creatorName: String = "",
    val creatorAvatar: String = "",
    val category: String = "",
    val tags: List<String> = emptyList(),
    val isNsfw: Boolean = false,
    val isPublic: Boolean = true,
    val isUnmasked: Boolean = false,
    val definitionPrivate: Boolean = false,
    val tokens: Int = 0,
    val chats: Int = 0,
    val messages: Int = 0,
    val totalTokens: Int = 0,
    val totalChats: Int = 0,
    val totalMessages: Int = 0,
    val source: String = "janitorai_live",
    val createdAt: String = "",
    val updatedAt: String = "",
    val definitionVisible: Boolean = false,
    val cachedAt: Long = 0L,
)

@Serializable
data class OrbitCreator(
    val id: String,
    val name: String = "",
    val displayName: String = "",
    val username: String = "",
    val avatar: String = "",
    val banner: String = "",
    val bio: String = "",
    val followers: Int = 0,
    val totalBots: Int = 0,
    val isVerified: Boolean = false,
    val badges: List<String> = emptyList(),
    val updatedAt: Long = 0L,
    val cachedAt: Long = 0L,
)

@Serializable
data class OrbitOfficialTag(
    val id: Int = 0,
    val name: String = "",
    val slug: String = "",
)

@Serializable
data class OrbitSearchParams(
    val search: String = "",
    val sort: String = "trending24", // trending24 | trending | popular | latest
    val mode: String = "all",        // all | limited | limitless
    val tag: String = "",
    val tagId: Int? = null,
    val tagName: String = "",
    val page: Int = 1,
)

@Serializable
data class OrbitSearchResult(
    val cards: List<OrbitCard> = emptyList(),
    val total: Int = 0,
    val page: Int = 1,
    val hasMore: Boolean = false,
    val mirror: String = "",
    val offline: Boolean = false,
    val error: String? = null,
)

@Serializable
data class OrbitPersonaGroup(
    val id: String,
    val name: String = "",
    val color: String? = null,
    val order: Int? = null,
)

@Serializable
data class OrbitPersona(
    val id: String,
    val name: String = "Traveler",
    val avatar: String = "",
    val pronouns: String = "they/them",
    val description: String = "",
    val appearance: String = "",
    val groupId: String? = null,
    val groupName: String? = null,
    val order: Int? = null,
    val isDefault: Boolean = false,
    val updatedAt: Long = 0L,
)

@Serializable
data class OrbitChatSwipe(
    val id: String = "",
    val upstreamMessageId: Long? = null,
    val content: String = "",
    val timestamp: Long = 0L,
)

@Serializable
data class OrbitChatMessage(
    val id: String,
    val role: String, // user | assistant | system
    val author: String = "",
    val avatar: String = "",
    val content: String = "",
    val timestamp: Long = 0L,
    val swipes: List<OrbitChatSwipe> = emptyList(),
    val swipeIdx: Int = 0,
    val upstreamMessageId: Long? = null,
) {
    val activeContent: String
        get() = swipes.getOrNull(swipeIdx)?.content?.takeIf { swipes.isNotEmpty() } ?: content
}

@Serializable
data class OrbitLibraryFolder(
    val id: String,
    val name: String,
    val botIds: List<String> = emptyList(),
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
)

@Serializable
data class OrbitChatSettings(
    val agentId: String = "",
    val model: String = "",
    val temperature: Float = 1.0f,
    val maxTokens: Int = 0,
    val contextSize: Int = 32000,
    val systemPreset: String = "Default", // Default | Concise | Literary | Custom
    val customSystemPrompt: String = "",
    val memorySummary: String = "",
    val lastSummarizedMsgId: String = "",
    val authorsNote: String = "",
    val syncUpstream: Boolean = true,
)

@Serializable
data class OrbitChatSession(
    val id: String,
    val botId: String,
    val botName: String = "",
    val botAvatar: String = "",
    val botDescription: String = "",
    val creatorId: String = "",
    val creatorName: String = "",
    val personaId: String = "default",
    val personaName: String = "Traveler",
    val personaAvatar: String = "",
    val upstreamChatId: Long? = null,
    val summary: String = "",
    val lastMessagePreview: String = "",
    val messageCount: Int = 0,
    val greetingIdx: Int = 0,
    val isPublished: Boolean = false,
    val isUnpublishedBot: Boolean = false,
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val settings: OrbitChatSettings = OrbitChatSettings(),
)

@Serializable
data class OrbitReviewUser(
    val id: String = "",
    val name: String = "Anonymous",
    val avatar: String = "",
    val plusBadge: Boolean = false,
    val isVerified: Boolean = false,
)

@Serializable
data class OrbitReview(
    val id: String,
    val characterId: String = "",
    val content: String = "",
    val likeCount: Int = 0,
    val dislikeCount: Int = 0,
    val commentCount: Int = 0,
    val isPinned: Boolean = false,
    val pinnedAt: String = "",
    val createdAt: String = "",
    val isLike: Boolean = true,
    val isLikedByUser: Boolean = false,
    val user: OrbitReviewUser = OrbitReviewUser(),
)

@Serializable
data class OrbitReviewReply(
    val id: String,
    val reviewId: String = "",
    val content: String = "",
    val likeCount: Int = 0,
    val dislikeCount: Int = 0,
    val createdAt: String = "",
    val isLikedByUser: Boolean = false,
    val user: OrbitReviewUser = OrbitReviewUser(),
)

@Serializable
data class OrbitSavedAccount(
    val userId: String,
    val username: String = "",
    val email: String = "",
    val avatar: String = "",
    val rawSession: String = "",
    val source: String = "pasted",
    val addedAt: Long = 0L,
    val lastUsedAt: Long = 0L,
)

@Serializable
data class OrbitAccountPool(
    val version: Int = 2,
    val activeUserId: String? = null,
    val accounts: List<OrbitSavedAccount> = emptyList(),
)

@Serializable
data class OrbitPrefs(
    val mirrorMode: String = "auto", // auto | janitorai | jani
    val defaultAgentId: String = "",
    val defaultModel: String = "",
    val defaultSystemPrompt: String = "",
    val autoSyncChats: Boolean = true,
)

data class ParsedOrbitSession(
    val accessToken: String,
    val refreshToken: String = "",
    val userId: String = "",
    val username: String = "",
    val email: String = "",
    val avatar: String = "",
    val expiresAtSec: Long = 0L,
    val raw: String = "",
)

private val UUID_RE = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", RegexOption.IGNORE_CASE)
private val IMAGE_EXT_RE = Regex("\\.(?:webp|jpg|jpeg|png|gif)(?:\\?.*)?$", RegexOption.IGNORE_CASE)
private val STYLE_SCRIPT_RE = Regex("<(style|script)[^>]*>[\\s\\S]*?</\\1>", RegexOption.IGNORE_CASE)
private val HTML_TAG_RE = Regex("<[^>]+>")

fun extractBotId(query: String): String? {
    val q = query.trim()
    if (q.isEmpty()) return null
    return UUID_RE.find(q)?.value?.lowercase()
}

fun resolveMediaUrl(rawUrl: String?): String {
    val u = rawUrl?.trim().orEmpty()
    if (u.isEmpty() || u == "null" || u == "none" || u == "undefined") return ""
    if (u.startsWith("data:image/")) return u
    if (u.startsWith("https://ella.janitorai.com") || u.startsWith("http://ella.janitorai.com")) {
        return u.replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "https://")
    }
    val folders = listOf("media-approved/", "bot-avatars/", "user-avatars/", "avatars/", "profile-avatar-approved/")
    for (folder in folders) {
        val m1 = "janitorai.com/$folder"
        val m2 = "jani.com/$folder"
        if (u.contains(m1)) return "$JANITOR_CDN_URL/$folder${u.substringAfterLast(m1)}"
        if (u.contains(m2)) return "$JANITOR_CDN_URL/$folder${u.substringAfterLast(m2)}"
    }
    for (folder in folders) {
        if (u.startsWith("/$folder")) return "$JANITOR_CDN_URL$u"
        if (u.startsWith(folder)) return "$JANITOR_CDN_URL/$u"
    }
    if (!u.contains("/") && IMAGE_EXT_RE.containsMatchIn(u)) return "$JANITOR_CDN_URL/bot-avatars/$u"
    if (u.startsWith("http://") || u.startsWith("https://")) return u
    return "$JANITOR_CDN_URL/${u.trimStart('/')}"
}

fun resolveCreatorAvatarUrl(rawUrl: String?): String {
    var u = rawUrl?.trim().orEmpty()
    if (u.isEmpty() || u == "null" || u == "none" || u == "undefined") return ""
    if (u.startsWith("data:image/")) return u
    if (u.contains("/bot-avatars/")) u = u.replace("/bot-avatars/", "/avatars/")
    if (u.startsWith("https://ella.janitorai.com") || u.startsWith("http://ella.janitorai.com")) {
        return u.replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "https://")
    }
    val folders = listOf("avatars/", "user-avatars/", "profile-avatar-approved/")
    for (folder in folders) {
        for (host in listOf("janitorai.com/", "jani.com/")) {
            val marker = host + folder
            if (u.contains(marker)) return "$JANITOR_CDN_URL/$folder${u.substringAfterLast(marker)}"
        }
        if (u.startsWith("/$folder")) return "$JANITOR_CDN_URL$u"
        if (u.startsWith(folder)) return "$JANITOR_CDN_URL/$u"
    }
    if (!u.contains("/") && IMAGE_EXT_RE.containsMatchIn(u)) return "$JANITOR_CDN_URL/avatars/$u"
    if (u.startsWith("http://") || u.startsWith("https://")) return u
    return "$JANITOR_CDN_URL/avatars/${u.trimStart('/')}"
}

fun sanitizeBannerUrl(rawUrl: String?): String {
    val u = rawUrl?.trim().orEmpty()
    if (u.isEmpty()) return ""
    if (u.contains("images.unsplash.com") || u.contains("photo-1618005182384-a83a8bd57fbe")) return ""
    return resolveMediaUrl(u)
}

fun stripBioNoise(raw: String): String {
    if (raw.isBlank()) return ""
    val withoutStyle = STYLE_SCRIPT_RE.replace(raw, "")
    val withBreaks = withoutStyle
        .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
        .replace(Regex("</(p|div|li|h[1-6])>", RegexOption.IGNORE_CASE), "\n")
    val plain = HTML_TAG_RE.replace(withBreaks, "")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
    return plain.lines().map { it.trimEnd() }.joinToString("\n")
        .replace(Regex("\n{3,}"), "\n\n")
        .trim()
}

fun decodeJwtClaims(jwt: String): JsonObject? {
    val parts = jwt.trim().split(".")
    if (parts.size < 2) return null
    return runCatching {
        val padded = parts[1].replace('-', '+').replace('_', '/')
            .let { s -> s + "=".repeat((4 - s.length % 4) % 4) }
        val decoded = String(Base64.decode(padded, Base64.DEFAULT), StandardCharsets.UTF_8)
        orbitJson.parseToJsonElement(decoded).jsonObject
    }.getOrNull()
}

fun parseJanitorSessionInput(rawInput: String?): ParsedOrbitSession? {
    val raw = rawInput?.trim().orEmpty()
    if (raw.isEmpty()) return null

    // 1) Try JSON object (Supabase session, localStorage dump, or wrapped session)
    val unwrapped = run {
        if (raw.startsWith("base64-")) {
            runCatching {
                val b64 = raw.removePrefix("base64-").replace('-', '+').replace('_', '/')
                String(Base64.decode(b64, Base64.DEFAULT), StandardCharsets.UTF_8)
            }.getOrDefault(raw)
        } else {
            raw
        }
    }

    val obj = runCatching { orbitJson.parseToJsonElement(unwrapped).jsonObject }.getOrNull()
    if (obj != null) {
        val sessObj = when {
            obj["access_token"] != null -> obj
            obj["currentSession"] is JsonObject -> obj["currentSession"]!!.jsonObject
            obj["session"] is JsonObject -> obj["session"]!!.jsonObject
            else -> null
        }
        val token = sessObj?.get("access_token")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (token.isNotEmpty()) {
            val refresh = sessObj?.get("refresh_token")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val userObj = (sessObj?.get("user") as? JsonObject) ?: (obj["user"] as? JsonObject)
            val claims = decodeJwtClaims(token)
            val userMeta = (userObj?.get("user_metadata") as? JsonObject)
                ?: (claims?.get("user_metadata") as? JsonObject)
            val userId = userObj?.get("id")?.jsonPrimitive?.contentOrNull
                ?: claims?.get("sub")?.jsonPrimitive?.contentOrNull
                ?: ""
            val email = userObj?.get("email")?.jsonPrimitive?.contentOrNull
                ?: claims?.get("email")?.jsonPrimitive?.contentOrNull
                ?: ""
            val username = userMeta?.get("user_name")?.jsonPrimitive?.contentOrNull
                ?: userMeta?.get("username")?.jsonPrimitive?.contentOrNull
                ?: userMeta?.get("name")?.jsonPrimitive?.contentOrNull
                ?: email.substringBefore("@")
                ?: userId.take(8)
            val avatar = resolveCreatorAvatarUrl(
                userMeta?.get("avatar_url")?.jsonPrimitive?.contentOrNull
                    ?: userMeta?.get("picture")?.jsonPrimitive?.contentOrNull,
            )
            val exp = claims?.get("exp")?.jsonPrimitive?.longOrNull
                ?: sessObj?.get("expires_at")?.jsonPrimitive?.longOrNull
                ?: 0L
            return ParsedOrbitSession(
                accessToken = token,
                refreshToken = refresh,
                userId = userId.trim(),
                username = username.trim(),
                email = email.trim(),
                avatar = avatar,
                expiresAtSec = exp,
                raw = raw,
            )
        }
    }

    // 2) Try raw JWT / Bearer token
    val maybeJwt = raw.removePrefix("Bearer ").removePrefix("bearer ").trim()
    if (maybeJwt.count { it == '.' } == 2 && maybeJwt.length > 40) {
        val claims = decodeJwtClaims(maybeJwt)
        if (claims != null) {
            val userId = claims["sub"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val email = claims["email"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val userMeta = claims["user_metadata"] as? JsonObject
            val username = userMeta?.get("user_name")?.jsonPrimitive?.contentOrNull
                ?: userMeta?.get("username")?.jsonPrimitive?.contentOrNull
                ?: email.substringBefore("@").ifBlank { userId.take(8) }
            val exp = claims["exp"]?.jsonPrimitive?.longOrNull ?: 0L
            return ParsedOrbitSession(
                accessToken = maybeJwt,
                userId = userId,
                username = username,
                email = email,
                expiresAtSec = exp,
                raw = raw,
            )
        }
    }

    return null
}

fun JsonObject.str(vararg keys: String): String {
    for (k in keys) {
        val el = this[k] ?: continue
        if (el is JsonPrimitive) {
            val v = el.contentOrNull?.trim()
            if (!v.isNullOrEmpty() && v != "null") return v
        }
    }
    return ""
}

fun JsonObject.intVal(vararg keys: String): Int {
    for (k in keys) {
        val el = this[k] ?: continue
        if (el is JsonPrimitive) {
            el.intOrNull?.let { return it }
            el.contentOrNull?.toIntOrNull()?.let { return it }
        }
    }
    return 0
}

fun JsonObject.longVal(vararg keys: String): Long? {
    for (k in keys) {
        val el = this[k] ?: continue
        if (el is JsonPrimitive) {
            el.longOrNull?.let { return it }
            el.contentOrNull?.toLongOrNull()?.let { return it }
        }
    }
    return null
}

fun JsonObject.boolVal(vararg keys: String): Boolean {
    for (k in keys) {
        val el = this[k] ?: continue
        if (el is JsonPrimitive) {
            el.booleanOrNull?.let { return it }
        }
    }
    return false
}

fun normalizeCardPayload(obj: JsonObject, existing: OrbitCard? = null): OrbitCard? {
    val id = obj.str("id", "character_id", "characterId").ifBlank { existing?.id.orEmpty() }
    if (id.isBlank()) return null

    val stats = obj["stats"] as? JsonObject
    val tagsList = buildList {
        val rawTags = obj["tags"]
        if (rawTags != null) {
            runCatching {
                rawTags.jsonArray.forEach { el ->
                    when (el) {
                        is JsonPrimitive -> el.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }?.let { add(it) }
                        is JsonObject -> el.str("name", "slug").takeIf { it.isNotEmpty() }?.let { add(it) }
                        else -> Unit
                    }
                }
            }
        }
        val customTags = obj["custom_tags"]
        if (customTags != null) {
            runCatching {
                customTags.jsonArray.forEach { el ->
                    (el as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }?.let { add(it) }
                }
            }
        }
    }.distinct()

    val personality = obj.str("personality")
    val scenario = obj.str("scenario")
    val firstMessage = obj.str("first_message", "firstMessage")
    val exampleDialogs = obj.str("example_dialogs", "exampleDialogs")
    val defVisible = obj.boolVal("showdefinition", "show_definition", "definitionVisible") ||
        personality.isNotBlank() || scenario.isNotBlank()

    val avatar = resolveMediaUrl(obj.str("avatar", "avatar_url")).ifBlank { existing?.avatar.orEmpty() }
    val creatorAvatar = resolveCreatorAvatarUrl(obj.str("creator_avatar", "creatorAvatar"))
        .ifBlank { existing?.creatorAvatar.orEmpty() }

    val totalTokens = obj.intVal("total_tokens", "totalTokens", "tokens").takeIf { it > 0 }
        ?: (stats?.intVal("tokens") ?: 0).takeIf { it > 0 }
        ?: existing?.tokens?.takeIf { it > 0 }
        ?: existing?.totalTokens ?: 0

    val totalChats = (stats?.intVal("chat", "chats") ?: 0).takeIf { it > 0 }
        ?: obj.intVal("total_chat", "total_chats", "totalChats", "chats").takeIf { it > 0 }
        ?: existing?.chats?.takeIf { it > 0 }
        ?: existing?.totalChats ?: 0

    val totalMessages = (stats?.intVal("message", "messages") ?: 0).takeIf { it > 0 }
        ?: obj.intVal("total_message", "total_messages", "totalMessages", "messages").takeIf { it > 0 }
        ?: existing?.messages?.takeIf { it > 0 }
        ?: existing?.totalMessages ?: 0

    val resolvedFirst = firstMessage.ifBlank { existing?.firstMessage.orEmpty() }
    val greetings = if (resolvedFirst.isNotBlank()) listOf(OrbitGreeting(id = "g0", text = resolvedFirst)) else existing?.greetings.orEmpty()

    return OrbitCard(
        id = id,
        name = obj.str("name", "chat_name").ifBlank { existing?.name ?: "Untitled" },
        avatar = avatar,
        description = obj.str("description").ifBlank { existing?.description.orEmpty() },
        personality = personality.ifBlank { existing?.personality.orEmpty() },
        scenario = scenario.ifBlank { existing?.scenario.orEmpty() },
        firstMessage = resolvedFirst,
        greetings = greetings,
        exampleDialogs = exampleDialogs.ifBlank { existing?.exampleDialogs.orEmpty() },
        creatorId = obj.str("creator_id", "creatorId").ifBlank { existing?.creatorId.orEmpty() },
        creatorName = obj.str("creator_name", "creatorName").ifBlank { existing?.creatorName.orEmpty() },
        creatorAvatar = creatorAvatar,
        tags = tagsList.ifEmpty { existing?.tags.orEmpty() },
        isNsfw = obj.boolVal("is_nsfw", "isNsfw") || (existing?.isNsfw ?: false),
        isPublic = if (obj.containsKey("is_public")) obj.boolVal("is_public") else (existing?.isPublic ?: true),
        isUnmasked = defVisible || (existing?.isUnmasked ?: false),
        definitionPrivate = !(defVisible || (existing?.definitionVisible ?: false)),
        tokens = totalTokens,
        chats = totalChats,
        messages = totalMessages,
        totalTokens = totalTokens,
        totalChats = totalChats,
        totalMessages = totalMessages,
        createdAt = obj.str("created_at", "createdAt").ifBlank { existing?.createdAt.orEmpty() },
        updatedAt = obj.str("updated_at", "updatedAt").ifBlank { existing?.updatedAt.orEmpty() },
        definitionVisible = defVisible || (existing?.definitionVisible ?: false),
        cachedAt = System.currentTimeMillis(),
    )
}

fun formatCompactCount(n: Int): String = when {
    n >= 1_000_000 -> String.format("%.1fM", n / 1_000_000f)
    n >= 1_000 -> String.format("%.1fk", n / 1_000f)
    else -> n.toString()
}

fun parseIsoTimestampMs(raw: String?): Long {
    val s0 = raw?.trim().orEmpty()
    if (s0.isEmpty()) return 0L
    // Numeric epoch (ms or sec)
    s0.toLongOrNull()?.let { n ->
        return if (n > 1_000_000_000_000L) n else if (n > 1_000_000_000L) n * 1000L else 0L
    }
    // Normalize Postgres space separator ("2025-01-01 12:00:00+00") and short "+00" offset
    var s = s0.replace(' ', 'T')
    if (Regex("[+-]\\d{2}$").containsMatchIn(s)) s += ":00"
    return runCatching { java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrNull()
        ?: runCatching { java.time.Instant.parse(s).toEpochMilli() }.getOrNull()
        ?: runCatching { java.time.LocalDateTime.parse(s).toInstant(java.time.ZoneOffset.UTC).toEpochMilli() }.getOrNull()
        ?: 0L
}
