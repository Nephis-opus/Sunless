package app.sunless.mobile.orbit

import app.sunless.mobile.data.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

private data class OrbitMirror(
    val name: String,
    val base: String,
    val origin: String,
)

private val ORBIT_MIRRORS = listOf(
    OrbitMirror("janitorai", "https://janitorai.com/mb", "https://janitorai.com"),
    OrbitMirror("jani", "https://jani.com/hampter", "https://jani.com"),
)

private const val REFRESH_LEAD_SEC = 300L
private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
private const val BROWSER_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

data class OrbitCreatorProfileResult(
    val creator: OrbitCreator,
    val bots: List<OrbitCard> = emptyList(),
    val totalBots: Int = 0,
)

data class OrbitReviewsResult(
    val reviews: List<OrbitReview> = emptyList(),
    val total: Int = 0,
    val positiveCount: Int = 0,
    val negativeCount: Int = 0,
)

class OrbitClient(val store: OrbitStore) {
    private val chatsSyncMutex = Mutex()
    private val accountSyncMutex = Mutex()

    @Volatile
    private var pool: OrbitAccountPool = store.readAccountPool()

    @Volatile
    private var prefs: OrbitPrefs = store.readPrefs()

    init {
        store.setActiveAccount(pool.activeUserId)
    }

    fun getPool(): OrbitAccountPool = pool

    fun getPrefs(): OrbitPrefs = prefs

    fun updatePrefs(transform: (OrbitPrefs) -> OrbitPrefs): OrbitPrefs {
        val next = transform(prefs)
        prefs = next
        store.writePrefs(next)
        return next
    }

    fun getActiveAccount(): OrbitSavedAccount? =
        pool.accounts.firstOrNull { it.userId == pool.activeUserId }

    fun getParsedActiveSession(): ParsedOrbitSession? =
        parseJanitorSessionInput(getActiveAccount()?.rawSession)

    fun addOrUpdateAccount(rawInput: String, source: String = "pasted"): Result<OrbitSavedAccount> {
        val parsed = parseJanitorSessionInput(rawInput)
            ?: return Result.failure(IllegalArgumentException("Could not find a valid JanitorAI access_token in input."))
        val uid = parsed.userId.ifBlank { "user_${parsed.accessToken.hashCode().toUInt()}" }
        val now = System.currentTimeMillis()
        val existing = pool.accounts.firstOrNull { it.userId == uid }
        val entry = OrbitSavedAccount(
            userId = uid,
            username = parsed.username.ifBlank { existing?.username ?: uid.take(10) },
            email = parsed.email.ifBlank { existing?.email.orEmpty() },
            avatar = parsed.avatar.ifBlank { existing?.avatar.orEmpty() },
            rawSession = rawInput.trim(),
            source = source,
            addedAt = existing?.addedAt ?: now,
            lastUsedAt = now,
        )
        val nextAccounts = pool.accounts.filterNot { it.userId == uid } + entry
        pool = OrbitAccountPool(version = 2, activeUserId = uid, accounts = nextAccounts)
        store.writeAccountPool(pool)
        store.setActiveAccount(uid)
        return Result.success(entry)
    }

    suspend fun hydrateActiveAccountProfile(): OrbitSavedAccount? {
        val acc = getActiveAccount() ?: return null
        val (el, _) = requestMirrors("/profiles/${enc(acc.userId)}", requireAuth = true)
        val pObj = (el as? JsonObject)?.let { (it["data"] as? JsonObject) ?: it } ?: return acc
        val realHandle = pObj.str("user_name", "username", "name")
        val realAvatar = resolveCreatorAvatarUrl(pObj.str("avatar", "avatar_url"))
        if (realHandle.isBlank() && realAvatar.isBlank()) return acc
        val updated = acc.copy(
            username = realHandle.ifBlank { acc.username },
            avatar = realAvatar.ifBlank { acc.avatar },
        )
        val nextAccounts = pool.accounts.map { if (it.userId == acc.userId) updated else it }
        pool = pool.copy(accounts = nextAccounts)
        store.writeAccountPool(pool)
        return updated
    }

    fun switchAccount(userId: String?): OrbitAccountPool {
        val validId = userId?.takeIf { id -> pool.accounts.any { it.userId == id } }
        val now = System.currentTimeMillis()
        val updated = pool.accounts.map {
            if (it.userId == validId) it.copy(lastUsedAt = now) else it
        }
        pool = pool.copy(activeUserId = validId, accounts = updated)
        store.writeAccountPool(pool)
        store.setActiveAccount(validId)
        return pool
    }

    fun removeAccount(userId: String): OrbitAccountPool {
        val remaining = pool.accounts.filterNot { it.userId == userId }
        val nextActive = if (pool.activeUserId == userId) remaining.firstOrNull()?.userId else pool.activeUserId
        pool = pool.copy(activeUserId = nextActive, accounts = remaining)
        store.writeAccountPool(pool)
        store.setActiveAccount(nextActive)
        return pool
    }

    internal fun orderedMirrorBases(): List<Pair<String, String>> = orderedMirrors().map { it.base to it.origin }

    private fun orderedMirrors(): List<OrbitMirror> = when (prefs.mirrorMode) {
        "janitorai" -> listOf(ORBIT_MIRRORS[0], ORBIT_MIRRORS[1])
        "jani" -> listOf(ORBIT_MIRRORS[1], ORBIT_MIRRORS[0])
        else -> ORBIT_MIRRORS
    }

    private fun enc(v: String): String = URLEncoder.encode(v, StandardCharsets.UTF_8.name())

    suspend fun ensureFreshToken(): String? = withContext(Dispatchers.IO) {
        val parsed = getParsedActiveSession() ?: return@withContext null
        val nowSec = System.currentTimeMillis() / 1000L
        if (parsed.expiresAtSec == 0L || parsed.expiresAtSec - nowSec > REFRESH_LEAD_SEC) {
            return@withContext parsed.accessToken
        }
        if (parsed.refreshToken.isBlank()) return@withContext parsed.accessToken
        val refreshed = refreshTokenWithSupabase(parsed.refreshToken) ?: return@withContext parsed.accessToken
        addOrUpdateAccount(refreshed, source = getActiveAccount()?.source ?: "refreshed")
        parseJanitorSessionInput(refreshed)?.accessToken ?: parsed.accessToken
    }

