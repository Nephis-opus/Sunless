package app.sunless.mobile.engine

import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import kotlin.math.roundToInt

@Serializable
data class AntigravityOAuthBundle(
    val accessToken: String,
    val refreshToken: String = "",
    val email: String = "",
    val name: String = "",
    val tierId: String = "",
    val tierLabel: String = "",
    val projectId: String = "",
    val endpointBase: String = AntigravityOAuth.DAILY_BASE,
    val clientId: String = "",
    val clientSecret: String = "",
    val expiresAtMs: Long = 0L,
)

data class AntigravityAccountCheck(
    val models: List<String>,
    val rawModels: List<String> = emptyList(),
    val tierLabel: String,
    val plan: String = "free", // free | jio-pro | plus | ai-pro | ultra
    val email: String,
    val projectId: String,
    val note: String?,
    val updatedBundle: AntigravityOAuthBundle,
    val geminiPct: Int? = null,
    val geminiResetAtMs: Long? = null,
    val thirdPartyPct: Int? = null,
    val thirdPartyResetAtMs: Long? = null,
)

data class AntigravityLoopbackSession(
    val state: String,
    val codeVerifier: String,
    val redirectUri: String,
    val authUrl: String,
    val clientId: String,
    val clientSecret: String,
    val serverSocket: ServerSocket?,
)

sealed interface AntigravityAuthUiState {
    data object Idle : AntigravityAuthUiState
    data object Starting : AntigravityAuthUiState
    data class WaitingForBrowser(
        val authUrl: String,
        val redirectUri: String,
        val detail: String = "Finish Google sign-in in the browser, then come back to Singularity.",
    ) : AntigravityAuthUiState
    data object Exchanging : AntigravityAuthUiState
    data class Failed(val message: String) : AntigravityAuthUiState
}

/**
 * Native Google Antigravity / Cloud Code Assist OAuth 2.0 PKCE + tier & model discovery.
 */
object AntigravityOAuth {
    const val DEFAULT_CLIENT_ID = ""
    const val DEFAULT_CLIENT_SECRET = ""
    const val AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
    const val TOKEN_URL = "https://oauth2.googleapis.com/token"
    const val USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
    const val PROD_BASE = "https://cloudcode-pa.googleapis.com"
    const val DAILY_BASE = "https://daily-cloudcode-pa.sandbox.googleapis.com"
    const val DAILY_PROD_BASE = "https://daily-cloudcode-pa.googleapis.com"
    val INFERENCE_BASES = listOf(DAILY_PROD_BASE, DAILY_BASE, PROD_BASE)
    const val PREFERRED_PORT = 51121
    const val USER_AGENT = "antigravity/2.32.0 (aidev_client; os_type=linux; arch=amd64; cl=1020489536; datacollection_opt_in=false)"
    const val API_CLIENT = "google-cloud-sdk vscode_cloudshelleditor/0.1"
    const val CLIENT_METADATA_JSON =
        """{"ideType":"ANTIGRAVITY","platform":"PLATFORM_UNSPECIFIED","pluginType":"GEMINI"}"""
    const val SCOPES =
        "https://www.googleapis.com/auth/cloud-platform " +
            "https://www.googleapis.com/auth/userinfo.email " +
            "https://www.googleapis.com/auth/userinfo.profile " +
            "https://www.googleapis.com/auth/cclog " +
            "https://www.googleapis.com/auth/experimentsandconfigs"

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val random = SecureRandom()

    fun encodeBundle(bundle: AntigravityOAuthBundle): String = json.encodeToString(bundle)

