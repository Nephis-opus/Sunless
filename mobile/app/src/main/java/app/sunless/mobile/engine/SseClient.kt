package app.sunless.mobile.engine

import android.util.Base64
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.AntigravityPool
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.OAuthPools
import app.sunless.mobile.data.Store
import app.sunless.mobile.data.Usage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

data class ChatMessage(
    val role: String, // user | assistant | tool
    val text: String = "",
    val toolCallId: String? = null,
    val toolName: String? = null,
    val toolCalls: List<ToolCall> = emptyList(),
    val attachments: List<Attachment> = emptyList(),
)

private data class EncodedImage(val mime: String, val base64: String)
private data class PreparedUserPayload(val text: String, val images: List<EncodedImage>)

private val TEXT_EXTENSIONS = setOf(
    "txt", "md", "markdown", "json", "jsonl", "csv", "tsv", "xml", "yaml", "yml", "toml",
    "html", "htm", "css", "scss", "js", "jsx", "ts", "tsx", "py", "kt", "kts", "java",
    "rs", "go", "c", "h", "cpp", "hpp", "rb", "php", "swift", "sh", "bash", "sql",
    "gradle", "properties", "env", "gitignore", "log", "ini", "conf",
)

private fun prepareUserPayload(msg: ChatMessage): PreparedUserPayload {
    if (msg.attachments.isEmpty()) {
        return PreparedUserPayload(msg.text.ifBlank { " " }, emptyList())
    }
    val images = mutableListOf<EncodedImage>()
    val textNotes = StringBuilder()
    for (att in msg.attachments) {
        val f = File(att.localPath)
        if (att.isImage && images.size < 4 && f.exists() && f.length() in 1L..12_000_000L) {
            val encoded = runCatching { Base64.encodeToString(f.readBytes(), Base64.NO_WRAP) }.getOrNull()
            if (!encoded.isNullOrEmpty()) {
                val safeMime = att.mime.lowercase().takeIf {
                    it in setOf("image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif")
                }?.let { if (it == "image/jpg") "image/jpeg" else it } ?: "image/jpeg"
                images += EncodedImage(safeMime, encoded)
                continue
            }
        }
        val ext = att.name.substringAfterLast('.', "").lowercase()
        val isTextLike = !att.isImage && (
            ext in TEXT_EXTENSIONS ||
                att.mime.startsWith("text/") ||
                att.mime in setOf("application/json", "application/xml", "application/javascript")
            )
        if (isTextLike && f.exists()) {
            val raw = runCatching {
                f.inputStream().use { inp ->
                    val maxBytes = 65_536
                    val buf = ByteArray(maxBytes)
                    val read = inp.read(buf)
                    if (read <= 0) "" else {
                        val content = String(buf, 0, read, StandardCharsets.UTF_8)
                        if ('\u0000' in content) null
                        else if (f.length() > maxBytes) "$content\n...[truncated]"
                        else content
                    }
                }
            }.getOrNull()
            if (raw != null) {
                textNotes.append("\n\n<file name=\"${att.name}\">\n").append(raw).append("\n</file>")
                continue
            }
        }
        textNotes.append("\n[Attached ${if (att.isImage) "image" else "file"}: ${att.name} (${att.sizeBytes} bytes)]")
    }
    val combined = buildString {
        append(msg.text.ifBlank { "Have a look at the attached files." })
        append(textNotes)
    }
    return PreparedUserPayload(combined, images)
}

data class ToolCall(
    val id: String,
    val name: String,
    val args: JsonObject,
    val thoughtSignature: String? = null,
)

data class GeneratedImage(
    val base64: String,
    val prompt: String = "",
    val mime: String = "image/png",
)

data class TurnStreamResult(
    val text: String,
    val toolCalls: List<ToolCall>,
    val usage: Usage,
    val error: String? = null,
    val spentUntilMs: Long? = null,
    val spentReason: String? = null,
    val images: List<GeneratedImage> = emptyList(),
)

internal object RateLimitDetector {
    data class LimitHit(val untilMs: Long, val reason: String)

    private val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true; isLenient = true }
    private val limitPattern = Regex(
        """rate.?limit|too many requests|quota|exceeded|credit|insufficient|overloaded|exhausted|billing""",
        RegexOption.IGNORE_CASE,
    )
    private val creditPattern = Regex(
        """credit|quota|billing|insufficient|exhausted""",
        RegexOption.IGNORE_CASE,
    )
    private val retryDurationPattern = Regex(
        """try again in\s+(?:(\d+)\s*h(?:ours?)?\s*)?(?:(\d+)\s*m(?:in(?:utes?)?)?\s*)?(?:(\d+)\s*s(?:ec(?:onds?)?)?)?""",
        RegexOption.IGNORE_CASE,
    )
    private val shortSecPattern = Regex("""\b(\d+)\s*(?:seconds?|secs?|s)\b""", RegexOption.IGNORE_CASE)
    private val shortMinPattern = Regex("""\b(\d+)\s*(?:minutes?|mins?|m)\b""", RegexOption.IGNORE_CASE)

    fun plain(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        val extracted = runCatching {
            if (trimmed.startsWith("{")) {
                val obj = json.parseToJsonElement(trimmed).jsonObject
                obj["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
                    ?: obj["message"]?.jsonPrimitive?.contentOrNull
                    ?: obj["detail"]?.jsonPrimitive?.contentOrNull
                    ?: obj["error"]?.jsonPrimitive?.contentOrNull
                    ?: trimmed
            } else {
                trimmed
            }
        }.getOrDefault(trimmed)
        val noHtml = if (extracted.startsWith("<") || extracted.contains("<html", ignoreCase = true)) {
            extracted.replace(Regex("""<[^>]+>"""), " ")
        } else {
            extracted
        }
        return noHtml.replace(Regex("""\s+"""), " ").trim().take(220)
    }

    fun detect(
        httpCode: Int,
        retryAfterHeader: String?,
        bodyOrMsg: String,
        nowMs: Long = System.currentTimeMillis(),
    ): LimitHit? {
        val clean = plain(bodyOrMsg)
        val isLimit = httpCode == 429 || httpCode == 402 || limitPattern.containsMatchIn(clean)
        if (!isLimit) return null

        val headerMs = parseRetryAfter(retryAfterHeader, nowMs)
        val bodyMs = parseDurationMs(clean)
        val defaultMs = if (httpCode == 402 || creditPattern.containsMatchIn(clean)) {
            60L * 60_000L
        } else {
            15L * 60_000L
        }
        val waitMs = (headerMs ?: bodyMs ?: defaultMs).coerceIn(30_000L, 24L * 3600_000L)
        val reason = clean.ifBlank {
            if (httpCode == 402) "Credits exhausted" else "Rate limit hit"
        }
        return LimitHit(untilMs = nowMs + waitMs, reason = reason)
    }

    private fun parseRetryAfter(header: String?, nowMs: Long): Long? {
        val h = header?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        h.toLongOrNull()?.let { sec -> return (sec * 1000L).coerceAtLeast(30_000L) }
        return runCatching {
            val fmt = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("GMT")
            }
            val parsed = fmt.parse(h)?.time ?: return null
            (parsed - nowMs).coerceAtLeast(30_000L)
        }.getOrNull()
    }

    private fun parseDurationMs(text: String): Long? {
        retryDurationPattern.find(text)?.let { m ->
            val hours = m.groupValues[1].toLongOrNull() ?: 0L
            val mins = m.groupValues[2].toLongOrNull() ?: 0L
            val secs = m.groupValues[3].toLongOrNull() ?: 0L
            val total = ((hours * 3600L) + (mins * 60L) + secs) * 1000L
            if (total > 0L) return total
        }
        shortMinPattern.find(text)?.groupValues?.getOrNull(1)?.toLongOrNull()?.let { m ->
            if (m in 1L..1440L) return m * 60_000L
        }
        shortSecPattern.find(text)?.groupValues?.getOrNull(1)?.toLongOrNull()?.let { s ->
            if (s in 1L..86_400L) return s * 1000L
        }
        return null
    }
}

/**
 * Pure OkHttp 5 Server-Sent Events (SSE) client supporting Anthropic, OpenAI/OpenRouter/Grok/DeepSeek,
 * Google Gemini, Ollama, and an offline DemoCrew simulator for onboarding.
 */
