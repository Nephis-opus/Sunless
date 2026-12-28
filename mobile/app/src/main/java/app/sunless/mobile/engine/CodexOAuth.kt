package app.sunless.mobile.engine

import app.sunless.mobile.data.Net
import app.sunless.mobile.data.ModelCatalog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
data class CodexOAuthBundle(
    val accessToken: String,
    val refreshToken: String = "",
    val accountId: String = "",
    val planType: String = "",
    val email: String = "",
    val expiresAtMs: Long = 0L,
)

data class CodexJwtClaims(
    val accountId: String = "",
    val planType: String = "",
    val email: String = "",
    val expiresAtMs: Long = 0L,
)

data class DeviceCodeSession(
    val deviceAuthId: String,
    val userCode: String,
    val intervalSec: Long,
    val verifyUrl: String,
    val expiresAt: String = "",
)

sealed interface DevicePollOutcome {
    data object Pending : DevicePollOutcome
    data class SlowDown(val extraSec: Long = 5L) : DevicePollOutcome
    data class TransientError(val message: String) : DevicePollOutcome
    data class Authorized(val authorizationCode: String, val codeVerifier: String) : DevicePollOutcome
    data class Error(val message: String) : DevicePollOutcome
}

data class CodexAccountCheck(
    val models: List<String>,
    val planType: String,
    val note: String?,
    val primaryPct: Int? = null,
    val primaryResetAtMs: Long? = null,
    val primaryLabel: String = "5h",
    val secondaryPct: Int? = null,
    val secondaryResetAtMs: Long? = null,
    val secondaryLabel: String = "Weekly",
)

sealed interface CodexAuthUiState {
    data object Idle : CodexAuthUiState
    data object RequestingCode : CodexAuthUiState
    data class WaitingForBrowser(
        val userCode: String,
        val verifyUrl: String,
        val detail: String = "Enter code in browser to link ChatGPT",
    ) : CodexAuthUiState
    data class Failed(val message: String) : CodexAuthUiState
}

/**
 * Native OpenAI Codex (ChatGPT subscription) Device Code OAuth + token refresh client.
 *
 * Uses pure-Kotlin Base64URL decoding so JVM unit tests run identically without Android stubs,
 * and stores refreshable credentials serialized inside KeyVault.
 */
object CodexOAuth {
    const val CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
    const val VERIFY_URL = "https://auth.openai.com/codex/device"
    const val DEVICE_USERCODE_URL = "https://auth.openai.com/api/accounts/deviceauth/usercode"
    const val DEVICE_POLL_URL = "https://auth.openai.com/api/accounts/deviceauth/token"
    const val OAUTH_TOKEN_URL = "https://auth.openai.com/oauth/token"
    const val DEVICE_CALLBACK_URI = "https://auth.openai.com/deviceauth/callback"
    const val CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex"
    const val CODEX_MODELS_URL = "https://chatgpt.com/backend-api/codex/models?client_version=0.1.0"
    const val CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
    const val CODEX_USER_AGENT = "codex_cli_rs/0.1.0 (Android)"

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun encodeBundle(bundle: CodexOAuthBundle): String = json.encodeToString(bundle)

