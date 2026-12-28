package app.sunless.mobile.engine

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.OAuthPools
import app.sunless.mobile.data.Store
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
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
import kotlinx.serialization.json.put
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.Executors

data class GatewayState(
    val running: Boolean = false,
    val port: Int = 6969,
    val bindHost: String = "0.0.0.0",
    val requestCount: Long = 0L,
    val lastModel: String = "",
    val lastError: String? = null,
    val lanAddresses: List<String> = emptyList(),
    val startedAtMs: Long? = null,
)

/**
 * Embedded pure-Kotlin OpenAI-compatible HTTP/SSE server for Singularity Android.
 * Exposes GET /health, GET /v1/models, and POST /v1/chat/completions on port 6969 (configurable).
 */
object LocalGatewayServer {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val workers = Executors.newCachedThreadPool()

    private val _state = MutableStateFlow(GatewayState())
    val state: StateFlow<GatewayState> = _state

    @Volatile
    private var serverSocket: ServerSocket? = null
    private var acceptJob: Job? = null

    fun discoverAddresses(): List<String> = runCatching {
        val out = mutableListOf<String>()
        val interfaces = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
        while (interfaces.hasMoreElements()) {
            val iface = interfaces.nextElement()
            if (!iface.isUp || iface.isLoopback) continue
            val addrs = iface.inetAddresses
            while (addrs.hasMoreElements()) {
                val addr = addrs.nextElement()
                if (addr is Inet4Address && !addr.isLoopbackAddress) {
                    addr.hostAddress?.let { out.add(it) }
                }
            }
        }
        out.distinct()
    }.getOrDefault(emptyList())

    fun start(port: Int = Store.settings.value.gatewayPort, exposeLan: Boolean = true) {
        stop()
        val safePort = port.coerceIn(1024, 65535)
        val bindAddr = if (exposeLan) "0.0.0.0" else "127.0.0.1"
        runCatching {
            val sock = ServerSocket(safePort, 32, InetAddress.getByName(bindAddr))
            serverSocket = sock
            _state.value = GatewayState(
                running = true,
                port = sock.localPort,
                bindHost = bindAddr,
                lanAddresses = if (exposeLan) discoverAddresses() else emptyList(),
                startedAtMs = System.currentTimeMillis(),
            )
            acceptJob = scope.launch {
                while (isActive && !sock.isClosed) {
                    val client = runCatching { sock.accept() }.getOrNull() ?: break
                    workers.execute { handleClient(client) }
                }
            }
        }.onFailure { err ->
            _state.value = _state.value.copy(
                running = false,
                startedAtMs = null,
                lastError = err.message ?: "Failed to bind :$safePort",
            )
        }
    }

    fun stop() {
        acceptJob?.cancel()
        acceptJob = null
        runCatching { serverSocket?.close() }
        serverSocket = null
        _state.value = _state.value.copy(running = false, startedAtMs = null)
    }

    fun primaryHost(mode: String, addresses: List<String>): String? {
        val ts = addresses.firstOrNull { it.startsWith("100.") }
        val lan = addresses.firstOrNull { !it.startsWith("100.") }
        return if (mode == "tailscale") ts else (lan ?: "127.0.0.1")
    }

    fun endpointUrlFor(mode: String, state: GatewayState, fallbackPort: Int): String {
        if (!state.running) return ""
        val host = primaryHost(mode, state.lanAddresses) ?: return ""
        val p = if (state.port > 0) state.port else fallbackPort
        return "http://$host:$p/v1/chat/completions"
    }

    fun formatUptimeParts(elapsedSeconds: Long): List<Int> {
        val safe = elapsedSeconds.coerceAtLeast(0L)
        val hrs = (safe / 3600L).coerceAtMost(99L).toInt()
        val mins = ((safe % 3600L) / 60L).toInt()
        val secs = (safe % 60L).toInt()
        return listOf(hrs / 10, hrs % 10, mins / 10, mins % 10, secs / 10, secs % 10)
    }

    fun refreshAddresses() {
        _state.value = _state.value.copy(lanAddresses = discoverAddresses())
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            sock.soTimeout = 120_000
            val input = BufferedInputStream(sock.getInputStream())
            val output = BufferedOutputStream(sock.getOutputStream())

            val headLine = readAsciiLine(input) ?: return
            val parts = headLine.split(' ')
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val path = parts[1].substringBefore('?')

            val headers = mutableMapOf<String, String>()
            var contentLength = 0
            while (true) {
                val line = readAsciiLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase()
                    val v = line.substring(colon + 1).trim()
                    headers[k] = v
                    if (k == "content-length") contentLength = v.toIntOrNull() ?: 0
                }
            }

