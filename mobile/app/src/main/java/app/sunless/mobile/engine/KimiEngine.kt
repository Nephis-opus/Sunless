package app.sunless.mobile.engine

import android.util.Base64
import app.sunless.mobile.data.CatalogModelSpec
import app.sunless.mobile.data.CookieParser
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.Usage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.BufferedInputStream
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.ceil
import kotlin.math.max
import kotlin.random.Random

data class KimiEffortOption(
    val effort: String,
    val displayName: String,
    val description: String? = null,
)

data class KimiContextOption(
    val contextLength: String,
    val displayName: String,
    val available: Boolean = true,
)

data class KimiSpeedOption(
    val speed: String,
    val displayName: String,
    val available: Boolean = true,
)

data class KimiLiveModel(
    val id: String,
    val key: String? = null,
    val displayName: String,
    val description: String? = null,
    val scenario: String,
    val kimiPlusId: String? = null,
    val reasoningEffortOptions: List<KimiEffortOption> = emptyList(),
    val defaultReasoningEffort: String? = null,
    val contextLengthOptions: List<KimiContextOption> = emptyList(),
    val defaultContextLength: String? = null,
    val speedOptions: List<KimiSpeedOption> = emptyList(),
    val defaultSpeed: String? = null,
)

data class KimiSingleCheck(
    val rotatedToken: String? = null,
    val modelCount: Int = 0,
    val liveModels: List<KimiLiveModel> = emptyList(),
)

data class KimiAccountsCheckSummary(
    val working: Int,
    val total: Int,
    val models: List<String>,
    val liveModels: List<KimiLiveModel>,
)

/**
 * Moonshot Kimi Connect-RPC streaming & live model discovery client
 * ported 1:1 from desktop/electron/auth/kimi.ts.
 */
object KimiEngine {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val connectMedia = "application/connect+json".toMediaType()

    private const val KIMI_AUTH_REFRESH = "https://auth.kimi.com/api/account.gateway.v1.AuthService/RefreshToken"
    private const val KIMI_LEGACY_REFRESH = "https://www.kimi.ai/api/auth/token/refresh"
    private val KIMI_BASES = listOf("https://www.kimi.ai", "https://www.kimi.com")
    private const val KIMI_CHAT_PATH = "/apiv2/kimi.gateway.chat.v1.ChatService/Chat"
    private const val KIMI_AVAILABLE_MODELS_PATH = "/apiv2/kimi.gateway.config.v1.ConfigService/GetAvailableModels"
    private const val LIVE_MODELS_CACHE_TTL_MS = 5 * 60_000L

    val KIMI_EFFORT_SLUGS: Map<String, String> = mapOf(
        "REASONING_EFFORT_NONE" to "none",
        "REASONING_EFFORT_MINIMAL" to "minimal",
        "REASONING_EFFORT_LOW" to "low",
        "REASONING_EFFORT_MEDIUM" to "medium",
        "REASONING_EFFORT_HIGH" to "high",
        "REASONING_EFFORT_XHIGH" to "xhigh",
        "REASONING_EFFORT_MAX" to "max",
    )

    private val SLUG_TO_KIMI_EFFORT: Map<String, String> = mapOf(
        "none" to "REASONING_EFFORT_NONE",
        "off" to "REASONING_EFFORT_NONE",
        "minimal" to "REASONING_EFFORT_MINIMAL",
        "low" to "REASONING_EFFORT_LOW",
        "standard" to "REASONING_EFFORT_LOW",
        "medium" to "REASONING_EFFORT_MEDIUM",
        "high" to "REASONING_EFFORT_HIGH",
        "xhigh" to "REASONING_EFFORT_XHIGH",
        "extra-high" to "REASONING_EFFORT_XHIGH",
        "max" to "REASONING_EFFORT_MAX",
    )

    private val KIMI_CONCURRENCY_RE = Regex(
        """several chats open|too many.*chats|wait for them to finish|concurrent""",
        RegexOption.IGNORE_CASE,
    )
    private val JWT_RE = Regex("""eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+""")

    private data class CachedAccess(val accessToken: String, val expMs: Long, val deviceId: String)
    private data class CachedLiveModels(val at: Long, val key: String, val models: List<KimiLiveModel>)

    private class KimiAuthException(message: String) : IllegalStateException(message)

    private val accessCache = ConcurrentHashMap<String, CachedAccess>()
    private val rotated = ConcurrentHashMap<String, String>()
    private val exhaustedUntil = ConcurrentHashMap<String, Long>()
    private val busyUntil = ConcurrentHashMap<String, Long>()
    private val rotationCounter = AtomicInteger(0)
    @Volatile
    private var liveModelsCache: CachedLiveModels? = null