object SseClient {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true; isLenient = true }

    suspend fun streamTurn(
        agent: AgentConfig,
        apiKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        promptUserPrimer: String = "",
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult = withContext(Dispatchers.IO) {
        if (agent.id == "kimi-oauth") {
            val stacked = app.sunless.mobile.data.Store.cookies.credentials("kimi")
                .map { it.record.id to it.token }
            val fallback = if (apiKey.isNotBlank()) listOf("kimi-key" to apiKey) else emptyList()
            val pool = stacked.ifEmpty { fallback }
            return@withContext KimiEngine.streamTurn(
                tokens = pool,
                model = model,
                system = system,
                messages = messages,
                onStatus = { id, status, warn ->
                    if (id != "kimi-key") app.sunless.mobile.data.Store.cookies.markStatus(id, status, warn)
                },
                onRotate = { id, nextTok ->
                    if (id != "kimi-key") app.sunless.mobile.data.Store.cookies.rotateToken(id, nextTok)
                },
                onDelta = onDelta,
            )
        }
        when (agent.kind) {
            ConnectorKind.DEMO -> streamDemo(agent, messages, tools, onDelta)
            ConnectorKind.ANTHROPIC -> streamAnthropic(agent, apiKey, model, system, messages, tools, onDelta)
            ConnectorKind.GOOGLE -> streamGemini(agent, apiKey, model, system, messages, tools, onDelta)
            ConnectorKind.ANTIGRAVITY_OAUTH -> streamAntigravity(agent, apiKey, model, system, messages, tools, onDelta)
            ConnectorKind.AISTUDIO -> streamAiStudio(model, system, messages, tools, onDelta)
            ConnectorKind.OPENAI -> streamOpenAi(agent, apiKey, model, system, messages, tools, promptUserPrimer, onDelta)
            ConnectorKind.CODEX_OAUTH -> streamCodexResponses(agent, apiKey, model, system, messages, tools, onDelta)
            ConnectorKind.OLLAMA -> streamOllama(agent, model, system, messages, tools, promptUserPrimer, onDelta)
        }
    }

    internal fun flattenAiStudioToolTurns(turns: List<AiStudioTurn>, tagName: String = "sg_tool"): List<AiStudioTurn> =
        turns.map { turn ->
            val parts = turn.parts ?: return@map turn
            val mapped = parts.map { part ->
                when (part) {
                    is AiStudioTurnPart.FunctionCallPart -> {
                        val payload = buildJsonObject {
                            put("name", part.name)
                            put("arguments", part.args)
                        }.toString()
                        AiStudioTurnPart.Text("<$tagName>$payload</$tagName>")
                    }
                    is AiStudioTurnPart.FunctionResponsePart -> {
                        val out = part.response["output"]?.jsonPrimitive?.contentOrNull ?: part.response.toString()
                        AiStudioTurnPart.Text("[Tool output · ${part.name}]\n$out")
                    }
                    else -> part
                }
            }
            turn.copy(parts = mapped.ifEmpty { listOf(AiStudioTurnPart.Text("")) })
        }

    private suspend fun streamAiStudio(
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val creds = Store.cookies.credentials("aistudio")
        val isImageDirect = ModelCatalog.isAiStudioImageModel(model)
        val effectiveTools = if (isImageDirect) emptyList() else tools
        val decls = effectiveTools.mapNotNull { schema ->
            val name = schema["name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val desc = schema["description"]?.jsonPrimitive?.contentOrNull ?: name
            AiStudioToolDeclaration(name = name, description = desc, parameters = schema["parameters"] as? JsonObject)
        }

        val rawTurns = messages.map { msg ->
            when (msg.role) {
                "assistant" -> {
                    val parts = mutableListOf<AiStudioTurnPart>()
                    if (msg.text.isNotBlank()) parts += AiStudioTurnPart.Text(msg.text)
                    msg.toolCalls.forEach { tc ->
                        parts += AiStudioTurnPart.FunctionCallPart(
                            name = tc.name,
                            args = tc.args,
                            id = tc.id.takeIf { it.isNotBlank() },
                            thoughtSignature = tc.thoughtSignature,
                        )
                    }
                    AiStudioTurn(role = "assistant", parts = parts.ifEmpty { listOf(AiStudioTurnPart.Text("")) })
                }
                "tool" -> {
                    val respObj = buildJsonObject { put("output", msg.text) }
                    AiStudioTurn(
                        role = "user",
                        parts = listOf(
                            AiStudioTurnPart.FunctionResponsePart(
                                name = msg.toolName?.takeIf { it.isNotBlank() } ?: "tool",
                                response = respObj,
                                id = msg.toolCallId?.takeIf { it.isNotBlank() },
                            ),
                        ),
                    )
                }
                else -> {
                    val prepared = prepareUserPayload(msg)
                    val parts = mutableListOf<AiStudioTurnPart>()
                    if (prepared.text.isNotBlank()) parts += AiStudioTurnPart.Text(prepared.text)
                    prepared.images.forEach { img ->
                        parts += AiStudioTurnPart.InlineData(mimeType = img.mime, data = img.base64)
                    }
                    AiStudioTurn(role = "user", parts = parts.ifEmpty { listOf(AiStudioTurnPart.Text("")) })
                }
            }
        }

        val hasExistingToolHistory = messages.any { it.role == "tool" || it.toolCalls.isNotEmpty() }
        val promptPrimer = if (decls.isNotEmpty()) {
            PromptToolProtocol.compactUserPrimer(
                tools = effectiveTools,
                workspaceLabel = null,
                hasWorkspace = false,
                workspaceTreeSummary = "",
                tagName = "sg_tool",
            )
        } else ""

        suspend fun runAttempt(withNativeTools: Boolean): TurnStreamResult {
            val baseTurns = if (withNativeTools) rawTurns else flattenAiStudioToolTurns(rawTurns, "sg_tool")
            val turns = if (!withNativeTools && promptPrimer.isNotBlank()) {
                baseTurns.mapIndexed { idx, t ->
                    if (idx == 0 && t.role == "user" && !t.parts.isNullOrEmpty()) {
                        t.copy(parts = listOf(AiStudioTurnPart.Text(promptPrimer)) + t.parts)
                    } else t
                }
            } else baseTurns

            val rawBuf = StringBuilder()
            val nativeCalls = mutableListOf<ToolCall>()
            val images = mutableListOf<GeneratedImage>()
            var lastUsage = Usage()
            var stepIndex = 0
            try {
                lastUsage = AiStudioEngine.streamStep(
                    accounts = creds,
                    model = model,
                    system = if (isImageDirect) "" else system,
                    turns = turns,
                    tools = if (withNativeTools && decls.isNotEmpty()) decls else null,
                    onText = { d ->
                        rawBuf.append(d)
                        onDelta(d)
                    },
                    onRetryReset = {
                        rawBuf.setLength(0)
                        nativeCalls.clear()
                        images.clear()
                    },
                    onToolCall = { tc ->
                        nativeCalls += ToolCall(
                            id = tc.id ?: "ais_${stepIndex++}_${nativeCalls.size}",
                            name = tc.name,
                            args = tc.args,
                            thoughtSignature = tc.thoughtSignature,
                        )
                    },
                    onImage = { img -> images += img },
                    onAccountStatus = { id, status, warn -> Store.cookies.markStatus(id, status, warn) },
                    onRefreshToken = { id, nextTok -> Store.cookies.rotateToken(id, nextTok) },
                )
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                val msg = e.message.orEmpty()
                val canFallback = !isImageDirect &&
                    withNativeTools &&
                    decls.isNotEmpty() &&
                    rawBuf.isEmpty() &&
                    nativeCalls.isEmpty() &&
                    Regex("HTTP 400|HTTP 403|invalid value|schema|MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL|TOO_MANY_TOOL_CALLS|MALFORMED_RESPONSE|MISSING_THOUGHT_SIGNATURE|finished thinking but returned no visible reply", RegexOption.IGNORE_CASE).containsMatchIn(msg)
                if (!canFallback) {
                    return TurnStreamResult("", emptyList(), lastUsage, error = msg.ifBlank { "AI Studio failed" })
                }
                return runAttempt(withNativeTools = false)
            }
            return finalizeTurnResult(rawBuf.toString(), nativeCalls, effectiveTools, lastUsage, images)
        }

        val preferNative = decls.isNotEmpty() && (!hasExistingToolHistory || messages.any { it.toolCalls.any { tc -> !tc.thoughtSignature.isNullOrBlank() } })
        return runAttempt(withNativeTools = preferNative || decls.isNotEmpty())
    }

    private fun finalizeTurnResult(
        rawText: String,
        nativeToolCalls: List<ToolCall>,
        tools: List<JsonObject>,
        usage: Usage,
        images: List<GeneratedImage> = emptyList(),
    ): TurnStreamResult {
        if (nativeToolCalls.isNotEmpty() || tools.isEmpty()) {
            return TurnStreamResult(rawText, nativeToolCalls, usage, images = images)
        }
        val allowed = tools.mapNotNull { it["name"]?.jsonPrimitive?.contentOrNull }.toSet()
        val extracted = PromptToolProtocol.extractToolCalls(rawText, allowed)
        return if (extracted.toolCalls.isNotEmpty()) {
            TurnStreamResult(extracted.cleanText, extracted.toolCalls, usage, images = images)
        } else {
            TurnStreamResult(rawText, nativeToolCalls, usage, images = images)
        }
    }

    private fun formatPromptToolResult(m: ChatMessage): String {
        val label = m.toolName?.takeIf { it.isNotBlank() } ?: "tool"
        return "[Tool output · $label]\n${m.text}\nNow continue based on this result (or emit another <tool_call> if needed)."
    }

    private fun formatAssistantPromptToolCalls(m: ChatMessage): String = buildString {
        if (m.text.isNotBlank()) appendLine(m.text.trimEnd())
        for (tc in m.toolCalls) {
            appendLine("<tool_call>")
            appendLine(buildJsonObject {
                put("name", tc.name)
                put("arguments", tc.args)
            }.toString())
            appendLine("</tool_call>")
        }
    }.trim()

    suspend fun testConnection(agent: AgentConfig, apiKey: String): Result<List<String>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = agent.baseUrl.trim().trimEnd('/')
            if (agent.kind != ConnectorKind.DEMO && !base.startsWith("http://") && !base.startsWith("https://")) {
                error("Enter a full http:// or https:// address")
            }
            when (agent.kind) {
                ConnectorKind.DEMO -> listOf("singularity-demo-crew")
                ConnectorKind.AISTUDIO -> {
                    val creds = Store.cookies.credentials("aistudio")
                    if (creds.isEmpty()) error("No AI Studio accounts stacked in Cookie stacker")
                    val check = AiStudioEngine.checkAccounts(
                        creds = creds,
                        onStatus = { id, status, warn -> Store.cookies.markStatus(id, status, warn) },
                        onRefreshToken = { id, nextTok -> Store.cookies.rotateToken(id, nextTok) },
                        onMeta = { id, patch -> Store.cookies.updateMeta(id, patch) },
                    )
                    if (!check.ok) error(check.results.firstOrNull { !it.ok }?.reason ?: "AI Studio check failed")
                    check.models
                }
                ConnectorKind.OLLAMA -> {
                    val url = "$base/tags"
                    val req = Request.Builder().url(url).build()
                    Net.clientFor(url).newCall(req).execute().use { res ->
                        if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(res.body.string())}")
                        val obj = json.parseToJsonElement(res.body.string()).jsonObject
                        obj["models"]?.jsonArray?.mapNotNull { it.jsonObject["name"]?.jsonPrimitive?.contentOrNull } ?: emptyList()
                    }
                }
                ConnectorKind.GOOGLE -> {
                    val enc = URLEncoder.encode(apiKey, "UTF-8")
                    val url = "$base/models?key=$enc&pageSize=100"
                    val req = Request.Builder().url(url).build()
                    Net.clientFor(url).newCall(req).execute().use { res ->
                        if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(res.body.string())}")
                        val obj = json.parseToJsonElement(res.body.string()).jsonObject
                        obj["models"]?.jsonArray.orEmpty().mapNotNull { el ->
                            val o = el.jsonObject
                            val methods = o["supportedGenerationMethods"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
                            if ("generateContent" in methods) {
                                o["name"]?.jsonPrimitive?.contentOrNull?.removePrefix("models/")
                                    ?.takeUnless { AntigravityOAuth.isLegacyGeminiModel(it) }
                            } else null
                        }
                    }
                }
                ConnectorKind.ANTHROPIC -> {
                    val url = "$base/models"
                    val req = Request.Builder()
                        .url(url)
                        .apply { if (apiKey.isNotBlank()) header("x-api-key", apiKey) }
                        .header("anthropic-version", "2023-06-01")
                        .build()
                    Net.clientFor(url).newCall(req).execute().use { res ->
                        if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(res.body.string())}")
                        val obj = json.parseToJsonElement(res.body.string()).jsonObject
                        obj["data"]?.jsonArray?.mapNotNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull }
                            ?: agent.models
                    }
                }
                ConnectorKind.OPENAI -> {
                    val url = "$base/models"
                    val req = Request.Builder()
                        .url(url)
                        .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer $apiKey") }
                        .build()
                    Net.clientFor(url).newCall(req).execute().use { res ->
                        if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(res.body.string())}")
                        val obj = json.parseToJsonElement(res.body.string()).jsonObject
                        obj["data"]?.jsonArray.orEmpty()
                            .mapNotNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull }
                            .filterNot { Regex("""embed|whisper|tts|dall|image|moderation|audio|realtime|transcribe""", RegexOption.IGNORE_CASE).containsMatchIn(it) }
                            .sortedDescending()
                            .take(300)
                    }
                }
                ConnectorKind.CODEX_OAUTH -> {
                    testCodexConnection(agent, apiKey).getOrThrow().models
                }
                ConnectorKind.ANTIGRAVITY_OAUTH -> {
                    testAntigravityConnection(agent, apiKey).getOrThrow().models
                }
            }
        }
    }

    suspend fun testAntigravityConnection(
        agent: AgentConfig,
        rawKey: String,
        planOverride: String? = null,
    ): Result<AntigravityAccountCheck> =
        withContext(Dispatchers.IO) {
            val bundle = AntigravityOAuth.ensureValidBundle(rawKey) { updated ->
                runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
            }.getOrElse { return@withContext Result.failure(it) }

            val firstTry = AntigravityOAuth.fetchAccountAndModels(bundle, agent.models, planOverride) { updated ->
                runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
            }
            val errMsg = firstTry.exceptionOrNull()?.message.orEmpty()
            if (firstTry.isFailure && errMsg.contains("HTTP 401") && bundle.refreshToken.isNotBlank()) {
                val refreshed = AntigravityOAuth.ensureValidBundle(rawKey, forceRefresh = true) { updated ->
                    runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
                }.getOrElse { return@withContext firstTry }
                return@withContext AntigravityOAuth.fetchAccountAndModels(refreshed, agent.models, planOverride) { updated ->
                    runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
                }
            }
            firstTry
        }

    suspend fun testCodexConnection(agent: AgentConfig, rawKey: String): Result<CodexAccountCheck> =
        withContext(Dispatchers.IO) {
            val bundle = CodexOAuth.ensureValidBundle(rawKey) { updated ->
                runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
            }.getOrElse { return@withContext Result.failure(it) }

            val firstTry = CodexOAuth.fetchModelsAndUsage(bundle, agent.models)
            val errMsg = firstTry.exceptionOrNull()?.message.orEmpty()
            if (firstTry.isFailure && errMsg.contains("HTTP 401") && bundle.refreshToken.isNotBlank()) {
                val refreshed = CodexOAuth.ensureValidBundle(rawKey, forceRefresh = true) { updated ->
                    runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
                }.getOrElse { return@withContext firstTry }
                return@withContext CodexOAuth.fetchModelsAndUsage(refreshed, agent.models)
            }
            firstTry
        }

    internal fun buildCodexResponsesBody(
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        includeImageGenTool: Boolean = true,
    ): JsonObject = buildJsonObject {
        val resolved = ModelCatalog.resolveCodexModel(model)
        put("model", resolved.upstreamModel)
        put("instructions", system.ifBlank { "You are a helpful coding assistant." })
        resolved.effort?.let { eff ->
            putJsonObject("reasoning") {
                put("effort", eff)
                put("summary", "auto")
            }
        }
        put("store", false)
        put("stream", true)
        put("tool_choice", "auto")
        put("parallel_tool_calls", true)
        putJsonArray("input") {
            for (m in messages) {
                when (m.role) {
                    "tool" -> add(
                        buildJsonObject {
                            put("type", "function_call_output")
                            put("call_id", m.toolCallId ?: "tc_call")
                            put("output", m.text)
                        },
                    )
                    "assistant" -> {
                        if (m.text.isNotBlank()) {
                            add(
                                buildJsonObject {
                                    put("type", "message")
                                    put("role", "assistant")
                                    putJsonArray("content") {
                                        add(
                                            buildJsonObject {
                                                put("type", "output_text")
                                                put("text", m.text)
                                            },
                                        )
                                    }
                                },
                            )
                        }
                        for (tc in m.toolCalls) {
                            add(
                                buildJsonObject {
                                    put("type", "function_call")
                                    put("call_id", tc.id)
                                    put("name", tc.name)
                                    put("arguments", tc.args.toString())
                                },
                            )
                        }
                    }
                    else -> {
                        val payload = prepareUserPayload(m)
                        add(
                            buildJsonObject {
                                put("type", "message")
                                put("role", "user")
                                putJsonArray("content") {
                                    add(
                                        buildJsonObject {
                                            put("type", "input_text")
                                            put("text", payload.text)
                                        },
                                    )
                                    payload.images.forEach { img ->
                                        add(
                                            buildJsonObject {
                                                put("type", "input_image")
                                                put("image_url", "data:${img.mime};base64,${img.base64}")
                                            },
                                        )
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }
        if (tools.isNotEmpty() || includeImageGenTool) {
            putJsonArray("tools") {
                for (t in tools) {
                    add(
                        buildJsonObject {
                            put("type", "function")
                            put("name", t["name"]?.jsonPrimitive?.contentOrNull.orEmpty())
                            t["description"]?.let { put("description", it) }
                            t["parameters"]?.let { put("parameters", it) }
                        },
                    )
                }
                if (includeImageGenTool) {
                    add(buildJsonObject { put("type", "image_generation") })
                }
            }
        }
    }

    internal class CodexResponsesAccumulator {
        private data class PendingCall(
            var itemId: String = "",
            var callId: String = "",
            var name: String = "",
            val args: StringBuilder = StringBuilder(),
        )

        val text = StringBuilder()
        val images = mutableListOf<GeneratedImage>()
        private val seenImageKeys = hashSetOf<String>()
        private val callsByKey = linkedMapOf<String, PendingCall>()
        private val indexToKey = mutableMapOf<Int, String>()
        var inputTok = 0L
        var cachedRead = 0L
        var outputTok = 0L
        var streamError: String? = null

        private fun addImageIfNew(key: String, b64: String, prompt: String = "", mime: String = "image/png") {
            if (b64.isBlank()) return
            val dedupKey = key.ifBlank { b64.take(48) }
            if (seenImageKeys.add(dedupKey)) {
                images += GeneratedImage(base64 = b64, prompt = prompt, mime = mime)
            }
        }

        private fun resolveCall(itemId: String?, outputIndex: Int?): PendingCall {
            if (!itemId.isNullOrBlank()) {
                callsByKey[itemId]?.let { return it }
            }
            if (outputIndex != null) {
                indexToKey[outputIndex]?.let { key -> callsByKey[key]?.let { return it } }
            }
            val key = itemId?.takeIf { it.isNotBlank() }
                ?: outputIndex?.let { "idx_$it" }
                ?: "call_${callsByKey.size}"
            val created = PendingCall(itemId = itemId.orEmpty())
            callsByKey[key] = created
            if (outputIndex != null) indexToKey[outputIndex] = key
            return created
        }

        suspend fun onEvent(
            eventName: String,
            payload: String,
            onDelta: suspend (String) -> Unit,
        ) {
            val ev = runCatching { json.parseToJsonElement(payload).jsonObject }.getOrNull() ?: return
            val evType = ev["type"]?.jsonPrimitive?.contentOrNull ?: eventName
            when (evType) {
                "response.output_text.delta" -> {
                    val chunk = ev["delta"]?.jsonPrimitive?.contentOrNull
                    if (!chunk.isNullOrEmpty()) {
                        text.append(chunk)
                        onDelta(chunk)
                    }
                }
                "response.output_item.added" -> {
                    val item = ev["item"]?.jsonObject ?: return
                    if (item["type"]?.jsonPrimitive?.contentOrNull == "function_call") {
                        val itemId = item["id"]?.jsonPrimitive?.contentOrNull
                        val outIdx = ev["output_index"]?.jsonPrimitive?.intOrNull
                        val entry = resolveCall(itemId, outIdx)
                        item["call_id"]?.jsonPrimitive?.contentOrNull?.let { entry.callId = it }
                        item["name"]?.jsonPrimitive?.contentOrNull?.let { entry.name = it }
                        val initialArgs = item["arguments"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        if (initialArgs.isNotEmpty() && entry.args.isEmpty()) {
                            entry.args.append(initialArgs)
                        }
                    }
                }
                "response.function_call_arguments.delta" -> {
                    val itemId = ev["item_id"]?.jsonPrimitive?.contentOrNull
                    val outIdx = ev["output_index"]?.jsonPrimitive?.intOrNull
                    val chunk = ev["delta"]?.jsonPrimitive?.contentOrNull
                    if (!chunk.isNullOrEmpty()) {
                        resolveCall(itemId, outIdx).args.append(chunk)
                    }
                }
                "response.function_call_arguments.done" -> {
                    val itemId = ev["item_id"]?.jsonPrimitive?.contentOrNull
                    val outIdx = ev["output_index"]?.jsonPrimitive?.intOrNull
                    val finalArgs = ev["arguments"]?.jsonPrimitive?.contentOrNull
                    if (!finalArgs.isNullOrBlank()) {
                        val entry = resolveCall(itemId, outIdx)
                        entry.args.clear()
                        entry.args.append(finalArgs)
                    }
                }
                "response.output_item.done" -> {
                    val item = ev["item"]?.jsonObject ?: return
                    val itemType = item["type"]?.jsonPrimitive?.contentOrNull
                    if (itemType == "function_call") {
                        val itemId = item["id"]?.jsonPrimitive?.contentOrNull
                        val outIdx = ev["output_index"]?.jsonPrimitive?.intOrNull
                        val entry = resolveCall(itemId, outIdx)
                        item["call_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { entry.callId = it }
                        item["name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { entry.name = it }
                        val itemArgs = item["arguments"]?.jsonPrimitive?.contentOrNull
                        if (!itemArgs.isNullOrBlank() && entry.args.isEmpty()) {
                            entry.args.append(itemArgs)
                        }
                    } else if (itemType == "image_generation_call" || itemType == "Extension") {
                        val b64 = item["result"]?.jsonPrimitive?.contentOrNull
                            ?: item["b64_json"]?.jsonPrimitive?.contentOrNull
                        val prompt = item["revised_prompt"]?.jsonPrimitive?.contentOrNull
                            ?: item["revisedPrompt"]?.jsonPrimitive?.contentOrNull
                            ?: item["prompt"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        val key = item["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        if (!b64.isNullOrBlank()) {
                            addImageIfNew(key, b64, prompt, "image/png")
                        }
                    } else if (itemType == "message" && text.isEmpty()) {
                        val parts = item["content"]?.jsonArray.orEmpty()
                        for (part in parts) {
                            val pObj = part.jsonObject
                            val t = pObj["text"]?.jsonPrimitive?.contentOrNull
                            if (!t.isNullOrEmpty()) {
                                text.append(t)
                                onDelta(t)
                            }
                        }
                    }
                }
                "response.image_generation_call.completed" -> {
                    val b64 = ev["result"]?.jsonPrimitive?.contentOrNull
                        ?: ev["b64_json"]?.jsonPrimitive?.contentOrNull
                    if (!b64.isNullOrBlank()) {
                        addImageIfNew(ev["item_id"]?.jsonPrimitive?.contentOrNull.orEmpty(), b64)
                    }
                }
                "response.completed", "response.done" -> {
                    val usageObj = ev["response"]?.jsonObject?.get("usage")?.jsonObject ?: return
                    val totalIn = usageObj["input_tokens"]?.jsonPrimitive?.longOrNull ?: 0L
                    val cached = usageObj["input_tokens_details"]?.jsonObject?.get("cached_tokens")?.jsonPrimitive?.longOrNull ?: 0L
                    cachedRead = cached
                    inputTok = (totalIn - cached).coerceAtLeast(0L)
                    outputTok = usageObj["output_tokens"]?.jsonPrimitive?.longOrNull ?: outputTok
                }
                "response.failed" -> {
                    val msg = ev["response"]?.jsonObject?.get("error")?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
                    streamError = msg?.takeIf { it.isNotBlank() } ?: "Codex request failed"
                }
                "error" -> {
                    val msg = ev["message"]?.jsonPrimitive?.contentOrNull
                        ?: ev["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
                    streamError = msg?.takeIf { it.isNotBlank() } ?: "Codex stream error"
                }
            }
        }

        fun buildToolCalls(): List<ToolCall> = callsByKey.values.mapNotNull { entry ->
            val name = entry.name.trim()
            if (name.isEmpty()) return@mapNotNull null
            val rawArgs = entry.args.toString().trim()
            val argsObj = runCatching {
                if (rawArgs.isEmpty()) buildJsonObject {} else json.parseToJsonElement(rawArgs).jsonObject
            }.getOrDefault(buildJsonObject {})
            val callId = entry.callId.ifBlank { entry.itemId.ifBlank { "tc_$name" } }
            ToolCall(callId, name, argsObj)
        }
    }

    private suspend fun streamCodexResponses(
        agent: AgentConfig,
        rawKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        suspend fun executeAttempt(
            bundle: CodexOAuthBundle,
            allowUnauthorizedRetry: Boolean,
            includeImageGenTool: Boolean,
        ): TurnStreamResult {
            val base = agent.baseUrl.trim().trimEnd('/').ifBlank { CodexOAuth.CODEX_BASE_URL }
            val bodyJson = buildCodexResponsesBody(model, system, messages, tools, includeImageGenTool)
            val req = Request.Builder()
                .url("$base/responses")
                .header("Authorization", "Bearer ${bundle.accessToken}")
                .apply {
                    if (bundle.accountId.isNotBlank()) header("ChatGPT-Account-ID", bundle.accountId)
                }
                .header("originator", "codex_cli_rs")
                .header("User-Agent", CodexOAuth.CODEX_USER_AGENT)
                .header("Accept", "text/event-stream")
                .header("Content-Type", "application/json")
                .post(bodyJson.toString().toRequestBody(jsonMedia))
                .build()

            val acc = CodexResponsesAccumulator()
            return runCatching {
                Net.streamClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) {
                        if (res.code == 401 && allowUnauthorizedRetry && bundle.refreshToken.isNotBlank()) {
                            val refreshed = CodexOAuth.ensureValidBundle(rawKey, forceRefresh = true) { updated ->
                                runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
                            }.getOrNull()
                            if (refreshed != null) {
                                return@use executeAttempt(refreshed, allowUnauthorizedRetry = false, includeImageGenTool = includeImageGenTool)
                            }
                        }
                        if (res.code == 400 && includeImageGenTool) {
                            return@use executeAttempt(bundle, allowUnauthorizedRetry = allowUnauthorizedRetry, includeImageGenTool = false)
                        }
                        val rawErr = res.body.string()
                        val cleanErr = RateLimitDetector.plain(rawErr)
                        val hit = RateLimitDetector.detect(res.code, res.header("Retry-After"), rawErr)
                        return@use TurnStreamResult(
                            "",
                            emptyList(),
                            Usage(),
                            "HTTP ${res.code}: $cleanErr",
                            spentUntilMs = hit?.untilMs,
                            spentReason = hit?.reason,
                        )
                    }
                    val source = res.body.source()
                    var currentEvent = ""
                    while (currentCoroutineContext().isActive && !source.exhausted()) {
                        val line = source.readUtf8Line() ?: break
                        if (line.isBlank()) {
                            currentEvent = ""
                            continue
                        }
                        if (line.startsWith("event:")) {
                            currentEvent = line.removePrefix("event:").trim()
                            continue
                        }
                        if (!line.startsWith("data:")) continue
                        val payload = line.removePrefix("data:").trim()
                        if (payload.isEmpty() || payload == "[DONE]") continue
                        acc.onEvent(currentEvent, payload, onDelta)
                    }
                    val streamErr = acc.streamError
                    if (streamErr != null && acc.text.isEmpty() && acc.buildToolCalls().isEmpty() && acc.images.isEmpty()) {
                        return@use TurnStreamResult("", emptyList(), Usage(), streamErr)
                    }
                    val usage = RouterAndPrices.computeUsage(model, acc.inputTok, acc.cachedRead, 0L, acc.outputTok)
                    finalizeTurnResult(acc.text.toString(), acc.buildToolCalls(), tools, usage, images = acc.images)
                }
            }.getOrElse {
                TurnStreamResult(acc.text.toString(), emptyList(), Usage(), it.message ?: "Codex stream error", images = acc.images)
            }
        }

        val pool = app.sunless.mobile.data.OAuthPools.loadCodex(app.sunless.mobile.data.Store.vault)
        val orderedEntries = if (pool.accounts.isNotEmpty()) {
            pool.accounts.sortedByDescending { it.id == pool.activeId }
        } else emptyList()

        if (orderedEntries.isEmpty()) {
            val bundle = CodexOAuth.ensureValidBundle(rawKey) { updated ->
                runCatching { app.sunless.mobile.data.Store.vault.set(agent.id, updated) }
            }.getOrElse { err ->
                return TurnStreamResult("", emptyList(), Usage(), err.message ?: "Not signed in with ChatGPT")
            }
            return executeAttempt(bundle, allowUnauthorizedRetry = true, includeImageGenTool = true)
        }

        var lastResult: TurnStreamResult? = null
        for (entry in orderedEntries) {
            val rawEntry = CodexOAuth.encodeBundle(entry.bundle)
            val bundle = CodexOAuth.ensureValidBundle(rawEntry) { updated ->
                CodexOAuth.decodeBundle(updated)?.let { b ->
                    app.sunless.mobile.data.OAuthPools.upsertCodex(
                        app.sunless.mobile.data.Store.vault,
                        b,
                        setActive = false,
                    )
                }
            }.getOrNull() ?: continue
            val res = executeAttempt(bundle, allowUnauthorizedRetry = true, includeImageGenTool = true)
            if (res.error == null && res.spentUntilMs == null) return res
            lastResult = res
            if (res.text.isNotBlank()) return res
        }
        return lastResult ?: TurnStreamResult("", emptyList(), Usage(), "Not signed in with ChatGPT")
    }

    private suspend fun streamAnthropic(
        agent: AgentConfig,
        apiKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val bodyJson = buildJsonObject {
            put("model", model)
            put("max_tokens", 4096)
            put("stream", true)
            putJsonArray("system") {
                add(buildJsonObject {
                    put("type", "text")
                    put("text", system)
                    putJsonObject("cache_control") { put("type", "ephemeral") }
                })
            }
            putJsonArray("messages") {
                for (m in messages) {
                    if (m.role == "tool") {
                        add(buildJsonObject {
                            put("role", "user")
                            putJsonArray("content") {
                                add(buildJsonObject {
                                    put("type", "tool_result")
                                    put("tool_use_id", m.toolCallId.orEmpty())
                                    put("content", m.text)
                                })
                            }
                        })
                    } else if (m.role == "assistant" && m.toolCalls.isNotEmpty()) {
                        add(buildJsonObject {
                            put("role", "assistant")
                            putJsonArray("content") {
                                if (m.text.isNotBlank()) {
                                    add(buildJsonObject {
                                        put("type", "text")
                                        put("text", m.text)
                                    })
                                }
                                m.toolCalls.forEach { tc ->
                                    add(buildJsonObject {
                                        put("type", "tool_use")
                                        put("id", tc.id)
                                        put("name", tc.name)
                                        put("input", tc.args)
                                    })
                                }
                            }
                        })
                    } else if (m.role == "assistant") {
                        add(buildJsonObject {
                            put("role", "assistant")
                            put("content", m.text.ifBlank { " " })
                        })
                    } else {
                        val payload = prepareUserPayload(m)
                        if (payload.images.isEmpty()) {
                            add(buildJsonObject {
                                put("role", "user")
                                put("content", payload.text)
                            })
                        } else {
                            add(buildJsonObject {
                                put("role", "user")
                                putJsonArray("content") {
                                    payload.images.forEach { img ->
                                        add(buildJsonObject {
                                            put("type", "image")
                                            putJsonObject("source") {
                                                put("type", "base64")
                                                put("media_type", img.mime)
                                                put("data", img.base64)
                                            }
                                        })
                                    }
                                    add(buildJsonObject {
                                        put("type", "text")
                                        put("text", payload.text)
                                    })
                                }
                            })
                        }
                    }
                }
            }
            if (tools.isNotEmpty()) {
                putJsonArray("tools") {
                    for (t in tools) {
                        add(buildJsonObject {
                            put("name", t["name"]!!)
                            put("description", t["description"]!!)
                            put("input_schema", t["parameters"]!!)
                        })
                    }
                }
            }
        }

        val req = Request.Builder()
            .url("${agent.baseUrl.trimEnd('/')}/messages")
            .apply { if (apiKey.isNotBlank()) header("x-api-key", apiKey) }
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .post(bodyJson.toString().toRequestBody(jsonMedia))
            .build()

        val text = StringBuilder()
        val toolCalls = mutableListOf<ToolCall>()
        val toolBuilders = HashMap<Int, Triple<String, String, StringBuilder>>()
        var inputTok = 0L
        var cachedRead = 0L
        var cachedWrite = 0L
        var outputTok = 0L

        return runCatching {
            Net.streamClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    val rawErr = res.body.string()
                    val cleanErr = RateLimitDetector.plain(rawErr)
                    val hit = RateLimitDetector.detect(res.code, res.header("Retry-After"), rawErr)
                    return@runCatching TurnStreamResult(
                        "",
                        emptyList(),
                        Usage(),
                        "HTTP ${res.code}: $cleanErr",
                        spentUntilMs = hit?.untilMs,
                        spentReason = hit?.reason,
                    )
                }
                val source = res.body.source()
                while (currentCoroutineContext().isActive && !source.exhausted()) {
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val payload = line.removePrefix("data:").trim()
                    if (payload.isEmpty() || payload == "[DONE]") continue
                    val ev = runCatching { json.parseToJsonElement(payload).jsonObject }.getOrNull() ?: continue
                    when (ev["type"]?.jsonPrimitive?.contentOrNull) {
                        "message_start" -> {
                            val u = ev["message"]?.jsonObject?.get("usage")?.jsonObject
                            inputTok = u?.get("input_tokens")?.jsonPrimitive?.longOrNull ?: inputTok
                            cachedRead = u?.get("cache_read_input_tokens")?.jsonPrimitive?.longOrNull ?: cachedRead
                            cachedWrite = u?.get("cache_creation_input_tokens")?.jsonPrimitive?.longOrNull ?: cachedWrite
                        }
                        "content_block_start" -> {
                            val idx = ev["index"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0
                            val cb = ev["content_block"]?.jsonObject
                            if (cb?.get("type")?.jsonPrimitive?.contentOrNull == "tool_use") {
                                val id = cb["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                val name = cb["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                toolBuilders[idx] = Triple(id, name, StringBuilder())
                            }
                        }
                        "content_block_delta" -> {
                            val idx = ev["index"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0
                            val delta = ev["delta"]?.jsonObject ?: continue
                            when (delta["type"]?.jsonPrimitive?.contentOrNull) {
                                "text_delta" -> {
                                    val chunk = delta["text"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                    if (chunk.isNotEmpty()) {
                                        text.append(chunk)
                                        onDelta(chunk)
                                    }
                                }
                                "input_json_delta" -> {
                                    val partial = delta["partial_json"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                    toolBuilders[idx]?.third?.append(partial)
                                }
                            }
                        }
                        "content_block_stop" -> {
                            val idx = ev["index"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0
                            toolBuilders.remove(idx)?.let { (id, name, sb) ->
                                val argsObj = runCatching {
                                    if (sb.isEmpty()) buildJsonObject {} else json.parseToJsonElement(sb.toString()).jsonObject
                                }.getOrDefault(buildJsonObject {})
                                toolCalls += ToolCall(id, name, argsObj)
                            }
                        }
                        "message_delta" -> {
                            val u = ev["usage"]?.jsonObject
                            outputTok = u?.get("output_tokens")?.jsonPrimitive?.longOrNull ?: outputTok
                        }
                    }
                }
                val usage = RouterAndPrices.computeUsage(model, inputTok, cachedRead, cachedWrite, outputTok)
                finalizeTurnResult(text.toString(), toolCalls, tools, usage)
            }
        }.getOrElse {
            TurnStreamResult(text.toString(), emptyList(), Usage(), it.message ?: "Stream aborted")
        }
    }

    private suspend fun streamOpenAi(
        agent: AgentConfig,
        apiKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        promptUserPrimer: String,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val usePromptTools = agent.promptTools && tools.isNotEmpty()
        var injectedPrimer = false
        val bodyJson = buildJsonObject {
            put("model", model)
            put("stream", true)
            if (!usePromptTools) {
                putJsonObject("stream_options") { put("include_usage", true) }
            }
            putJsonArray("messages") {
                add(buildJsonObject {
                    put("role", "system")
                    put("content", system)
                })
                for (m in messages) {
                    if (m.role == "tool") {
                        if (usePromptTools) {
                            add(buildJsonObject {
                                put("role", "user")
                                put("content", formatPromptToolResult(m))
                            })
                        } else {
                            add(buildJsonObject {
                                put("role", "tool")
                                put("tool_call_id", m.toolCallId.orEmpty())
                                put("content", m.text)
                            })
                        }
                    } else if (m.role == "assistant" && m.toolCalls.isNotEmpty()) {
                        if (usePromptTools) {
                            add(buildJsonObject {
                                put("role", "assistant")
                                put("content", formatAssistantPromptToolCalls(m).ifBlank { " " })
                            })
                        } else {
                            add(buildJsonObject {
                                put("role", "assistant")
                                if (m.text.isNotBlank()) put("content", m.text)
                                putJsonArray("tool_calls") {
                                    m.toolCalls.forEach { tc ->
                                        add(buildJsonObject {
                                            put("id", tc.id)
                                            put("type", "function")
                                            putJsonObject("function") {
                                                put("name", tc.name)
                                                put("arguments", tc.args.toString())
                                            }
                                        })
                                    }
                                }
                            })
                        }
                    } else if (m.role == "assistant") {
                        add(buildJsonObject {
                            put("role", "assistant")
                            put("content", m.text.ifBlank { " " })
                        })
                    } else {
                        val payload = prepareUserPayload(m)
                        val textWithPrimer = if (usePromptTools && !injectedPrimer && promptUserPrimer.isNotBlank()) {
                            injectedPrimer = true
                            "$promptUserPrimer\n\n${payload.text}"
                        } else {
                            payload.text
                        }
                        if (payload.images.isEmpty()) {
                            add(buildJsonObject {
                                put("role", "user")
                                put("content", textWithPrimer)
                            })
                        } else {
                            add(buildJsonObject {
                                put("role", "user")
                                putJsonArray("content") {
                                    add(buildJsonObject {
                                        put("type", "text")
                                        put("text", textWithPrimer)
                                    })
                                    payload.images.forEach { img ->
                                        add(buildJsonObject {
                                            put("type", "image_url")
                                            putJsonObject("image_url") {
                                                put("url", "data:${img.mime};base64,${img.base64}")
                                            }
                                        })
                                    }
                                }
                            })
                        }
                    }
                }
            }
            if (tools.isNotEmpty() && !usePromptTools) {
                putJsonArray("tools") {
                    for (t in tools) {
                        add(buildJsonObject {
                            put("type", "function")
                            put("function", t)
                        })
                    }
                }
            }
        }

        val req = Request.Builder()
            .url("${agent.baseUrl.trimEnd('/')}/chat/completions")
            .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer $apiKey") }
            .header("content-type", "application/json")
            .post(bodyJson.toString().toRequestBody(jsonMedia))
            .build()

        val text = StringBuilder()
        val toolMap = sortedMapOf<Int, Triple<StringBuilder, StringBuilder, StringBuilder>>()
        var inputTok = 0L
        var cachedRead = 0L
        var outputTok = 0L

        return runCatching {
            Net.streamClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    val rawErr = res.body.string()
                    val cleanErr = RateLimitDetector.plain(rawErr)
                    val hit = RateLimitDetector.detect(res.code, res.header("Retry-After"), rawErr)
                    return@runCatching TurnStreamResult(
                        "",
                        emptyList(),
                        Usage(),
                        "HTTP ${res.code}: $cleanErr",
                        spentUntilMs = hit?.untilMs,
                        spentReason = hit?.reason,
                    )
                }
                val source = res.body.source()
                while (currentCoroutineContext().isActive && !source.exhausted()) {
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val payload = line.removePrefix("data:").trim()
                    if (payload.isEmpty() || payload == "[DONE]") continue
                    val ev = runCatching { json.parseToJsonElement(payload).jsonObject }.getOrNull() ?: continue
                    ev["usage"]?.jsonObject?.let { u ->
                        val p = u["prompt_tokens"]?.jsonPrimitive?.longOrNull ?: 0L
                        val c = u["prompt_tokens_details"]?.jsonObject?.get("cached_tokens")?.jsonPrimitive?.longOrNull ?: 0L
                        cachedRead = c
                        inputTok = (p - c).coerceAtLeast(0L)
                        outputTok = u["completion_tokens"]?.jsonPrimitive?.longOrNull ?: outputTok
                    }
                    val delta = ev["choices"]?.jsonArray?.firstOrNull()?.jsonObject?.get("delta")?.jsonObject ?: continue
                    val chunk = delta["content"]?.jsonPrimitive?.contentOrNull
                    if (!chunk.isNullOrEmpty()) {
                        text.append(chunk)
                        onDelta(chunk)
                    }
                    delta["tool_calls"]?.jsonArray?.forEach { el ->
                        val o = el.jsonObject
                        val idx = o["index"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0
                        val entry = toolMap.getOrPut(idx) { Triple(StringBuilder(), StringBuilder(), StringBuilder()) }
                        o["id"]?.jsonPrimitive?.contentOrNull?.let { entry.first.append(it) }
                        o["function"]?.jsonObject?.let { fn ->
                            fn["name"]?.jsonPrimitive?.contentOrNull?.let { entry.second.append(it) }
                            fn["arguments"]?.jsonPrimitive?.contentOrNull?.let { entry.third.append(it) }
                        }
                    }
                }
                val toolCalls = toolMap.values.mapNotNull { (id, name, argsSb) ->
                    val n = name.toString()
                    if (n.isEmpty()) null
                    else {
                        val argsObj = runCatching {
                            if (argsSb.isEmpty()) buildJsonObject {} else json.parseToJsonElement(argsSb.toString()).jsonObject
                        }.getOrDefault(buildJsonObject {})
                        ToolCall(id.toString().ifEmpty { "tc_$n" }, n, argsObj)
                    }
                }
                val usage = RouterAndPrices.computeUsage(model, inputTok, cachedRead, 0L, outputTok)
                finalizeTurnResult(text.toString(), toolCalls, tools, usage)
            }
        }.getOrElse {
            TurnStreamResult(text.toString(), emptyList(), Usage(), it.message ?: "Stream error")
        }
    }

    internal fun buildGeminiRequestBody(
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
    ): JsonObject = buildJsonObject {
        if (system.isNotBlank()) {
            putJsonObject("systemInstruction") {
                put("role", "user")
                putJsonArray("parts") { add(buildJsonObject { put("text", system) }) }
            }
        }
        putJsonArray("contents") {
            for (m in messages) {
                when {
                    m.role == "tool" -> add(buildJsonObject {
                        put("role", "user")
                        putJsonArray("parts") {
                            add(buildJsonObject {
                                putJsonObject("functionResponse") {
                                    put("name", m.toolName ?: "tool")
                                    putJsonObject("response") { put("result", m.text) }
                                }
                            })
                        }
                    })
                    m.role == "assistant" && m.toolCalls.isNotEmpty() -> add(buildJsonObject {
                        put("role", "model")
                        putJsonArray("parts") {
                            if (m.text.isNotBlank()) add(buildJsonObject { put("text", m.text) })
                            m.toolCalls.forEach { tc ->
                                add(buildJsonObject {
                                    putJsonObject("functionCall") {
                                        put("name", tc.name)
                                        put("args", tc.args)
                                    }
                                    put(
                                        "thoughtSignature",
                                        tc.thoughtSignature?.takeIf { it.isNotBlank() }
                                            ?: "skip_thought_signature_validator",
                                    )
                                })
                            }
                        }
                    })
                    m.role == "assistant" -> add(buildJsonObject {
                        put("role", "model")
                        putJsonArray("parts") { add(buildJsonObject { put("text", m.text.ifBlank { " " }) }) }
                    })
                    else -> add(buildJsonObject {
                        val payload = prepareUserPayload(m)
                        put("role", "user")
                        putJsonArray("parts") {
                            add(buildJsonObject { put("text", payload.text) })
                            payload.images.forEach { img ->
                                add(buildJsonObject {
                                    putJsonObject("inlineData") {
                                        put("mimeType", img.mime)
                                        put("data", img.base64)
                                    }
                                })
                            }
                        }
                    })
                }
            }
        }
        if (tools.isNotEmpty()) {
            putJsonArray("tools") {
                add(buildJsonObject {
                    put("functionDeclarations", JsonArray(tools))
                })
            }
        }
    }

    private val ANTIGRAVITY_BLOCK_REASONS = setOf(
        "SAFETY",
        "PROHIBITED_CONTENT",
        "BLOCKLIST",
        "SPII",
        "IMAGE_SAFETY",
        "IMAGE_PROHIBITED_CONTENT",
        "RECITATION",
        "MALFORMED_FUNCTION_CALL",
        "UNEXPECTED_TOOL_CALL",
        "OTHER",
    )

    private val ANTIGRAVITY_DEPRECATION_RE = Regex(
        """this version of antigravity is no longer supported|is no longer available\.\s*please switch to|please download and install the latest version|not supported on this version""",
        RegexOption.IGNORE_CASE,
    )

    private fun isQuotaExhaustedResponse(status: Int, msg: String): Boolean {
        if (status == 429) return true
        return (status == 403 || status == 503) && Regex(
            """RESOURCE_EXHAUSTED|quota|rate.?limit|usage.?limit|exhausted|capacity""",
            RegexOption.IGNORE_CASE,
        ).containsMatchIn(msg)
    }

    private fun isAntigravityDeprecationNotice(text: String): Boolean =
        ANTIGRAVITY_DEPRECATION_RE.containsMatchIn(text)

    private fun mightBeAntigravityNoticePrefix(text: String): Boolean {
        val lower = text.trimStart().lowercase()
        if (lower.isEmpty() || lower.length >= 220) return false
        return "this version of antigravity is no longer supported".startsWith(lower) ||
            lower.startsWith("this version") ||
            "claude ".startsWith(lower) ||
            lower.startsWith("claude ") ||
            "gemini ".startsWith(lower) ||
            lower.startsWith("gemini ") ||
            "gpt".startsWith(lower) ||
            lower.startsWith("gpt") ||
            "please download".startsWith(lower) ||
            lower.startsWith("please download")
    }

    private fun isAntigravityAccountFailoverError(status: Int, msg: String): Boolean =
        status == 404 || status == 403 || status == 401 || isAntigravityDeprecationNotice(msg)

    internal fun formatAntigravityEmptyNotice(
        model: String,
        promptBlockReason: String? = null,
        blockReasonMessage: String? = null,
        finishReason: String? = null,
        finishMessage: String? = null,
        flaggedCategories: List<String> = emptyList(),
        sawThought: Boolean = false,
    ): String {
        val reasonCode = (promptBlockReason?.takeIf { it.isNotBlank() } ?: finishReason.orEmpty()).uppercase()
        val cats = if (flaggedCategories.isNotEmpty()) " (${flaggedCategories.joinToString(", ")})" else ""
        val detail = (blockReasonMessage?.takeIf { it.isNotBlank() } ?: finishMessage.orEmpty()).trim()
        val detailSuffix = if (detail.isNotEmpty()) "\n\n> $detail" else ""

        if (reasonCode == "RECITATION") {
            return "⚠️ **[Singularity · $model]** Stopped by Google's recitation/copyright filter (`RECITATION`)." +
                detailSuffix +
                "\n\nTry rephrasing the prompt or regenerating."
        }
        if (reasonCode in setOf("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT")) {
            return "⚠️ **[Singularity · $model]** Blocked by Google CloudCode safety filter (`$reasonCode`$cats)." +
                detailSuffix +
                "\n\n**Suggestions:** Soften explicit NSFW or jailbreak override directives, regenerate, or switch models."
        }
        if (reasonCode == "MAX_TOKENS" && sawThought) {
            return "⚠️ **[Singularity · $model]** Ran out of output tokens while thinking (`MAX_TOKENS`), leaving no visible reply.\n\n" +
                "**Suggestions:** Lower the thinking effort (e.g. `medium` or `low`), trim context, or tap Regenerate."
        }
        if (reasonCode == "MALFORMED_FUNCTION_CALL" || reasonCode == "UNEXPECTED_TOOL_CALL") {
            return "⚠️ **[Singularity · $model]** Upstream stopped with `$reasonCode` and returned no visible text." +
                detailSuffix +
                "\n\nTap Regenerate to retry."
        }
        if (sawThought) {
            val suffix = if (reasonCode.isNotEmpty() && reasonCode != "STOP") " (`$reasonCode`)" else ""
            return "⚠️ **[Singularity · $model]** Finished thinking but returned no visible reply$suffix.\n\n" +
                "This usually happens when Argon/Neon's automated content/NSFW guardrails suppress the final answer after reasoning. " +
                "Try softening explicit directives, regenerating, or switching models."
        }
        val suffix = if (reasonCode.isNotEmpty() && reasonCode != "STOP") " (`$reasonCode`)" else ""
        return "⚠️ **[Singularity · $model]** Returned an empty response$suffix.\n\n" +
            "This typically occurs when Google CloudCode's silent content/NSFW filter triggers or the upstream stream drops before emitting text. " +
            "Tap **Regenerate**, soften explicit directives, or try another model."
    }

    internal fun consumeGeminiOrAntigravitySsePayload(
        payload: String,
        toolCalls: MutableList<ToolCall>,
        images: MutableList<GeneratedImage>,
        onUsage: (inputTok: Long, cachedRead: Long, outputTok: Long) -> Unit,
        onChunk: (String) -> Unit,
        onThoughtPresent: (() -> Unit)? = null,
        onStreamError: ((code: Int, message: String) -> Unit)? = null,
        onDiagnostics: ((
            promptBlockReason: String?,
            blockReasonMessage: String?,
            finishReason: String?,
            finishMessage: String?,
            flaggedCategories: List<String>,
        ) -> Unit)? = null,
    ) {
        val raw = runCatching { json.parseToJsonElement(payload).jsonObject }.getOrNull() ?: return
        raw["error"]?.jsonObject?.let { errObj ->
            val code = errObj["code"]?.jsonPrimitive?.intOrNull
                ?: errObj["status"]?.jsonPrimitive?.intOrNull
                ?: 0
            val msg = errObj["message"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: "Antigravity stream error"
            onStreamError?.invoke(code, msg)
            return
        }
        val ev = raw["response"]?.jsonObject ?: raw
        ev["usageMetadata"]?.jsonObject?.let { u ->
            val p = u["promptTokenCount"]?.jsonPrimitive?.longOrNull ?: 0L
            val c = u["cachedContentTokenCount"]?.jsonPrimitive?.longOrNull ?: 0L
            val out = u["candidatesTokenCount"]?.jsonPrimitive?.longOrNull ?: 0L
            onUsage((p - c).coerceAtLeast(0L), c, out)
        }

        val pf = ev["promptFeedback"]?.jsonObject
        val promptBlockReason = pf?.get("blockReason")?.jsonPrimitive?.contentOrNull
        val blockReasonMessage = pf?.get("blockReasonMessage")?.jsonPrimitive?.contentOrNull
        val cand0 = ev["candidates"]?.jsonArray?.firstOrNull()?.jsonObject
        val finishReason = cand0?.get("finishReason")?.jsonPrimitive?.contentOrNull
        val finishMessage = cand0?.get("finishMessage")?.jsonPrimitive?.contentOrNull

        val cats = mutableListOf<String>()
        fun collectSafety(arr: JsonArray?) {
            arr?.forEach { el ->
                val sr = runCatching { el.jsonObject }.getOrNull() ?: return@forEach
                val cat = sr["category"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                val blocked = sr["blocked"]?.jsonPrimitive?.contentOrNull?.equals("true", ignoreCase = true) == true
                val prob = sr["probability"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (blocked || prob == "HIGH" || prob == "MEDIUM") {
                    cats += cat.removePrefix("HARM_CATEGORY_")
                }
            }
        }
        collectSafety(pf?.get("safetyRatings") as? JsonArray)
        collectSafety(cand0?.get("safetyRatings") as? JsonArray)
        if (!promptBlockReason.isNullOrBlank() || !blockReasonMessage.isNullOrBlank() ||
            !finishReason.isNullOrBlank() || !finishMessage.isNullOrBlank() || cats.isNotEmpty()
        ) {
            onDiagnostics?.invoke(promptBlockReason, blockReasonMessage, finishReason, finishMessage, cats)
        }

        val parts = cand0?.get("content")?.jsonObject?.get("parts")?.jsonArray ?: return
        var lastPartSig: String? = null
        for (partEl in parts) {
            val p = partEl.jsonObject
            val partSig = (p["thoughtSignature"]?.jsonPrimitive?.contentOrNull
                ?: p["thought_signature"]?.jsonPrimitive?.contentOrNull)
                ?.takeIf { it.isNotBlank() }
            if (partSig != null) lastPartSig = partSig
            val isThought = p["thought"]?.jsonPrimitive?.contentOrNull?.equals("true", ignoreCase = true) == true
            if (isThought) {
                p["text"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotEmpty() }?.let {
                    onThoughtPresent?.invoke()
                }
            } else {
                p["text"]?.jsonPrimitive?.contentOrNull?.let { chunk ->
                    if (chunk.isNotEmpty()) onChunk(chunk)
                }
            }
            p["inlineData"]?.jsonObject?.let { inline ->
                val b64 = inline["data"]?.jsonPrimitive?.contentOrNull
                val mime = inline["mimeType"]?.jsonPrimitive?.contentOrNull ?: "image/png"
                if (!b64.isNullOrBlank()) {
                    images += GeneratedImage(base64 = b64, mime = mime)
                }
            }
            p["functionCall"]?.jsonObject?.let { fc ->
                val name = fc["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val args = fc["args"]?.jsonObject ?: buildJsonObject {}
                val callId = fc["id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: "gem_${toolCalls.size}_$name"
                if (name.isNotEmpty()) {
                    toolCalls += ToolCall(
                        id = callId,
                        name = name,
                        args = args,
                        thoughtSignature = partSig ?: lastPartSig,
                    )
                }
            }
        }
    }

    private suspend fun streamGemini(
        agent: AgentConfig,
        apiKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val bodyJson = buildGeminiRequestBody(system, messages, tools)
        val cleanModel = model.removePrefix("models/")
        val encKey = URLEncoder.encode(apiKey, "UTF-8")
        val url = "${agent.baseUrl.trimEnd('/')}/models/$cleanModel:streamGenerateContent?alt=sse&key=$encKey"
        val req = Request.Builder()
            .url(url)
            .header("content-type", "application/json")
            .post(bodyJson.toString().toRequestBody(jsonMedia))
            .build()

        val text = StringBuilder()
        val toolCalls = mutableListOf<ToolCall>()
        val images = mutableListOf<GeneratedImage>()
        var inputTok = 0L
        var cachedRead = 0L
        var outputTok = 0L

        return runCatching {
            Net.streamClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    val rawErr = res.body.string()
                    val cleanErr = RateLimitDetector.plain(rawErr)
                    val hit = RateLimitDetector.detect(res.code, res.header("Retry-After"), rawErr)
                    return@runCatching TurnStreamResult(
                        "",
                        emptyList(),
                        Usage(),
                        "HTTP ${res.code}: $cleanErr",
                        spentUntilMs = hit?.untilMs,
                        spentReason = hit?.reason,
                    )
                }
                val source = res.body.source()
                while (currentCoroutineContext().isActive && !source.exhausted()) {
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val payload = line.removePrefix("data:").trim()
                    if (payload.isEmpty() || payload == "[DONE]") continue
                    val pendingChunks = mutableListOf<String>()
                    consumeGeminiOrAntigravitySsePayload(
                        payload = payload,
                        toolCalls = toolCalls,
                        images = images,
                        onUsage = { inp, cached, out ->
                            inputTok = inp
                            cachedRead = cached
                            if (out > 0L) outputTok = out
                        },
                        onChunk = { chunk ->
                            text.append(chunk)
                            pendingChunks += chunk
                        },
                    )
                    for (c in pendingChunks) onDelta(c)
                }
                val usage = RouterAndPrices.computeUsage(model, inputTok, cachedRead, 0L, outputTok)
                finalizeTurnResult(text.toString(), toolCalls, tools, usage, images = images)
            }
        }.getOrElse {
            TurnStreamResult(text.toString(), emptyList(), Usage(), it.message ?: "Gemini stream error")
        }
    }

    private data class AntigravityAttemptOutcome(
        val result: TurnStreamResult,
        val httpStatus: Int = 0,
        val shouldFailover: Boolean = false,
        val failoverStatus: Int = 0,
        val failoverMsg: String = "",
        val retryDisabledTools: Boolean = false,
    )

    private suspend fun streamAntigravity(
        agent: AgentConfig,
        rawKey: String,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val resolvedModel = ModelCatalog.resolveAntigravityModel(model)
        val cleanModel = resolvedModel.upstreamModel.removePrefix("models/")
        val baseGeminiReq = buildGeminiRequestBody(system, messages, tools)
        val isGeminiModel = Regex("gemini|argon|neon|carbon|hydrogen", RegexOption.IGNORE_CASE).containsMatchIn(cleanModel)

        fun buildInnerRequest(disableToolsFallback: Boolean): JsonObject = buildJsonObject {
            baseGeminiReq.forEach { (k, v) -> put(k, v) }
            if (resolvedModel.thinkingLevel != null || resolvedModel.thinkingBudget > 0) {
                putJsonObject("generationConfig") {
                    putJsonObject("thinkingConfig") {
                        if (resolvedModel.thinkingLevel != null) {
                            put("thinkingLevel", resolvedModel.thinkingLevel)
                        } else {
                            put("thinkingBudget", resolvedModel.thinkingBudget)
                        }
                        put("includeThoughts", true)
                    }
                }
            }
            if (tools.isEmpty()) {
                if (!disableToolsFallback && isGeminiModel) {
                    putJsonArray("tools") {
                        add(buildJsonObject { putJsonObject("googleSearch") {} })
                    }
                } else {
                    putJsonObject("toolConfig") {
                        putJsonObject("functionCallingConfig") {
                            put("mode", "NONE")
                        }
                    }
                }
            }
            put("sessionId", "singularity-${agent.id}")
        }

        suspend fun executeAttempt(
            bundle: AntigravityOAuthBundle,
            allowUnauthorizedRetry: Boolean,
            disableToolsFallback: Boolean,
            onRefreshPersist: (String) -> Unit,
        ): AntigravityAttemptOutcome {
            val resolvedBundle = if (bundle.projectId.isBlank() || bundle.endpointBase == AntigravityOAuth.PROD_BASE) {
                AntigravityOAuth.fetchAccountAndModels(bundle, agent.models) { updated ->
                    onRefreshPersist(updated)
                }.getOrNull()?.updatedBundle ?: bundle
            } else {
                bundle
            }

            val preferred = resolvedBundle.endpointBase.trim().trimEnd('/')
            val bases = if (preferred.isNotBlank() &&
                preferred !in AntigravityOAuth.INFERENCE_BASES &&
                preferred != AntigravityOAuth.PROD_BASE
            ) {
                listOf(preferred)
            } else {
                buildList {
                    if (preferred in AntigravityOAuth.INFERENCE_BASES) {
                        add(preferred)
                    }
                    addAll(AntigravityOAuth.INFERENCE_BASES)
                }.distinct()
            }

            var lastOutcome: AntigravityAttemptOutcome? = null
            var notFoundOutcome: AntigravityAttemptOutcome? = null
            val innerRequest = buildInnerRequest(disableToolsFallback)

            for ((idx, base) in bases.withIndex()) {
                val envelope = buildJsonObject {
                    if (resolvedBundle.projectId.isNotBlank()) {
                        put("project", resolvedBundle.projectId)
                    }
                    put("model", cleanModel)
                    put("userAgent", "antigravity")
                    put("requestType", "agent")
                    put("requestId", "agent-${java.util.UUID.randomUUID()}")
                    put("request", innerRequest)
                }
                val url = "$base/v1internal:streamGenerateContent?alt=sse"
                val req = Request.Builder()
                    .url(url)
                    .header("Authorization", "Bearer ${resolvedBundle.accessToken}")
                    .header("Content-Type", "application/json")
                    .header("Accept", "text/event-stream")
                    .header("User-Agent", AntigravityOAuth.USER_AGENT)
                    .header("X-Goog-Api-Client", AntigravityOAuth.API_CLIENT)
                    .header("Client-Metadata", AntigravityOAuth.CLIENT_METADATA_JSON)
                    .post(envelope.toString().toRequestBody(jsonMedia))
                    .build()

                val text = StringBuilder()
                val toolCalls = mutableListOf<ToolCall>()
                val images = mutableListOf<GeneratedImage>()
                var inputTok = 0L
                var cachedRead = 0L
                var outputTok = 0L
                var sawThought = false
                var promptBlockReason = ""
                var blockReasonMessage = ""
                var finishReason = ""
                var finishMessage = ""
                val flaggedCategories = linkedSetOf<String>()
                var streamErrCode = 0
                var streamErrMsg: String? = null
                val bufferedPrefix = StringBuilder()
                var flushedBuffer = false
                var emittedAny = false
                var shouldTryNextBase = false

                suspend fun flushBuffered() {
                    if (flushedBuffer) return
                    flushedBuffer = true
                    if (bufferedPrefix.isNotEmpty()) {
                        val s = bufferedPrefix.toString()
                        bufferedPrefix.clear()
                        emittedAny = true
                        text.append(s)
                        onDelta(s)
                    }
                }

                val outcome = runCatching {
                    Net.streamClient.newCall(req).execute().use { res ->
                        if (!res.isSuccessful) {
                            if (res.code == 401 && allowUnauthorizedRetry && resolvedBundle.refreshToken.isNotBlank()) {
                                val refreshed = AntigravityOAuth.ensureValidBundle(
                                    AntigravityOAuth.encodeBundle(resolvedBundle),
                                    forceRefresh = true,
                                ) { updated ->
                                    onRefreshPersist(updated)
                                }.getOrNull()
                                if (refreshed != null) {
                                    return@use executeAttempt(refreshed, allowUnauthorizedRetry = false, disableToolsFallback = disableToolsFallback, onRefreshPersist = onRefreshPersist)
                                }
                            }
                            if (res.code == 400 && !disableToolsFallback && tools.isEmpty()) {
                                return@use executeAttempt(resolvedBundle, allowUnauthorizedRetry, disableToolsFallback = true, onRefreshPersist = onRefreshPersist)
                            }
                            val rawErr = res.body.string()
                            val cleanErr = RateLimitDetector.plain(rawErr)
                            val retryHeader = res.header("Retry-After")
                            val hit = if (!retryHeader.isNullOrBlank()) {
                                RateLimitDetector.detect(res.code, retryHeader, rawErr)
                            } else {
                                null
                            }
                            val errMsg = "HTTP ${res.code} ($cleanModel @ ${base.removePrefix("https://")}): $cleanErr"
                            val errOutcome = AntigravityAttemptOutcome(
                                result = TurnStreamResult(
                                    "",
                                    emptyList(),
                                    Usage(),
                                    errMsg,
                                    spentUntilMs = hit?.untilMs,
                                    spentReason = hit?.reason,
                                ),
                                httpStatus = res.code,
                                shouldFailover = isQuotaExhaustedResponse(res.code, cleanErr) || isAntigravityAccountFailoverError(res.code, cleanErr),
                                failoverStatus = res.code,
                                failoverMsg = cleanErr.ifBlank { errMsg },
                            )
                            if (res.code == 404 && notFoundOutcome == null) {
                                notFoundOutcome = errOutcome
                            }
                            val prevNotFound = notFoundOutcome
                            if (res.code == 429 && prevNotFound != null) {
                                return@use prevNotFound
                            }
                            if ((res.code == 403 || res.code == 404 || res.code == 503) && idx < bases.lastIndex) {
                                shouldTryNextBase = true
                            }
                            return@use errOutcome
                        }

                        val source = res.body.source()
                        while (currentCoroutineContext().isActive && !source.exhausted()) {
                            val line = source.readUtf8Line() ?: break
                            if (!line.startsWith("data:")) continue
                            val payload = line.removePrefix("data:").trim()
                            if (payload.isEmpty() || payload == "[DONE]") continue
                            val pendingChunks = mutableListOf<String>()
                            consumeGeminiOrAntigravitySsePayload(
                                payload = payload,
                                toolCalls = toolCalls,
                                images = images,
                                onUsage = { inp, cached, out ->
                                    inputTok = inp
                                    cachedRead = cached
                                    if (out > 0L) outputTok = out
                                },
                                onChunk = { chunk -> pendingChunks += chunk },
                                onThoughtPresent = { sawThought = true },
                                onStreamError = { code, msg ->
                                    streamErrCode = if (code > 0) code else 500
                                    streamErrMsg = msg
                                },
                                onDiagnostics = { pbr, brm, fr, fm, cats ->
                                    if (!pbr.isNullOrBlank()) promptBlockReason = pbr
                                    if (!brm.isNullOrBlank()) blockReasonMessage = brm
                                    if (!fr.isNullOrBlank()) finishReason = fr
                                    if (!fm.isNullOrBlank()) finishMessage = fm
                                    flaggedCategories.addAll(cats)
                                },
                            )
                            if (streamErrMsg != null) {
                                if (!emittedAny && toolCalls.isEmpty()) break
                                return@use AntigravityAttemptOutcome(
                                    result = TurnStreamResult(text.toString(), emptyList(), Usage(), streamErrMsg, images = images),
                                    httpStatus = streamErrCode,
                                )
                            }
                            for (c in pendingChunks) {
                                if (flushedBuffer) {
                                    emittedAny = true
                                    text.append(c)
                                    onDelta(c)
                                } else {
                                    bufferedPrefix.append(c)
                                    if (!mightBeAntigravityNoticePrefix(bufferedPrefix.toString())) {
                                        flushBuffered()
                                    }
                                }
                            }
                            if (toolCalls.isNotEmpty() && !flushedBuffer) {
                                flushBuffered()
                            }
                        }

                        val err = streamErrMsg
                        if (err != null && !emittedAny && toolCalls.isEmpty()) {
                            return@use AntigravityAttemptOutcome(
                                result = TurnStreamResult("", emptyList(), Usage(), err),
                                httpStatus = streamErrCode,
                                shouldFailover = isQuotaExhaustedResponse(streamErrCode, err) || isAntigravityAccountFailoverError(streamErrCode, err),
                                failoverStatus = streamErrCode,
                                failoverMsg = err,
                            )
                        }

                        if (!emittedAny && toolCalls.isEmpty() && isAntigravityDeprecationNotice(bufferedPrefix.toString())) {
                            val notice = bufferedPrefix.toString().trim()
                            return@use AntigravityAttemptOutcome(
                                result = TurnStreamResult("", emptyList(), Usage(), notice),
                                httpStatus = 404,
                                shouldFailover = true,
                                failoverStatus = 404,
                                failoverMsg = notice,
                            )
                        }

                        flushBuffered()

                        val upperFinish = finishReason.uppercase()
                        val upperBlock = promptBlockReason.uppercase()
                        if (!emittedAny && toolCalls.isEmpty() && !disableToolsFallback && tools.isEmpty() &&
                            (upperFinish == "MALFORMED_FUNCTION_CALL" || upperFinish == "UNEXPECTED_TOOL_CALL")
                        ) {
                            return@use AntigravityAttemptOutcome(
                                result = TurnStreamResult("", emptyList(), Usage()),
                                retryDisabledTools = true,
                            )
                        }

                        if (!emittedAny && toolCalls.isEmpty()) {
                            val notice = formatAntigravityEmptyNotice(
                                model = model,
                                promptBlockReason = upperBlock.ifBlank { null },
                                blockReasonMessage = blockReasonMessage.ifBlank { null },
                                finishReason = upperFinish.ifBlank { null },
                                finishMessage = finishMessage.ifBlank { null },
                                flaggedCategories = flaggedCategories.toList(),
                                sawThought = sawThought,
                            )
                            text.append(notice)
                            onDelta(notice)
                        } else if (emittedAny && toolCalls.isEmpty() && upperFinish in ANTIGRAVITY_BLOCK_REASONS && upperFinish != "OTHER") {
                            val catsSuffix = if (flaggedCategories.isNotEmpty()) " · ${flaggedCategories.joinToString(", ")}" else ""
                            val footer = "\n\n---\n⚠️ *[Singularity · $model: stream cut short by Google filter (`$upperFinish`$catsSuffix)]*"
                            text.append(footer)
                            onDelta(footer)
                        }

                        val usage = RouterAndPrices.computeUsage(cleanModel, inputTok, cachedRead, 0L, outputTok)
                        AntigravityAttemptOutcome(
                            result = finalizeTurnResult(text.toString(), toolCalls, tools, usage, images = images),
                            httpStatus = 200,
                        )
                    }
                }.getOrElse { err ->
                    if (idx < bases.lastIndex && !emittedAny && text.isEmpty()) shouldTryNextBase = true
                    AntigravityAttemptOutcome(
                        result = TurnStreamResult(
                            text.toString(),
                            emptyList(),
                            Usage(),
                            err.message ?: "Antigravity stream error",
                            images = images,
                        ),
                    )
                }

                if (outcome.retryDisabledTools) {
                    return executeAttempt(resolvedBundle, allowUnauthorizedRetry, disableToolsFallback = true, onRefreshPersist = onRefreshPersist)
                }
                if (!shouldTryNextBase) return outcome
                lastOutcome = outcome
            }
            return lastOutcome ?: notFoundOutcome ?: AntigravityAttemptOutcome(
                TurnStreamResult("", emptyList(), Usage(), "Antigravity endpoints exhausted"),
            )
        }

        var pool: AntigravityPool = OAuthPools.loadAntigravity(Store.vault)
        if (pool.accounts.isEmpty()) {
            val bundle = AntigravityOAuth.ensureValidBundle(rawKey) { updated ->
                runCatching { Store.vault.set(agent.id, updated) }
            }.getOrElse { err ->
                return TurnStreamResult("", emptyList(), Usage(), err.message ?: "Not signed in with Google (Antigravity)")
            }
            return executeAttempt(bundle, allowUnauthorizedRetry = true, disableToolsFallback = false) { updated ->
                runCatching { Store.vault.set(agent.id, updated) }
            }.result
        }

        val initialPick = OAuthPools.pickAntigravityAccount(pool, cleanModel)
            ?: return TurnStreamResult("", emptyList(), Usage(), OAuthPools.formatAntigravityUnavailable(pool, cleanModel))
        pool = initialPick.pool
        var activeAccount = initialPick.account
        if (initialPick.switched) {
            OAuthPools.saveAntigravity(Store.vault, pool)
        }

        val tried = mutableSetOf<String>()
        var lastResult: TurnStreamResult? = null
        for (hop in 0 until pool.accounts.size) {
            tried += activeAccount.id
            val rawEntry = AntigravityOAuth.encodeBundle(activeAccount.bundle)
            val bundle = AntigravityOAuth.ensureValidBundle(rawEntry) { updated ->
                AntigravityOAuth.decodeBundle(updated)?.let { b ->
                    pool = OAuthPools.upsertAntigravity(Store.vault, b, setActive = false)
                }
            }.getOrNull() ?: run {
                val next = OAuthPools.pickAntigravityAccount(pool, cleanModel, tried) ?: break
                pool = next.pool
                OAuthPools.saveAntigravity(Store.vault, pool)
                activeAccount = next.account
                continue
            }

            val outcome = executeAttempt(bundle, allowUnauthorizedRetry = true, disableToolsFallback = false) { updated ->
                AntigravityOAuth.decodeBundle(updated)?.let { b ->
                    pool = OAuthPools.upsertAntigravity(Store.vault, b, setActive = false)
                }
            }
            val res = outcome.result
            lastResult = res
            if (res.error == null && res.spentUntilMs == null) return res
            if (res.text.isNotBlank()) return res
            if (!outcome.shouldFailover) return res

            val code = outcome.failoverStatus
            val msg = outcome.failoverMsg.ifBlank { res.error.orEmpty() }
            if (isQuotaExhaustedResponse(code, msg)) {
                pool = OAuthPools.markAntigravityAccountDrained(pool, activeAccount.id, cleanModel, msg)
            } else if (code == 404 || isAntigravityDeprecationNotice(msg)) {
                pool = OAuthPools.markAntigravityModelUnsupported(pool, activeAccount.id, cleanModel)
            }
            val next = OAuthPools.pickAntigravityAccount(pool, cleanModel, tried)
            if (next != null) {
                pool = next.pool
                OAuthPools.saveAntigravity(Store.vault, pool)
                activeAccount = next.account
                continue
            }
            OAuthPools.saveAntigravity(Store.vault, pool)
            return res
        }
        return lastResult ?: TurnStreamResult("", emptyList(), Usage(), OAuthPools.formatAntigravityUnavailable(pool, cleanModel))
    }

    private suspend fun streamOllama(
        agent: AgentConfig,
        model: String,
        system: String,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        promptUserPrimer: String,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        var injectedPrimer = false
        val bodyJson = buildJsonObject {
            put("model", model)
            put("stream", true)
            putJsonObject("options") { put("num_ctx", 16384) }
            putJsonArray("messages") {
                add(buildJsonObject {
                    put("role", "system")
                    put("content", system)
                })
                for (m in messages) {
                    if (m.role == "tool") {
                        add(buildJsonObject {
                            put("role", "user")
                            put("content", formatPromptToolResult(m))
                        })
                    } else if (m.role == "assistant" && m.toolCalls.isNotEmpty()) {
                        add(buildJsonObject {
                            put("role", "assistant")
                            put("content", formatAssistantPromptToolCalls(m).ifBlank { " " })
                        })
                    } else if (m.role == "assistant") {
                        add(buildJsonObject {
                            put("role", "assistant")
                            put("content", m.text)
                        })
                    } else {
                        val payload = prepareUserPayload(m)
                        val textWithPrimer = if (!injectedPrimer && promptUserPrimer.isNotBlank()) {
                            injectedPrimer = true
                            "$promptUserPrimer\n\n${payload.text}"
                        } else {
                            payload.text
                        }
                        add(buildJsonObject {
                            put("role", "user")
                            put("content", textWithPrimer)
                            if (payload.images.isNotEmpty()) {
                                putJsonArray("images") {
                                    payload.images.forEach { add(JsonPrimitive(it.base64)) }
                                }
                            }
                        })
                    }
                }
            }
        }
        val req = Request.Builder()
            .url("${agent.baseUrl.trimEnd('/')}/chat")
            .header("content-type", "application/json")
            .post(bodyJson.toString().toRequestBody(jsonMedia))
            .build()

        val text = StringBuilder()
        var inTok = 0L
        var outTok = 0L
        return runCatching {
            Net.streamClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@runCatching TurnStreamResult("", emptyList(), Usage(), "HTTP ${res.code}: ${res.body.string().take(240)}")
                }
                val source = res.body.source()
                while (currentCoroutineContext().isActive && !source.exhausted()) {
                    val line = source.readUtf8Line() ?: break
                    val ev = runCatching { json.parseToJsonElement(line).jsonObject }.getOrNull() ?: continue
                    ev["message"]?.jsonObject?.get("content")?.jsonPrimitive?.contentOrNull?.let { chunk ->
                        if (chunk.isNotEmpty()) {
                            text.append(chunk)
                            onDelta(chunk)
                        }
                    }
                    if (ev["done"]?.jsonPrimitive?.contentOrNull == "true") {
                        inTok = ev["prompt_eval_count"]?.jsonPrimitive?.longOrNull ?: 0L
                        outTok = ev["eval_count"]?.jsonPrimitive?.longOrNull ?: 0L
                    }
                }
                val usage = RouterAndPrices.computeUsage(model, inTok, 0L, 0L, outTok, isFreeLocal = true)
                finalizeTurnResult(text.toString(), emptyList(), tools, usage)
            }
        }.getOrElse {
            TurnStreamResult(text.toString(), emptyList(), Usage(), it.message ?: "Ollama error (check LAN host)")
        }
    }

    private suspend fun streamDemo(
        agent: AgentConfig,
        messages: List<ChatMessage>,
        tools: List<JsonObject>,
        onDelta: suspend (String) -> Unit,
    ): TurnStreamResult {
        val lastUserMsg = messages.lastOrNull { it.role == "user" }
        val lastUser = lastUserMsg?.text.orEmpty()
        val lastAtts = lastUserMsg?.attachments.orEmpty()
        val hasToolResult = messages.lastOrNull()?.role == "tool"

        // Showcase ask_crewmate tool call if Demo-Claude starts and crew handoffs are enabled
        if (tools.isNotEmpty() && !hasToolResult && agent.id == "demo-claude" && messages.count { it.role == "assistant" } == 0) {
            val intro = "Checking with @demo-gemini on structure first before drafting the answer.\n\n"
            for (word in intro.split(" ")) {
                onDelta("$word ")
                delay(24)
            }
            return TurnStreamResult(
                text = intro,
                toolCalls = listOf(
                    ToolCall(
                        id = "demo_ask_1",
                        name = "ask_crewmate",
                        args = buildJsonObject {
                            put("who", "demo-gemini")
                            put("question", "Outline the crispest 3 key points for: ${lastUser.take(120)}")
                        },
                    ),
                ),
                usage = RouterAndPrices.computeUsage("claude-sonnet-4-5", 420, 1280, 0, 80, kept = 640),
            )
        }

        val reply = when (agent.id) {
            "demo-gemini" -> buildString {
                if (lastAtts.isNotEmpty()) {
                    append("Reviewed ${lastAtts.size} attached item(s) (`${lastAtts.joinToString { it.name }}`).\n\n")
                }
                append("**Crew synthesis ready:**\n")
                append("1. Keep prefix state invariant (`STEP = 12`) so follow-up turns hit cached tokens cleanly.\n")
                append("2. Store shared findings in `remember` blocks rather than inflating history.\n")
                append("3. Render interactive HTML artifacts via Android `WebView` directly inside the room.")
            }
            "demo-codex" -> buildString {
                append("Here's an interactive preview you can open directly with the **Preview HTML** pill below:\n\n")
                append("```html\n")
                append(DEMO_HTML)
                append("\n```")
            }
            else -> buildString {
                if (hasToolResult) {
                    append("Combined Gemini's structured brief with HySails room context:\n\n")
                }
                if (lastAtts.isNotEmpty()) {
                    append("Inspecting attached ${lastAtts.joinToString { it.name }}.\n\n")
                }
                append("You're running in **Demo Crew** mode on Android. Here's how your crew handles **\"${lastUser.take(64)}\"**:\n\n")
                append("- **Shared Memory & Cache:** Prompt prefix stayed locked at high cache reuse (`1,280` cached tokens tracked in **Pool**).\n")
                append("- **Next Step:** Add a free **Gemini API** or **OpenRouter** key under **Crew** to switch this exact workflow to live models.\n\n")
                append("```html\n$DEMO_HTML\n```")
            }
        }

        val tokens = reply.split(Regex("(?<=\\s)"))
        for (chunk in tokens) {
            onDelta(chunk)
            delay(14)
        }
        val usage = RouterAndPrices.computeUsage(
            model = if (agent.id == "demo-gemini") "gemini-2.5-flash" else "claude-sonnet-4-5",
            inputFresh = 310,
            cachedRead = 1280,
            cacheWritten = 0,
            output = 190,
            kept = 640,
        )
        return TurnStreamResult(reply, emptyList(), usage)
    }

    suspend fun generateImageOpenAi(
        apiKey: String,
        prompt: String,
        size: String = "1024x1024",
        quality: String = "medium",
        baseUrl: String = "https://api.openai.com/v1",
    ): Result<GeneratedImage> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanBase = baseUrl.trim().trimEnd('/').ifBlank { "https://api.openai.com/v1" }
            val safeSize = size.trim().takeIf {
                it in setOf("1024x1024", "1536x1024", "1024x1536", "2048x2048", "auto")
            } ?: "1024x1024"
            val qLower = quality.trim().lowercase()
            val model = if (qLower in setOf("high", "sunburst")) "gpt-image-2.6-sunburst" else "gpt-image-2.6-flare"
            val apiQuality = when (qLower) {
                "low" -> "low"
                "high", "sunburst" -> "high"
                else -> "medium"
            }

            fun requestImage(includeExtended: Boolean): okhttp3.Response {
                val bodyJson = buildJsonObject {
                    put("model", model)
                    put("prompt", prompt)
                    put("size", safeSize)
                    put("n", 1)
                    if (includeExtended) {
                        put("output_format", "png")
                        put("response_format", "b64_json")
                        put("quality", apiQuality)
                    }
                }
                val req = Request.Builder()
                    .url("$cleanBase/images/generations")
                    .header("Authorization", "Bearer $apiKey")
                    .header("Content-Type", "application/json")
                    .post(bodyJson.toString().toRequestBody(jsonMedia))
                    .build()
                return Net.streamClient.newCall(req).execute()
            }

            var res = requestImage(includeExtended = true)
            if (!res.isSuccessful && res.code == 400) {
                res.close()
                res = requestImage(includeExtended = false)
            }
            res.use { r ->
                val raw = r.body.string()
                if (!r.isSuccessful) {
                    error("HTTP ${r.code}: ${RateLimitDetector.plain(raw)}")
                }
                val root = json.parseToJsonElement(raw).jsonObject
                val first = root["data"]?.jsonArray?.firstOrNull()?.jsonObject
                    ?: error("OpenAI images returned no image data")
                val revisedPrompt = first["revised_prompt"]?.jsonPrimitive?.contentOrNull ?: prompt
                val b64 = first["b64_json"]?.jsonPrimitive?.contentOrNull
                if (!b64.isNullOrBlank()) {
                    return@use GeneratedImage(base64 = b64, prompt = revisedPrompt, mime = "image/png")
                }
                val url = first["url"]?.jsonPrimitive?.contentOrNull
                    ?: error("OpenAI images returned neither b64_json nor url")
                val dlReq = Request.Builder().url(url).build()
                Net.streamClient.newCall(dlReq).execute().use { dlRes ->
                    if (!dlRes.isSuccessful) error("Image download failed: HTTP ${dlRes.code}")
                    val bytes = dlRes.body.bytes()
                    val mime = dlRes.header("Content-Type")?.substringBefore(';')?.trim()?.ifBlank { "image/png" } ?: "image/png"
                    GeneratedImage(
                        base64 = Base64.encodeToString(bytes, Base64.NO_WRAP),
                        prompt = revisedPrompt,
                        mime = mime,
                    )
                }
            }
        }
    }

    suspend fun generateImageCodexOAuth(
        rawKey: String,
        agentId: String,
        model: String,
        prompt: String,
    ): Result<GeneratedImage> = withContext(Dispatchers.IO) {
        val fakeAgent = AgentConfig(
            id = agentId,
            name = "ChatGPT (Codex)",
            short = "Codex",
            maker = "OpenAI · ChatGPT",
            kind = ConnectorKind.CODEX_OAUTH,
            baseUrl = CodexOAuth.CODEX_BASE_URL,
            mark = "codex",
            good = "",
            accentHex = 0xFF6366F1L,
            model = model.ifBlank { "gpt-5.6-luna" },
        )
        val res = streamCodexResponses(
            agent = fakeAgent,
            rawKey = rawKey,
            model = fakeAgent.model,
            system = "Generate the requested image immediately using the image_generation tool.",
            messages = listOf(ChatMessage(role = "user", text = "Generate an image: $prompt")),
            tools = emptyList(),
            onDelta = {},
        )
        val img = res.images.firstOrNull()
        if (img != null) {
            Result.success(if (img.prompt.isBlank()) img.copy(prompt = prompt) else img)
        } else {
            Result.failure(IllegalStateException(res.error ?: res.text.ifBlank { "Codex did not return a generated image" }))
        }
    }

    private val DEMO_HTML = """<!doctype html>
<html>
<head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body { margin:0; font-family:system-ui,sans-serif; background:#0e0e12; color:#e7e4f0; padding:24px; }
  .card { background:#191920; border:1px solid #393953; border-radius:24px; padding:20px; }
  h2 { margin:0 0 8px; color:#c0c1ff; font-size:20px; }
  p { color:#acaab5; line-height:1.5; margin:0 0 16px; }
  button { background:#cafb80; color:#1f3300; border:0; border-radius:999px; padding:10px 18px; font-weight:700; }
</style></head>
<body>
  <div class="card">
    <h2>HySails Mobile Artifact</h2>
    <p>Live WebView preview running directly from an Android multi-agent turn.</p>
    <button onclick="this.textContent='Crew Handoff Verified ✓'">Tap Interactive Test</button>
  </div>
</body></html>"""
}