            if (method == "OPTIONS") {
                writeResponse(output, 204, "text/plain", "")
                return
            }

            val requiredToken = Store.settings.value.gatewayToken.trim()
            if (requiredToken.isNotEmpty() && path.startsWith("/v1")) {
                val auth = headers["authorization"].orEmpty()
                val provided = auth.removePrefix("Bearer ").removePrefix("bearer ").trim()
                if (provided != requiredToken) {
                    writeJsonError(output, 401, "Unauthorized: invalid Bearer token")
                    return
                }
            }

            when {
                method == "GET" && (path == "/" || path == "/health") -> {
                    val body = buildJsonObject {
                        put("ok", true)
                        put("app", "Singularity")
                        put("port", _state.value.port)
                    }.toString()
                    writeResponse(output, 200, "application/json", body)
                }

                method == "GET" && (path == "/v1/models" || path == "/models") -> {
                    val settings = Store.settings.value
                    val agyPool = OAuthPools.loadAntigravity(Store.vault)
                    val codexPool = OAuthPools.loadCodex(Store.vault)
                    val readyIds = linkedSetOf<String>().apply {
                        if (Store.cookies.credentials("aistudio").isNotEmpty()) add("aistudio")
                        if (agyPool.accounts.isNotEmpty() || Store.vault.has("antigravity-oauth")) add("antigravity-oauth")
                        if (codexPool.accounts.isNotEmpty() || Store.vault.has("codex-oauth")) add("codex-oauth")
                        if (Store.vault.has("kimi-oauth") || Store.cookies.credentials("kimi").isNotEmpty()) add("kimi-oauth")
                        if (Store.vault.has("gemini-api") || Store.cookies.credentials("gemini").any { it.token.startsWith("AIza") }) {
                            add("gemini-api")
                        }
                        listOf("claude-api", "openai-api", "grok-api", "openrouter", "deepseek-api").forEach { id ->
                            if (Store.vault.has(id)) add(id)
                        }
                        settings.connectors.forEach { c ->
                            if (c.kind == ConnectorKind.OLLAMA || Store.vault.has(c.id)) add(c.id)
                        }
                    }
                    val models = ModelCatalog.all(
                        settings = settings,
                        agentModels = emptyMap(),
                        readyAgentIds = readyIds,
                        agyPool = agyPool,
                        codexPool = codexPool,
                    )
                    val arr = buildJsonArray {
                        models.forEach { m ->
                            add(buildJsonObject {
                                put("id", m.id)
                                put("object", "model")
                                put("owned_by", m.provider)
                            })
                        }
                    }
                    val body = buildJsonObject {
                        put("object", "list")
                        put("data", arr)
                    }.toString()
                    writeResponse(output, 200, "application/json", body)
                }

                method == "POST" && (path == "/v1/chat/completions" || path == "/chat/completions") -> {
                    val rawBody = readFixedBytes(input, contentLength)
                    handleChatCompletion(rawBody, output)
                }

                else -> writeJsonError(output, 404, "Not found: $method $path")
            }
        }
    }

    private fun handleChatCompletion(rawBody: String, output: BufferedOutputStream) {
        val bodyObj = runCatching { json.parseToJsonElement(rawBody).jsonObject }.getOrNull()
        if (bodyObj == null) {
            writeJsonError(output, 400, "Invalid JSON request body")
            return
        }

        val reqModel = bodyObj["model"]?.jsonPrimitive?.contentOrNull?.ifBlank { null }
            ?: Store.settings.value.activeModelId
        val stream = bodyObj["stream"]?.jsonPrimitive?.booleanOrNull == true
        val msgsJson = bodyObj["messages"] as? JsonArray
        if (msgsJson == null || msgsJson.isEmpty()) {
            writeJsonError(output, 400, "Missing messages array")
            return
        }

        val systemParts = mutableListOf<String>()
        val chatMessages = mutableListOf<ChatMessage>()
        msgsJson.forEach { el ->
            val obj = el as? JsonObject ?: return@forEach
            val role = obj["role"]?.jsonPrimitive?.contentOrNull ?: "user"
            val text = extractMessageText(obj["content"])
            if (role == "system" || role == "developer") {
                if (text.isNotBlank()) systemParts.add(text)
            } else {
                chatMessages.add(ChatMessage(role = role, text = text))
            }
        }

        val (agent, apiKey, resolvedModel) = resolveTarget(reqModel)
        _state.value = _state.value.copy(
            requestCount = _state.value.requestCount + 1L,
            lastModel = resolvedModel,
            lastError = null,
        )

        val chatId = "chatcmpl-${UUID.randomUUID().toString().take(12)}"
        val created = System.currentTimeMillis() / 1000L

        if (stream) {
            val head = "HTTP/1.1 200 OK\r\n" +
                "Content-Type: text/event-stream; charset=utf-8\r\n" +
                "Cache-Control: no-cache\r\n" +
                "Connection: close\r\n" +
                "Access-Control-Allow-Origin: *\r\n\r\n"
            output.write(head.toByteArray(StandardCharsets.UTF_8))
            output.flush()

            val result = runCatching {
                runBlocking {
                    SseClient.streamTurn(
                        agent = agent,
                        apiKey = apiKey,
                        model = resolvedModel,
                        system = systemParts.joinToString("\n\n"),
                        messages = chatMessages,
                        tools = emptyList(),
                        onDelta = { delta ->
                            if (delta.isNotEmpty()) {
                                val chunk = buildJsonObject {
                                    put("id", chatId)
                                    put("object", "chat.completion.chunk")
                                    put("created", created)
                                    put("model", resolvedModel)
                                    put("choices", buildJsonArray {
                                        add(buildJsonObject {
                                            put("index", 0)
                                            put("delta", buildJsonObject { put("content", delta) })
                                        })
                                    })
                                }.toString()
                                synchronized(output) {
                                    output.write("data: $chunk\n\n".toByteArray(StandardCharsets.UTF_8))
                                    output.flush()
                                }
                            }
                        },
                    )
                }
            }

            result.onFailure { err ->
                _state.value = _state.value.copy(lastError = err.message)
                val errChunk = buildJsonObject {
                    put("error", buildJsonObject { put("message", err.message ?: "Upstream failed") })
                }.toString()
                runCatching {
                    output.write("data: $errChunk\n\n".toByteArray(StandardCharsets.UTF_8))
                    output.flush()
                }
            }
            runCatching {
                output.write("data: [DONE]\n\n".toByteArray(StandardCharsets.UTF_8))
                output.flush()
            }
        } else {
            val acc = StringBuilder()
            val result = runCatching {
                runBlocking {
                    SseClient.streamTurn(
                        agent = agent,
                        apiKey = apiKey,
                        model = resolvedModel,
                        system = systemParts.joinToString("\n\n"),
                        messages = chatMessages,
                        tools = emptyList(),
                        onDelta = { acc.append(it) },
                    )
                }
            }
            result.onSuccess { res ->
                val text = acc.toString().ifEmpty { res.text }
                val payload = buildJsonObject {
                    put("id", chatId)
                    put("object", "chat.completion")
                    put("created", created)
                    put("model", resolvedModel)
                    put("choices", buildJsonArray {
                        add(buildJsonObject {
                            put("index", 0)
                            put("message", buildJsonObject {
                                put("role", "assistant")
                                put("content", text)
                            })
                            put("finish_reason", "stop")
                        })
                    })
                }.toString()
                writeResponse(output, 200, "application/json", payload)
            }.onFailure { err ->
                _state.value = _state.value.copy(lastError = err.message)
                writeJsonError(output, 502, err.message ?: "Upstream completion error")
            }
        }
    }

    internal fun resolveTarget(model: String): Triple<AgentConfig, String, String> {
        val clean = model.trim()
        val lower = clean.lowercase()
        val s = Store.settings.value
        val byId = CatalogDefaults.builtinAgents.associateBy { it.id }

        val chosenAgent: AgentConfig = when {
            lower.startsWith("aistudio/") || lower.startsWith("ais-") -> byId["aistudio"]!!
            lower.startsWith("agy-") ||
                lower.startsWith("antigravity/") ||
                lower.startsWith("agy/") ||
                "hydrogen" in lower ||
                "neon" in lower ||
                "carbon" in lower ||
                "argon" in lower ||
                "gemini-3.8" in lower ||
                "gemini-3-8" in lower ||
                lower.startsWith("gpt-oss") ||
                lower.endsWith("-xhigh") ||
                lower.endsWith("-high") ||
                lower.endsWith("-medium") ||
                lower.endsWith("-thinking") -> byId["antigravity-oauth"]!!
            lower.startsWith("kimi") -> byId["kimi-oauth"]!!
            lower.contains("codex") || lower.startsWith("gpt-6-luna") || lower.startsWith("gpt-5.6-") || lower.startsWith("gpt-5.") -> byId["codex-oauth"]!!
            lower.startsWith("claude") ->
                if (Store.vault.has("claude-api") && !lower.contains("5-5")) byId["claude-api"]!! else byId["antigravity-oauth"]!!
            lower.startsWith("gemini") ->
                if (Store.vault.has("gemini-api")) byId["gemini-api"]!! else byId["antigravity-oauth"]!!
            lower.startsWith("deepseek") -> byId["deepseek-api"]!!
            lower.startsWith("grok") -> byId["grok-api"]!!
            lower.contains("/") -> byId["openrouter"]!!
            lower.startsWith("gpt-") || lower.startsWith("o4") || lower.startsWith("o3") -> byId["openai-api"]!!
            else -> byId["antigravity-oauth"] ?: CatalogDefaults.builtinAgents.first()
        }

        val customMatch = s.connectors.firstOrNull { it.model.equals(clean, ignoreCase = true) }
        if (customMatch != null) {
            val customAgent = AgentConfig(
                id = customMatch.id,
                name = customMatch.name,
                short = customMatch.name,
                maker = "Custom",
                kind = customMatch.kind,
                baseUrl = customMatch.baseUrl,
                mark = customMatch.mark,
                good = customMatch.good,
                accentHex = customMatch.accentHex,
                builtin = false,
                model = clean,
            )
            return Triple(customAgent, Store.vault.get(customMatch.id), clean)
        }

        val key = when (chosenAgent.id) {
            "aistudio" -> ""
            "antigravity-oauth" -> Store.vault.get("antigravity-oauth")
                .ifBlank { Store.cookies.credentials("antigravity").firstOrNull()?.token.orEmpty() }
            "codex-oauth" -> Store.vault.get("codex-oauth")
                .ifBlank { Store.cookies.credentials("codex").firstOrNull()?.token.orEmpty() }
            "gemini-api" -> Store.vault.get("gemini-api")
                .ifBlank { Store.cookies.credentials("gemini").firstOrNull { it.token.startsWith("AIza") }?.token.orEmpty() }
            else -> Store.vault.get(chosenAgent.id)
        }
        return Triple(chosenAgent, key, clean)
    }

    private fun extractMessageText(el: kotlinx.serialization.json.JsonElement?): String {
        if (el == null) return ""
        if (el is kotlinx.serialization.json.JsonPrimitive) return el.contentOrNull.orEmpty()
        if (el is JsonArray) {
            return el.mapNotNull { part ->
                val obj = part as? JsonObject ?: return@mapNotNull null
                obj["text"]?.jsonPrimitive?.contentOrNull
            }.joinToString("\n")
        }
        return ""
    }

    private fun readAsciiLine(input: BufferedInputStream): String? {
        val buf = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b == -1) return if (buf.size() == 0) null else buf.toString(StandardCharsets.UTF_8.name())
            if (b == '\n'.code) break
            if (b != '\r'.code) buf.write(b)
        }
        return buf.toString(StandardCharsets.UTF_8.name())
    }

    private fun readFixedBytes(input: BufferedInputStream, len: Int): String {
        if (len <= 0) return ""
        val buf = ByteArray(len)
        var off = 0
        while (off < len) {
            val n = input.read(buf, off, len - off)
            if (n < 0) break
            off += n
        }
        return String(buf, 0, off, StandardCharsets.UTF_8)
    }

    private fun writeResponse(output: BufferedOutputStream, code: Int, contentType: String, body: String) {
        val bytes = body.toByteArray(StandardCharsets.UTF_8)
        val statusText = when (code) {
            200 -> "OK"
            204 -> "No Content"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            404 -> "Not Found"
            else -> "Error"
        }
        val headers = "HTTP/1.1 $code $statusText\r\n" +
            "Content-Type: $contentType; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Connection: close\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Headers: Content-Type, Authorization\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\r\n"
        output.write(headers.toByteArray(StandardCharsets.UTF_8))
        if (bytes.isNotEmpty()) output.write(bytes)
        output.flush()
    }

    private fun writeJsonError(output: BufferedOutputStream, code: Int, message: String) {
        val body = buildJsonObject {
            put("error", buildJsonObject {
                put("message", message)
                put("code", code)
            })
        }.toString()
        writeResponse(output, code, "application/json", body)
    }
}