    private val kimiStreamClient by lazy {
        Net.streamClient.newBuilder()
            .readTimeout(25, TimeUnit.SECONDS) // 25s first-byte / mid-stream stall guard
            .callTimeout(240, TimeUnit.SECONDS)
            .build()
    }

    /** Unwraps a clean Kimi JWT from raw strings, cookies, JSON objects, or Bearer headers. */
    fun cleanKimiToken(raw: String): String {
        if (raw.isBlank()) return ""
        var t = raw.trim().replace("\r", "")
        if ((t.startsWith("\"") && t.endsWith("\"")) || (t.startsWith("'") && t.endsWith("'"))) {
            t = t.substring(1, t.length - 1).trim()
        }
        if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
            runCatching {
                val parsed = json.parseToJsonElement(t)
                val first = if (parsed is JsonArray) parsed.firstOrNull() else parsed
                if (first is JsonObject) {
                    val keys = listOf("refresh_token", "refreshToken", "kimi-refresh-token", "access_token", "accessToken", "token", "value")
                    for (k in keys) {
                        val v = first[k]?.jsonPrimitive?.contentOrNull?.trim()
                        if (!v.isNullOrBlank()) {
                            t = v
                            break
                        }
                    }
                } else {
                    val s = first?.jsonPrimitive?.contentOrNull?.trim()
                    if (!s.isNullOrBlank()) t = s
                }
            }
        }
        t = t.replace(Regex("^Bearer\\s+", RegexOption.IGNORE_CASE), "").trim()
        val jwt = JWT_RE.find(t)?.value
        return jwt ?: t.trim('"', '\'', ' ')
    }

    fun resolveScenarios(model: String, matched: KimiLiveModel? = null): List<String> {
        val m = (matched?.id ?: model).lowercase()
        // Prefer SCENARIO_CHAT / SCENARIO_K3 ahead of SCENARIO_OK_COMPUTER (heavy cloud sandbox)
        if (matched?.scenario == "SCENARIO_CHAT" || m.contains("k2d6") || m.contains("instant") || (m.contains("chat") && !m.contains("k3"))) {
            return listOf("SCENARIO_CHAT", "SCENARIO_K3", "SCENARIO_OK_COMPUTER")
        }
        if (m.contains("k2d5")) return listOf("SCENARIO_K2D5", "SCENARIO_OK_COMPUTER", "SCENARIO_CHAT")
        if (m.contains("k2")) return listOf("SCENARIO_K2", "SCENARIO_OK_COMPUTER", "SCENARIO_CHAT")
        if (!matched?.scenario.isNullOrBlank() &&
            matched?.scenario != "SCENARIO_UNSPECIFIED" &&
            matched?.scenario != "SCENARIO_OK_COMPUTER"
        ) {
            val out = mutableListOf(matched!!.scenario)
            if ("SCENARIO_K3" !in out) out.add("SCENARIO_K3")
            if ("SCENARIO_OK_COMPUTER" !in out) out.add("SCENARIO_OK_COMPUTER")
            if ("SCENARIO_CHAT" !in out) out.add("SCENARIO_CHAT")
            return out
        }
        return listOf("SCENARIO_K3", "SCENARIO_OK_COMPUTER", "SCENARIO_CHAT")
    }

    internal fun encodeConnectRequest(payloadJson: String): ByteArray {
        val bytes = payloadJson.toByteArray(StandardCharsets.UTF_8)
        val out = ByteArray(5 + bytes.size)
        out[0] = 0x00
        ByteBuffer.wrap(out, 1, 4).putInt(bytes.size)
        System.arraycopy(bytes, 0, out, 5, bytes.size)
        return out
    }

    private fun randomDigits(len: Int, leadMin: Int = 7): String = buildString {
        append(Random.nextInt(leadMin, 10))
        repeat(len - 1) { append(Random.nextInt(0, 10)) }
    }

    private fun Request.Builder.withBrowserHeaders(base: String): Request.Builder = this
        .header("Accept", "*/*")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Origin", base)
        .header("Referer", "$base/")
        .header("X-Msh-Platform", "web")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )

    private fun summarizeConnectHttpError(status: Int, body: String): String {
        runCatching {
            val obj = json.parseToJsonElement(body).jsonObject
            obj["message"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { return it }
            val details = obj["details"] as? JsonArray
            val b64 = (details?.firstOrNull() as? JsonObject)?.get("value")?.jsonPrimitive?.contentOrNull
            if (!b64.isNullOrBlank()) {
                val decoded = String(Base64.decode(b64, Base64.DEFAULT), StandardCharsets.UTF_8)
                    .replace(Regex("[^\\x20-\\x7E]+"), " ")
                    .trim()
                val match = Regex("(Session expired\\.[^\"]*)", RegexOption.IGNORE_CASE).find(decoded)
                    ?: Regex("([A-Z][a-zA-Z0-9 .,!'-]{10,})").find(decoded)
                if (match != null) return match.groupValues[1].trim()
            }
            obj["detail"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { return it }
        }
        return "Kimi HTTP $status${if (body.isNotBlank()) ": ${body.take(120).trim()}" else ""}"
    }

    private fun refreshAccessToken(
        rawToken: String,
        onRotate: ((String) -> Unit)? = null,
    ): Pair<String, String> {
        val cleaned = cleanKimiToken(rawToken)
        if (cleaned.isEmpty()) throw KimiAuthException("Empty Kimi token")

        val active = rotated[cleaned] ?: cleaned
        val jwt = CookieParser.decodeJwtPayload(active)
        val deviceId = jwt?.get("device_id")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: randomDigits(19, 7)
        val now = System.currentTimeMillis()

        if (jwt?.get("app_id")?.jsonPrimitive?.contentOrNull == "kimi" &&
            jwt["typ"]?.jsonPrimitive?.contentOrNull == "access"
        ) {
            val expMs = (jwt["exp"]?.jsonPrimitive?.longOrNull ?: 0L) * 1000L
            if (expMs == 0L || now < expMs - 60_000L) return active to deviceId
        }

        accessCache[active]?.let { if (now < it.expMs - 60_000L) return it.accessToken to it.deviceId }

        fun recordSuccess(acc: String, nextRef: String): Pair<String, String> {
            val accJwt = CookieParser.decodeJwtPayload(acc)
            val expMs = (accJwt?.get("exp")?.jsonPrimitive?.longOrNull ?: 0L).let {
                if (it > 0L) it * 1000L else now + 3600_000L
            }
            val activeRef = nextRef.ifEmpty { active }
            if (nextRef.isNotEmpty() && nextRef != active) {
                rotated[cleaned] = nextRef
                rotated[active] = nextRef
                onRotate?.invoke(nextRef)
            }
            accessCache[activeRef] = CachedAccess(acc, expMs, deviceId)
            accessCache[active] = CachedAccess(acc, expMs, deviceId)
            return acc to deviceId
        }

        // Primary: ConnectRPC AuthService on auth.kimi.com
        var lastErr: Throwable? = null
        try {
            val reqBody = buildJsonObject { put("refresh_token", active) }.toString().toRequestBody(jsonMedia)
            val primaryReq = Request.Builder()
                .url(KIMI_AUTH_REFRESH)
                .post(reqBody)
                .withBrowserHeaders("https://www.kimi.com")
                .header("Content-Type", "application/json")
                .header("Connect-Protocol-Version", "1")
                .header("X-Msh-Device-Id", deviceId)
                .build()
            Net.clientFor(KIMI_AUTH_REFRESH).newCall(primaryReq).execute().use { res ->
                val txt = res.body.string()
                if (res.isSuccessful) {
                    val obj = json.parseToJsonElement(txt).jsonObject
                    val acc = (obj["access_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["accessToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    val nextRef = (obj["refresh_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["refreshToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    if (acc.isNotEmpty()) return recordSuccess(acc, nextRef)
                    lastErr = IllegalStateException("Kimi RefreshToken did not return access_token")
                } else if (res.code == 401 || res.code == 403) {
                    lastErr = KimiAuthException(summarizeConnectHttpError(res.code, txt))
                } else {
                    lastErr = IllegalStateException(summarizeConnectHttpError(res.code, txt))
                }
            }
        } catch (t: Throwable) {
            lastErr = t
        }

        // Always try kimi.ai GET refresh fallback (even after 401/403 from auth.kimi.com)
        try {
            val legacyReq = Request.Builder()
                .url(KIMI_LEGACY_REFRESH)
                .get()
                .withBrowserHeaders("https://www.kimi.ai")
                .header("Authorization", "Bearer $active")
                .header("X-Msh-Device-Id", deviceId)
                .build()
            Net.clientFor(KIMI_LEGACY_REFRESH).newCall(legacyReq).execute().use { res ->
                val txt = res.body.string()
                if (res.isSuccessful) {
                    val obj = json.parseToJsonElement(txt).jsonObject
                    val acc = (obj["access_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["accessToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    val nextRef = (obj["refresh_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["refreshToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    if (acc.isNotEmpty()) return recordSuccess(acc, nextRef)
                } else if (res.code == 401 || res.code == 403) {
                    throw KimiAuthException(summarizeConnectHttpError(res.code, txt))
                } else if (lastErr !is KimiAuthException) {
                    lastErr = IllegalStateException(summarizeConnectHttpError(res.code, txt))
                }
            }
        } catch (t: KimiAuthException) {
            throw t
        } catch (t: Throwable) {
            if (lastErr !is KimiAuthException) lastErr = t
        }

        throw lastErr ?: IllegalStateException("Kimi token refresh failed")
    }

    private fun normalizeLiveModels(root: JsonObject): List<KimiLiveModel> {
        val rawList = (root["availableModels"] as? JsonArray)
            ?: (root["available_models"] as? JsonArray)
            ?: return emptyList()

        val out = mutableListOf<KimiLiveModel>()
        val seen = HashSet<String>()
        for (el in rawList) {
            val m = el as? JsonObject ?: continue
            val id = m["id"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            if (id.isEmpty() || !seen.add(id)) continue

            val rawEfforts = (m["reasoningEffortOptions"] as? JsonArray)
                ?: (m["reasoning_effort_options"] as? JsonArray)
                ?: JsonArray(emptyList())
            val efforts = rawEfforts.mapNotNull { ee ->
                val eo = ee as? JsonObject ?: return@mapNotNull null
                val eff = eo["effort"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val dn = eo["displayName"]?.jsonPrimitive?.contentOrNull
                    ?: eo["display_name"]?.jsonPrimitive?.contentOrNull
                    ?: eff
                val desc = eo["description"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                KimiEffortOption(eff, dn, desc)
            }

            val rawCtx = (m["contextLengthOptions"] as? JsonArray)
                ?: (m["context_length_options"] as? JsonArray)
                ?: JsonArray(emptyList())
            val ctxOpts = rawCtx.mapNotNull { ce ->
                val co = ce as? JsonObject ?: return@mapNotNull null
                val cl = co["contextLength"]?.jsonPrimitive?.contentOrNull
                    ?: co["context_length"]?.jsonPrimitive?.contentOrNull
                    ?: return@mapNotNull null
                if (cl.isBlank()) return@mapNotNull null
                val dn = co["displayName"]?.jsonPrimitive?.contentOrNull
                    ?: co["display_name"]?.jsonPrimitive?.contentOrNull
                    ?: cl
                val avail = co["available"]?.jsonPrimitive?.booleanOrNull ?: true
                KimiContextOption(cl, dn, avail)
            }

            val rawSpeed = (m["speedOptions"] as? JsonArray)
                ?: (m["speed_options"] as? JsonArray)
                ?: JsonArray(emptyList())
            val speedOpts = rawSpeed.mapNotNull { se ->
                val so = se as? JsonObject ?: return@mapNotNull null
                val sp = so["speed"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val dn = so["displayName"]?.jsonPrimitive?.contentOrNull
                    ?: so["display_name"]?.jsonPrimitive?.contentOrNull
                    ?: sp
                val avail = so["available"]?.jsonPrimitive?.booleanOrNull ?: true
                KimiSpeedOption(sp, dn, avail)
            }

            val scenario = m["scenario"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: "SCENARIO_OK_COMPUTER"
            val displayName = m["displayName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: m["display_name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: id

            out += KimiLiveModel(
                id = id,
                key = m["key"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                displayName = displayName,
                description = m["description"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                scenario = scenario,
                kimiPlusId = m["kimiPlusId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: m["kimi_plus_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                reasoningEffortOptions = efforts,
                defaultReasoningEffort = m["defaultReasoningEffort"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: m["default_reasoning_effort"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                contextLengthOptions = ctxOpts,
                defaultContextLength = m["defaultContextLength"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: m["default_context_length"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                speedOptions = speedOpts,
                defaultSpeed = m["defaultSpeed"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: m["default_speed"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
            )
        }
        return out
    }

    /** Fetches live available models from `ConfigService/GetAvailableModels` on `kimi.ai` / `kimi.com`. */
    suspend fun fetchAvailableModels(
        accessToken: String? = null,
        forceRefresh: Boolean = false,
    ): List<KimiLiveModel> = withContext(Dispatchers.IO) {
        val cacheKey = accessToken?.takeLast(16) ?: "anon"
        val cached = liveModelsCache
        if (!forceRefresh &&
            cached != null &&
            cached.key == cacheKey &&
            System.currentTimeMillis() - cached.at < LIVE_MODELS_CACHE_TTL_MS
        ) {
            return@withContext cached.models
        }

        for (base in KIMI_BASES) {
            val parsed = runCatching {
                val reqBuilder = Request.Builder()
                    .url("$base$KIMI_AVAILABLE_MODELS_PATH")
                    .post("{}".toRequestBody(jsonMedia))
                    .withBrowserHeaders(base)
                    .header("Content-Type", "application/json")
                    .header("Connect-Protocol-Version", "1")
                if (!accessToken.isNullOrBlank()) {
                    reqBuilder.header("Authorization", "Bearer $accessToken")
                }
                Net.clientFor(base).newCall(reqBuilder.build()).execute().use { res ->
                    if (!res.isSuccessful) return@use emptyList()
                    val obj = json.parseToJsonElement(res.body.string()).jsonObject
                    normalizeLiveModels(obj)
                }
            }.getOrDefault(emptyList())
            if (parsed.isNotEmpty()) {
                liveModelsCache = CachedLiveModels(System.currentTimeMillis(), cacheKey, parsed)
                return@withContext parsed
            }
        }
        liveModelsCache?.models.orEmpty()
    }

    /** Converts live `KimiLiveModel` entries into UI/catalog specs matching desktop `Models.tsx`. */
    fun buildKimiModelSpecs(models: List<KimiLiveModel>): List<CatalogModelSpec> {
        val out = mutableListOf<CatalogModelSpec>()
        val seen = HashSet<String>()
        for (m in models) {
            val baseId = if (m.id.startsWith("kimi-")) m.id else "kimi-${m.id}"
            val title = m.displayName.trim().ifBlank { m.id }
            val hasXl = m.contextLengthOptions.any { it.contextLength == "CONTEXT_LENGTH_XL" }
            val context = if (hasXl) "Up to 1M tokens" else "256K tokens"
            val desc = m.description?.trim()?.takeIf { it.isNotBlank() } ?: "Served via Moonshot Kimi (${m.scenario})."
            if (m.reasoningEffortOptions.isNotEmpty()) {
                for (opt in m.reasoningEffortOptions) {
                    val slug = KIMI_EFFORT_SLUGS[opt.effort] ?: continue
                    val fullId = "$baseId-$slug"
                    if (!seen.add(fullId.lowercase())) continue
                    val effLabel = if (slug == "xhigh") "X-High" else slug.replaceFirstChar { it.uppercaseChar() }
                    val hasThinking = opt.effort != "REASONING_EFFORT_NONE"
                    out += CatalogModelSpec(
                        id = fullId,
                        name = "Kimi $title ($effLabel)",
                        provider = "kimi",
                        context = context,
                        capabilities = if (hasThinking) listOf("chat", "reasoning", "streaming") else listOf("chat", "streaming"),
                        description = if (!opt.description.isNullOrBlank()) "$desc ${opt.description}." else desc,
                        agentId = "kimi-oauth",
                        agentName = "Moonshot Kimi",
                        mark = "kimi",
                    )
                }
            } else {
                if (!seen.add(baseId.lowercase())) continue
                out += CatalogModelSpec(
                    id = baseId,
                    name = "Kimi $title",
                    provider = "kimi",
                    context = context,
                    capabilities = listOf("chat", "reasoning", "streaming"),
                    description = desc,
                    agentId = "kimi-oauth",
                    agentName = "Moonshot Kimi",
                    mark = "kimi",
                )
            }
        }
        return out
    }

    fun buildKimiModelIds(models: List<KimiLiveModel>): List<String> =
        buildKimiModelSpecs(models).map { it.id }

    suspend fun fetchLiveModelSpecs(
        rawToken: String? = null,
        forceRefresh: Boolean = false,
    ): List<CatalogModelSpec> = withContext(Dispatchers.IO) {
        val access = if (!rawToken.isNullOrBlank()) {
            runCatching { refreshAccessToken(rawToken).first }.getOrNull()
        } else null
        val live = fetchAvailableModels(accessToken = access, forceRefresh = forceRefresh)
        buildKimiModelSpecs(live)
    }

    suspend fun checkAccount(rawToken: String): Result<KimiSingleCheck> =
        withContext(Dispatchers.IO) {
            runCatching {
                var rotatedToken: String? = null
                val (accToken, _) = refreshAccessToken(rawToken) { nextTok -> rotatedToken = nextTok }
                val live = fetchAvailableModels(accessToken = accToken, forceRefresh = true)
                KimiSingleCheck(
                    rotatedToken = rotatedToken,
                    modelCount = live.size,
                    liveModels = live,
                )
            }
        }

    suspend fun checkAccounts(
        accounts: List<Pair<String, String>>,
        onStatus: (String, String, String?) -> Unit,
        onRotate: (String, String) -> Unit,
        onMeta: (String, Map<String, String>) -> Unit,
    ): KimiAccountsCheckSummary = withContext(Dispatchers.IO) {
        var firstAccess: String? = null
        val results = coroutineScope {
            accounts.map { (id, tok) ->
                async {
                    try {
                        val (accToken, _) = refreshAccessToken(tok) { next -> onRotate(id, next) }
                        if (firstAccess == null) firstAccess = accToken
                        onStatus(id, "active", null)
                        id to true
                    } catch (t: Throwable) {
                        val msg = t.message ?: "Validation failed"
                        if (t is KimiAuthException) {
                            onStatus(id, "warning", msg)
                        }
                        id to false
                    }
                }
            }.awaitAll()
        }
        val working = results.count { it.second }
        val liveModels = if (working > 0) {
            fetchAvailableModels(accessToken = firstAccess, forceRefresh = true)
        } else emptyList()
        if (liveModels.isNotEmpty()) {
            for ((id, ok) in results) {
                if (ok) onMeta(id, mapOf("model_count" to liveModels.size.toString()))
            }
        }
        KimiAccountsCheckSummary(
            working = working,
            total = accounts.size,
            models = buildKimiModelIds(liveModels),
            liveModels = liveModels,
        )
    }

    private data class ResolvedChatSpec(
        val matched: KimiLiveModel?,
        val upstreamModel: String?,
        val kimiPlusId: String?,
        val scenarios: List<String>,
        val reasoningEffort: String?,
        val thinking: Boolean,
        val contextLength: String?,
        val speed: String?,
        val enableSearch: Boolean,
        val forceSearch: Boolean,
    )

    private fun resolveChatSpec(
        requestedModel: String,
        liveModels: List<KimiLiveModel>,
    ): ResolvedChatSpec {
        var clean = requestedModel.trim().lowercase()
        if (clean.startsWith("kimi/")) clean = clean.removePrefix("kimi/")
        val bare = clean.removePrefix("kimi-")

        var forceSearch = false
        var wantFast = false
        var slugEffort: String? = null
        var stem = bare

        if (stem.endsWith("-search")) {
            forceSearch = true
            stem = stem.removeSuffix("-search")
        }
        if (stem.endsWith("-fast") || stem.endsWith("-highspeed")) {
            wantFast = true
            stem = stem.replace(Regex("-(?:fast|highspeed)$"), "")
        }
        val effMatch = Regex("-(none|minimal|low|medium|high|xhigh|extra-high|max)$").find(stem)
        if (effMatch != null) {
            slugEffort = effMatch.groupValues[1]
            stem = stem.removeSuffix(effMatch.value)
        }
        if (stem.endsWith("-thinking")) {
            stem = stem.removeSuffix("-thinking")
        }

        val matched = liveModels.firstOrNull { it.id.equals(bare, true) || it.id.equals(stem, true) }
            ?: liveModels.firstOrNull { !it.key.isNullOrBlank() && (it.key.equals(stem, true) || stem.startsWith(it.key.lowercase())) }
            ?: liveModels.firstOrNull { stem.isNotEmpty() && it.id.lowercase().startsWith(stem) }

        var reasoningEffort = slugEffort?.let { SLUG_TO_KIMI_EFFORT[it] } ?: matched?.defaultReasoningEffort
        if (matched != null && reasoningEffort != null && matched.reasoningEffortOptions.isNotEmpty()) {
            val allowed = matched.reasoningEffortOptions.mapTo(HashSet()) { it.effort }
            if (reasoningEffort !in allowed) {
                reasoningEffort = matched.defaultReasoningEffort?.takeIf { it in allowed }
                    ?: matched.reasoningEffortOptions.first().effort
            }
        }

        val thinking = if (reasoningEffort != null) reasoningEffort != "REASONING_EFFORT_NONE" else !wantFast
        val defaultCtx = matched?.contextLengthOptions?.firstOrNull { it.contextLength == matched.defaultContextLength && it.available }
            ?: matched?.contextLengthOptions?.firstOrNull { it.available }
        val canFast = matched?.speedOptions?.any { it.speed == "SPEED_FAST" && it.available } == true
        val speed = if (wantFast && canFast) "SPEED_FAST" else matched?.defaultSpeed

        return ResolvedChatSpec(
            matched = matched,
            upstreamModel = matched?.id,
            kimiPlusId = matched?.kimiPlusId,
            scenarios = resolveScenarios(stem.ifEmpty { bare }, matched),
            reasoningEffort = reasoningEffort,
            thinking = thinking,
            contextLength = defaultCtx?.contextLength,
            speed = speed,
            enableSearch = forceSearch,
            forceSearch = forceSearch,
        )
    }

    private fun formatTurnsPrompt(system: String, messages: List<ChatMessage>): String {
        val sys = system.trim()
        val cleaned = messages.mapNotNull { m ->
            val txt = m.text.trim()
            if (txt.isEmpty()) null else (if (m.role == "assistant") "assistant" else "user") to txt
        }
        val body = when {
            cleaned.isEmpty() -> "Hello"
            cleaned.size == 1 && cleaned.first().first == "user" -> cleaned.first().second
            else -> cleaned.joinToString("\n\n") { (role, txt) -> "<turn role=\"$role\">\n$txt\n</turn>" }
        }
        return if (sys.isNotEmpty()) "$sys\n\n$body" else body
    }

    suspend fun streamTurn(
        tokens: List<Pair<String, String>>, // (accountId, rawToken)
        model: String,
        system: String,
        messages: List<ChatMessage>,
        onStatus: ((String, String, String?) -> Unit)? = null,
        onRotate: ((String, String) -> Unit)? = null,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult = withContext(Dispatchers.IO) {
        val usable = tokens.filter { cleanKimiToken(it.second).isNotBlank() }
        require(usable.isNotEmpty()) { "No Kimi accounts signed in. Sign in from Cookies first." }

        val now = System.currentTimeMillis()
        val fresh = usable.filter { (exhaustedUntil[it.second] ?: 0L) < now && (busyUntil[it.second] ?: 0L) < now }
        val available = fresh.ifEmpty { usable.filter { (exhaustedUntil[it.second] ?: 0L) < now } }.ifEmpty { usable }
        val startIdx = if (available.size > 1) Math.floorMod(rotationCounter.getAndIncrement(), available.size) else 0
        val ordered = available.drop(startIdx) + available.take(startIdx)
        val hasAlternatives = ordered.size > 1
        val maxConcRetries = if (hasAlternatives) 0 else 2

        val promptText = formatTurnsPrompt(system, messages)
        val sessionId = randomDigits(19, 1)
        var lastError = "Kimi inference failed across stacked accounts"

        for ((accId, rawTok) in ordered) {
            var quotaHit = false
            val (accessToken, deviceId) = try {
                refreshAccessToken(rawTok) { nextTok -> onRotate?.invoke(accId, nextTok) }
            } catch (t: Throwable) {
                lastError = t.message ?: "Kimi refresh error"
                if (t is KimiAuthException) onStatus?.invoke(accId, "warning", lastError)
                continue
            }

            val liveModels = runCatching { fetchAvailableModels(accessToken = accessToken) }.getOrDefault(emptyList())
            val spec = resolveChatSpec(model, liveModels)

            for (scenario in spec.scenarios) {
                var breakScenario = false
                for (base in KIMI_BASES) {
                    var concAttempt = 0
                    while (true) {
                        var retryConcurrency = false
                        val matchesLive = spec.matched != null && scenario == spec.matched.scenario
                        val allowEffort = matchesLive || scenario == "SCENARIO_K3"

                        // Match kimi.ai's exact camelCase protojson ChatRequestOptions (NO system_prompt).
                        val payload = buildJsonObject {
                            put("scenario", scenario)
                            if (matchesLive && !spec.kimiPlusId.isNullOrBlank()) {
                                put("kimiplusId", spec.kimiPlusId)
                            }
                            put(
                                "tools",
                                if (spec.enableSearch) buildJsonArray {
                                    add(
                                        buildJsonObject {
                                            put("type", "TOOL_TYPE_SEARCH")
                                            put("search", buildJsonObject { put("force", spec.forceSearch) })
                                        },
                                    )
                                } else JsonArray(emptyList()),
                            )
                            put(
                                "message",
                                buildJsonObject {
                                    put("role", "user")
                                    put(
                                        "blocks",
                                        buildJsonArray {
                                            add(
                                                buildJsonObject {
                                                    put("message_id", "")
                                                    put("text", buildJsonObject { put("content", promptText) })
                                                },
                                            )
                                        },
                                    )
                                    put("scenario", scenario)
                                },
                            )
                            put(
                                "options",
                                buildJsonObject {
                                    put("thinking", spec.thinking)
                                    if (matchesLive && !spec.upstreamModel.isNullOrBlank()) put("model", spec.upstreamModel)
                                    if (allowEffort && !spec.reasoningEffort.isNullOrBlank()) put("reasoningEffort", spec.reasoningEffort)
                                    if (matchesLive && !spec.contextLength.isNullOrBlank()) put("contextLength", spec.contextLength)
                                    if (matchesLive && !spec.speed.isNullOrBlank()) put("speed", spec.speed)
                                },
                            )
                        }.toString()

                        val req = Request.Builder()
                            .url("$base$KIMI_CHAT_PATH")
                            .post(encodeConnectRequest(payload).toRequestBody(connectMedia))
                            .withBrowserHeaders(base)
                            .header("Authorization", "Bearer $accessToken")
                            .header("X-Msh-Device-Id", deviceId)
                            .header("X-Msh-Session-Id", sessionId)
                            .header("Connect-Protocol-Version", "1")
                            .build()

                        val accOut = StringBuilder()
                        val accThink = StringBuilder()
                        var emittedAny = false

                        val callOk = try {
                            kimiStreamClient.newCall(req).execute().use { res ->
                                if (!res.isSuccessful) {
                                    val errBody = res.body.string()
                                    lastError = summarizeConnectHttpError(res.code, errBody)
                                    if (res.code == 401 || res.code == 403) {
                                        onStatus?.invoke(accId, "warning", lastError)
                                        breakScenario = true
                                    } else if (res.code == 429 || KIMI_CONCURRENCY_RE.containsMatchIn(lastError)) {
                                        if (KIMI_CONCURRENCY_RE.containsMatchIn(lastError)) {
                                            busyUntil[rawTok] = System.currentTimeMillis() + 20_000L
                                            if (concAttempt < maxConcRetries) {
                                                retryConcurrency = true
                                            } else {
                                                breakScenario = true
                                            }
                                        } else {
                                            quotaHit = true
                                            breakScenario = true
                                        }
                                    }
                                    return@use false
                                }

                                val stream = BufferedInputStream(res.body.byteStream())
                                val header = ByteArray(5)
                                while (true) {
                                    var readHeader = 0
                                    while (readHeader < 5) {
                                        val n = stream.read(header, readHeader, 5 - readHeader)
                                        if (n < 0) break
                                        readHeader += n
                                    }
                                    if (readHeader < 5) break
                                    val flags = header[0].toInt() and 0xFF
                                    val len = ByteBuffer.wrap(header, 1, 4).int
                                    if (len <= 0 || len > 8 * 1024 * 1024) break
                                    val bodyBytes = ByteArray(len)
                                    var readBody = 0
                                    while (readBody < len) {
                                        val n = stream.read(bodyBytes, readBody, len - readBody)
                                        if (n < 0) break
                                        readBody += n
                                    }
                                    if (readBody < len) break
                                    if ((flags and 0x80) != 0) continue

                                    val evtText = String(bodyBytes, StandardCharsets.UTF_8).trim()
                                    if (evtText.isEmpty()) continue
                                    val evt = runCatching { json.parseToJsonElement(evtText).jsonObject }.getOrNull() ?: continue

                                    evt["error"]?.let { errEl ->
                                        val eo = errEl as? JsonObject
                                        val msg = eo?.get("message")?.jsonPrimitive?.contentOrNull ?: "Kimi stream error"
                                        lastError = msg
                                        if (KIMI_CONCURRENCY_RE.containsMatchIn(msg)) {
                                            busyUntil[rawTok] = System.currentTimeMillis() + 20_000L
                                            if (!emittedAny && concAttempt < maxConcRetries) {
                                                retryConcurrency = true
                                            } else {
                                                breakScenario = true
                                            }
                                        } else if (msg.contains("quota", true) || msg.contains("credits", true)) {
                                            quotaHit = true
                                        }
                                        return@use emittedAny
                                    }
                                    if ((flags and 0x02) != 0) break

                                    val block = evt["block"] as? JsonObject ?: continue
                                    val thinkDelta = (block["think"] as? JsonObject)?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
                                    val textDelta = (block["text"] as? JsonObject)?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
                                    val chunk = buildString {
                                        if (thinkDelta.isNotEmpty() && spec.thinking) {
                                            accThink.append(thinkDelta)
                                            append(thinkDelta)
                                        }
                                        if (textDelta.isNotEmpty()) {
                                            accOut.append(textDelta)
                                            append(textDelta)
                                        }
                                    }
                                    if (chunk.isNotEmpty()) {
                                        emittedAny = true
                                        onDelta(chunk)
                                    }
                                }
                                emittedAny
                            }
                        } catch (t: Throwable) {
                            lastError = t.message ?: "Kimi connection error"
                            false
                        }

                        if (callOk) {
                            busyUntil.remove(rawTok)
                            onStatus?.invoke(accId, "active", null)
                            val inTok = max(1L, ceil(promptText.length / 3.8).toLong())
                            val outTok = max(1L, ceil((accOut.length + accThink.length) / 3.8).toLong())
                            return@withContext TurnStreamResult(
                                text = accOut.toString().ifBlank { accThink.toString() },
                                toolCalls = emptyList(),
                                usage = Usage(input = inTok, output = outTok),
                            )
                        }
                        if (retryConcurrency) {
                            concAttempt++
                            delay(4000L * concAttempt)
                            continue
                        }
                        break
                    }
                    if (breakScenario) break
                }
                if (breakScenario) break
            }

            if (quotaHit) exhaustedUntil[rawTok] = System.currentTimeMillis() + 10 * 60_000L
        }

        if (KIMI_CONCURRENCY_RE.containsMatchIn(lastError)) {
            error("Kimi hit Moonshot's open-chat limit across all ${usable.size} account(s). Wait ~30s for old streams to clear.")
        }
        error(lastError)
    }
}
