package app.sunless.mobile.engine

import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.Usage
import app.sunless.mobile.data.VaultCredential
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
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
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.Headers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

enum class AiStudioTier(val wire: String, val label: String) {
    FREE("free", "Free"),
    PLUS("plus", "AI Plus"),
    PRO("pro", "AI Pro"),
    ULTRA("ultra", "AI Ultra");

    companion object {
        fun fromString(raw: String?): AiStudioTier? = when (raw?.trim()?.lowercase()) {
            "free" -> FREE
            "plus" -> PLUS
            "pro" -> PRO
            "ultra" -> ULTRA
            else -> null
        }

        fun decodeBenefitTier(raw: JsonElement?): AiStudioTier {
            val arr = raw as? JsonArray ?: return FREE
            val code = (arr.getOrNull(0) as? JsonPrimitive)?.intOrNull ?: return FREE
            return when (code) {
                1 -> PRO
                2 -> ULTRA
                3 -> PLUS
                else -> FREE
            }
        }
    }
}

data class AiStudioStoredPayload(
    val cookie: String,
    val email: String? = null,
    val authuser: String = "0",
    val apiKey: String? = null,
)

data class AiStudioAccountCheckResult(
    val id: String,
    val name: String,
    val ok: Boolean,
    val active: Boolean = false,
    val models: List<String> = emptyList(),
    val tier: AiStudioTier = AiStudioTier.FREE,
    val tierLabel: String = "Free",
    val cooldownUntil: Long? = null,
    val cooldownReason: String? = null,
    val reason: String? = null,
)

data class AiStudioCheckSummary(
    val ok: Boolean,
    val working: Int,
    val total: Int,
    val models: List<String>,
    val results: List<AiStudioAccountCheckResult>,
)

data class AiStudioCooldown(val untilMs: Long, val reason: String)

sealed interface AiStudioTurnPart {
    data class Text(val text: String) : AiStudioTurnPart
    data class InlineData(val mimeType: String, val data: String) : AiStudioTurnPart
    data class FunctionCallPart(
        val name: String,
        val args: JsonObject,
        val id: String? = null,
        val thoughtSignature: String? = null,
    ) : AiStudioTurnPart
    data class FunctionResponsePart(
        val name: String,
        val response: JsonObject,
        val id: String? = null,
    ) : AiStudioTurnPart
}

data class AiStudioTurn(
    val role: String, // "user" | "assistant"
    val content: String? = null,
    val parts: List<AiStudioTurnPart>? = null,
)

data class AiStudioToolDeclaration(
    val name: String,
    val description: String,
    val parameters: JsonObject? = null,
)

data class AiStudioFunctionCall(
    val id: String? = null,
    val name: String,
    val args: JsonObject,
    val thoughtSignature: String? = null,
)

data class AiStudioImageOptions(
    val aspectRatio: String? = null,
    val imageSize: String? = null,
)

data class AiStudioFinishInfo(
    val reason: String,
    val message: String? = null,
    val promptBlocked: Boolean = false,
)

data class AiStudioExecutorRequest(
    val accountId: String,
    val cookie: String,
    val authuser: String,
    val email: String? = null,
    val model: String,
    val payloadJson: String,
    val bindingDigest: String,
    val uiSeedText: String,
    val onChunk: (String) -> Unit,
    val onStatus: ((Int) -> Unit)? = null,
    val onCookies: ((String) -> Unit)? = null,
)

data class AiStudioExecutorResult(
    val status: Int,
    val errorBody: String = "",
)

interface AiStudioExecutor {
    suspend fun execute(req: AiStudioExecutorRequest): AiStudioExecutorResult
    fun reset(accountId: String? = null) {}
}

/**
 * Pure Kotlin/OkHttp port of desktop/electron/auth/aistudio.ts with all desktop fixes baked in:
 * - gemini-helium (5 effort levels) + gemini-4-* + Nano Banana allowlist & tier gating
 * - normalizeSparseJson + nested multi-frame finishReason / usage / RPC error parsing
 * - Fixed finish codes (1..22) + block reasons
 * - Standalone thoughtSignature capture + skip_thought_signature_validator fallback
 * - Space-per-Part WAA bindingDigest (matching Google GenerateContent)
 * - Per-(accountId, model) 403 cooldowns + auto-retry on transient empty-thought/malformed-tool
 */
object AiStudioEngine {
    const val ORIGIN = "https://aistudio.google.com"
    const val RPC_BASE = "https://alkalimakersuite-pa.clients6.google.com/\$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService"
    private const val ROTATE_COOKIES_URL = "https://accounts.google.com/RotateCookies"
    private const val BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
    private const val KEY_CACHE_TTL_MS = 15L * 60_000L
    private const val COOLDOWN_MS = 10L * 60_000L

    val GATEWAY_MODELS: List<String> = listOf(
        "ais-gemini-helium",
        "ais-gemini-4-hydrogen",
        "ais-gemini-4-neon",
        "ais-gemini-4-carbon",
        "ais-gemini-4-argon",
        "ais-gemini-3.8-flash",
    )

    val IMAGE_FALLBACKS: List<String> = listOf(
        "ais-gemini-nano-banana-3",
        "ais-gemini-nano-banana-2.1",
        "ais-gemini-3-pro-image",
        "ais-gemini-3.1-flash-lite-image",
    )

    private val FINISH_REASONS: Map<Int, String> = mapOf(
        1 to "STOP",
        2 to "MAX_TOKENS",
        3 to "SAFETY",
        4 to "RECITATION",
        5 to "OTHER",
        6 to "LANGUAGE",
        7 to "BLOCKLIST",
        8 to "PROHIBITED_CONTENT",
        9 to "SPII",
        10 to "MALFORMED_FUNCTION_CALL",
        11 to "IMAGE_SAFETY",
        12 to "UNEXPECTED_TOOL_CALL",
        13 to "TOO_MANY_TOOL_CALLS",
        14 to "IMAGE_PROHIBITED_CONTENT",
        15 to "IMAGE_OTHER",
        16 to "NO_IMAGE",
        17 to "IMAGE_RECITATION",
        18 to "MISSING_THOUGHT_SIGNATURE",
        19 to "MALFORMED_RESPONSE",
        22 to "CONTINUATION",
    )

    private val BLOCK_REASONS: Map<Int, String> = mapOf(
        1 to "SAFETY",
        2 to "OTHER",
        3 to "BLOCKLIST",
        4 to "PROHIBITED_CONTENT",
        5 to "IMAGE_SAFETY",
    )

    private val LISTMODELS_CODE_TO_EFFORT: Map<Int, String> = mapOf(
        1 to "low",
        2 to "medium",
        3 to "high",
        4 to "minimal",
        5 to "xhigh",
        6 to "xhigh",
    )

    private val SCHEMA_TYPE_CODES: Map<String, Int> = mapOf(
        "string" to 1,
        "number" to 2,
        "integer" to 3,
        "boolean" to 4,
        "array" to 5,
        "object" to 6,
    )

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val protobufMedia = "application/json+protobuf".toMediaType()
    private val jsonMedia = "application/json".toMediaType()

    @Volatile
    private var cachedWebApiKey: Pair<String, Long>? = null
    private val exhaustedAccounts = ConcurrentHashMap<String, AiStudioCooldown>()
    private val exhaustedAccountModels = ConcurrentHashMap<String, AiStudioCooldown>()
    private val modelSupportedThinkingCodes = ConcurrentHashMap<String, Set<Int>>()

    @Volatile
    var executor: AiStudioExecutor? = null

    private fun modelCooldownKey(accountId: String, model: String): String =
        "$accountId:${ModelCatalog.resolveAiStudioUpstreamModel(model).upstreamModel.lowercase()}"

    fun getAccountCooldown(accountId: String): AiStudioCooldown? {
        val entry = exhaustedAccounts[accountId] ?: return null
        if (entry.untilMs <= System.currentTimeMillis()) {
            exhaustedAccounts.remove(accountId)
            return null
        }
        return entry
    }