    private fun refreshTokenWithSupabase(refreshToken: String): String? {
        val body = buildJsonObject { put("refresh_token", refreshToken) }.toString()
        val req = Request.Builder()
            .url("$JANITOR_SUPABASE_URL/auth/v1/token?grant_type=refresh_token")
            .header("apikey", JANITOR_SUPABASE_ANON_KEY)
            .header("Content-Type", "application/json")
            .header("User-Agent", BROWSER_UA)
            .post(body.toRequestBody(JSON_MEDIA))
            .build()
        return runCatching {
            Net.client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                resp.body?.string()?.takeIf { it.contains("access_token") }
            }
        }.getOrNull()
    }

    internal suspend fun requestMirrors(
        path: String,
        method: String = "GET",
        jsonBody: String? = null,
        requireAuth: Boolean = false,
        extraHeaders: Map<String, String> = emptyMap(),
    ): Pair<JsonElement?, String?> = withContext(Dispatchers.IO) {
        val (el, _, err) = requestMirrorsDetailed(path, method, jsonBody, requireAuth, extraHeaders)
        Pair(el, err)
    }

    internal suspend fun requestMirrorsDetailed(
        path: String,
        method: String = "GET",
        jsonBody: String? = null,
        requireAuth: Boolean = false,
        extraHeaders: Map<String, String> = emptyMap(),
    ): Triple<JsonElement?, Int, String?> = withContext(Dispatchers.IO) {
        var token = ensureFreshToken()
        if (requireAuth && token.isNullOrBlank()) {
            return@withContext Triple(null, 401, "Sign in to JanitorAI in Options first.")
        }
        var refreshedOn401 = false
        var lastErr: String? = null
        var lastStatus = 0
        for (mirror in orderedMirrors()) {
            val url = "${mirror.base}$path"
            fun buildReq(tok: String?): Request {
                val builder = Request.Builder()
                    .url(url)
                    .header("User-Agent", BROWSER_UA)
                    .header("Accept", "application/json, text/plain, */*")
                    .header("Accept-Language", "en-US,en;q=0.9")
                    .header("Origin", mirror.origin)
                    .header("Referer", "${mirror.origin}/")
                extraHeaders.forEach { (k, v) -> if (v.isNotBlank()) builder.header(k, v) }
                if (!extraHeaders.keys.any { it.equals("Cookie", ignoreCase = true) }) {
                    val webCookie = runCatching {
                        android.webkit.CookieManager.getInstance().getCookie(mirror.origin)
                    }.getOrNull().orEmpty()
                    if (webCookie.isNotBlank()) {
                        builder.header("Cookie", webCookie)
                    }
                }
                if (!tok.isNullOrBlank()) {
                    builder.header("Authorization", "Bearer $tok")
                }
                when (method.uppercase()) {
                    "POST" -> builder.post((jsonBody ?: "{}").toRequestBody(JSON_MEDIA))
                    "PUT" -> builder.put((jsonBody ?: "{}").toRequestBody(JSON_MEDIA))
                    "PATCH" -> builder.patch((jsonBody ?: "{}").toRequestBody(JSON_MEDIA))
                    "DELETE" -> if (jsonBody != null) builder.delete(jsonBody.toRequestBody(JSON_MEDIA)) else builder.delete()
                    else -> builder.get()
                }
                return builder.build()
            }

            val res = runCatching {
                var resp = Net.client.newCall(buildReq(token)).execute()
                if (resp.code == 401 && !refreshedOn401) {
                    refreshedOn401 = true
                    resp.close()
                    val parsed = getParsedActiveSession()
                    val refreshed = parsed?.refreshToken?.takeIf { it.isNotBlank() }?.let { refreshTokenWithSupabase(it) }
                    if (!refreshed.isNullOrBlank()) {
                        addOrUpdateAccount(refreshed, source = getActiveAccount()?.source ?: "refreshed")
                        token = parseJanitorSessionInput(refreshed)?.accessToken ?: token
                        resp = Net.client.newCall(buildReq(token)).execute()
                    } else {
                        lastStatus = 401
                        lastErr = "${mirror.name} HTTP 401"
                        return@runCatching null
                    }
                }
                resp.use { r ->
                    lastStatus = r.code
                    val text = r.body.string()
                    val trimmed = text.trimStart()
                    val isHtml = trimmed.startsWith("<!doctype", ignoreCase = true) || trimmed.startsWith("<html", ignoreCase = true)
                    if (!r.isSuccessful || isHtml) {
                        val apiMsg = if (!isHtml && trimmed.startsWith("{")) {
                            runCatching {
                                val obj = orbitJson.parseToJsonElement(trimmed) as? JsonObject
                                obj?.str("message", "error")?.takeIf { it.isNotBlank() }
                            }.getOrNull()
                        } else null
                        lastErr = apiMsg ?: if (isHtml) "${mirror.name} HTTP ${r.code} HTML" else "${mirror.name} HTTP ${r.code}"
                        android.util.Log.w("OrbitClient", "Mirror fail $url -> $lastErr")
                        return@use null
                    }
                    if (trimmed.isEmpty()) return@use JsonObject(emptyMap())
                    orbitJson.parseToJsonElement(trimmed)
                }
            }.onFailure { e ->
                lastErr = "${mirror.name}: ${e.message ?: "network error"}"
                android.util.Log.w("OrbitClient", "Mirror exception $url -> $lastErr")
            }.getOrNull()
            if (res != null) return@withContext Triple(res, lastStatus, null)
        }
        Triple(null, lastStatus, lastErr ?: "All Orbit mirrors unreachable")
    }

    suspend fun listOfficialTags(): List<OrbitOfficialTag> {
        val (el, _) = requestMirrors("/tags")
        val arr = (el as? JsonArray) ?: (el as? JsonObject)?.get("data") as? JsonArray ?: return emptyList()
        return arr.mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val name = o.str("name", "slug")
            if (name.isBlank()) return@mapNotNull null
            OrbitOfficialTag(
                id = o.intVal("id"),
                name = name,
                slug = o.str("slug").ifBlank { name.lowercase() },
            )
        }
    }

    suspend fun searchCards(params: OrbitSearchParams): OrbitSearchResult {
        val q = params.search.trim()
        val sortRaw = params.sort.trim().lowercase()
        val backendSort = when {
            sortRaw == "trending24" || sortRaw == "24h" -> "trending24"
            sortRaw.contains("trend") -> "trending"
            sortRaw == "popular" || sortRaw == "chats" -> "popular"
            else -> "latest"
        }
        val tag = params.tag.ifBlank { params.tagName }.trim()
        val page = params.page.coerceAtLeast(1)

        val qs = buildList {
            add("mode=${enc(params.mode.ifBlank { "all" })}")
            add("page=$page")
            if ((backendSort == "trending24" || backendSort == "trending") && q.isEmpty() && (tag.isEmpty() || tag.equals("all", ignoreCase = true))) {
                add("special_mode=${enc(backendSort)}")
            } else {
                add("sort=${enc(backendSort)}")
            }
            if (q.isNotEmpty()) add("search=${enc(q)}")
            if (tag.isNotEmpty() && !tag.equals("all", ignoreCase = true)) {
                add("tags=${enc(tag.lowercase())}")
            } else if (params.tagId != null && params.tagId > 0) {
                add("tag_id=${params.tagId}")
            }
        }.joinToString("&")

        val (el, err) = requestMirrors("/characters?$qs")
        if (el == null) {
            val local = store.searchLocalCards(q, tag, limit = 24)
            return OrbitSearchResult(
                cards = local,
                total = local.size,
                page = 1,
                hasMore = false,
                mirror = "local_vault",
                offline = true,
                error = err,
            )
        }
        val obj = el as? JsonObject
        val arr = obj?.get("data") as? JsonArray ?: el as? JsonArray ?: JsonArray(emptyList())
        val cards = arr.mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val id = o.str("id")
            normalizeCardPayload(o, store.getCard(id))
        }
        if (cards.isNotEmpty()) store.upsertCards(cards)
        val total = obj?.intVal("total") ?: cards.size
        val hasMore = cards.size >= 20 && (total == 0 || page * 34 < total)
        return OrbitSearchResult(cards = cards, total = total, page = page, hasMore = hasMore, mirror = "janitorai_live")
    }

    suspend fun fetchBotDetails(botId: String): OrbitCard? {
        val clean = botId.trim()
        if (clean.isBlank()) return null
        val (el, _) = requestMirrors("/characters/${enc(clean)}")
        val obj = (el as? JsonObject)?.let {
            (it["character"] as? JsonObject) ?: (it["data"] as? JsonObject) ?: it
        } ?: return store.getCard(clean)
        val card = normalizeCardPayload(obj, store.getCard(clean)) ?: return store.getCard(clean)
        return store.upsertCard(card)
    }

    suspend fun resolveQuery(query: String): OrbitCard? {
        val botId = extractBotId(query) ?: return null
        return fetchBotDetails(botId)
    }

    suspend fun fetchCreatorProfile(creatorId: String): OrbitCreatorProfileResult? {
        val clean = creatorId.trim()
        if (clean.isBlank()) return null
        val (profileEl, _) = requestMirrors("/profiles/${enc(clean)}")
        val pObj = (profileEl as? JsonObject)?.let { (it["data"] as? JsonObject) ?: it }
        val existing = store.getCreator(clean)
        val creator = if (pObj != null) {
            store.upsertCreator(
                OrbitCreator(
                    id = clean,
                    name = pObj.str("name", "user_name", "username").ifBlank { existing?.name ?: clean.take(10) },
                    username = pObj.str("user_name", "username", "name").ifBlank { existing?.username.orEmpty() },
                    avatar = resolveCreatorAvatarUrl(pObj.str("avatar", "avatar_url")).ifBlank { existing?.avatar.orEmpty() },
                    banner = sanitizeBannerUrl(pObj.str("banner", "cover", "banner_url")).ifBlank { existing?.banner.orEmpty() },
                    bio = pObj.str("about_me", "bio", "description").ifBlank { existing?.bio.orEmpty() },
                    followers = pObj.intVal("follower_count", "followers", "followers_count").takeIf { it > 0 }
                        ?: existing?.followers ?: 0,
                    totalBots = pObj.intVal("character_count", "total_bots", "bot_count").takeIf { it > 0 }
                        ?: existing?.totalBots ?: 0,
                    isVerified = pObj.boolVal("is_verified", "verified") || (existing?.isVerified ?: false),
                    cachedAt = System.currentTimeMillis(),
                ),
            )
        } else {
            existing ?: OrbitCreator(id = clean, name = clean.take(10))
        }
        val (bots, total) = fetchCreatorBots(clean, page = 1, sort = "latest")
        val updatedCreator = if (total > 0 && creator.totalBots == 0) {
            store.upsertCreator(creator.copy(totalBots = total))
        } else creator
        return OrbitCreatorProfileResult(creator = updatedCreator, bots = bots, totalBots = total.coerceAtLeast(bots.size))
    }

    suspend fun fetchCreatorBots(creatorId: String, page: Int = 1, sort: String = "latest"): Pair<List<OrbitCard>, Int> {
        val qs = "user_id=${enc(creatorId)}&mode=all&sort=${enc(sort)}&page=$page"
        val (el, _) = requestMirrors("/characters?$qs")
        val obj = el as? JsonObject ?: return Pair(emptyList(), 0)
        val arr = obj["data"] as? JsonArray ?: JsonArray(emptyList())
        val cards = arr.mapNotNull { (it as? JsonObject)?.let { o -> normalizeCardPayload(o, store.getCard(o.str("id"))) } }
        if (cards.isNotEmpty()) store.upsertCards(cards)
        return Pair(cards, obj.intVal("total"))
    }

    // ---- Personas & My Characters & Full Account Sync ----

    private fun formatPersonaPronouns(el: JsonElement?): String = when (el) {
        is JsonPrimitive -> el.contentOrNull?.trim().orEmpty()
        is JsonObject -> {
            val sub = el.str("subjective")
            val obj = el.str("objective")
            when {
                sub.isNotBlank() && obj.isNotBlank() -> "$sub/$obj"
                sub.isNotBlank() -> sub
                else -> obj
            }
        }
        else -> ""
    }

    suspend fun syncPersonas(): Pair<List<OrbitPersona>, List<OrbitPersonaGroup>> {
        val (pEl, _) = requestMirrors("/personas/mine", requireAuth = true)
        val (gEl, _) = requestMirrors("/persona-groups/mine", requireAuth = true)
        val rawGroups = (gEl as? JsonArray) ?: (gEl as? JsonObject)?.get("data") as? JsonArray ?: JsonArray(emptyList())
        val groups = rawGroups.mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val id = o.str("id")
            val name = o.str("name")
            if (id.isBlank() || name.isBlank()) return@mapNotNull null
            OrbitPersonaGroup(
                id = id,
                name = name,
                color = o.str("color").takeIf { it.isNotBlank() },
                order = o.intVal("order").takeIf { o.containsKey("order") },
            )
        }.sortedBy { it.order ?: 999 }
        val groupMap = groups.associateBy { it.id }

        val rawPersonas = (pEl as? JsonArray) ?: (pEl as? JsonObject)?.get("data") as? JsonArray
        if (rawPersonas != null) {
            val mapped = rawPersonas.mapNotNull { item ->
                val o = item as? JsonObject ?: return@mapNotNull null
                val id = o.str("id")
                val name = o.str("name")
                if (id.isBlank() || name.isBlank()) return@mapNotNull null
                val gid = o.str("group_id", "groupId").takeIf { it.isNotBlank() }
                val appearance = o.str("appearance", "description")
                OrbitPersona(
                    id = id,
                    name = name,
                    avatar = resolveCreatorAvatarUrl(o.str("avatar", "avatar_url")),
                    pronouns = formatPersonaPronouns(o["pronouns"]),
                    description = appearance,
                    appearance = appearance,
                    groupId = gid,
                    groupName = gid?.let { groupMap[it]?.name },
                    order = o.intVal("order").takeIf { o.containsKey("order") },
                    isDefault = o.boolVal("is_default", "isDefault"),
                    updatedAt = parseIsoTimestampMs(o.str("updated_at", "created_at")).takeIf { it > 0L } ?: System.currentTimeMillis(),
                )
            }.sortedBy { it.order ?: 999 }
            store.replaceSyncedPersonas(mapped, groups)
        }
        return Pair(store.getPersonas(), store.getPersonaGroups())
    }

    private suspend fun fetchAllPaginatedCards(pathForPage: (Int) -> String, maxPages: Int = 200): Result<List<OrbitCard>> = coroutineScope {
        val (firstEl, firstErr) = requestMirrors(pathForPage(1), requireAuth = true)
        if (firstEl == null) return@coroutineScope Result.failure(IllegalStateException(firstErr ?: "Sync failed"))
        val firstObj = firstEl as? JsonObject ?: return@coroutineScope Result.success(emptyList())
        val firstArr = firstObj["data"] as? JsonArray ?: return@coroutineScope Result.success(emptyList())
        val collected = ArrayList<OrbitCard>()
        firstArr.mapNotNullTo(collected) { (it as? JsonObject)?.let { o -> normalizeCardPayload(o, store.getCard(o.str("id"))) } }
        val total = firstObj.intVal("total")
        val pageSize = firstArr.size.coerceAtLeast(1)
        val totalPages = if (total > 0) ((total + pageSize - 1) / pageSize).coerceAtMost(maxPages) else maxPages
        if (firstArr.isNotEmpty() && totalPages > 1 && (total == 0 || collected.size < total)) {
            var p = 2
            while (p <= totalPages) {
                val batchPages = (p until (p + 4).coerceAtMost(totalPages + 1)).toList()
                val results = batchPages.map { pg ->
                    async { requestMirrors(pathForPage(pg), requireAuth = true).first as? JsonObject }
                }.awaitAll()
                var hitEnd = false
                for (obj in results) {
                    val arr = obj?.get("data") as? JsonArray
                    if (arr == null || arr.isEmpty()) {
                        hitEnd = true
                        continue
                    }
                    arr.mapNotNullTo(collected) { (it as? JsonObject)?.let { o -> normalizeCardPayload(o, store.getCard(o.str("id"))) } }
                    if (arr.size < pageSize) hitEnd = true
                }
                if (hitEnd || (total > 0 && collected.size >= total)) break
                p += 4
            }
        }
        val deduped = collected.distinctBy { it.id }
        if (deduped.isNotEmpty()) store.upsertCards(deduped)
        Result.success(deduped)
    }

    suspend fun syncMyCharacters(): Result<List<OrbitCard>> {
        val uid = getActiveAccount()?.userId.orEmpty()
        val userFilter = if (uid.isNotBlank()) "&user_id[]=${enc(uid)}" else ""
        val res = fetchAllPaginatedCards({ p -> "/characters/v2/mine?page=$p&sort=latest$userFilter" })
        res.onSuccess { list ->
            store.setMyCharIds(list.map { it.id })
        }
        return res.map { store.getMyCharCards() }
    }

    suspend fun syncAccountState(onProgress: (label: String, progress: Int) -> Unit = { _, _ -> }) {
        if (getActiveAccount() == null) return
        if (!accountSyncMutex.tryLock()) return
        try {
            onProgress("Syncing profile…", 14)
            runCatching { hydrateActiveAccountProfile() }

            onProgress("Syncing personas & groups…", 28)
            runCatching { syncPersonas() }

            onProgress("Syncing followed creators…", 42)
            runCatching { syncFollowing() }

            onProgress("Syncing favorites & library…", 58)
            runCatching { syncFavorites() }

            onProgress("Syncing your characters…", 74)
            runCatching { syncMyCharacters() }

            onProgress("Syncing chats…", 88)
            runCatching { syncChats(maxPages = 500) }

            onProgress("Ready", 100)
        } finally {
            accountSyncMutex.unlock()
        }
    }

    // ---- Favorites (Library) ----

    suspend fun syncFavorites(): Result<List<OrbitCard>> {
        val res = fetchAllPaginatedCards({ p -> "/characters?mode=all&favorites=true&page=$p" })
        res.onSuccess { list ->
            store.setSavedIds(list.map { it.id })
        }
        return res.map { store.getSavedCards() }
    }

    suspend fun saveFavorite(card: OrbitCard): Boolean {
        store.upsertCard(card)
        store.addSavedId(card.id)
        val body = buildJsonObject { put("character_id", card.id) }.toString()
        val (el, _) = requestMirrors("/favorites/favorite", method = "POST", jsonBody = body, requireAuth = true)
        return el != null
    }

    suspend fun removeFavorite(botId: String): Boolean {
        store.removeSavedId(botId)
        val body = buildJsonObject { put("character_id", botId) }.toString()
        val (el, _) = requestMirrors("/favorites/unfavorite", method = "POST", jsonBody = body, requireAuth = true)
        return el != null
    }

    // ---- Following ----

    suspend fun syncFollowing(): Result<List<OrbitCreator>> {
        val uid = getActiveAccount()?.userId.orEmpty()
        val endpoints = listOf(
            "/following/v2/myfollowing",
            "/follows",
            "/users/following",
            if (uid.isNotBlank()) "/profiles/${enc(uid)}/following" else "",
        ).filter { it.isNotBlank() }

        for (ep in endpoints) {
            val (el, _) = requestMirrors(ep, requireAuth = true)
            if (el == null) continue
            val arr = (el as? JsonArray)
                ?: (el as? JsonObject)?.get("data") as? JsonArray
                ?: (el as? JsonObject)?.get("following") as? JsonArray
                ?: (el as? JsonObject)?.get("items") as? JsonArray
                ?: continue
            val ids = ArrayList<String>()
            for (item in arr) {
                when (item) {
                    is JsonPrimitive -> item.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }?.let { ids.add(it) }
                    is JsonObject -> {
                        val cid = item.str("user_id", "following_id", "creator_id", "followed_id", "id")
                        if (cid.isNotBlank()) {
                            ids.add(cid)
                            val name = item.str("user_name", "username", "name", "creator_name")
                            val av = resolveCreatorAvatarUrl(item.str("avatar", "avatar_url", "creator_avatar"))
                            if (name.isNotBlank() || av.isNotBlank()) {
                                store.upsertCreator(
                                    OrbitCreator(
                                        id = cid,
                                        name = name.ifBlank { cid.take(8) },
                                        displayName = name.ifBlank { cid.take(8) },
                                        username = name,
                                        avatar = av,
                                        followers = item.intVal("follower_count", "followers", "followers_count"),
                                        totalBots = item.intVal("character_count", "total_bots"),
                                        updatedAt = System.currentTimeMillis(),
                                        cachedAt = System.currentTimeMillis(),
                                    ),
                                )
                            }
                        }
                    }
                    else -> Unit
                }
            }
            store.setFollowingIds(ids)
            return Result.success(store.getFollowedCreators())
        }
        return Result.success(store.getFollowedCreators())
    }

    suspend fun fetchFollowingFeed(page: Int = 1): OrbitSearchResult {
        val (el, err) = requestMirrors("/characters?mode=all&following=true&sort=latest&page=$page", requireAuth = true)
        if (el == null) return OrbitSearchResult(page = page, error = err)
        val obj = el as? JsonObject
        val arr = obj?.get("data") as? JsonArray ?: JsonArray(emptyList())
        val cards = arr.mapNotNull { (it as? JsonObject)?.let { o -> normalizeCardPayload(o, store.getCard(o.str("id"))) } }
        if (cards.isNotEmpty()) store.upsertCards(cards)
        return OrbitSearchResult(cards = cards, total = obj?.intVal("total") ?: cards.size, page = page, hasMore = cards.size >= 20)
    }

    suspend fun followCreator(creatorId: String, creator: OrbitCreator? = null): Boolean {
        creator?.let { store.upsertCreator(it) }
        store.addFollowingId(creatorId)
        val body = buildJsonObject { put("creator_id", creatorId) }.toString()
        val (el, _) = requestMirrors("/following/follow", method = "POST", jsonBody = body, requireAuth = true)
        return el != null
    }

    suspend fun unfollowCreator(creatorId: String): Boolean {
        store.removeFollowingId(creatorId)
        val body = buildJsonObject { put("creator_id", creatorId) }.toString()
        val (el, _) = requestMirrors("/following/unfollow", method = "POST", jsonBody = body, requireAuth = true)
        return el != null
    }

    // ---- Reviews ----

    private fun mapReviewUser(o: JsonObject): OrbitReviewUser {
        val u = (o["user_profiles"] as? JsonObject)
            ?: (o["user"] as? JsonObject)
            ?: (o["profile"] as? JsonObject)
            ?: (o["author"] as? JsonObject)
        return OrbitReviewUser(
            id = u?.str("id").orEmpty().ifBlank { o.str("user_id") },
            name = u?.str("user_name", "name", "username").orEmpty()
                .ifBlank { o.str("username", "user_name", "name") }
                .ifBlank { "Anonymous" },
            avatar = resolveCreatorAvatarUrl(u?.str("avatar", "avatar_url").orEmpty().ifBlank { o.str("avatar") }),
            plusBadge = u?.boolVal("plusbadge", "plus_badge", "plusBadge", "is_plus") ?: false,
            isVerified = u?.boolVal("is_verified", "isVerified", "verified") ?: false,
        )
    }

    suspend fun fetchBotReviews(botId: String, page: Int = 1, size: Int = 10, sortBy: String = "likes"): OrbitReviewsResult {
        val clean = botId.trim()
        val validSort = if (sortBy in setOf("likes", "latest", "oldest")) sortBy else "likes"
        val (countsEl, _) = requestMirrors("/reviews/counts/${enc(clean)}")
        val (listEl, _) = requestMirrors("/reviews/${enc(clean)}?page=$page&size=$size&sortBy=${enc(validSort)}")
        val cObj = countsEl as? JsonObject
        val pos = cObj?.intVal("likes", "positive", "thumbs_up") ?: 0
        val neg = cObj?.intVal("dislikes", "negative", "thumbs_down") ?: 0
        val arr = (listEl as? JsonArray) ?: (listEl as? JsonObject)?.get("data") as? JsonArray ?: JsonArray(emptyList())
        val reviews = arr.mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val id = o.str("id")
            if (id.isBlank()) return@mapNotNull null
            OrbitReview(
                id = id,
                characterId = clean,
                content = o.str("comment", "content", "text"),
                likeCount = o.intVal("like_count", "likes_count", "likes"),
                dislikeCount = o.intVal("dislike_count", "dislikes_count", "dislikes"),
                commentCount = o.intVal("comment_count", "comments_count", "replies_count"),
                isPinned = o.boolVal("is_pinned", "isPinned"),
                pinnedAt = o.str("pinned_at", "pinnedAt"),
                createdAt = o.str("created_at", "createdAt"),
                isLike = if (o.containsKey("is_like")) o.boolVal("is_like") else true,
                isLikedByUser = o.boolVal("is_liked_by_user", "isLikedByUser", "liked"),
                user = mapReviewUser(o),
            )
        }
        return OrbitReviewsResult(reviews = reviews, total = (pos + neg).coerceAtLeast(reviews.size), positiveCount = pos, negativeCount = neg)
    }

    suspend fun fetchReviewReplies(reviewId: String): List<OrbitReviewReply> {
        val (el, _) = requestMirrors("/reviews/comments/${enc(reviewId)}")
        val arr = (el as? JsonArray) ?: (el as? JsonObject)?.get("data") as? JsonArray ?: return emptyList()
        return arr.mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val id = o.str("id")
            if (id.isBlank()) return@mapNotNull null
            OrbitReviewReply(
                id = id,
                reviewId = reviewId,
                content = o.str("comment", "content", "text"),
                likeCount = o.intVal("like_count", "likes_count", "likes"),
                dislikeCount = o.intVal("dislike_count", "dislikes_count"),
                createdAt = o.str("created_at", "createdAt"),
                isLikedByUser = o.boolVal("is_liked_by_user", "isLikedByUser", "liked"),
                user = mapReviewUser(o),
            )
        }
    }

    suspend fun postBotReview(botId: String, content: String, isLike: Boolean = true): Result<OrbitReview?> {
        val body = buildJsonObject {
            put("character_id", botId)
            put("comment", content.trim())
            put("is_like", isLike)
        }.toString()
        val (el, err) = requestMirrors("/reviews", method = "POST", jsonBody = body, requireAuth = true)
        if (el == null) return Result.failure(IllegalStateException(err ?: "Failed to post review"))
        val o = (el as? JsonObject)?.let { (it["data"] as? JsonObject) ?: it }
        val rev = o?.str("id")?.takeIf { it.isNotBlank() }?.let { id ->
            OrbitReview(
                id = id,
                characterId = botId,
                content = o.str("comment", "content").ifBlank { content.trim() },
                createdAt = o.str("created_at").ifBlank { java.time.Instant.now().toString() },
                isLike = isLike,
                user = mapReviewUser(o).let { u ->
                    if (u.name == "Anonymous") {
                        val acc = getActiveAccount()
                        u.copy(id = acc?.userId.orEmpty(), name = acc?.username ?: "You", avatar = acc?.avatar.orEmpty())
                    } else u
                },
            )
        }
        return Result.success(rev)
    }

    suspend fun postReviewReply(reviewId: String, content: String): Result<OrbitReviewReply?> {
        val body = buildJsonObject {
            put("review_id", reviewId)
            put("comment", content.trim())
        }.toString()
        val (el, err) = requestMirrors("/reviews/comment", method = "POST", jsonBody = body, requireAuth = true)
        if (el == null) return Result.failure(IllegalStateException(err ?: "Failed to post reply"))
        val o = (el as? JsonObject)?.let { (it["data"] as? JsonObject) ?: it }
        val rep = o?.str("id")?.takeIf { it.isNotBlank() }?.let { id ->
            OrbitReviewReply(
                id = id,
                reviewId = reviewId,
                content = o.str("comment", "content").ifBlank { content.trim() },
                createdAt = o.str("created_at").ifBlank { java.time.Instant.now().toString() },
                user = mapReviewUser(o).let { u ->
                    if (u.name == "Anonymous") {
                        val acc = getActiveAccount()
                        u.copy(id = acc?.userId.orEmpty(), name = acc?.username ?: "You", avatar = acc?.avatar.orEmpty())
                    } else u
                },
            )
        }
        return Result.success(rep)
    }

    suspend fun toggleReviewLike(kind: String, id: String): Result<Boolean> {
        val ep = if (kind == "comment") "/reviews/like/comment/${enc(id)}" else "/reviews/like/review/${enc(id)}"
        val (el, err) = requestMirrors(ep, method = "POST", jsonBody = "{}", requireAuth = true)
        if (el == null) return Result.failure(IllegalStateException(err ?: "Like failed"))
        val liked = (el as? JsonObject)?.boolVal("liked", "is_liked") ?: true
        return Result.success(liked)
    }

    suspend fun suggestCustomTags(prefix: String): List<String> {
        val clean = prefix.trim()
        if (clean.isEmpty()) return emptyList()
        val (el, _) = requestMirrors("/characters/tags/suggest?prefix=${enc(clean)}")
        val arr = (el as? JsonObject)?.get("suggestions") as? JsonArray ?: return emptyList()
        return arr.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.lowercase()?.takeIf { s -> s.isNotEmpty() } }
    }

    suspend fun savePersonaUpstream(persona: OrbitPersona): Boolean {
        val pronounsObj = buildUpstreamPronounsJson(persona.pronouns)
        val body = buildJsonObject {
            put("name", persona.name)
            put("appearance", persona.description.ifBlank { persona.appearance })
            if (persona.avatar.isNotBlank()) put("avatar", persona.avatar.substringAfter("/avatars/", persona.avatar))
            if (pronounsObj != null) put("pronouns", pronounsObj)
            if (!persona.groupId.isNullOrBlank()) put("groupId", persona.groupId)
        }.toString()
        val isUuid = Regex("^[0-9a-f-]{36}$", RegexOption.IGNORE_CASE).matches(persona.id)
        val (el, _) = if (isUuid) {
            requestMirrors("/personas/${enc(persona.id)}", method = "PUT", jsonBody = body, requireAuth = true)
        } else {
            requestMirrors("/personas", method = "POST", jsonBody = body, requireAuth = true)
        }
        return el != null
    }

    suspend fun deletePersonaUpstream(id: String): Boolean {
        if (!Regex("^[0-9a-f-]{36}$", RegexOption.IGNORE_CASE).matches(id)) return false
        val (el, _) = requestMirrors("/personas/${enc(id)}", method = "DELETE", requireAuth = true)
        return el != null
    }

    private fun buildUpstreamPronounsJson(text: String): JsonObject? {
        val clean = text.trim().lowercase()
        if (clean.isEmpty()) return null
        val (sub, obj, pos, ref, posP) = when (clean) {
            "he/him", "he" -> listOf("he", "him", "his", "himself", "his")
            "she/her", "she" -> listOf("she", "her", "her", "herself", "hers")
            "they/them", "they" -> listOf("they", "them", "their", "themselves", "theirs")
            else -> {
                val parts = clean.split("/").map { it.trim() }.filter { it.isNotEmpty() }
                val s = parts.firstOrNull() ?: return null
                val o = parts.getOrNull(1) ?: s
                listOf(s, o, o, "${o}self", o)
            }
        }
        return buildJsonObject {
            put("subjective", sub)
            put("objective", obj)
            put("possessive", pos)
            put("reflexive", ref)
            put("possessivePronoun", posP)
        }
    }

    // ---- Chats Sync ----

    suspend fun syncChats(maxPages: Int = 500): Result<List<OrbitChatSession>> = chatsSyncMutex.withLock {
        coroutineScope {
            val (firstEl, firstErr) = requestMirrors("/chats/list?page=1", requireAuth = true)
            if (firstEl == null) return@coroutineScope Result.failure(IllegalStateException(firstErr ?: "Chat sync failed"))
            val firstObj = firstEl as? JsonObject
            val firstItems = firstObj?.get("items") as? JsonArray
                ?: firstObj?.get("data") as? JsonArray
                ?: firstObj?.get("chats") as? JsonArray
                ?: (firstEl as? JsonArray)
                ?: JsonArray(emptyList())

            val allRaw = ArrayList<JsonObject>()
            firstItems.mapNotNullTo(allRaw) { it as? JsonObject }
            var hasMore = (firstObj?.boolVal("hasMore", "has_more") ?: false) && firstItems.isNotEmpty()
            var complete = true
            var page = 2
            while (hasMore && page <= maxPages) {
                val batchPages = (page until (page + 4).coerceAtMost(maxPages + 1)).toList()
                val results = batchPages.map { pg ->
                    async { requestMirrors("/chats/list?page=$pg", requireAuth = true).first as? JsonObject }
                }.awaitAll()
                var batchHasMore = true
                for (obj in results) {
                    val arr = obj?.get("items") as? JsonArray
                        ?: obj?.get("data") as? JsonArray
                        ?: obj?.get("chats") as? JsonArray
                    if (arr == null) {
                        complete = false
                        batchHasMore = false
                        continue
                    }
                    if (arr.isEmpty()) {
                        batchHasMore = false
                        continue
                    }
                    arr.mapNotNullTo(allRaw) { it as? JsonObject }
                    if (obj?.boolVal("hasMore", "has_more") != true) batchHasMore = false
                }
                hasMore = batchHasMore
                page += 4
            }

            val activePersona = store.getActivePersona()
            val seen = HashSet<Long>()
            val mapped = ArrayList<OrbitChatSession>(allRaw.size)
            for (o in allRaw) {
                val upId = o.longVal("id", "chat_id") ?: continue
                if (!seen.add(upId)) continue
                val charObj = o["character"] as? JsonObject
                val botId = charObj?.str("id").orEmpty().ifBlank { o.str("character_id") }.lowercase()
                if (botId.isBlank()) continue
                val cachedCard = store.getCard(botId)
                val botName = charObj?.str("name").orEmpty().ifBlank { cachedCard?.name ?: "Character" }
                val botAvatar = resolveMediaUrl(charObj?.str("avatar")).ifBlank { cachedCard?.avatar.orEmpty() }
                val pArr = o["personas"] as? JsonArray
                val pObj = pArr?.firstOrNull() as? JsonObject
                val sessionId = "jani_$upId"
                val existing = store.getSession(sessionId)
                val lastMsg = o.str("last_message_preview", "last_message", "lastMessage")
                    .ifBlank { existing?.lastMessagePreview.orEmpty() }
                val createdTs = parseIsoTimestampMs(o.str("created_at"))
                val updatedTs = parseIsoTimestampMs(o.str("last_message_at", "updated_at"))
                    .takeIf { it > 0L } ?: createdTs
                mapped.add(
                    OrbitChatSession(
                        id = sessionId,
                        botId = botId,
                        botName = botName,
                        botAvatar = botAvatar,
                        botDescription = "",
                        creatorId = cachedCard?.creatorId.orEmpty(),
                        creatorName = charObj?.str("creator_name").orEmpty().ifBlank { cachedCard?.creatorName ?: existing?.creatorName.orEmpty() },
                        personaId = pObj?.str("id").orEmpty().ifBlank { existing?.personaId ?: activePersona.id },
                        personaName = pObj?.str("name").orEmpty().ifBlank { existing?.personaName ?: activePersona.name },
                        personaAvatar = resolveCreatorAvatarUrl(pObj?.str("avatar")).ifBlank { existing?.personaAvatar ?: activePersona.avatar },
                        upstreamChatId = upId,
                        lastMessagePreview = lastMsg.take(180),
                        messageCount = o.intVal("message_count", "chat_count").takeIf { it > 0 } ?: (existing?.messageCount ?: 1),
                        isPublished = o.boolVal("is_public"),
                        isUnpublishedBot = (charObj?.containsKey("is_public") == true && !charObj.boolVal("is_public")) ||
                            (charObj?.boolVal("is_deleted", "is_force_removed") == true),
                        createdAt = createdTs.takeIf { it > 0L } ?: updatedTs,
                        updatedAt = updatedTs,
                        settings = existing?.settings ?: OrbitChatSettings(),
                    ),
                )
            }
            store.replaceSyncedSessions(mapped, complete = complete && !hasMore)
            android.util.Log.i("OrbitClient", "syncChats saved=${mapped.size} complete=${complete && !hasMore}")
            Result.success(store.getSessions())
        }
    }

    suspend fun hydrateSessionUpstream(session: OrbitChatSession): List<OrbitChatMessage> {
        val upId = session.upstreamChatId ?: return store.getMessages(session.id)
        val (el, _) = requestMirrors("/chats/$upId", requireAuth = true)
        val obj = el as? JsonObject ?: return store.getMessages(session.id)
        val charObj = obj["character"] as? JsonObject
        val chatObj = obj["chat"] as? JsonObject
        val personasArr = obj["personas"] as? JsonArray

        val botId = chatObj?.str("character_id").orEmpty().ifBlank { charObj?.str("id").orEmpty() }.ifBlank { session.botId }.lowercase()
        val botName = charObj?.str("chat_name", "name").orEmpty().ifBlank { session.botName.ifBlank { "Character" } }
        val botAvatar = resolveMediaUrl(charObj?.str("avatar")).ifBlank { session.botAvatar }
        if (charObj != null && botId.isNotBlank() && store.getCard(botId) == null) {
            normalizeCardPayload(charObj)?.let { store.upsertCard(it.copy(id = botId)) }
        }

        val chatPersonaId = chatObj?.str("persona_id").orEmpty()
        val pFromChat = personasArr?.mapNotNull { it as? JsonObject }
            ?.firstOrNull { it.str("id") == chatPersonaId }
            ?: (personasArr?.firstOrNull() as? JsonObject)
        val pLocal = store.getPersonas().firstOrNull { it.id == chatPersonaId } ?: store.getActivePersona()
        val pName = pFromChat?.str("name").orEmpty().ifBlank { session.personaName.ifBlank { pLocal.name } }
        val pAvatar = resolveCreatorAvatarUrl(pFromChat?.str("avatar")).ifBlank { session.personaAvatar.ifBlank { pLocal.avatar } }

        val msgsArr = obj["chatMessages"] as? JsonArray
            ?: obj["messages"] as? JsonArray
            ?: (obj["data"] as? JsonObject)?.get("chatMessages") as? JsonArray
            ?: return store.getMessages(session.id)

        val ordered = msgsArr.mapNotNull { it as? JsonObject }.sortedWith(
            compareBy<JsonObject> { parseIsoTimestampMs(it.str("created_at")) }
                .thenBy { it.longVal("id") ?: 0L },
        )

        val mapped = ArrayList<OrbitChatMessage>()
        val botGroup = ArrayList<JsonObject>()

        fun parseTs(o: JsonObject): Long =
            parseIsoTimestampMs(o.str("created_at")).takeIf { it > 0L } ?: System.currentTimeMillis()

        fun flushBotGroup() {
            if (botGroup.isEmpty()) return
            val swipes = botGroup.map { m ->
                val mid = m.longVal("id")
                OrbitChatSwipe(
                    id = mid?.let { "jm_$it" } ?: "jm_${System.nanoTime()}",
                    upstreamMessageId = mid,
                    content = m.str("message", "content"),
                    timestamp = parseTs(m),
                )
            }
            var mainIdx = botGroup.indexOfFirst { it.boolVal("is_main") }
            if (mainIdx < 0) mainIdx = swipes.lastIndex
            val active = swipes[mainIdx]
            mapped.add(
                OrbitChatMessage(
                    id = active.id,
                    upstreamMessageId = active.upstreamMessageId,
                    role = "assistant",
                    author = botName,
                    avatar = botAvatar,
                    content = active.content,
                    timestamp = active.timestamp,
                    swipes = if (swipes.size > 1) swipes else emptyList(),
                    swipeIdx = if (swipes.size > 1) mainIdx else 0,
                ),
            )
            botGroup.clear()
        }

        for (m in ordered) {
            val isBot = m.boolVal("is_bot") || m.str("role") == "assistant"
            if (isBot) {
                botGroup.add(m)
            } else {
                if (m.containsKey("is_main") && !m.boolVal("is_main")) continue
                flushBotGroup()
                val mid = m.longVal("id")
                mapped.add(
                    OrbitChatMessage(
                        id = mid?.let { "jm_$it" } ?: "jm_${System.nanoTime()}",
                        upstreamMessageId = mid,
                        role = "user",
                        author = pName,
                        avatar = pAvatar,
                        content = m.str("message", "content"),
                        timestamp = parseTs(m),
                    ),
                )
            }
        }
        flushBotGroup()

        android.util.Log.i("OrbitClient", "hydrateSessionUpstream chat=$upId msgs=${mapped.size}")
        if (mapped.isNotEmpty()) {
            store.saveMessages(session.id, mapped)
        }
        return store.getMessages(session.id)
    }

    suspend fun pushChatMessageUpstream(session: OrbitChatSession, msg: OrbitChatMessage): OrbitChatMessage {
        val upId = session.upstreamChatId ?: return msg
        val body = buildJsonObject {
            put("message", msg.activeContent)
            put("is_bot", msg.role == "assistant")
            put("is_main", true)
        }.toString()
        val (el, _) = requestMirrors("/chats/$upId/messages", method = "POST", jsonBody = body, requireAuth = true)
        val upMsgId = (el as? JsonObject)?.longVal("id")
        return if (upMsgId != null) msg.copy(upstreamMessageId = upMsgId) else msg
    }

    suspend fun deleteSessionUpstream(session: OrbitChatSession) {
        store.deleteSession(session.id)
        val upId = session.upstreamChatId ?: return
        requestMirrors("/chats/$upId", method = "DELETE", requireAuth = true)
    }
}
