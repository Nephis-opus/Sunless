package app.sunless.mobile.engine

import app.sunless.mobile.data.CookieParser
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.Usage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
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
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/**
 * Moonshot Kimi Connect-RPC streaming client matching desktop/electron/auth/kimi.ts.
 */
object KimiEngine {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val connectMedia = "application/connect+json".toMediaType()

    private val KIMI_BASES = listOf("https://www.kimi.com", "https://kimi.moonshot.cn", "https://www.kimi.ai")
    private const val KIMI_CHAT_PATH = "/apiv2/kimi.gateway.chat.v1.ChatService/Chat"
    private const val KIMI_AUTH_REFRESH = "https://auth.kimi.com/api/auth/token/refresh"
    private const val KIMI_LEGACY_REFRESH = "https://www.kimi.ai/api/auth/token/refresh"

    private data class CachedAccess(val accessToken: String, val expMs: Long, val deviceId: String)

    private val accessCache = ConcurrentHashMap<String, CachedAccess>()
    private val rotated = ConcurrentHashMap<String, String>()
    private val exhaustedUntil = ConcurrentHashMap<String, Long>()
    private val rotationCounter = AtomicInteger(0)

    fun resolveScenarios(model: String, enableSearch: Boolean): List<String> {
        val m = model.lowercase()
        return when {
            enableSearch -> listOf("SCENARIO_SEARCH", "SCENARIO_K2", "SCENARIO_K2D5")
            m.contains("k2.5") || m.contains("k2d5") || m.contains("k3") -> listOf("SCENARIO_K2D5", "SCENARIO_K2")
            m.contains("coding") -> listOf("SCENARIO_K2", "SCENARIO_K2D5")
            else -> listOf("SCENARIO_K2", "SCENARIO_K2D5")
        }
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

    private fun refreshAccessToken(rawToken: String, onRotate: ((String) -> Unit)? = null): Pair<String, String> {
        val cleaned = rawToken.trim().removeSurrounding("\"").removeSurrounding("'")
            .replace(Regex("^Bearer\\s+", RegexOption.IGNORE_CASE), "").trim()
        require(cleaned.isNotEmpty()) { "Empty Kimi token" }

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

        val reqBody = buildJsonObject { put("refresh_token", active) }.toString().toRequestBody(jsonMedia)
        val primaryReq = Request.Builder()
            .url(KIMI_AUTH_REFRESH)
            .post(reqBody)
            .header("Content-Type", "application/json")
            .header("Connect-Protocol-Version", "1")
            .header("Origin", "https://www.kimi.com")
            .header("Referer", "https://www.kimi.com/")
            .header("X-Msh-Device-Id", deviceId)
            .build()

        var lastErr = "Kimi auth refresh failed"
        runCatching {
            Net.clientFor(KIMI_AUTH_REFRESH).newCall(primaryReq).execute().use { res ->
                val txt = res.body.string()
                if (res.isSuccessful) {
                    val obj = json.parseToJsonElement(txt).jsonObject
                    val acc = (obj["access_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["accessToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    val nextRef = (obj["refresh_token"]?.jsonPrimitive?.contentOrNull
                        ?: obj["refreshToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                    if (acc.isNotEmpty()) {
                        if (nextRef.isNotEmpty() && nextRef != active) {
                            rotated[cleaned] = nextRef
                            rotated[active] = nextRef
                            onRotate?.invoke(nextRef)
                        }
                        val accJwt = CookieParser.decodeJwtPayload(acc)
                        val expMs = (accJwt?.get("exp")?.jsonPrimitive?.longOrNull ?: 0L).let {
                            if (it > 0L) it * 1000L else now + 3600_000L
                        }
                        val key = nextRef.ifEmpty { active }
                        accessCache[key] = CachedAccess(acc, expMs, deviceId)
                        accessCache[active] = CachedAccess(acc, expMs, deviceId)
                        return acc to deviceId
                    }
                } else {
                    lastErr = "Kimi HTTP ${res.code}: ${txt.take(120)}"
                    if (res.code == 401 || res.code == 403) error(lastErr)
                }
            }
        }

        // Legacy fallback GET refresh
        val legacyReq = Request.Builder()
            .url(KIMI_LEGACY_REFRESH)
            .get()
            .header("Authorization", "Bearer $active")
            .header("Origin", "https://www.kimi.ai")
            .header("Referer", "https://www.kimi.ai/")
            .header("X-Msh-Device-Id", deviceId)
            .build()
        Net.clientFor(KIMI_LEGACY_REFRESH).newCall(legacyReq).execute().use { res ->
            val txt = res.body.string()
            if (res.isSuccessful) {
                val obj = json.parseToJsonElement(txt).jsonObject
                val acc = (obj["access_token"]?.jsonPrimitive?.contentOrNull
                    ?: obj["accessToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
                if (acc.isNotEmpty()) {
                    accessCache[active] = CachedAccess(acc, now + 3600_000L, deviceId)
                    return acc to deviceId
                }
            }
            error(lastErr.ifBlank { "Kimi HTTP ${res.code}: ${txt.take(120)}" })
        }
    }

    suspend fun checkAccount(rawToken: String): Result<String?> =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching {
                var rotatedToken: String? = null
                refreshAccessToken(rawToken) { nextTok -> rotatedToken = nextTok }
                rotatedToken
            }
        }

    suspend fun streamTurn(
        tokens: List<Pair<String, String>>, // (accountId, rawToken)
        model: String,
        system: String,
        messages: List<ChatMessage>,
        onStatus: ((String, String, String?) -> Unit)? = null,
        onRotate: ((String, String) -> Unit)? = null,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val usable = tokens.filter { it.second.isNotBlank() }
        require(usable.isNotEmpty()) { "No Kimi accounts stacked. Add one in Cookie stacker." }

        val now = System.currentTimeMillis()
        val available = usable.filter { (exhaustedUntil[it.second] ?: 0L) < now }.ifEmpty { usable }
        val startIdx = if (available.size > 1) Math.floorMod(rotationCounter.getAndIncrement(), available.size) else 0
        val ordered = available.drop(startIdx) + available.take(startIdx)

        val lowerModel = model.lowercase()
        val enableSearch = lowerModel.contains("search")
        val enableThinking = lowerModel.contains("thinking") || (lowerModel.contains("k3") && !lowerModel.contains("highspeed"))
        val scenarios = resolveScenarios(model, enableSearch)

        val promptText = buildString {
            if (system.isNotBlank()) appendLine("system:${system.trim()}")
            messages.forEach { m ->
                val txt = m.text.trim()
                if (txt.isNotEmpty()) appendLine("${m.role}:$txt")
            }
        }.trim().ifEmpty { "Hello" }

        val sessionId = randomDigits(19, 1)
        var lastError = "Kimi inference failed across stacked accounts"

        for ((accId, rawTok) in ordered) {
            val (accessToken, deviceId) = try {
                refreshAccessToken(rawTok) { nextTok -> onRotate?.invoke(accId, nextTok) }
            } catch (t: Throwable) {
                lastError = t.message ?: "Kimi refresh error"
                onStatus?.invoke(accId, "warning", lastError)
                continue
            }

            var emittedAny = false
            for (scenario in scenarios) {
                var breakScenario = false
                for (base in KIMI_BASES) {
                    val payload = buildJsonObject {
                        put("scenario", scenario)
                        put(
                            "tools",
                            if (enableSearch) buildJsonArray {
                                add(buildJsonObject {
                                    put("type", "TOOL_TYPE_SEARCH")
                                    put("search", buildJsonObject {})
                                })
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
                        put("options", buildJsonObject { put("thinking", enableThinking) })
                    }.toString()

                    val req = Request.Builder()
                        .url("$base$KIMI_CHAT_PATH")
                        .post(encodeConnectRequest(payload).toRequestBody(connectMedia))
                        .header("Authorization", "Bearer $accessToken")
                        .header("Origin", base)
                        .header("Referer", "$base/")
                        .header("X-Msh-Device-Id", deviceId)
                        .header("X-Msh-Session-Id", sessionId)
                        .header("Connect-Protocol-Version", "1")
                        .build()

                    val accOut = StringBuilder()
                    val callResult = runCatching {
                        Net.streamClient.newCall(req).execute().use { res ->
                            if (!res.isSuccessful) {
                                val err = res.body.string().take(200)
                                lastError = "Kimi HTTP ${res.code}: $err"
                                if (res.code == 401 || res.code == 403) {
                                    onStatus?.invoke(accId, "warning", lastError)
                                    breakScenario = true
                                } else if (res.code == 429) {
                                    exhaustedUntil[rawTok] = System.currentTimeMillis() + 10 * 60_000L
                                    breakScenario = true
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
                                    val msg = (errEl as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull ?: "Kimi error"
                                    lastError = msg
                                    return@use false
                                }
                                if ((flags and 0x02) != 0) break

                                val block = evt["block"] as? JsonObject ?: continue
                                val textDelta = (block["text"] as? JsonObject)?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
                                val thinkDelta = (block["think"] as? JsonObject)?.get("content")?.jsonPrimitive?.contentOrNull.orEmpty()
                                val emitted = buildString {
                                    if (thinkDelta.isNotEmpty() && enableThinking) append(thinkDelta)
                                    if (textDelta.isNotEmpty()) append(textDelta)
                                }
                                if (emitted.isNotEmpty()) {
                                    emittedAny = true
                                    accOut.append(emitted)
                                    onDelta(emitted)
                                }
                            }
                            emittedAny
                        }
                    }

                    if (callResult.getOrDefault(false)) {
                        onStatus?.invoke(accId, "active", null)
                        val inTok = (promptText.length / 3.8).toLong().coerceAtLeast(1)
                        val outTok = (accOut.length / 3.8).toLong().coerceAtLeast(1)
                        return TurnStreamResult(
                            text = accOut.toString(),
                            toolCalls = emptyList(),
                            usage = Usage(input = inTok, output = outTok),
                        )
                    }
                    if (breakScenario) break
                }
                if (breakScenario) break
            }
        }
        error(lastError)
    }
}