    fun decodeBundle(raw: String): AntigravityOAuthBundle? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("{")) {
            runCatching { json.decodeFromString<AntigravityOAuthBundle>(trimmed) }
                .getOrNull()
                ?.takeIf { it.accessToken.isNotBlank() || it.refreshToken.isNotBlank() }
                ?.let { return it }

            // Support importing Gemini CLI oauth_creds.json or opencode antigravity-accounts.json
            val root = runCatching { json.parseToJsonElement(trimmed).jsonObject }.getOrNull() ?: return null
            val firstAcct = root["accounts"]?.jsonArray?.firstOrNull()?.jsonObject
            val src = firstAcct ?: root
            val access = src["access_token"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: src["accessToken"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: ""
            val refresh = src["refresh_token"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: src["refreshToken"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: ""
            if (access.isEmpty() && refresh.isEmpty()) return null
            val email = src["email"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val proj = src["managedProjectId"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: src["projectId"]?.jsonPrimitive?.contentOrNull?.trim()
                ?: ""
            val expiry = src["expiry_date"]?.jsonPrimitive?.longOrNull
                ?: src["expiresAtMs"]?.jsonPrimitive?.longOrNull
                ?: 0L
            return AntigravityOAuthBundle(
                accessToken = access,
                refreshToken = refresh,
                email = email,
                projectId = proj,
                expiresAtMs = expiry,
            )
        }
        if (trimmed.startsWith("1//")) {
            return AntigravityOAuthBundle(accessToken = "", refreshToken = trimmed)
        }
        if (trimmed.startsWith("ya29.")) {
            return AntigravityOAuthBundle(accessToken = trimmed)
        }
        return null
    }

    fun formatTierLabel(tierId: String?, tierName: String? = null): String {
        val raw = "${tierId.orEmpty()} ${tierName.orEmpty()}".lowercase()
        return when {
            "ultra" in raw -> "Ultra"
            "pro" in raw -> "Pro"
            "plus" in raw -> "Plus"
            "standard" in raw || "enterprise" in raw -> "Standard"
            "free" in raw || "legacy" in raw -> "Free"
            else -> tierName?.takeIf { it.isNotBlank() }
                ?: tierId?.takeIf { it.isNotBlank() }
                ?: ""
        }
    }

    fun startLoopbackSession(
        customClientId: String = "",
        customClientSecret: String = "",
    ): AntigravityLoopbackSession {
        val clientId = customClientId.trim().ifBlank { DEFAULT_CLIENT_ID }
        val clientSecret = customClientSecret.trim().ifBlank {
            if (clientId == DEFAULT_CLIENT_ID) DEFAULT_CLIENT_SECRET else ""
        }
        val server = runCatching {
            ServerSocket(PREFERRED_PORT, 4, InetAddress.getByName("127.0.0.1"))
        }.getOrNull() ?: runCatching {
            ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        }.getOrNull()
        val port = server?.localPort ?: PREFERRED_PORT
        val redirectUri = "http://localhost:$port/oauth-callback"
        val verifier = randomBase64Url(48)
        val challenge = sha256Base64Url(verifier)
        val state = randomBase64Url(24)

        fun enc(v: String) = URLEncoder.encode(v, "UTF-8")
        val authUrl = buildString {
            append(AUTH_URL)
            append("?client_id=").append(enc(clientId))
            append("&redirect_uri=").append(enc(redirectUri))
            append("&response_type=code")
            append("&scope=").append(enc(SCOPES))
            append("&code_challenge=").append(enc(challenge))
            append("&code_challenge_method=S256")
            append("&state=").append(enc(state))
            append("&access_type=offline")
            append("&prompt=consent")
        }

        return AntigravityLoopbackSession(
            state = state,
            codeVerifier = verifier,
            redirectUri = redirectUri,
            authUrl = authUrl,
            clientId = clientId,
            clientSecret = clientSecret,
            serverSocket = server,
        )
    }

    suspend fun awaitLoopbackCode(
        session: AntigravityLoopbackSession,
        timeoutMs: Long = 180_000L,
    ): Result<String> = withContext(Dispatchers.IO) {
        val server = session.serverSocket
            ?: return@withContext Result.failure(IllegalStateException("Local callback port unavailable"))
        runCatching {
            server.soTimeout = timeoutMs.toInt().coerceAtLeast(1000)
            while (true) {
                val sock = try {
                    server.accept()
                } catch (_: SocketTimeoutException) {
                    error("Timed out waiting for browser callback. Paste the callback URL or token instead.")
                }
                sock.use { client ->
                    client.soTimeout = 5000
                    val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8))
                    val reqLine = reader.readLine().orEmpty()
                    val path = reqLine.split(' ').getOrNull(1).orEmpty()
                    if (!path.startsWith("/oauth-callback") && !path.startsWith("/callback")) {
                        val notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        client.getOutputStream().write(notFound.toByteArray(StandardCharsets.UTF_8))
                        client.getOutputStream().flush()
                        continue
                    }
                    val parsed = parseCallbackQuery("http://localhost$path", expectedState = session.state)
                    val html = if (parsed.isSuccess) {
                        "<html><body style='font-family:system-ui;padding:32px;background:#111;color:#f3f1ea'><h2>Signed in to HySails</h2><p>You can close this tab and return to HySails.</p></body></html>"
                    } else {
                        "<html><body style='font-family:system-ui;padding:32px;background:#111;color:#ff8a80'><h2>Sign-in issue</h2><p>${parsed.exceptionOrNull()?.message ?: "Error"}</p></body></html>"
                    }
                    val bodyBytes = html.toByteArray(StandardCharsets.UTF_8)
                    val resp = buildString {
                        append("HTTP/1.1 200 OK\r\n")
                        append("Content-Type: text/html; charset=utf-8\r\n")
                        append("Content-Length: ").append(bodyBytes.size).append("\r\n")
                        append("Connection: close\r\n\r\n")
                    }.toByteArray(StandardCharsets.UTF_8) + bodyBytes
                    client.getOutputStream().write(resp)
                    client.getOutputStream().flush()
                    return@runCatching parsed.getOrThrow()
                }
            }
            @Suppress("UNREACHABLE_CODE")
            ""
        }
    }

    fun parseCallbackQuery(urlOrCode: String, expectedState: String? = null): Result<String> = runCatching {
        val trimmed = urlOrCode.trim()
        if (trimmed.isEmpty()) error("Empty callback input")
        if (!trimmed.contains("?") && !trimmed.contains("://") && !trimmed.contains("&")) {
            return@runCatching trimmed
        }
        val query = trimmed.substringAfter('?', trimmed)
        val params = query.split('&').mapNotNull { pair ->
            val idx = pair.indexOf('=')
            if (idx <= 0) null
            else URLDecoder.decode(pair.substring(0, idx), "UTF-8") to URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
        }.toMap()
        params["error"]?.takeIf { it.isNotBlank() }?.let { err ->
            val desc = params["error_description"]?.takeIf { it.isNotBlank() }?.let { ": $it" }.orEmpty()
            error("Google OAuth failed ($err$desc)")
        }
        if (!expectedState.isNullOrBlank()) {
            val gotState = params["state"].orEmpty()
            if (gotState.isNotBlank() && gotState != expectedState) {
                error("OAuth state mismatch; try signing in again.")
            }
        }
        params["code"]?.takeIf { it.isNotBlank() } ?: error("No authorization code in callback URL")
    }

    suspend fun exchangeAuthorizationCode(
        code: String,
        session: AntigravityLoopbackSession,
    ): Result<AntigravityOAuthBundle> = withContext(Dispatchers.IO) {
        runCatching {
            val formBuilder = FormBody.Builder()
                .add("client_id", session.clientId)
                .add("code", code)
                .add("redirect_uri", session.redirectUri)
                .add("grant_type", "authorization_code")
                .add("code_verifier", session.codeVerifier)
            if (session.clientSecret.isNotBlank()) {
                formBuilder.add("client_secret", session.clientSecret)
            }
            val req = Request.Builder()
                .url(TOKEN_URL)
                .header("Accept", "application/json")
                .post(formBuilder.build())
                .build()
            Net.client.newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) {
                    val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
                    val msg = obj?.get("error_description")?.jsonPrimitive?.contentOrNull
                        ?: obj?.get("error")?.jsonPrimitive?.contentOrNull
                        ?: RateLimitDetector.plain(raw)
                    if (msg.contains("client_secret", ignoreCase = true)) {
                        error("Google OAuth token exchange asked for a client_secret for this OAuth client. Enter it under Advanced OAuth or import your antigravity/gemini OAuth JSON.")
                    }
                    error("HTTP ${res.code}: $msg")
                }
                val obj = json.parseToJsonElement(raw).jsonObject
                val access = obj["access_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (access.isEmpty()) error("No access_token returned by Google")
                val refresh = obj["refresh_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                val expiresIn = obj["expires_in"]?.jsonPrimitive?.longOrNull ?: 3600L
                val idToken = obj["id_token"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val (jwtEmail, jwtName) = parseJwtProfile(idToken)
                val (infoEmail, infoName) = if (jwtEmail.isBlank()) fetchUserInfo(access) else (jwtEmail to jwtName)
                AntigravityOAuthBundle(
                    accessToken = access,
                    refreshToken = refresh,
                    email = infoEmail.ifBlank { jwtEmail },
                    name = infoName.ifBlank { jwtName },
                    clientId = session.clientId.takeIf { it != DEFAULT_CLIENT_ID }.orEmpty(),
                    clientSecret = session.clientSecret.takeIf { it != DEFAULT_CLIENT_SECRET }.orEmpty(),
                    expiresAtMs = System.currentTimeMillis() + expiresIn * 1000L,
                )
            }
        }
    }

    suspend fun refreshBundle(bundle: AntigravityOAuthBundle): Result<AntigravityOAuthBundle> = withContext(Dispatchers.IO) {
        if (bundle.refreshToken.isBlank()) {
            return@withContext Result.failure(IllegalStateException("Missing refresh token — sign in again."))
        }
        runCatching {
            val effectiveClientId = bundle.clientId.ifBlank { DEFAULT_CLIENT_ID }
            val effectiveClientSecret = bundle.clientSecret.ifBlank {
                if (effectiveClientId == DEFAULT_CLIENT_ID) DEFAULT_CLIENT_SECRET else ""
            }
            val form = FormBody.Builder()
                .add("client_id", effectiveClientId)
                .add("refresh_token", bundle.refreshToken)
                .add("grant_type", "refresh_token")
                .apply {
                    if (effectiveClientSecret.isNotBlank()) add("client_secret", effectiveClientSecret)
                }
                .build()
            val req = Request.Builder()
                .url(TOKEN_URL)
                .header("Accept", "application/json")
                .post(form)
                .build()
            Net.client.newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) error("Google token refresh failed (${res.code}): ${RateLimitDetector.plain(raw)}")
                val obj = json.parseToJsonElement(raw).jsonObject
                val access = obj["access_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                if (access.isEmpty()) error("Refresh returned no access_token")
                val expiresIn = obj["expires_in"]?.jsonPrimitive?.longOrNull ?: 3600L
                val idToken = obj["id_token"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val (jwtEmail, jwtName) = parseJwtProfile(idToken)
                bundle.copy(
                    accessToken = access,
                    refreshToken = obj["refresh_token"]?.jsonPrimitive?.contentOrNull?.trim()?.ifBlank { null } ?: bundle.refreshToken,
                    email = bundle.email.ifBlank { jwtEmail },
                    name = bundle.name.ifBlank { jwtName },
                    expiresAtMs = System.currentTimeMillis() + expiresIn * 1000L,
                )
            }
        }
    }

    suspend fun ensureValidBundle(
        rawKey: String,
        forceRefresh: Boolean = false,
        onPersist: (String) -> Unit,
    ): Result<AntigravityOAuthBundle> {
        val parsed = decodeBundle(rawKey)
            ?: return Result.failure(IllegalStateException("Not signed in to Google (Antigravity)."))
        val now = System.currentTimeMillis()
        val needsRefresh = forceRefresh ||
            parsed.accessToken.isBlank() ||
            (parsed.expiresAtMs > 0L && now >= parsed.expiresAtMs - 60_000L)
        if (!needsRefresh) return Result.success(parsed)
        if (parsed.refreshToken.isBlank()) {
            return if (parsed.accessToken.isNotBlank() && !forceRefresh) Result.success(parsed)
            else Result.failure(IllegalStateException("Google session expired. Sign in again."))
        }
        return refreshBundle(parsed).map { refreshed ->
            onPersist(encodeBundle(refreshed))
            refreshed
        }
    }

    suspend fun fetchAccountAndModels(
        initialBundle: AntigravityOAuthBundle,
        fallbackModels: List<String>,
        planOverride: String? = null,
        onPersist: ((String) -> Unit)? = null,
    ): Result<AntigravityAccountCheck> = withContext(Dispatchers.IO) {
        runCatching {
            var bundle = initialBundle
            if (bundle.email.isBlank()) {
                val (em, nm) = fetchUserInfo(bundle.accessToken)
                if (em.isNotBlank() || nm.isNotBlank()) {
                    bundle = bundle.copy(email = em.ifBlank { bundle.email }, name = nm.ifBlank { bundle.name })
                }
            }

            val codeAssistResult = callCodeAssist(bundle, "loadCodeAssist", buildJsonObject {
                putJsonObject("metadata") {
                    put("ideType", "ANTIGRAVITY")
                    put("platform", "PLATFORM_UNSPECIFIED")
                    put("pluginType", "GEMINI")
                }
            })

            var activeBase = bundle.endpointBase.ifBlank { PROD_BASE }
            var projectId = bundle.projectId
            var tierId = bundle.tierId
            var tierName = ""

            if (codeAssistResult != null) {
                activeBase = codeAssistResult.first
                val obj = codeAssistResult.second
                projectId = extractProjectId(obj["cloudaicompanionProject"]) ?: projectId
                val paidObj = obj["paidTier"]?.jsonObject
                val curObj = obj["currentTier"]?.jsonObject
                val pickedTier = paidObj ?: curObj
                tierId = pickedTier?.get("id")?.jsonPrimitive?.contentOrNull?.trim().orEmpty().ifBlank { tierId }
                tierName = pickedTier?.get("name")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()

                if (projectId.isBlank()) {
                    val allowed = obj["allowedTiers"]?.jsonArray.orEmpty()
                    val defaultTier = allowed.firstOrNull {
                        it.jsonObject["isDefault"]?.jsonPrimitive?.contentOrNull == "true"
                    }?.jsonObject ?: allowed.firstOrNull()?.jsonObject
                    val onboardTierId = defaultTier?.get("id")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                    if (onboardTierId.isNotBlank()) {
                        val onboarded = callCodeAssist(bundle.copy(endpointBase = activeBase), "onboardUser", buildJsonObject {
                            put("tierId", onboardTierId)
                            putJsonObject("metadata") {
                                put("ideType", "ANTIGRAVITY")
                                put("platform", "PLATFORM_UNSPECIFIED")
                                put("pluginType", "GEMINI")
                            }
                        })
                        val respObj = onboarded?.second?.get("response")?.jsonObject ?: onboarded?.second
                        projectId = extractProjectId(respObj?.get("cloudaicompanionProject")) ?: projectId
                        if (tierId.isBlank()) {
                            tierId = onboardTierId
                            tierName = defaultTier?.get("name")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                        }
                    }
                }
            }

            val rawTierLabel = formatTierLabel(tierId, tierName).ifBlank { bundle.tierLabel }

            // Query available models + per-model remaining quotas & disabled frontier checks
            val modelsBody = buildJsonObject {
                if (projectId.isNotBlank()) put("project", projectId)
            }
            val modelsCall = callCodeAssist(bundle.copy(endpointBase = activeBase), "fetchAvailableModels", modelsBody)
            if (modelsCall != null) activeBase = modelsCall.first

            val discovered = mutableListOf<String>()
            var sawDisabledNeon = false
            var minGeminiPct: Int? = null
            var minGeminiResetAtMs: Long? = null
            var minThirdPartyPct: Int? = null
            var minThirdPartyResetAtMs: Long? = null
            val modelsMap = modelsCall?.second?.get("models")?.jsonObject
            if (modelsMap != null) {
                for ((rawId, el) in modelsMap) {
                    val id = rawId.trim()
                    if (id.isBlank()) continue
                    val obj = runCatching { el.jsonObject }.getOrNull()
                    val isDisabled = id.endsWith("-disabled", ignoreCase = true) ||
                        obj?.get("disabled")?.jsonPrimitive?.contentOrNull == "true" ||
                        obj?.get("isDisabled")?.jsonPrimitive?.contentOrNull == "true" ||
                        obj?.get("enabled")?.jsonPrimitive?.contentOrNull == "false"
                    if (isDisabled) {
                        if (ModelCatalog.isAntigravityNeonModel(id)) sawDisabledNeon = true
                        continue
                    }
                    if (isHiddenModel(id)) continue
                    discovered += id
                    val info = runCatching { obj?.get("quotaInfo")?.jsonObject }.getOrNull()
                    val frac = info?.get("remainingFraction")?.jsonPrimitive?.doubleOrNull
                    val resetMs = info?.get("resetTime")?.jsonPrimitive?.contentOrNull?.let { parseIsoUtcMs(it) }
                    if (frac != null) {
                        val pct = (frac * 100.0).roundToInt().coerceIn(0, 100)
                        if (id.contains("claude", ignoreCase = true) || id.contains("gpt", ignoreCase = true)) {
                            if (minThirdPartyPct == null || pct < minThirdPartyPct) {
                                minThirdPartyPct = pct
                                minThirdPartyResetAtMs = resetMs
                            } else if (minThirdPartyResetAtMs == null && resetMs != null) {
                                minThirdPartyResetAtMs = resetMs
                            }
                        } else if (id.contains("gemini", ignoreCase = true)) {
                            if (minGeminiPct == null || pct < minGeminiPct) {
                                minGeminiPct = pct
                                minGeminiResetAtMs = resetMs
                            } else if (minGeminiResetAtMs == null && resetMs != null) {
                                minGeminiResetAtMs = resetMs
                            }
                        }
                    }
                }
            }

            val (resolvedPlan, tierLabel) = resolveAccountPlan(
                tierId = tierId,
                rawTierLabel = rawTierLabel,
                discovered = discovered,
                sawDisabledNeon = sawDisabledNeon,
                planOverride = planOverride,
            )

            // Only expose third-party (Claude/OSS) quota when unlocked by this plan
            val effectiveThirdPartyPct =
                if (resolvedPlan == "ai-pro" || resolvedPlan == "ultra") minThirdPartyPct else null
            val effectiveThirdPartyReset =
                if (resolvedPlan == "ai-pro" || resolvedPlan == "ultra") minThirdPartyResetAtMs else null

            val quotaSnippets = buildList {
                minGeminiPct?.let { add("Gemini $it%") }
                effectiveThirdPartyPct?.let { add("Claude/OSS $it%") }
            }

            val rawSorted = sortModels(discovered)
            val finalModels = if (discovered.isNotEmpty()) {
                ModelCatalog.canonicalizeAntigravityModels(discovered, resolvedPlan)
            } else {
                val baseList = fallbackModels.filterNot { isHiddenModel(it) }
                    .ifEmpty { ModelCatalog.ANTIGRAVITY_CATALOG_MODELS }
                ModelCatalog.canonicalizeAntigravityModels(baseList, resolvedPlan)
            }
            val updated = bundle.copy(
                tierId = tierId,
                tierLabel = tierLabel,
                projectId = projectId,
                endpointBase = activeBase,
            )
            onPersist?.invoke(encodeBundle(updated))

            val noteParts = buildList {
                if (tierLabel.isNotBlank()) add("$tierLabel tier") else add("Connected")
                if (updated.email.isNotBlank()) add(updated.email)
                if (quotaSnippets.isNotEmpty()) add(quotaSnippets.joinToString(" · "))
            }
            AntigravityAccountCheck(
                models = finalModels,
                rawModels = rawSorted,
                tierLabel = tierLabel,
                plan = resolvedPlan,
                email = updated.email,
                projectId = updated.projectId,
                note = noteParts.joinToString(" · "),
                updatedBundle = updated,
                geminiPct = minGeminiPct,
                geminiResetAtMs = minGeminiResetAtMs,
                thirdPartyPct = effectiveThirdPartyPct,
                thirdPartyResetAtMs = effectiveThirdPartyReset,
            )
        }
    }

    fun planDisplayLabel(plan: String): String = when (plan.lowercase()) {
        "jio-pro" -> "Jio Pro"
        "ai-pro" -> "AI Pro"
        "plus" -> "AI Plus"
        "ultra" -> "AI Ultra"
        else -> "Free"
    }

    private fun planFromRawTier(label: String): String? {
        val low = label.lowercase()
        return when {
            low.contains("jio") -> "jio-pro"
            low.contains("ultra") -> "ultra"
            low.contains("plus") -> "plus"
            low.contains("free") -> "free"
            low.contains("pro") -> "ai-pro"
            else -> null
        }
    }

    fun is38OrHydrogenModel(id: String): Boolean =
        ModelCatalog.isAntigravity38Model(id) || ModelCatalog.isAntigravityHydrogenModel(id)

    fun filterModelsByPlan(models: List<String>, plan: String?): List<String> =
        ModelCatalog.filterAntigravityModelsByPlan(models, plan)

    /**
     * Resolves an Antigravity account's effective tier (`free` | `plus` | `jio-pro` | `ai-pro` | `ultra`).
     * Only true AI Pro and AI Ultra unlock Gemini 4 Neon; Jio Pro reports as `Pro` in `loadCodeAssist`
     * while disabling or omitting Neon even when real Gemini 4 Hydrogen is enabled.
     */
    fun resolveAccountPlan(
        tierId: String = "",
        rawTierLabel: String = "",
        discovered: List<String> = emptyList(),
        sawDisabledNeon: Boolean = false,
        planOverride: String? = null,
    ): Pair<String, String> {
        if (!planOverride.isNullOrBlank()) {
            return planOverride to planDisplayLabel(planOverride)
        }
        val baseLabel = formatTierLabel(tierId, rawTierLabel).ifBlank { rawTierLabel }
        val rawPlan = planFromRawTier(baseLabel)
        if (rawPlan == "free" || rawPlan == "plus" || rawPlan == "ultra") {
            return rawPlan to planDisplayLabel(rawPlan)
        }
        val hasEnabledNeon = discovered.any { ModelCatalog.isAntigravityNeonModel(it) }
        if (rawPlan == "ai-pro" || baseLabel == "Standard" || baseLabel.isBlank()) {
            if (sawDisabledNeon && !hasEnabledNeon) {
                return "jio-pro" to "Jio Pro"
            }
            if (discovered.isNotEmpty() && !hasEnabledNeon) {
                val p = if (rawPlan == "ai-pro") "jio-pro" else "free"
                return p to (if (rawPlan == "ai-pro") "Jio Pro" else baseLabel.ifBlank { "Free" })
            }
            return "ai-pro" to (if (baseLabel == "Standard") "Standard" else "AI Pro")
        }
        return "free" to baseLabel.ifBlank { "Free" }
    }

    private fun parseIsoUtcMs(iso: String): Long? = runCatching {
        val cleaned = iso.trim().replace(Regex("\\.\\d+Z$"), "Z")
        val fmt = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).apply {
            timeZone = java.util.TimeZone.getTimeZone("UTC")
        }
        fmt.parse(cleaned)?.time
    }.getOrNull()

    private fun extractProjectId(el: kotlinx.serialization.json.JsonElement?): String? {
        if (el == null) return null
        return runCatching { el.jsonPrimitive.contentOrNull?.trim()?.ifBlank { null } }.getOrNull()
            ?: runCatching { el.jsonObject["id"]?.jsonPrimitive?.contentOrNull?.trim()?.ifBlank { null } }.getOrNull()
    }

    private fun callCodeAssist(
        bundle: AntigravityOAuthBundle,
        method: String,
        body: JsonObject,
    ): Pair<String, JsonObject>? {
        val preferred = bundle.endpointBase.trim().trimEnd('/')
        val candidates = if (preferred.isNotBlank() && preferred !in INFERENCE_BASES && preferred != PROD_BASE) {
            listOf(preferred) + INFERENCE_BASES
        } else {
            INFERENCE_BASES
        }
        var lastErr: Exception? = null
        for (base in candidates) {
            val url = "${base.trimEnd('/')}/v1internal:$method"
            val req = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer ${bundle.accessToken}")
                .header("User-Agent", USER_AGENT)
                .header("X-Goog-Api-Client", API_CLIENT)
                .header("Client-Metadata", CLIENT_METADATA_JSON)
                .header("Content-Type", "application/json")
                .post(body.toString().toRequestBody(jsonMedia))
                .build()
            try {
                Net.clientFor(url).newCall(req).execute().use { res ->
                    val raw = res.body.string()
                    if (res.code == 401) {
                        throw IllegalStateException("HTTP 401: ${RateLimitDetector.plain(raw)}")
                    }
                    if (!res.isSuccessful) {
                        lastErr = IllegalStateException("HTTP ${res.code} on $method: ${RateLimitDetector.plain(raw)}")
                        return@use
                    }
                    val obj = json.parseToJsonElement(raw).jsonObject
                    return base to obj
                }
            } catch (e: IllegalStateException) {
                if (e.message?.contains("HTTP 401") == true) throw e
                lastErr = e
            } catch (e: Exception) {
                lastErr = e
            }
        }
        val err = lastErr
        if (method == "loadCodeAssist" && err != null) throw err
        return null
    }

    private fun fetchUserInfo(accessToken: String): Pair<String, String> {
        if (accessToken.isBlank()) return "" to ""
        return runCatching {
            val req = Request.Builder()
                .url(USERINFO_URL)
                .header("Authorization", "Bearer $accessToken")
                .build()
            Net.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use "" to ""
                val obj = json.parseToJsonElement(res.body.string()).jsonObject
                val email = obj["email"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                val name = obj["name"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                email to name
            }
        }.getOrDefault("" to "")
    }

    private fun parseJwtProfile(idToken: String): Pair<String, String> {
        val parts = idToken.split('.')
        if (parts.size < 2) return "" to ""
        return runCatching {
            val raw = String(decodeBase64Url(parts[1]), StandardCharsets.UTF_8)
            val obj = json.parseToJsonElement(raw).jsonObject
            val email = obj["email"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            val name = obj["name"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            email to name
        }.getOrDefault("" to "")
    }

    fun isLegacyGeminiModel(id: String): Boolean {
        val clean = id.trim().lowercase().removePrefix("models/").substringAfterLast('/')
        val m = Regex("""^gemini-(\d+)(?:[.-](\d+))?""").find(clean) ?: return false
        val major = m.groupValues[1].toIntOrNull() ?: return false
        val minor = m.groupValues[2].toIntOrNull() ?: 0
        return major < 3 || (major == 3 && minor < 8)
    }

    fun isHiddenModel(id: String): Boolean =
        isLegacyGeminiModel(id) ||
            id.endsWith("-disabled", ignoreCase = true) ||
            Regex("""chat_20|rev19|tab_|embed|gecko""", RegexOption.IGNORE_CASE).containsMatchIn(id)

    private fun geminiVersionScore(id: String): Int {
        val clean = id.trim().lowercase().removePrefix("models/").substringAfterLast('/')
        val m = Regex("""^gemini-(\d+)(?:[.-](\d+))?""").find(clean) ?: return 0
        val major = m.groupValues[1].toIntOrNull() ?: 0
        val minor = m.groupValues[2].toIntOrNull() ?: 0
        return -(major * 100 + minor)
    }

    private fun sortModels(models: List<String>): List<String> =
        models.distinct().sortedWith(
            compareBy<String>(
                {
                    when {
                        it.contains("gemini", ignoreCase = true) -> 0
                        it.contains("claude", ignoreCase = true) -> 1
                        it.contains("gpt-oss", ignoreCase = true) -> 2
                        else -> 3
                    }
                },
                { geminiVersionScore(it) },
                { it },
            ),
        )

    private fun randomBase64Url(numBytes: Int): String {
        val bytes = ByteArray(numBytes)
        random.nextBytes(bytes)
        return encodeBase64Url(bytes)
    }

    private fun sha256Base64Url(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(StandardCharsets.US_ASCII))
        return encodeBase64Url(digest)
    }

    private fun encodeBase64Url(bytes: ByteArray): String =
        java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    private fun decodeBase64Url(raw: String): ByteArray {
        val padded = raw + "=".repeat((4 - raw.length % 4) % 4)
        return java.util.Base64.getUrlDecoder().decode(padded)
    }
}