    fun decodeBundle(raw: String): CodexOAuthBundle? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("{")) {
            runCatching { json.decodeFromString<CodexOAuthBundle>(trimmed) }
                .getOrNull()
                ?.takeIf { it.accessToken.isNotBlank() }
                ?.let { return it }
            // Also accept OpenAI Codex CLI ~/.codex/auth.json format if pasted directly.
            val obj = runCatching { json.parseToJsonElement(trimmed).jsonObject }.getOrNull()
            val tokens = obj?.get("tokens")?.jsonObject ?: obj
            val access = tokens?.get("access_token")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            if (access.isNotEmpty()) {
                val refresh = tokens?.get("refresh_token")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                val claims = parseJwtClaims(access)
                val acct = tokens?.get("account_id")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                    .ifBlank { claims.accountId }
                return CodexOAuthBundle(
                    accessToken = access,
                    refreshToken = refresh,
                    accountId = acct,
                    planType = claims.planType,
                    email = claims.email,
                    expiresAtMs = claims.expiresAtMs,
                )
            }
            return null
        }
        if (trimmed.count { it == '.' } == 2) {
            val claims = parseJwtClaims(trimmed)
            return CodexOAuthBundle(
                accessToken = trimmed,
                accountId = claims.accountId,
                planType = claims.planType,
                email = claims.email,
                expiresAtMs = claims.expiresAtMs,
            )
        }
        return null
    }

    fun shouldRefresh(
        bundle: CodexOAuthBundle,
        nowMs: Long = System.currentTimeMillis(),
        skewMs: Long = 120_000L,
    ): Boolean {
        if (bundle.refreshToken.isBlank()) return false
        return bundle.expiresAtMs <= 0L || nowMs + skewMs >= bundle.expiresAtMs
    }

    internal fun parseDeviceCodeStart(body: String): DeviceCodeSession {
        val obj = json.parseToJsonElement(body).jsonObject
        val deviceAuthId = obj["device_auth_id"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val userCode = (obj["user_code"] ?: obj["usercode"])?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (deviceAuthId.isBlank() || userCode.isBlank()) {
            error("Unexpected device auth response: missing device_auth_id or user_code")
        }
        val intervalSec = (obj["interval"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 5L).coerceIn(2L, 30L)
        val expiresAt = obj["expires_at"]?.jsonPrimitive?.contentOrNull.orEmpty()
        return DeviceCodeSession(
            deviceAuthId = deviceAuthId,
            userCode = userCode,
            intervalSec = intervalSec,
            verifyUrl = VERIFY_URL,
            expiresAt = expiresAt,
        )
    }

    internal fun parseJwtClaims(jwt: String): CodexJwtClaims {
        val parts = jwt.split('.')
        if (parts.size < 2) return CodexJwtClaims()
        val payloadJson = decodeBase64UrlToUtf8(parts[1]) ?: return CodexJwtClaims()
        val obj = runCatching { json.parseToJsonElement(payloadJson).jsonObject }.getOrNull() ?: return CodexJwtClaims()
        val auth = obj["https://api.openai.com/auth"]?.jsonObject
        val profile = obj["https://api.openai.com/profile"]?.jsonObject
        val accountId = auth?.get("chatgpt_account_id")?.jsonPrimitive?.contentOrNull.orEmpty()
        val planType = auth?.get("chatgpt_plan_type")?.jsonPrimitive?.contentOrNull.orEmpty()
        val email = profile?.get("email")?.jsonPrimitive?.contentOrNull
            ?: obj["email"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val expSec = obj["exp"]?.jsonPrimitive?.longOrNull ?: 0L
        return CodexJwtClaims(
            accountId = accountId,
            planType = planType,
            email = email,
            expiresAtMs = if (expSec > 0L) expSec * 1000L else 0L,
        )
    }

    internal fun decodeBase64UrlToUtf8(input: String): String? {
        val clean = input.trim().replace('-', '+').replace('_', '/')
        if (clean.isEmpty()) return null
        val padded = when (clean.length % 4) {
            0 -> clean
            2 -> "$clean=="
            3 -> "$clean="
            else -> return null
        }
        val out = ByteArray((padded.length * 3) / 4)
        var outIdx = 0
        var i = 0
        while (i < padded.length) {
            val c0 = base64Val(padded[i])
            val c1 = base64Val(padded[i + 1])
            val p2 = padded[i + 2]
            val p3 = padded[i + 3]
            val c2 = if (p2 == '=') 0 else base64Val(p2)
            val c3 = if (p3 == '=') 0 else base64Val(p3)
            if (c0 < 0 || c1 < 0 || (p2 != '=' && c2 < 0) || (p3 != '=' && c3 < 0)) return null
            val triple = (c0 shl 18) or (c1 shl 12) or (c2 shl 6) or c3
            out[outIdx++] = ((triple shr 16) and 0xFF).toByte()
            if (p2 != '=') out[outIdx++] = ((triple shr 8) and 0xFF).toByte()
            if (p3 != '=') out[outIdx++] = (triple and 0xFF).toByte()
            i += 4
        }
        return String(out, 0, outIdx, Charsets.UTF_8)
    }

    private fun base64Val(ch: Char): Int = when (ch) {
        in 'A'..'Z' -> ch.code - 'A'.code
        in 'a'..'z' -> ch.code - 'a'.code + 26
        in '0'..'9' -> ch.code - '0'.code + 52
        '+' -> 62
        '/' -> 63
        else -> -1
    }

    internal fun parseModelsResponse(body: String, fallbackModels: List<String>): List<String> {
        val safeFallback = fallbackModels.filterNot { ModelCatalog.isRemovedCodexPlaceholder(it) }
        val obj = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: return safeFallback
        val parsed = obj["models"]?.jsonArray.orEmpty().mapNotNull { el ->
            val m = el.jsonObject
            val vis = m["visibility"]?.jsonPrimitive?.contentOrNull
            if (vis != null && vis != "list") return@mapNotNull null
            (m["slug"] ?: m["id"])?.jsonPrimitive?.contentOrNull
                ?.takeIf { it.isNotBlank() && !ModelCatalog.isRemovedCodexPlaceholder(it) }
        }
        return if (parsed.isNotEmpty()) parsed.distinct() else safeFallback
    }

    internal fun buildBundleFromTokenResponse(
        body: String,
        previousRefreshToken: String = "",
        previousAccountId: String = "",
        previousPlanType: String = "",
        previousEmail: String = "",
        nowMs: Long = System.currentTimeMillis(),
    ): CodexOAuthBundle {
        val obj = json.parseToJsonElement(body).jsonObject
        val access = obj["access_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (access.isBlank()) {
            val err = obj["error_description"]?.jsonPrimitive?.contentOrNull
                ?: obj["error"]?.jsonPrimitive?.contentOrNull
                ?: "Missing access_token in OAuth response"
            error(err)
        }
        val refresh = obj["refresh_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            .ifBlank { previousRefreshToken }
        val idToken = obj["id_token"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val accessClaims = parseJwtClaims(access)
        val idClaims = if (idToken.isNotBlank()) parseJwtClaims(idToken) else CodexJwtClaims()
        val expiresIn = obj["expires_in"]?.jsonPrimitive?.longOrNull ?: 0L
        val expiresAtMs = when {
            accessClaims.expiresAtMs > 0L -> accessClaims.expiresAtMs
            expiresIn > 0L -> nowMs + expiresIn * 1000L
            else -> nowMs + 3600_000L
        }
        return CodexOAuthBundle(
            accessToken = access,
            refreshToken = refresh,
            accountId = accessClaims.accountId.ifBlank { idClaims.accountId }.ifBlank { previousAccountId },
            planType = accessClaims.planType.ifBlank { idClaims.planType }.ifBlank { previousPlanType },
            email = accessClaims.email.ifBlank { idClaims.email }.ifBlank { previousEmail },
            expiresAtMs = expiresAtMs,
        )
    }

    suspend fun startDeviceAuth(): Result<DeviceCodeSession> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = """{"client_id":"$CLIENT_ID"}"""
            val req = Request.Builder()
                .url(DEVICE_USERCODE_URL)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .header("User-Agent", CODEX_USER_AGENT)
                .post(payload.toRequestBody(jsonMedia))
                .build()
            Net.clientFor(DEVICE_USERCODE_URL).newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) {
                    error("HTTP ${res.code}: ${RateLimitDetector.plain(raw)}")
                }
                parseDeviceCodeStart(raw)
            }
        }
    }

    suspend fun pollDeviceTokenOnce(session: DeviceCodeSession): DevicePollOutcome = withContext(Dispatchers.IO) {
        runCatching {
            val payload = """{"device_auth_id":${json.encodeToString(session.deviceAuthId)},"user_code":${json.encodeToString(session.userCode)}}"""
            val req = Request.Builder()
                .url(DEVICE_POLL_URL)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .header("User-Agent", CODEX_USER_AGENT)
                .post(payload.toRequestBody(jsonMedia))
                .build()
            Net.clientFor(DEVICE_POLL_URL).newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (res.isSuccessful) {
                    val obj = json.parseToJsonElement(raw).jsonObject
                    val code = obj["authorization_code"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val verifier = obj["code_verifier"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    if (code.isBlank() || verifier.isBlank()) {
                        return@runCatching DevicePollOutcome.Error("Missing authorization_code from OpenAI")
                    }
                    return@runCatching DevicePollOutcome.Authorized(code, verifier)
                }
                when (res.code) {
                    403, 404 -> DevicePollOutcome.Pending
                    429 -> DevicePollOutcome.SlowDown(5L)
                    in 500..599 -> DevicePollOutcome.TransientError("Server temporarily unavailable (HTTP ${res.code})")
                    else -> {
                        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
                        val errCode = obj?.get("error")?.jsonObject?.get("code")?.jsonPrimitive?.contentOrNull
                            ?: obj?.get("error")?.jsonPrimitive?.contentOrNull
                        when (errCode) {
                            "authorization_pending", "deviceauth_authorization_pending" -> DevicePollOutcome.Pending
                            "slow_down" -> DevicePollOutcome.SlowDown(5L)
                            else -> DevicePollOutcome.Error("HTTP ${res.code}: ${RateLimitDetector.plain(raw)}")
                        }
                    }
                }
            }
        }.getOrElse { err ->
            DevicePollOutcome.TransientError(err.message ?: "Waiting for network…")
        }
    }

    suspend fun exchangeAuthorizationCode(
        authorizationCode: String,
        codeVerifier: String,
    ): Result<CodexOAuthBundle> = withContext(Dispatchers.IO) {
        runCatching {
            val form = FormBody.Builder()
                .add("grant_type", "authorization_code")
                .add("code", authorizationCode)
                .add("redirect_uri", DEVICE_CALLBACK_URI)
                .add("client_id", CLIENT_ID)
                .add("code_verifier", codeVerifier)
                .build()
            val req = Request.Builder()
                .url(OAUTH_TOKEN_URL)
                .header("Accept", "application/json")
                .header("User-Agent", CODEX_USER_AGENT)
                .post(form)
                .build()
            Net.clientFor(OAUTH_TOKEN_URL).newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(raw)}")
                buildBundleFromTokenResponse(raw)
            }
        }
    }

    suspend fun refreshBundle(bundle: CodexOAuthBundle): Result<CodexOAuthBundle> = withContext(Dispatchers.IO) {
        runCatching {
            if (bundle.refreshToken.isBlank()) error("Session expired; please sign in with ChatGPT again")
            val form = FormBody.Builder()
                .add("grant_type", "refresh_token")
                .add("refresh_token", bundle.refreshToken)
                .add("client_id", CLIENT_ID)
                .build()
            val req = Request.Builder()
                .url(OAUTH_TOKEN_URL)
                .header("Accept", "application/json")
                .header("User-Agent", CODEX_USER_AGENT)
                .post(form)
                .build()
            Net.clientFor(OAUTH_TOKEN_URL).newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) error("Token refresh HTTP ${res.code}: ${RateLimitDetector.plain(raw)}")
                buildBundleFromTokenResponse(
                    body = raw,
                    previousRefreshToken = bundle.refreshToken,
                    previousAccountId = bundle.accountId,
                    previousPlanType = bundle.planType,
                    previousEmail = bundle.email,
                )
            }
        }
    }

    suspend fun ensureValidBundle(
        rawKey: String,
        forceRefresh: Boolean = false,
        onUpdated: (String) -> Unit,
    ): Result<CodexOAuthBundle> {
        val current = decodeBundle(rawKey)
            ?: return Result.failure(IllegalStateException("Not signed in with ChatGPT"))
        if (!forceRefresh && !shouldRefresh(current)) {
            return Result.success(current)
        }
        if (current.refreshToken.isBlank()) {
            return if (forceRefresh) {
                Result.failure(IllegalStateException("ChatGPT session expired; please sign in again"))
            } else {
                Result.success(current)
            }
        }
        return refreshBundle(current).onSuccess { refreshed ->
            onUpdated(encodeBundle(refreshed))
        }
    }

    private fun formatWindowLabel(seconds: Long): String = when {
        seconds >= 6 * 86_400L -> "Weekly"
        seconds >= 86_400L -> "${(seconds / 86_400L)}d"
        seconds >= 3_600L -> "${(seconds / 3_600L)}h"
        else -> "${(seconds / 60L).coerceAtLeast(1L)}m"
    }

    suspend fun fetchModelsAndUsage(
        bundle: CodexOAuthBundle,
        fallbackModels: List<String>,
    ): Result<CodexAccountCheck> = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url(CODEX_MODELS_URL)
                .header("Authorization", "Bearer ${bundle.accessToken}")
                .apply {
                    if (bundle.accountId.isNotBlank()) header("ChatGPT-Account-ID", bundle.accountId)
                }
                .header("originator", "codex_cli_rs")
                .header("User-Agent", CODEX_USER_AGENT)
                .header("Accept", "application/json")
                .build()
            val models = Net.clientFor(CODEX_MODELS_URL).newCall(req).execute().use { res ->
                val raw = res.body.string()
                if (!res.isSuccessful) error("HTTP ${res.code}: ${RateLimitDetector.plain(raw)}")
                parseModelsResponse(raw, fallbackModels)
            }

            var plan = bundle.planType
            var primaryPct: Int? = null
            var primaryResetAtMs: Long? = null
            var primaryLabel = "5h"
            var secondaryPct: Int? = null
            var secondaryResetAtMs: Long? = null
            var secondaryLabel = "Weekly"

            runCatching {
                val uReq = Request.Builder()
                    .url(CODEX_USAGE_URL)
                    .header("Authorization", "Bearer ${bundle.accessToken}")
                    .apply {
                        if (bundle.accountId.isNotBlank()) header("ChatGPT-Account-ID", bundle.accountId)
                    }
                    .header("originator", "codex_cli_rs")
                    .header("User-Agent", CODEX_USER_AGENT)
                    .header("Accept", "application/json")
                    .build()
                Net.clientFor(CODEX_USAGE_URL).newCall(uReq).execute().use { uRes ->
                    if (uRes.isSuccessful) {
                        val uObj = json.parseToJsonElement(uRes.body.string()).jsonObject
                        val p = uObj["plan_type"]?.jsonPrimitive?.contentOrNull
                        if (!p.isNullOrBlank()) plan = p
                        val rl = runCatching { uObj["rate_limit"]?.jsonObject }.getOrNull()
                        val pw = runCatching { rl?.get("primary_window")?.jsonObject }.getOrNull()
                        val sw = runCatching { rl?.get("secondary_window")?.jsonObject }.getOrNull()
                        if (pw != null) {
                            val used = pw["used_percent"]?.jsonPrimitive?.doubleOrNull
                            if (used != null) primaryPct = (100.0 - used).toInt().coerceIn(0, 100)
                            val secs = pw["limit_window_seconds"]?.jsonPrimitive?.longOrNull
                            if (secs != null && secs > 0L) {
                                primaryLabel = formatWindowLabel(secs)
                            }
                            val rst = pw["reset_at"]?.jsonPrimitive?.longOrNull
                            if (rst != null && rst > 0L) primaryResetAtMs = rst * 1000L
                        }
                        if (sw != null) {
                            val used = sw["used_percent"]?.jsonPrimitive?.doubleOrNull
                            if (used != null) secondaryPct = (100.0 - used).toInt().coerceIn(0, 100)
                            val secs = sw["limit_window_seconds"]?.jsonPrimitive?.longOrNull
                            if (secs != null && secs > 0L) {
                                secondaryLabel = formatWindowLabel(secs)
                            }
                            val rst = sw["reset_at"]?.jsonPrimitive?.longOrNull
                            if (rst != null && rst > 0L) secondaryResetAtMs = rst * 1000L
                        }
                    }
                }
            }

            val note = buildList {
                plan.takeIf { it.isNotBlank() }?.let {
                    add("ChatGPT ${it.replaceFirstChar { c -> c.uppercase() }}")
                }
                if (primaryPct != null) add("$primaryLabel ${primaryPct}%")
                if (secondaryPct != null) add("$secondaryLabel ${secondaryPct}%")
            }.joinToString(" · ").ifBlank { null }

            CodexAccountCheck(
                models = models,
                planType = plan,
                note = note,
                primaryPct = primaryPct,
                primaryResetAtMs = primaryResetAtMs,
                primaryLabel = primaryLabel,
                secondaryPct = secondaryPct,
                secondaryResetAtMs = secondaryResetAtMs,
                secondaryLabel = secondaryLabel,
            )
        }
    }
}