    fun clearCooldownsForTest() {
        exhaustedAccounts.clear()
        exhaustedAccountModels.clear()
    }

    private fun estimateTokens(text: String): Long = ((text.length + 3) / 4).coerceAtLeast(1).toLong()

    fun parsePayload(rawToken: String): AiStudioStoredPayload {
        val trimmed = rawToken.trim()
        if (trimmed.startsWith("{")) {
            runCatching {
                val obj = json.parseToJsonElement(trimmed).jsonObject
                val cookie = obj["cookie"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (cookie.isNotEmpty()) {
                    val email = obj["email"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                    val rawAu = obj["authuser"]?.jsonPrimitive?.contentOrNull?.trim()
                    val au = if (!rawAu.isNullOrEmpty() && rawAu.all { it.isDigit() }) rawAu else "0"
                    val apiKey = obj["api_key"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                    return AiStudioStoredPayload(cookie, email, au, apiKey)
                }
            }
        }
        return AiStudioStoredPayload(cookie = trimmed, authuser = "0")
    }

    fun serializePayload(p: AiStudioStoredPayload): String = json.encodeToString(
        JsonObject.serializer(),
        buildJsonObject {
            put("cookie", p.cookie)
            if (!p.email.isNullOrBlank()) put("email", p.email)
            put("authuser", p.authuser.ifBlank { "0" })
            if (!p.apiKey.isNullOrBlank()) put("api_key", p.apiKey)
        },
    )

    internal fun parseCookiePairs(cookieHeader: String): LinkedHashMap<String, String> {
        val map = LinkedHashMap<String, String>()
        for (part in cookieHeader.split(';')) {
            val eq = part.indexOf('=')
            if (eq <= 0) continue
            val k = part.substring(0, eq).trim()
            val v = part.substring(eq + 1).trim()
            if (k.isNotEmpty() && v.isNotEmpty()) map[k] = v
        }
        return map
    }

    private fun formatCookiePairs(map: Map<String, String>): String =
        map.entries.joinToString("; ") { (k, v) -> "$k=$v" }

    private fun mergeResponseCookies(currentCookie: String, headers: Headers): Pair<String, Boolean> {
        val setCookies = headers.values("set-cookie")
        if (setCookies.isEmpty()) return currentCookie to false
        val map = parseCookiePairs(currentCookie)
        var changed = false
        for (sc in setCookies) {
            val first = sc.substringBefore(';')
            val eq = first.indexOf('=')
            if (eq <= 0) continue
            val name = first.substring(0, eq).trim()
            val value = first.substring(eq + 1).trim()
            if (name.isEmpty() || value.isEmpty() || value == "deleted") continue
            if (map[name] != value) {
                map[name] = value
                changed = true
            }
        }
        return if (changed) formatCookiePairs(map) to true else currentCookie to false
    }

    fun sha1Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-1").digest(text.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun sha256Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun computeSapisidHash(cookieHeader: String, origin: String = ORIGIN, nowSec: Long = System.currentTimeMillis() / 1000L): String? {
        val map = parseCookiePairs(cookieHeader)
        val parts = mutableListOf<String>()
        map["SAPISID"]?.let { parts += "SAPISIDHASH ${nowSec}_${sha1Hex("$nowSec $it $origin")}" }
        map["__Secure-1PAPISID"]?.let { parts += "SAPISID1PHASH ${nowSec}_${sha1Hex("$nowSec $it $origin")}" }
        map["__Secure-3PAPISID"]?.let { parts += "SAPISID3PHASH ${nowSec}_${sha1Hex("$nowSec $it $origin")}" }
        return parts.takeIf { it.isNotEmpty() }?.joinToString(" ")
    }

    private fun buildRpcHeaders(cookieHeader: String, authuser: String, apiKey: String): Headers {
        val b = Headers.Builder()
            .add("Content-Type", "application/json+protobuf")
            .add("Origin", ORIGIN)
            .add("Referer", "$ORIGIN/")
            .add("User-Agent", BROWSER_UA)
            .add("Cookie", cookieHeader)
            .add("X-Goog-Api-Key", apiKey)
            .add("X-Goog-AuthUser", authuser.ifBlank { "0" })
        computeSapisidHash(cookieHeader)?.let { b.add("Authorization", it) }
        return b.build()
    }

    internal fun extractMakerSuiteKey(text: String): String? {
        val wiu = Regex(""""WIu0Nc"\s*:\s*"(AIzaSy[A-Za-z0-9_-]{30,45})"""")
            .find(text)?.groupValues?.get(1)
        if (!wiu.isNullOrBlank()) return wiu
        val all = Regex("""AIzaSy[A-Za-z0-9_-]{30,45}""").findAll(text).map { it.value to it.range.first }.toList()
        if (all.isEmpty()) return null
        val clientsIdx = text.indexOf("clients6.google.com")
        if (clientsIdx >= 0) {
            return all.minByOrNull { (_, idx) -> kotlin.math.abs(idx - clientsIdx) }?.first
        }
        return all.last().first
    }

    suspend fun fetchWebApiKey(cookieHeader: String, storedKey: String? = null, forceRefresh: Boolean = false): String = withContext(Dispatchers.IO) {
        if (!forceRefresh && !storedKey.isNullOrBlank()) return@withContext storedKey
        val cached = cachedWebApiKey
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.second < KEY_CACHE_TTL_MS) {
            return@withContext cached.first
        }
        val req = Request.Builder()
            .url("$ORIGIN/")
            .header("Cookie", cookieHeader)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml")
            .header("Accept-Language", "en-US,en;q=0.9")
            .get()
            .build()
        runCatching {
            Net.client.newCall(req).execute().use { res ->
                if (res.isSuccessful) {
                    val html = res.body.string()
                    extractMakerSuiteKey(html)?.let { found ->
                        cachedWebApiKey = found to System.currentTimeMillis()
                        return@withContext found
                    }
                    val jsMatches = Regex("""src="([^"]*\/[^"]*\.js)"""").findAll(html)
                        .map { it.groupValues[1] }
                        .map { src ->
                            when {
                                src.startsWith("http") -> src
                                src.startsWith("/") -> "$ORIGIN$src"
                                else -> "$ORIGIN/$src"
                            }
                        }
                        .distinct()
                        .take(5)
                        .toList()
                    for (jsUrl in jsMatches) {
                        val jsReq = Request.Builder().url(jsUrl).header("User-Agent", BROWSER_UA).get().build()
                        runCatching {
                            Net.client.newCall(jsReq).execute().use { jsRes ->
                                if (jsRes.isSuccessful) {
                                    extractMakerSuiteKey(jsRes.body.string())?.let { found ->
                                        cachedWebApiKey = found to System.currentTimeMillis()
                                        return@withContext found
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if (!storedKey.isNullOrBlank()) return@withContext storedKey
        if (cached != null) return@withContext cached.first
        error("Could not extract AI Studio web client key")
    }

    suspend fun rotateGoogleCookies(cookieHeader: String, authuser: String = "0"): Pair<String, Boolean> = withContext(Dispatchers.IO) {
        val body = """[000,"-0000000000000000000"]""".toRequestBody(jsonMedia)
        val req = Request.Builder()
            .url(ROTATE_COOKIES_URL)
            .header("Content-Type", "application/json")
            .header("Origin", ORIGIN)
            .header("Referer", "$ORIGIN/")
            .header("User-Agent", BROWSER_UA)
            .header("Cookie", cookieHeader)
            .header("X-Goog-AuthUser", authuser.ifBlank { "0" })
            .post(body)
            .build()
        runCatching {
            Net.client.newCall(req).execute().use { res ->
                mergeResponseCookies(cookieHeader, res.headers)
            }
        }.getOrDefault(cookieHeader to false)
    }

    private fun normalizeEffort(raw: String?): String? = when (raw?.trim()?.lowercase()) {
        "minimal", "extra-low", "extra_low" -> "minimal"
        "low" -> "low"
        "medium" -> "medium"
        "high" -> "high"
        "xhigh", "extra-high", "extra_high", "max", "ultra" -> "xhigh"
        else -> null
    }

    private fun wireThinkingLevelCode(effort: String, upstreamModel: String): Int = when (effort) {
        "minimal" -> 4
        "low" -> 1
        "medium" -> 2
        "xhigh" -> {
            val supported = modelSupportedThinkingCodes[upstreamModel.lowercase()]
            if (supported != null && 5 !in supported) 3 else 6
        }
        else -> 3
    }

    private fun effortsForListModelsRow(bareModel: String, row: JsonArray): List<String> {
        if (ModelCatalog.isAiStudioImageModel(bareModel)) return emptyList()
        val caps = (row.getOrNull(64) as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.intOrNull }
        if (caps != null && 21 in caps) return emptyList()
        val thinkingMeta = row.getOrNull(71) as? JsonArray
        val rawLevels = (thinkingMeta?.getOrNull(6) as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.intOrNull }
            .orEmpty()
        if (rawLevels.isNotEmpty()) {
            modelSupportedThinkingCodes[bareModel.lowercase()] = rawLevels.toSet()
            val mapped = rawLevels.mapNotNull { LISTMODELS_CODE_TO_EFFORT[it] }.toSet()
            val ordered = ModelCatalog.AI_STUDIO_EFFORT_LEVELS.filter { it in mapped }
            if (ordered.isNotEmpty()) return ordered
        }
        if (!caps.isNullOrEmpty() && caps.none { it == 25 || it == 35 || it == 52 }) return emptyList()
        return ModelCatalog.aiStudioDefaultEffortsForModel(bareModel)
    }

    private fun expandVariants(bareModel: String, efforts: List<String>, out: MutableSet<String>) {
        val canon = "ais-$bareModel"
        if (efforts.isNotEmpty()) {
            efforts.forEach { out += "$canon-$it" }
        } else {
            out += canon
        }
    }

    fun isExcludedModel(id: String): Boolean {
        val clean = ModelCatalog.resolveAiStudioUpstreamModel(id).upstreamModel.lowercase()
        if (Regex("(?:embedding|embed|imagen|veo|genie|tts|audio|live|robotics|lyria|aqa|bisect|native-audio|computer-use|transcribe|omni)", RegexOption.IGNORE_CASE).containsMatchIn(clean)) {
            return true
        }
        return !(
            Regex("^gemini-4-[a-z0-9-]+$", RegexOption.IGNORE_CASE).matches(clean) ||
                clean == "gemini-helium" ||
                clean == "gemini-3.8-flash" ||
                clean == "gemini-nano-banana-3" ||
                clean == "gemini-nano-banana-2.1" ||
                clean == "gemini-3-pro-image" ||
                clean == "gemini-3.1-flash-lite-image"
            )
    }

    fun isModelAllowedForTier(id: String, tier: AiStudioTier, accessModes: List<Int>? = null): Boolean {
        val clean = ModelCatalog.resolveAiStudioUpstreamModel(id).upstreamModel.lowercase()
        if (isExcludedModel(clean)) return false
        if (clean == "gemini-4-carbon") return tier == AiStudioTier.ULTRA
        if (clean == "gemini-3.1-flash-lite-image") return tier == AiStudioTier.FREE || tier == AiStudioTier.PLUS
        if (clean in setOf("gemini-4-neon", "gemini-4-argon", "gemini-nano-banana-3", "gemini-nano-banana-2.1", "gemini-3-pro-image")) {
            return tier == AiStudioTier.PRO || tier == AiStudioTier.ULTRA
        }
        if (!accessModes.isNullOrEmpty()) {
            val hasPro = 3 in accessModes
            val hasUltra = 4 in accessModes
            if (hasUltra && !hasPro) return tier == AiStudioTier.ULTRA
            if (hasPro) return tier == AiStudioTier.PRO || tier == AiStudioTier.ULTRA
        }
        return true
    }

    fun modelsForTier(tier: AiStudioTier, candidates: List<String> = GATEWAY_MODELS + IMAGE_FALLBACKS): List<String> {
        val out = linkedSetOf<String>()
        for (c in candidates) {
            if (!isModelAllowedForTier(c, tier)) continue
            val (upstream, effort) = ModelCatalog.resolveAiStudioUpstreamModel(c)
            if (upstream.isEmpty()) continue
            if (effort != null) out += "ais-$upstream-$effort"
            else expandVariants(upstream, ModelCatalog.aiStudioDefaultEffortsForModel(upstream), out)
        }
        return out.toList()
    }

    fun collectModelIds(node: JsonElement?, out: MutableSet<String>, tier: AiStudioTier? = null) {
        if (node == null) return
        if (node is JsonPrimitive && node.isString) {
            val m = Regex("^models/(gemini-[a-z0-9._-]+)$", RegexOption.IGNORE_CASE).find(node.content)
            if (m != null) {
                val slug = m.groupValues[1]
                val allowed = if (tier != null) isModelAllowedForTier(slug, tier) else !isExcludedModel(slug)
                if (allowed) expandVariants(slug, ModelCatalog.aiStudioDefaultEffortsForModel(slug), out)
            }
            return
        }
        if (node is JsonArray) {
            val firstStr = (node.getOrNull(0) as? JsonPrimitive)?.contentOrNull
            val isRow = firstStr != null && firstStr.startsWith("models/") && node.size >= 20 && node.getOrNull(7) is JsonArray
            if (isRow) {
                val m = Regex("^models/(gemini-[a-z0-9._-]+)$", RegexOption.IGNORE_CASE).find(firstStr!!)
                if (m != null) {
                    val slug = m.groupValues[1]
                    val rawModes = (node.getOrNull(82) as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.intOrNull }
                    val allowed = if (tier != null) isModelAllowedForTier(slug, tier, rawModes) else !isExcludedModel(slug)
                    if (allowed) expandVariants(slug, effortsForListModelsRow(slug, node), out)
                }
                return
            }
            node.forEach { collectModelIds(it, out, tier) }
        }
    }

    private data class ErrorInfo(val reason: String, val authError: Boolean, val quota: Boolean, val keyInvalid: Boolean)

    private fun extractRpcErrorDetail(body: String): String {
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return ""
        runCatching {
            val arr = json.parseToJsonElement(normalizeSparseJson(trimmed)) as? JsonArray
            val msg = (arr?.getOrNull(1) as? JsonPrimitive)?.contentOrNull?.trim()
            if (!msg.isNullOrEmpty()) return msg.take(220)
        }
        return trimmed.replace(Regex("\\s+"), " ").take(220)
    }

    private fun classifyHttpError(status: Int, body: String): ErrorInfo {
        val lower = body.lowercase()
        val detail = extractRpcErrorDetail(body)
        val keyInvalid = listOf(
            "api_key_invalid", "api key not valid", "api_key_service_blocked",
            "api key expired", "has not been used in project", "unregistered callers",
        ).any { it in lower }
        if (status == 429 || "resource_exhausted" in lower || "quota" in lower) {
            return ErrorInfo("AI Studio rate limit reached (HTTP 429)${if (detail.isNotEmpty()) ": $detail" else ""}", false, true, keyInvalid)
        }
        if (status == 401 || "unauthenticated" in lower || "credentials_missing" in lower) {
            return ErrorInfo("AI Studio session expired — sign in again in Cookie stacker${if (detail.isNotEmpty()) " ($detail)" else ""}", true, false, keyInvalid)
        }
        if (status == 403) {
            if (keyInvalid) return ErrorInfo("AI Studio web client key rejected (HTTP 403)${if (detail.isNotEmpty()) ": $detail" else ""}", false, false, true)
            if ("workspace" in lower || "age" in lower || "not available in your" in lower) {
                return ErrorInfo("AI Studio restricted on this account (HTTP 403)${if (detail.isNotEmpty()) ": $detail" else ""}", true, false, false)
            }
            return ErrorInfo("AI Studio HTTP 403${if (detail.isNotEmpty()) ": $detail" else ""}", true, false, false)
        }
        return ErrorInfo("AI Studio returned HTTP $status${if (detail.isNotEmpty()) ": $detail" else ""}", false, false, keyInvalid)
    }

    private suspend fun fetchBenefitTier(cookieHeader: String, authuser: String, apiKey: String, fallback: AiStudioTier): AiStudioTier = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url("$RPC_BASE/GetAiStudioBenefitTier")
                .headers(buildRpcHeaders(cookieHeader, authuser, apiKey))
                .post("[]".toRequestBody(protobufMedia))
                .build()
            Net.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext fallback
                val txt = res.body?.string().orEmpty()
                AiStudioTier.decodeBenefitTier(json.parseToJsonElement(normalizeSparseJson(txt)))
            }
        }.getOrDefault(fallback)
    }

    suspend fun checkAccounts(
        creds: List<VaultCredential>,
        onStatus: ((String, String, String?) -> Unit)? = null,
        onRefreshToken: ((String, String) -> Unit)? = null,
        onMeta: ((String, Map<String, String>) -> Unit)? = null,
    ): AiStudioCheckSummary = withContext(Dispatchers.IO) {
        val results = mutableListOf<AiStudioAccountCheckResult>()
        var working = 0
        for (cred in creds) {
            val acc = cred.record
            val cd = getAccountCooldown(acc.id)
            var payload = parsePayload(cred.token)
            val storedTier = AiStudioTier.fromString(acc.meta["tier"]) ?: AiStudioTier.FREE
            try {
                var apiKey = fetchWebApiKey(payload.cookie, payload.apiKey)
                var resOk = false
                var tier = storedTier
                var models: List<String> = emptyList()
                var failReason: String? = null
                for (attempt in 0..1) {
                    val req = Request.Builder()
                        .url("$RPC_BASE/ListModels")
                        .headers(buildRpcHeaders(payload.cookie, payload.authuser, apiKey))
                        .post("[]".toRequestBody(protobufMedia))
                        .build()
                    val (code, bodyText, respHeaders) = Net.client.newCall(req).execute().use { r ->
                        Triple(r.code, r.body?.string().orEmpty(), r.headers)
                    }
                    val (nextCookie, cookieChanged) = mergeResponseCookies(payload.cookie, respHeaders)
                    if (cookieChanged) {
                        payload = payload.copy(cookie = nextCookie)
                        onRefreshToken?.invoke(acc.id, serializePayload(payload))
                    }
                    tier = fetchBenefitTier(payload.cookie, payload.authuser, apiKey, storedTier)
                    if (code in 200..299) {
                        if (apiKey != payload.apiKey) {
                            payload = payload.copy(apiKey = apiKey)
                            onRefreshToken?.invoke(acc.id, serializePayload(payload))
                        }
                        val discovered = linkedSetOf<String>()
                        runCatching { collectModelIds(json.parseToJsonElement(normalizeSparseJson(bodyText)), discovered, tier) }
                        models = if (discovered.isNotEmpty()) discovered.toList() else modelsForTier(tier)
                        resOk = true
                        break
                    }
                    val info = classifyHttpError(code, bodyText)
                    if ((info.keyInvalid || code == 403) && attempt == 0) {
                        val refreshed = fetchWebApiKey(payload.cookie, null, forceRefresh = true)
                        if (refreshed != apiKey) {
                            apiKey = refreshed
                            payload = payload.copy(apiKey = apiKey)
                            onRefreshToken?.invoke(acc.id, serializePayload(payload))
                            continue
                        }
                    }
                    if (code == 401 && attempt == 0) {
                        val (rotCookie, changed) = rotateGoogleCookies(payload.cookie, payload.authuser)
                        if (changed) {
                            payload = payload.copy(cookie = rotCookie)
                            onRefreshToken?.invoke(acc.id, serializePayload(payload))
                            continue
                        }
                    }
                    failReason = info.reason
                    break
                }
                if (resOk) {
                    working++
                    onStatus?.invoke(acc.id, "active", null)
                    onMeta?.invoke(acc.id, mapOf("model_count" to models.size.toString(), "tier" to tier.wire, "tier_label" to tier.label))
                    results += AiStudioAccountCheckResult(
                        id = acc.id,
                        name = acc.name,
                        ok = true,
                        active = acc.active,
                        models = models,
                        tier = tier,
                        tierLabel = tier.label,
                        cooldownUntil = cd?.untilMs,
                        cooldownReason = cd?.reason,
                    )
                } else {
                    onStatus?.invoke(acc.id, "warning", failReason)
                    results += AiStudioAccountCheckResult(
                        id = acc.id,
                        name = acc.name,
                        ok = false,
                        active = acc.active,
                        tier = tier,
                        tierLabel = tier.label,
                        cooldownUntil = cd?.untilMs,
                        cooldownReason = cd?.reason,
                        reason = failReason ?: "AI Studio session check failed",
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val reason = e.message ?: e.javaClass.simpleName
                onStatus?.invoke(acc.id, "warning", reason)
                results += AiStudioAccountCheckResult(
                    id = acc.id,
                    name = acc.name,
                    ok = false,
                    active = acc.active,
                    cooldownUntil = cd?.untilMs,
                    cooldownReason = cd?.reason,
                    reason = reason,
                )
            }
        }
        val pinnedReady = results.firstOrNull { it.active && it.ok }
        val firstReady = results.firstOrNull { it.ok }
        val selectedModels = pinnedReady?.models?.takeIf { it.isNotEmpty() }
            ?: firstReady?.models?.takeIf { it.isNotEmpty() }
            ?: if (working > 0) modelsForTier(AiStudioTier.FREE) else emptyList()
        AiStudioCheckSummary(ok = working > 0, working = working, total = creds.size, models = selectedModels, results = results)
    }

    /** Normalizes Google sparse JSON arrays (`[,1]`, `[1,,2]`, `[1,]`) into valid JSON with `null` slots. */
    fun normalizeSparseJson(raw: String): String {
        val sb = StringBuilder(raw.length + 16)
        var inString = false
        var escaped = false
        var prevToken = '\u0000'
        for (ch in raw) {
            if (inString) {
                sb.append(ch)
                if (escaped) escaped = false
                else if (ch == '\\') escaped = true
                else if (ch == '"') inString = false
                continue
            }
            if (ch == '"') {
                inString = true
                prevToken = '"'
                sb.append(ch)
                continue
            }
            if ((ch == ',' && (prevToken == '[' || prevToken == ',')) || (ch == ']' && prevToken == ',')) {
                sb.append("null")
            }
            sb.append(ch)
            if (ch != ' ' && ch != '\t' && ch != '\n' && ch != '\r') prevToken = ch
        }
        return sb.toString()
    }

    /** Incremental parser for streaming JSON+protobuf response frames. */
    class JsonStreamFrameParser {
        private val buf = StringBuilder()
        private var startedOuterArray = false
        private var depth = 0
        private var inString = false
        private var escaped = false
        private var frameStart = -1

        fun push(chunk: String): List<JsonElement> {
            if (chunk.isEmpty()) return emptyList()
            val baseOffset = buf.length
            buf.append(chunk)
            val out = mutableListOf<JsonElement>()
            for (i in baseOffset until buf.length) {
                val ch = buf[i]
                if (inString) {
                    if (escaped) escaped = false
                    else if (ch == '\\') escaped = true
                    else if (ch == '"') inString = false
                    continue
                }
                if (ch == '"') {
                    inString = true
                    continue
                }
                if (!startedOuterArray && depth == 0) {
                    if (ch == '[') {
                        startedOuterArray = true
                        depth = 1
                    } else if (ch == '{') {
                        depth = 1
                        frameStart = i
                    }
                    continue
                }
                if (ch == '[' || ch == '{') {
                    if (startedOuterArray && depth == 1) frameStart = i
                    depth++
                    continue
                }
                if (ch == ']' || ch == '}') {
                    depth--
                    if (startedOuterArray && depth == 1 && frameStart >= 0) {
                        val slice = buf.substring(frameStart, i + 1)
                        frameStart = -1
                        runCatching { out += json.parseToJsonElement(normalizeSparseJson(slice)) }
                    } else if (depth == 0) {
                        if (!startedOuterArray && frameStart >= 0) {
                            val slice = buf.substring(frameStart, i + 1)
                            frameStart = -1
                            runCatching { out += json.parseToJsonElement(normalizeSparseJson(slice)) }
                        }
                        startedOuterArray = false
                    }
                }
            }
            if (frameStart < 0 && buf.length > 4096) {
                buf.setLength(0)
            } else if (frameStart > 4096) {
                buf.delete(0, frameStart)
                frameStart = 0
            }
            return out
        }
    }

    private fun isSingleResponseFrame(frame: JsonArray): Boolean {
        val f0 = frame.getOrNull(0)
        if (f0 == null || f0 is JsonNull) return true
        if (f0 is JsonPrimitive && !f0.isString && f0.intOrNull != null) return true
        val meta = frame.getOrNull(2) as? JsonArray
        if (meta != null && (meta.getOrNull(0)?.let { it is JsonPrimitive && it.intOrNull != null } == true ||
                meta.getOrNull(1)?.let { it is JsonPrimitive && it.intOrNull != null } == true)
        ) return true
        val cands = f0 as? JsonArray ?: return false
        val cand0 = cands.getOrNull(0) as? JsonArray ?: return false
        val role1 = (cand0.getOrNull(1) as? JsonPrimitive)?.contentOrNull
        if (role1 == "model" || role1 == "user") return true
        val content = cand0.getOrNull(0) as? JsonArray ?: return false
        val role = (content.getOrNull(1) as? JsonPrimitive)?.contentOrNull
        return role == "model" || role == "user"
    }

    private fun forEachResponseItem(frame: JsonElement, fn: (JsonArray) -> Unit) {
        val arr = frame as? JsonArray ?: return
        if (isSingleResponseFrame(arr)) {
            fn(arr)
            return
        }
        for (child in arr) {
            if (child is JsonArray) forEachResponseItem(child, fn)
        }
    }

    fun updateUsageFromFrame(frame: JsonElement, cur: Usage): Usage {
        var inp = cur.input
        var out = cur.output
        forEachResponseItem(frame) { item ->
            val meta = item.getOrNull(2) as? JsonArray ?: return@forEachResponseItem
            (meta.getOrNull(0) as? JsonPrimitive)?.longOrNull?.let { if (it > inp) inp = it }
            (meta.getOrNull(1) as? JsonPrimitive)?.longOrNull?.let { if (it > out) out = it }
        }
        return if (inp != cur.input || out != cur.output) cur.copy(input = inp, output = out) else cur
    }

    fun extractFinishReasonFromFrame(frame: JsonElement): AiStudioFinishInfo? {
        var found: AiStudioFinishInfo? = null
        forEachResponseItem(frame) { item ->
            val f0 = item.getOrNull(0)
            val f1 = item.getOrNull(1) as? JsonArray
            if ((f0 == null || f0 is JsonNull) && f1 != null) {
                val code = (f1.getOrNull(0) as? JsonPrimitive)?.intOrNull
                if (code != null && code > 0) {
                    val reason = BLOCK_REASONS[code] ?: "BLOCK_$code"
                    val msg = (f1.getOrNull(2) as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                    found = AiStudioFinishInfo(reason, msg, promptBlocked = code == 1 || code == 3 || code == 4)
                    return@forEachResponseItem
                }
            }
            val cands = f0 as? JsonArray ?: return@forEachResponseItem
            val cand0 = cands.getOrNull(0) as? JsonArray ?: return@forEachResponseItem
            val code = (cand0.getOrNull(1) as? JsonPrimitive)?.intOrNull
            if (code != null && code > 0) {
                val msg = (cand0.getOrNull(3) as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                found = AiStudioFinishInfo(FINISH_REASONS[code] ?: "CODE_$code", msg)
            }
        }
        return found
    }

    private fun extractRpcErrorFromFrame(frame: JsonElement): Pair<Int, String>? {
        var found: Pair<Int, String>? = null
        forEachResponseItem(frame) { item ->
            if (item.size < 2) return@forEachResponseItem
            val code = (item.getOrNull(0) as? JsonPrimitive)?.intOrNull
            val msg = (item.getOrNull(1) as? JsonPrimitive)?.contentOrNull?.trim()
            if (code != null && code > 0 && !msg.isNullOrEmpty()) found = code to msg
        }
        return found
    }

    fun extractPartsFromFrame(frame: JsonElement): Pair<String, String> {
        val text = StringBuilder()
        val thought = StringBuilder()
        fun walk(node: JsonElement) {
            val arr = node as? JsonArray ?: return
            if (arr.size >= 2) {
                val a0 = arr[0]
                val a1 = arr[1]
                if ((a0 is JsonNull) && a1 is JsonPrimitive && a1.isString && a1.content.isNotEmpty() && !a1.content.startsWith("models/")) {
                    val f12 = arr.getOrNull(12) as? JsonPrimitive
                    val isThought = f12?.intOrNull == 1 || f12?.booleanOrNull == true
                    if (isThought) thought.append(a1.content) else text.append(a1.content)
                    return
                }
            }
            for (child in arr) if (child is JsonArray) walk(child)
        }
        walk(frame)
        return text.toString() to thought.toString()
    }

    fun extractImagesFromFrame(frame: JsonElement): List<GeneratedImage> {
        val images = mutableListOf<GeneratedImage>()
        fun walk(node: JsonElement) {
            val arr = node as? JsonArray ?: return
            val blob = arr.getOrNull(2) as? JsonArray
            if (blob != null && blob.size >= 2) {
                val mime = (blob[0] as? JsonPrimitive)?.contentOrNull
                val data = (blob[1] as? JsonPrimitive)?.contentOrNull
                if (!mime.isNullOrEmpty() && mime.startsWith("image/") && !data.isNullOrEmpty()) {
                    images += GeneratedImage(base64 = data, mime = mime)
                    return
                }
            }
            for (child in arr) if (child is JsonArray) walk(child)
        }
        walk(frame)
        return images
    }

    fun encodeWireValue(value: JsonElement?): JsonArray = when (value) {
        null, JsonNull -> buildJsonArray { add(JsonPrimitive(0)) }
        is JsonPrimitive -> when {
            value.isString -> buildJsonArray { add(JsonNull); add(JsonNull); add(value) }
            value.booleanOrNull != null -> buildJsonArray { add(JsonNull); add(JsonNull); add(JsonNull); add(value) }
            value.doubleOrNull != null -> buildJsonArray { add(JsonNull); add(value) }
            else -> buildJsonArray { add(JsonNull); add(JsonNull); add(JsonPrimitive(value.content)) }
        }
        is JsonArray -> buildJsonArray {
            repeat(5) { add(JsonNull) }
            add(buildJsonArray { add(buildJsonArray { value.forEach { add(encodeWireValue(it)) } }) })
        }
        is JsonObject -> buildJsonArray {
            repeat(4) { add(JsonNull) }
            add(encodeWireStruct(value))
        }
    }

    fun encodeWireStruct(obj: JsonObject?): JsonArray = buildJsonArray {
        add(buildJsonArray {
            if (obj != null) {
                obj.keys.sorted().forEach { k ->
                    add(buildJsonArray { add(JsonPrimitive(k)); add(encodeWireValue(obj[k])) })
                }
            }
        })
    }

    private fun decodeWireValue(raw: JsonElement?): JsonElement {
        val arr = raw as? JsonArray ?: return JsonNull
        if ((arr.getOrNull(0) as? JsonPrimitive)?.intOrNull == 0) return JsonNull
        (arr.getOrNull(1) as? JsonPrimitive)?.let { if (!it.isString && it.doubleOrNull != null) return it }
        (arr.getOrNull(2) as? JsonPrimitive)?.let { if (it.isString) return it }
        (arr.getOrNull(3) as? JsonPrimitive)?.let { if (it.booleanOrNull != null) return it }
        (arr.getOrNull(4) as? JsonArray)?.let { return decodeWireStruct(it) }
        val listWrap = (arr.getOrNull(5) as? JsonArray)?.getOrNull(0) as? JsonArray
        if (listWrap != null) return buildJsonArray { listWrap.forEach { add(decodeWireValue(it)) } }
        return JsonNull
    }

    fun decodeWireStruct(raw: JsonElement?): JsonObject {
        val outer = (raw as? JsonArray)?.getOrNull(0) as? JsonArray ?: return buildJsonObject {}
        return buildJsonObject {
            for (entry in outer) {
                val pair = entry as? JsonArray ?: continue
                val key = (pair.getOrNull(0) as? JsonPrimitive)?.contentOrNull ?: continue
                put(key, decodeWireValue(pair.getOrNull(1)))
            }
        }
    }

    private fun trimWireArray(items: List<JsonElement>): JsonArray {
        var end = items.size
        while (end > 0 && items[end - 1] is JsonNull) end--
        return buildJsonArray { for (i in 0 until end) add(items[i]) }
    }

    private fun encodePlaygroundSchema(schema: JsonObject?): JsonArray {
        val s = schema ?: buildJsonObject { put("type", "object"); put("properties", buildJsonObject {}) }
        val typeEl = s["type"]
        val rawType = when {
            typeEl is JsonArray -> typeEl.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.firstOrNull { it != "null" } ?: "string"
            typeEl is JsonPrimitive && typeEl.isString -> typeEl.content
            s.containsKey("properties") -> "object"
            s.containsKey("items") -> "array"
            else -> "string"
        }
        val typeCode = SCHEMA_TYPE_CODES[rawType.lowercase()] ?: 1
        val nullable = (s["nullable"] as? JsonPrimitive)?.booleanOrNull == true ||
            (typeEl is JsonArray && typeEl.any { (it as? JsonPrimitive)?.contentOrNull?.equals("null", true) == true })
        val slots = MutableList<JsonElement>(8) { JsonNull }
        slots[0] = JsonPrimitive(typeCode)
        (s["format"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }?.let { slots[1] = JsonPrimitive(it) }
        (s["description"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }?.let { slots[2] = JsonPrimitive(it) }
        if (nullable) slots[3] = JsonPrimitive(true)
        (s["enum"] as? JsonArray)?.takeIf { it.isNotEmpty() }?.let { enumArr ->
            slots[4] = buildJsonArray { enumArr.forEach { add(JsonPrimitive((it as? JsonPrimitive)?.content ?: it.toString())) } }
        }
        if (typeCode == 5) {
            slots[5] = encodePlaygroundSchema(s["items"] as? JsonObject)
        }
        if (typeCode == 6) {
            val props = s["properties"] as? JsonObject ?: buildJsonObject {}
            slots[6] = buildJsonArray {
                props.entries.forEach { (k, v) ->
                    add(buildJsonArray { add(JsonPrimitive(k)); add(encodePlaygroundSchema(v as? JsonObject)) })
                }
            }
            (s["required"] as? JsonArray)?.takeIf { it.isNotEmpty() }?.let { reqArr ->
                val list = reqArr.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
                if (list.isNotEmpty()) slots[7] = buildJsonArray { list.forEach { add(JsonPrimitive(it)) } }
            }
        }
        return trimWireArray(slots)
    }

    fun encodeTools(tools: List<AiStudioToolDeclaration>): JsonArray = buildJsonArray {
        add(buildJsonArray {
            add(JsonNull)
            add(buildJsonArray {
                tools.forEach { t ->
                    add(buildJsonArray {
                        add(JsonPrimitive(t.name))
                        add(JsonPrimitive(t.description.ifBlank { t.name }))
                        add(encodePlaygroundSchema(t.parameters))
                    })
                }
            })
        })
    }

    fun extractFunctionCallsFromFrame(frame: JsonElement): List<AiStudioFunctionCall> {
        val calls = mutableListOf<AiStudioFunctionCall>()
        val seen = mutableSetOf<String>()
        var fallbackSignature: String? = null
        fun walk(node: JsonElement) {
            val arr = node as? JsonArray ?: return
            val sig14 = (arr.getOrNull(14) as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
            if (sig14 != null && fallbackSignature == null) fallbackSignature = sig14
            val fc = arr.getOrNull(10) as? JsonArray
            val name = (fc?.getOrNull(0) as? JsonPrimitive)?.contentOrNull
            if (!name.isNullOrEmpty()) {
                val args = decodeWireStruct(fc?.getOrNull(1))
                val id = (fc?.getOrNull(2) as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
                val thoughtSig = sig14 ?: fallbackSignature
                val key = "${id.orEmpty()}:$name:$args"
                if (seen.add(key)) calls += AiStudioFunctionCall(id = id, name = name, args = args, thoughtSignature = thoughtSig)
                return
            }
            for (child in arr) if (child is JsonArray) walk(child)
        }
        walk(frame)
        if (fallbackSignature != null) {
            for (i in calls.indices) {
                if (calls[i].thoughtSignature == null) calls[i] = calls[i].copy(thoughtSignature = fallbackSignature)
            }
        }
        return calls
    }

    fun encodeTurnPart(part: AiStudioTurnPart): JsonArray = when (part) {
        is AiStudioTurnPart.Text -> buildJsonArray { add(JsonNull); add(JsonPrimitive(part.text)) }
        is AiStudioTurnPart.InlineData -> buildJsonArray {
            add(JsonNull); add(JsonNull)
            add(buildJsonArray { add(JsonPrimitive(part.mimeType)); add(JsonPrimitive(part.data)) })
        }
        is AiStudioTurnPart.FunctionCallPart -> {
            val slots = MutableList<JsonElement>(15) { JsonNull }
            slots[10] = buildJsonArray {
                add(JsonPrimitive(part.name))
                add(encodeWireStruct(part.args))
                if (!part.id.isNullOrEmpty()) add(JsonPrimitive(part.id))
            }
            slots[14] = JsonPrimitive(part.thoughtSignature?.takeIf { it.isNotEmpty() } ?: "skip_thought_signature_validator")
            JsonArray(slots)
        }
        is AiStudioTurnPart.FunctionResponsePart -> {
            val slots = MutableList<JsonElement>(12) { JsonNull }
            slots[11] = buildJsonArray {
                add(JsonPrimitive(part.name))
                add(encodeWireStruct(part.response))
                if (!part.id.isNullOrEmpty()) add(JsonPrimitive(part.id))
            }
            JsonArray(slots)
        }
    }

    /** Space-per-Part WAA binding prompt matching Google GenerateContent (including empty slots for tool parts). */
    fun buildBindingPrompt(turns: List<AiStudioTurn>): String {
        val segs = turns.flatMap { t ->
            val p = t.parts
            if (!p.isNullOrEmpty()) {
                p.map { part ->
                    when (part) {
                        is AiStudioTurnPart.Text -> part.text
                        is AiStudioTurnPart.InlineData -> part.data
                        else -> ""
                    }
                }
            } else {
                listOf(t.content.orEmpty())
            }
        }
        val joined = segs.joinToString(" ")
        return if (joined.isNotBlank()) joined else "."
    }

    fun buildGenerateContentPayload(
        model: String,
        system: String,
        turns: List<AiStudioTurn>,
        imageOpts: AiStudioImageOptions? = null,
        reasoningEffort: String? = null,
        tools: List<AiStudioToolDeclaration>? = null,
    ): JsonArray {
        val (cleanModel, suffixEffort) = ModelCatalog.resolveAiStudioUpstreamModel(model)
        val isImage = ModelCatalog.isAiStudioImageModel(cleanModel)
        val effectiveEffort = normalizeEffort(reasoningEffort) ?: suffixEffort

        val contents = buildJsonArray {
            turns.forEach { t ->
                val encodedParts = if (!t.parts.isNullOrEmpty()) {
                    buildJsonArray { t.parts.forEach { add(encodeTurnPart(it)) } }
                } else {
                    buildJsonArray { add(buildJsonArray { add(JsonNull); add(JsonPrimitive(t.content.orEmpty())) }) }
                }
                add(buildJsonArray {
                    add(encodedParts)
                    add(JsonPrimitive(if (t.role == "assistant") "model" else "user"))
                })
            }
        }
        val safety = buildJsonArray {
            listOf(7, 8, 9, 10).forEach { cat ->
                add(buildJsonArray { add(JsonNull); add(JsonNull); add(JsonPrimitive(cat)); add(JsonPrimitive(5)) })
            }
        }
        val genConfig: JsonArray = if (isImage) {
            val slots = MutableList<JsonElement>(27) { JsonNull }
            slots[14] = buildJsonArray { add(JsonPrimitive(2)); add(JsonPrimitive(1)) }
            if (!imageOpts?.aspectRatio.isNullOrBlank() || !imageOpts?.imageSize.isNullOrBlank()) {
                slots[26] = buildJsonArray {
                    add(if (!imageOpts?.aspectRatio.isNullOrBlank()) JsonPrimitive(imageOpts!!.aspectRatio!!) else JsonNull)
                    if (!imageOpts?.imageSize.isNullOrBlank()) add(JsonPrimitive(imageOpts!!.imageSize!!))
                }
            }
            trimWireArray(slots)
        } else {
            val slots = MutableList<JsonElement>(17) { JsonNull }
            slots[3] = JsonPrimitive(65536)
            if (effectiveEffort != null) {
                slots[16] = buildJsonArray {
                    add(JsonPrimitive(1)); add(JsonNull); add(JsonNull)
                    add(JsonPrimitive(wireThinkingLevelCode(effectiveEffort, cleanModel)))
                }
            } else if (Regex("2\\.5|3|4|thinking|pro|hydrogen|neon|argon|carbon|helium", RegexOption.IGNORE_CASE).containsMatchIn(cleanModel)) {
                slots[16] = buildJsonArray { add(JsonPrimitive(1)) }
            }
            trimWireArray(slots)
        }

        val req = MutableList<JsonElement>(11) { JsonNull }
        req[0] = JsonPrimitive("models/$cleanModel")
        req[1] = contents
        req[2] = safety
        req[3] = genConfig
        if (system.isNotBlank()) {
            req[5] = buildJsonArray {
                add(buildJsonArray { add(buildJsonArray { add(JsonNull); add(JsonPrimitive(system.trim())) }) })
                add(JsonPrimitive("user"))
            }
        }
        if (isImage) {
            req[6] = buildJsonArray { add(buildJsonArray { add(JsonNull); add(JsonNull); add(JsonNull); add(buildJsonArray { add(JsonNull); add(buildJsonArray {}) }) }) }
        } else if (!tools.isNullOrEmpty()) {
            req[6] = encodeTools(tools)
        }
        req[10] = JsonPrimitive(1)
        return JsonArray(req)
    }

    private fun formatEmptyReplyDiagnostic(model: String, finishReason: String, sawThought: Boolean, detail: String): String {
        val clean = ModelCatalog.stripAiStudioModelPrefix(model).ifBlank { model }
        val code = finishReason.uppercase()
        val suffix = if (detail.isNotBlank()) " ($detail)" else ""
        if (Regex("^(?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT|BLOCK_\\d+)$").matches(code)) {
            return "AI Studio ($clean) blocked the response via content filter ($code)$suffix. Regenerate or rephrase."
        }
        if (code == "MAX_TOKENS" && sawThought) {
            return "AI Studio ($clean) ran out of output tokens while thinking (MAX_TOKENS). Lower thinking effort or retry."
        }
        if (code in setOf("MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "MALFORMED_RESPONSE", "MISSING_THOUGHT_SIGNATURE")) {
            return "AI Studio ($clean) stopped with $code$suffix before returning visible text. Retry to regenerate."
        }
        if (sawThought) {
            return "AI Studio ($clean) finished thinking but returned no visible reply${if (code.isNotEmpty() && code != "STOP") " ($code)" else ""}. Retry or switch models."
        }
        return if (code.isNotEmpty() && code != "STOP") "AI Studio ($clean) returned an empty response ($code)$suffix." else "AI Studio returned an empty response"
    }

    suspend fun streamStep(
        accounts: List<VaultCredential>,
        model: String,
        system: String,
        turns: List<AiStudioTurn>,
        tools: List<AiStudioToolDeclaration>? = null,
        imageOpts: AiStudioImageOptions? = null,
        reasoningEffort: String? = null,
        onText: suspend (String) -> Unit,
        onReasoning: ((String) -> Unit)? = null,
        onRetryReset: (() -> Unit)? = null,
        onToolCall: ((AiStudioFunctionCall) -> Unit)? = null,
        onImage: ((GeneratedImage) -> Unit)? = null,
        onAccountStatus: ((String, String, String?) -> Unit)? = null,
        onRefreshToken: ((String, String) -> Unit)? = null,
    ): Usage {
        val activePool = accounts.filter { it.record.status != "warning" }.ifEmpty { accounts }
        if (activePool.isEmpty()) error("No AI Studio accounts stacked in Cookie stacker")
        val exec = executor ?: error("AI Studio WebView runtime is not initialized")

        val now = System.currentTimeMillis()
        val pinnedFirst = activePool.sortedByDescending { if (it.record.active) 1 else 0 }
        val tierMatched = pinnedFirst.filter { acc ->
            val t = AiStudioTier.fromString(acc.record.meta["tier"])
            t == null || isModelAllowedForTier(model, t)
        }.ifEmpty { pinnedFirst }
        val ordered = tierMatched.filter { acc ->
            (exhaustedAccounts[acc.record.id]?.untilMs ?: 0L) <= now &&
                (exhaustedAccountModels[modelCooldownKey(acc.record.id, model)]?.untilMs ?: 0L) <= now
        }.ifEmpty { tierMatched }

        val payloadJson = json.encodeToString(JsonArray.serializer(), buildGenerateContentPayload(model, system, turns, imageOpts, reasoningEffort, tools))
        val bindingDigest = sha256Hex(buildBindingPrompt(turns))
        val lastTurn = turns.lastOrNull()
        val lastText = lastTurn?.parts?.mapNotNull { (it as? AiStudioTurnPart.Text)?.text }?.joinToString(" ")?.takeIf { it.isNotBlank() }
            ?: lastTurn?.content.orEmpty()
        val uiSeedText = lastText.replace(Regex("\\s+"), " ").trim().take(80).ifEmpty { "." }

        var usage = Usage(input = estimateTokens(system + turns.joinToString("\n") { it.content.orEmpty() }))
        var emittedAny = false
        var lastError = "AI Studio inference failed across all stacked accounts"

        for (cred in ordered) {
            val acc = cred.record
            var stored = parsePayload(cred.token)
            for (attempt in 0..1) {
                val parser = JsonStreamFrameParser()
                val emittedText = StringBuilder()
                val emittedThought = StringBuilder()
                var emittedThisTry = false
                var finishReason = ""
                var finishDetail = ""
                var promptBlocked = false
                var rpcError: Pair<Int, String>? = null
                val pendingTextChunks = mutableListOf<String>()

                fun processFrames(frames: List<JsonElement>) {
                    for (frame in frames) {
                        extractRpcErrorFromFrame(frame)?.let { rpcError = it }
                        extractFinishReasonFromFrame(frame)?.let { fr ->
                            finishReason = fr.reason
                            if (!fr.message.isNullOrBlank()) finishDetail = fr.message
                            if (fr.promptBlocked) promptBlocked = true
                        }
                        usage = updateUsageFromFrame(frame, usage)
                        val (txt, th) = extractPartsFromFrame(frame)
                        if (th.isNotEmpty()) {
                            emittedThought.append(th)
                            onReasoning?.invoke(th)
                        }
                        if (txt.isNotEmpty()) {
                            emittedAny = true
                            emittedThisTry = true
                            emittedText.append(txt)
                            pendingTextChunks += txt
                        }
                        extractFunctionCallsFromFrame(frame).forEach { tc ->
                            emittedAny = true
                            emittedThisTry = true
                            onToolCall?.invoke(tc)
                        }
                        extractImagesFromFrame(frame).forEach { img ->
                            emittedAny = true
                            emittedThisTry = true
                            onImage?.invoke(img)
                        }
                    }
                }

                try {
                    val res = exec.execute(
                        AiStudioExecutorRequest(
                            accountId = acc.id,
                            cookie = stored.cookie,
                            authuser = stored.authuser,
                            email = stored.email,
                            model = model,
                            payloadJson = payloadJson,
                            bindingDigest = bindingDigest,
                            uiSeedText = uiSeedText,
                            onChunk = { chunk -> processFrames(parser.push(chunk)) },
                            onCookies = { nextCookie ->
                                if (nextCookie.isNotBlank() && nextCookie != stored.cookie) {
                                    stored = stored.copy(cookie = nextCookie)
                                    onRefreshToken?.invoke(acc.id, serializePayload(stored))
                                }
                            },
                        ),
                    )
                    for (t in pendingTextChunks) onText(t)

                    if (res.status >= 400) {
                        val info = classifyHttpError(res.status, res.errorBody)
                        lastError = info.reason
                        if (res.status == 401 && attempt == 0) {
                            val (rotCookie, changed) = rotateGoogleCookies(stored.cookie, stored.authuser)
                            if (changed) {
                                stored = stored.copy(cookie = rotCookie)
                                onRefreshToken?.invoke(acc.id, serializePayload(stored))
                            }
                            exec.reset(acc.id)
                            continue
                        }
                        val isPerm = res.status == 403 && !info.keyInvalid && !Regex("workspace|age|not available in your", RegexOption.IGNORE_CASE).containsMatchIn(res.errorBody)
                        if (isPerm && !isModelAllowedForTier(model, AiStudioTier.FREE)) {
                            exhaustedAccountModels[modelCooldownKey(acc.id, model)] = AiStudioCooldown(System.currentTimeMillis() + COOLDOWN_MS, info.reason)
                        } else if (info.authError) {
                            onAccountStatus?.invoke(acc.id, "warning", info.reason)
                            exec.reset(acc.id)
                        }
                        if (info.quota) exhaustedAccounts[acc.id] = AiStudioCooldown(System.currentTimeMillis() + COOLDOWN_MS, info.reason)
                        break
                    }

                    if (emittedThisTry) {
                        onAccountStatus?.invoke(acc.id, "active", null)
                        return usage.copy(output = maxOf(usage.output, estimateTokens(emittedText.toString() + emittedThought.toString())))
                    }

                    rpcError?.let { (code, msg) ->
                        val mapped = when (code) { 16 -> 401; 8 -> 429; 7 -> 403; else -> 500 }
                        val info = classifyHttpError(mapped, "[$code,\"$msg\"]")
                        lastError = info.reason
                        val isPerm = mapped == 403 && !info.keyInvalid && !Regex("workspace|age|not available in your", RegexOption.IGNORE_CASE).containsMatchIn(msg)
                        if (isPerm && !isModelAllowedForTier(model, AiStudioTier.FREE)) {
                            exhaustedAccountModels[modelCooldownKey(acc.id, model)] = AiStudioCooldown(System.currentTimeMillis() + COOLDOWN_MS, info.reason)
                        } else if (info.authError) {
                            onAccountStatus?.invoke(acc.id, "warning", info.reason)
                            exec.reset(acc.id)
                        }
                        if (info.quota) exhaustedAccounts[acc.id] = AiStudioCooldown(System.currentTimeMillis() + COOLDOWN_MS, info.reason)
                        if (info.authError || info.quota) break
                    }

                    val sawThought = emittedThought.toString().isNotBlank()
                    val diag = formatEmptyReplyDiagnostic(model, finishReason, sawThought, finishDetail)
                    val hardSafety = promptBlocked || Regex("^(?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT|BLOCK_\\d+)$", RegexOption.IGNORE_CASE).matches(finishReason)
                    val retryable = !hardSafety && (sawThought || finishReason.uppercase() in setOf("MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "MALFORMED_RESPONSE", "MISSING_THOUGHT_SIGNATURE"))
                    if (attempt == 0 && retryable) {
                        onRetryReset?.invoke()
                        continue
                    }
                    if (sawThought || hardSafety || finishReason.uppercase() in setOf("MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "MALFORMED_RESPONSE", "MISSING_THOUGHT_SIGNATURE", "MAX_TOKENS")) {
                        onAccountStatus?.invoke(acc.id, "active", null)
                        error(diag)
                    }
                    lastError = diag
                    break
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (emittedAny || emittedThought.isNotEmpty()) throw e
                    lastError = e.message ?: e.javaClass.simpleName
                    if (attempt == 0 && Regex("closed|expired|timeout|disabled", RegexOption.IGNORE_CASE).containsMatchIn(lastError)) {
                        exec.reset(acc.id)
                        onRetryReset?.invoke()
                        continue
                    }
                    break
                }
            }
        }
        error(lastError)
    }

    suspend fun generateImage(
        accounts: List<VaultCredential>,
        prompt: String,
        modelCandidates: List<String> = emptyList(),
        aspectRatio: String? = null,
        imageSize: String? = null,
        onAccountStatus: ((String, String, String?) -> Unit)? = null,
        onRefreshToken: ((String, String) -> Unit)? = null,
    ): Result<GeneratedImage> = runCatching {
        val activePool = accounts.filter { it.record.status != "warning" }.ifEmpty { accounts }
        val deduped = (modelCandidates.filter { ModelCatalog.isAiStudioImageModel(it) } + IMAGE_FALLBACKS)
            .map { ModelCatalog.canonicalizeAiStudioId(it) }
            .filter { it.isNotEmpty() }
            .distinct()
        val primaryTier = AiStudioTier.fromString(activePool.firstOrNull { it.record.active }?.record?.meta?.get("tier") ?: activePool.firstOrNull()?.record?.meta?.get("tier"))
        val poolTiers = activePool.mapNotNull { AiStudioTier.fromString(it.record.meta["tier"]) }
        val candidates = if (poolTiers.size == activePool.size && poolTiers.isNotEmpty()) {
            deduped.filter { m -> poolTiers.any { t -> isModelAllowedForTier(m, t) } }.ifEmpty { deduped }
        } else deduped
        val ordered = if (primaryTier != null) {
            candidates.filter { isModelAllowedForTier(it, primaryTier) } + candidates.filterNot { isModelAllowedForTier(it, primaryTier) }
        } else candidates

        var lastErr: Throwable? = null
        for (modelId in ordered) {
            try {
                var img: GeneratedImage? = null
                streamStep(
                    accounts = activePool,
                    model = modelId,
                    system = "",
                    turns = listOf(AiStudioTurn(role = "user", content = prompt)),
                    imageOpts = AiStudioImageOptions(aspectRatio = aspectRatio, imageSize = imageSize),
                    onText = {},
                    onImage = { if (img == null) img = it.copy(prompt = prompt) },
                    onAccountStatus = onAccountStatus,
                    onRefreshToken = onRefreshToken,
                )
                img?.let { return@runCatching it }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                lastErr = e
            }
        }
        throw lastErr ?: IllegalStateException("AI Studio image generation failed")
    }
}
