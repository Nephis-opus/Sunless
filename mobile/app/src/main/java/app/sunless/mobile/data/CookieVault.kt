package app.sunless.mobile.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.UUID

enum class CookieProviderId(
    val id: String,
    val label: String,
    val mark: String,
    val hint: String,
) {
    AISTUDIO("aistudio", "AI Studio", "aistudio", "Grab from built-in Browser, or paste Cookie header / cURL / Cookie-Editor JSON"),
    ANTIGRAVITY("antigravity", "Antigravity", "antigravity", ""),
    CODEX("codex", "Codex", "codex", ""),
    GEMINI("gemini", "Gemini", "gemini", "Paste Cookie header, cURL, or AIza/AQ key"),
    KIMI("kimi", "Kimi", "kimi", "Paste kimi.ai JWT token or kimi_refresh_token");

    companion object {
        fun fromId(raw: String): CookieProviderId =
            entries.firstOrNull { it.id.equals(raw, ignoreCase = true) } ?: AISTUDIO
    }
}

@Serializable
data class StackedCookieRecord(
    val id: String,
    val provider: String,
    val identifier: String,
    val name: String,
    val masked: String,
    val plan: String,
    val active: Boolean = false,
    val status: String = "active", // active | warning | bad
    val warning: String? = null,
    val meta: Map<String, String> = emptyMap(),
    val addedAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
)

data class ParsedCredential(
    val provider: String,
    val identifier: String,
    val name: String,
    val token: String,
    val plan: String,
    val status: String,
    val warning: String? = null,
    val meta: Map<String, String> = emptyMap(),
)

data class CookieGuideStep(
    val provider: String,
    val title: String,
    val url: String,
    val steps: List<String>,
    val script: String?,
)

object CookieParser {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    val guides: Map<String, CookieGuideStep> = mapOf(
        "aistudio" to CookieGuideStep(
            provider = "aistudio",
            title = "Google AI Studio Web Session",
            url = "https://aistudio.google.com/prompts/new_chat?temporary=true",
            steps = listOf(
                "Tap Open AI Studio below and sign in to your Google account(s).",
                "Tap \"Grab AI Studio\" in the Browser bar to stack the signed-in account directly into the vault.",
                "Supports multi-account ?authuser=N switching, or paste a Cookie header / cURL / Cookie-Editor JSON dump.",
            ),
            script = null,
        ),
        "gemini" to CookieGuideStep(
            provider = "gemini",
            title = "Gemini Web / AI Studio",
            url = "https://gemini.google.com/app",
            steps = listOf(
                "Open gemini.google.com and sign in.",
                "Open DevTools -> Network, copy any batchexecute request as cURL, or grab an AI Studio API key.",
                "Paste the cURL, Cookie header, or key here.",
            ),
            script = null,
        ),
        "kimi" to CookieGuideStep(
            provider = "kimi",
            title = "Kimi.com Session",
            url = "https://www.kimi.ai/",
            steps = listOf(
                "Sign in at kimi.ai with your Google account in the browser.",
                "Run the snippet below in DevTools console to copy your refresh_token JWT.",
                "Paste one or multiple tokens line by line.",
            ),
            script = "copy(localStorage.getItem('refresh_token') || localStorage.getItem('access_token') || '')",
        ),
        "antigravity" to CookieGuideStep(
            provider = "antigravity",
            title = "Antigravity OAuth Bundle",
            url = "https://accounts.google.com",
            steps = listOf(
                "Use 1-tap Google OAuth in Agents, or paste exported Antigravity account JSON.",
                "Supports single JSON object, JSON array batch, or ya29/1// tokens.",
            ),
            script = null,
        ),
        "codex" to CookieGuideStep(
            provider = "codex",
            title = "Codex / ChatGPT OAuth",
            url = "https://chatgpt.com",
            steps = listOf(
                "Sign in via Agents -> Codex OAuth, or paste exported Codex credentials here.",
            ),
            script = null,
        ),
    )

    fun maskSecret(secret: String): String {
        val s = secret.trim()
        if (s.length <= 16) return "••••"
        return "${s.take(6)}…${s.takeLast(4)}"
    }

    internal fun fingerprint(text: String): String {
        var h1 = 0x811c9dc5u
        var h2 = 0xdeadbeefu
        for (ch in text) {
            val c = ch.code.toUInt()
            h1 = (h1 xor c) * 0x01000193u
            h2 = (h2 xor c) * 0x85ebca6bu
        }
        return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
    }

    /** Pure Kotlin Base64Url decoder (JVM + Android API 24+ safe). */
    internal fun decodeBase64UrlToString(b64Url: String): String? = runCatching {
        val norm = b64Url.replace('-', '+').replace('_', '/').filterNot { it.isWhitespace() }
        val table = IntArray(256) { -1 }
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        alphabet.forEachIndexed { idx, ch -> table[ch.code] = idx }
        val out = ArrayList<Byte>((norm.length * 3) / 4)
        var acc = 0
        var bits = 0
        for (ch in norm) {
            if (ch == '=') break
            val v = if (ch.code < 256) table[ch.code] else -1
            if (v < 0) return null
            acc = (acc shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out.add(((acc ushr bits) and 0xFF).toByte())
            }
        }
        String(out.toByteArray(), StandardCharsets.UTF_8)
    }.getOrNull()

    fun decodeJwtPayload(token: String): JsonObject? {
        val parts = token.split('.')
        if (parts.size != 3) return null
        val jsonText = decodeBase64UrlToString(parts[1]) ?: return null
        return runCatching { json.parseToJsonElement(jsonText).jsonObject }.getOrNull()
    }

    private fun cleanJwtString(raw: String): String =
        raw.trim().removeSurrounding("\"").removeSurrounding("'")
            .replace(Regex("^Bearer\\s+", RegexOption.IGNORE_CASE), "").trim()

    fun splitCredentialBatch(raw: String): List<String> {
        val text = raw.trim()
        if (text.isEmpty()) return emptyList()

        if (text.startsWith("[")) {
            runCatching {
                val arr = json.parseToJsonElement(text)
                if (arr is kotlinx.serialization.json.JsonArray) {
                    val isCookieEditorDump = arr.isNotEmpty() && arr.all { item ->
                        item is JsonObject &&
                            item["name"]?.jsonPrimitive?.contentOrNull != null &&
                            item["value"]?.jsonPrimitive?.contentOrNull != null
                    }
                    if (isCookieEditorDump) return listOf(arr.toString())
                    return arr.mapNotNull { el ->
                        when (el) {
                            is kotlinx.serialization.json.JsonPrimitive -> el.contentOrNull
                            else -> el.toString()
                        }?.trim()?.takeIf { it.isNotEmpty() }
                    }
                }
            }
        }

        if (text.startsWith("{")) {
            runCatching {
                val obj = json.parseToJsonElement(text).jsonObject
                return listOf(obj.toString())
            }
        }

        val curlStart = Regex("(?:^|\\n)\\s*curl\\s+", RegexOption.IGNORE_CASE)
        val cookieHeader = Regex("\\n\\s*(?:-H\\s+['\"]?cookie:|cookie:)", RegexOption.IGNORE_CASE)
        if (curlStart.containsMatchIn(text) || cookieHeader.containsMatchIn(text)) {
            val blocks = text.split(Regex("\\n(?=curl\\s+)", RegexOption.IGNORE_CASE))
                .map { it.trim() }
                .filter { it.isNotEmpty() }
            if (blocks.isNotEmpty()) return blocks
            return listOf(text)
        }

        return text.lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") }
    }

    fun parseCredential(provider: String, raw: String, nowMs: Long = System.currentTimeMillis()): ParsedCredential? {
        val clean = raw.trim()
        if (clean.isEmpty() || clean.startsWith("#")) return null
        return when (provider.lowercase()) {
            "aistudio" -> parseAiStudio(clean)
            "gemini" -> parseGemini(clean)
            "kimi" -> parseKimi(clean, nowMs)
            else -> null
        }
    }

    private data class ExtractedCookieHeader(
        val cookie: String,
        val email: String? = null,
        val authuser: String? = null,
        val apiKey: String? = null,
    )

    private fun extractCookieHeader(raw: String): ExtractedCookieHeader {
        var str = raw.trim()
        var email: String? = null
        var authuser: String? = null
        var apiKey: String? = null

        if ((str.startsWith("{") && str.endsWith("}")) || (str.startsWith("[") && str.endsWith("]"))) {
            runCatching {
                val el = json.parseToJsonElement(str)
                if (el is kotlinx.serialization.json.JsonArray) {
                    val pairs = el.mapNotNull { item ->
                        val o = item as? JsonObject ?: return@mapNotNull null
                        val n = o["name"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                        val v = o["value"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                        if (n.isNotEmpty() && v.isNotEmpty()) "$n=$v" else null
                    }
                    if (pairs.isNotEmpty()) return ExtractedCookieHeader(cookie = pairs.joinToString("; "))
                } else if (el is JsonObject) {
                    email = el["email"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                    val rawAu = el["authuser"]?.jsonPrimitive?.contentOrNull?.trim()
                    if (!rawAu.isNullOrEmpty() && rawAu.all { it.isDigit() }) authuser = rawAu
                    apiKey = el["api_key"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
                    val cookieStr = el["cookie"]?.jsonPrimitive?.contentOrNull?.trim()
                        ?: el["cookies"]?.jsonPrimitive?.contentOrNull?.trim()
                    if (!cookieStr.isNullOrEmpty()) {
                        str = cookieStr
                    } else {
                        val arr = el["cookies"] as? kotlinx.serialization.json.JsonArray
                        if (arr != null) {
                            val pairs = arr.mapNotNull { item ->
                                val o = item as? JsonObject ?: return@mapNotNull null
                                val n = o["name"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                                val v = o["value"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                                if (n.isNotEmpty() && v.isNotEmpty()) "$n=$v" else null
                            }
                            if (pairs.isNotEmpty()) {
                                return ExtractedCookieHeader(pairs.joinToString("; "), email, authuser, apiKey)
                            }
                        }
                    }
                }
            }
        }

        val auMatch = Regex("-H\\s+['\"]x-goog-authuser:\\s*(\\d+)['\"]", RegexOption.IGNORE_CASE).find(str)
            ?: Regex("(?:^|[\\r\\n])x-goog-authuser:\\s*(\\d+)", RegexOption.IGNORE_CASE).find(str)
        if (auMatch != null) authuser = auMatch.groupValues[1]

        val keyMatch = Regex("-H\\s+['\"]x-goog-api-key:\\s*(AIza[A-Za-z0-9_-]+)['\"]", RegexOption.IGNORE_CASE).find(str)
            ?: Regex("(?:^|[\\r\\n])x-goog-api-key:\\s*(AIza[A-Za-z0-9_-]+)", RegexOption.IGNORE_CASE).find(str)
        if (keyMatch != null) apiKey = keyMatch.groupValues[1]

        val curlCookie = Regex("-H\\s+['\"]cookie:\\s*([^'\"]+)['\"]", RegexOption.IGNORE_CASE).find(str)
            ?: Regex("(?:-b|--cookie)\\s+['\"]([^'\"]+)['\"]").find(str)
            ?: Regex("(?:^|[\\r\\n])cookie:\\s*([^\\r\\n]+)", RegexOption.IGNORE_CASE).find(str)
        if (curlCookie != null) {
            str = curlCookie.groupValues[1].trim()
        } else if (str.startsWith("cookie:", ignoreCase = true)) {
            str = str.substring(7).trim()
        }
        str = str.replace(Regex("[\\r\\n]+"), "; ").trim()
        return ExtractedCookieHeader(str, email, authuser, apiKey)
    }

    private fun parseAiStudio(raw: String): ParsedCredential? {
        val (cookie, email, authuser, apiKey) = extractCookieHeader(raw)
        if (cookie.isEmpty()) return null

        val psidMatch = Regex("(?:^|[;\\s])(?:__Secure-1PSID|__Secure-3PSID|SID)=([^;\\s'\"\\\\]+)").find(cookie)
        val sapisidMatch = Regex("(?:^|[;\\s])(?:SAPISID|__Secure-1PAPISID|__Secure-3PAPISID)=([^;\\s'\"\\\\]+)").find(cookie)
        if (psidMatch == null || sapisidMatch == null) return null

        val psid = (Regex("(?:^|[;\\s])__Secure-1PSID=([^;\\s'\"\\\\]+)").find(cookie)?.groupValues?.get(1)
            ?: psidMatch.groupValues[1]).trim()
        val hasPsidts = Regex("(?:^|[;\\s])(?:__Secure-1PSIDTS|__Secure-3PSIDTS)=([^;\\s'\"\\\\]+)").containsMatchIn(cookie)
        val au = authuser?.takeIf { it.isNotBlank() } ?: "0"

        val storedToken = json.encodeToString(
            JsonObject.serializer(),
            kotlinx.serialization.json.buildJsonObject {
                put("cookie", kotlinx.serialization.json.JsonPrimitive(cookie))
                if (!email.isNullOrBlank()) put("email", kotlinx.serialization.json.JsonPrimitive(email))
                put("authuser", kotlinx.serialization.json.JsonPrimitive(au))
                if (!apiKey.isNullOrBlank()) put("api_key", kotlinx.serialization.json.JsonPrimitive(apiKey))
            },
        )

        val idSeed = email?.lowercase() ?: psid
        val displayName = if (!email.isNullOrBlank()) {
            "AI Studio (${email.substringBefore('@')})"
        } else {
            "AI Studio (${psid.take(8)}…)"
        }
        return ParsedCredential(
            provider = "aistudio",
            identifier = if (!email.isNullOrBlank()) "email_${fingerprint(idSeed)}" else "psid_${fingerprint(idSeed)}",
            name = displayName,
            token = storedToken,
            plan = "Web RPC",
            status = "active",
            meta = buildMap {
                if (!email.isNullOrBlank()) put("email", email)
                put("authuser", au)
                put("has_psidts", hasPsidts.toString())
                put("has_sapisid", "true")
            },
        )
    }

    private fun parseKimi(raw: String, nowMs: Long): ParsedCredential? {
        var tok = cleanJwtString(raw)
        val wrapped = Regex("(?:kimi[-_]?refresh[-_]?token|refresh[-_]?token|kimi[-_]?token)=([^\\s;]+)", RegexOption.IGNORE_CASE).find(tok)
        if (wrapped != null) {
            tok = cleanJwtString(wrapped.groupValues[1])
        } else if (tok.contains("KIMI_TOKEN=")) {
            val m = Regex("KIMI_TOKEN=([^\\s]+)").find(tok)
            if (m != null) tok = cleanJwtString(m.groupValues[1])
        }
        if (tok.length < 20) return null

        val jwt = decodeJwtPayload(tok)
        val sub = jwt?.get("sub")?.jsonPrimitive?.contentOrNull
            ?: jwt?.get("abstract_user_id")?.jsonPrimitive?.contentOrNull
            ?: jwt?.get("jti")?.jsonPrimitive?.contentOrNull
            ?: ""
        val deviceId = jwt?.get("device_id")?.jsonPrimitive?.contentOrNull.orEmpty()
        val exp = jwt?.get("exp")?.jsonPrimitive?.longOrNull ?: 0L
        val region = jwt?.get("region")?.jsonPrimitive?.contentOrNull ?: "global"
        val expired = exp > 0L && exp * 1000L < nowMs

        val name = when {
            sub.isNotBlank() -> "Kimi (${sub.take(8)})"
            jwt != null -> "Kimi ($region)"
            else -> "Kimi (${tok.take(6)}…)"
        }
        val identifier = sub.ifBlank { "kimi_${fingerprint(tok)}" }
        val meta = buildMap {
            if (sub.isNotBlank()) put("sub", sub)
            if (deviceId.isNotBlank()) put("device_id", deviceId)
            if (exp > 0L) put("exp", exp.toString())
            put("region", region)
        }
        return ParsedCredential(
            provider = "kimi",
            identifier = identifier,
            name = name,
            token = tok,
            plan = "free",
            status = if (expired) "warning" else "active",
            warning = if (expired) "JWT expiration timestamp is in the past" else null,
            meta = meta,
        )
    }

    private fun parseGemini(raw: String): ParsedCredential? {
        var str = raw.trim()
        val curlCookie =
            Regex("-H\\s+['\"]cookie:\\s*([^'\"]+)['\"]", RegexOption.IGNORE_CASE).find(str)
                ?: Regex("(?:-b|--cookie)\\s+['\"]([^'\"]+)['\"]").find(str)
                ?: Regex("(?:^|[\\r\\n])cookie:\\s*([^\\r\\n]+)", RegexOption.IGNORE_CASE).find(str)

        if (curlCookie != null) {
            str = curlCookie.groupValues[1].trim()
        } else if (str.startsWith("cookie:", ignoreCase = true)) {
            str = str.substring(7).trim()
        }

        str = str.replace(Regex("[\\r\\n]+"), "; ").trim()
        if (str.isEmpty()) return null

        if (str.startsWith("AIzaSy") || str.startsWith("AQ.")) {
            return ParsedCredential(
                provider = "gemini",
                identifier = "key_${fingerprint(str)}",
                name = "Gemini API (${str.take(8)}…)",
                token = str,
                plan = "API Key",
                status = "active",
                meta = mapOf("kind" to "api_key"),
            )
        }

        val psidMatch = Regex("__Secure-1PSID=([^;\\s'\"\\\\]+)").find(str) ?: return null
        val psid = psidMatch.groupValues[1].trim()
        val hasPsidts = Regex("__Secure-1PSIDTS=([^;\\s'\"\\\\]+)").containsMatchIn(str)
        val hasSapisid = Regex("(?:SAPISID|__Secure-1PAPISID)=([^;\\s'\"\\\\]+)").containsMatchIn(str)

        return ParsedCredential(
            provider = "gemini",
            identifier = "psid_${fingerprint(psid)}",
            name = "Gemini (${psid.take(8)}…)",
            token = str,
            plan = "cookie",
            status = if (hasPsidts) "active" else "warning",
            warning = if (hasPsidts) null else "Missing __Secure-1PSIDTS cookie for full Gemini access",
            meta = mapOf("has_psidts" to hasPsidts.toString(), "has_sapisid" to hasSapisid.toString()),
        )
    }

    private fun parseAntigravity(raw: String): ParsedCredential? {
        val str = cleanJwtString(raw)
        if (str.isEmpty()) return null

        var email = ""
        var accessToken = ""
        var refreshToken = ""
        var projectId = "aicode-consumers"

        if (raw.trim().startsWith("{")) {
            val d = runCatching { json.parseToJsonElement(raw.trim()).jsonObject }.getOrNull() ?: return null
            email = (d["email"]?.jsonPrimitive?.contentOrNull
                ?: d["user"]?.jsonPrimitive?.contentOrNull
                ?: d["active"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
            accessToken = (d["access_token"]?.jsonPrimitive?.contentOrNull
                ?: d["accessToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
            refreshToken = (d["refresh_token"]?.jsonPrimitive?.contentOrNull
                ?: d["refreshToken"]?.jsonPrimitive?.contentOrNull).orEmpty().trim()
            val pid = d["project_id"]?.jsonPrimitive?.contentOrNull ?: d["project"]?.jsonPrimitive?.contentOrNull
            if (!pid.isNullOrBlank()) projectId = pid
        } else {
            if (str.length < 16) return null
            if (str.startsWith("ya29.")) accessToken = str else refreshToken = str
        }

        if (email.isEmpty() && accessToken.isNotEmpty()) {
            email = decodeJwtPayload(accessToken)?.get("email")?.jsonPrimitive?.contentOrNull.orEmpty()
        }
        if (email.isEmpty() && refreshToken.isEmpty() && accessToken.isEmpty()) return null

        val fpSource = refreshToken.ifEmpty { accessToken.ifEmpty { raw.trim() } }
        val identifier = if (email.isNotEmpty()) email.lowercase() else "agy_${fingerprint(fpSource)}"
        val local = email.substringBefore('@', "")
        val name = if (local.isNotEmpty()) "AGY ($local)" else "Antigravity (${identifier.take(12)}…)"

        return ParsedCredential(
            provider = "antigravity",
            identifier = identifier,
            name = name,
            token = raw.trim(),
            plan = "Google AI Pro",
            status = if (refreshToken.isNotEmpty() || accessToken.isNotEmpty()) "active" else "warning",
            warning = if (refreshToken.isEmpty() && accessToken.isNotEmpty()) "Access token only; without refresh_token it will expire" else null,
            meta = buildMap {
                if (email.isNotEmpty()) put("email", email)
                put("project_id", projectId)
                put("has_refresh_token", refreshToken.isNotEmpty().toString())
            },
        )
    }

    private fun parseCodex(raw: String): ParsedCredential? {
        val clean = cleanJwtString(raw)
        if (clean.length < 16) return null
        var email = ""
        if (raw.trim().startsWith("{")) {
            val obj = runCatching { json.parseToJsonElement(raw.trim()).jsonObject }.getOrNull() ?: return null
            email = (obj["email"]?.jsonPrimitive?.contentOrNull ?: obj["account_id"]?.jsonPrimitive?.contentOrNull).orEmpty()
        } else {
            email = decodeJwtPayload(clean)?.get("email")?.jsonPrimitive?.contentOrNull.orEmpty()
        }
        val identifier = email.ifBlank { "codex_${fingerprint(clean)}" }
        val name = if (email.isNotBlank()) "Codex (${email.substringBefore('@')})" else "Codex (${clean.take(6)}…)"
        return ParsedCredential(
            provider = "codex",
            identifier = identifier,
            name = name,
            token = raw.trim(),
            plan = "ChatGPT",
            status = "active",
        )
    }
}

data class VaultCredential(
    val record: StackedCookieRecord,
    val token: String,
)

data class CookieStackOutcome(
    val added: Int,
    val updated: Int,
    val skipped: Int,
)

/** Persistent metadata + KeyVault-encrypted secret storage for stacked accounts. */
class CookieVault(
    private val metaFile: File,
    private val secretRead: (String) -> String,
    private val secretWrite: (String, String) -> Unit,
) {
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val lock = Any()

    private fun readAll(): List<StackedCookieRecord> = synchronized(lock) {
        if (!metaFile.exists()) return emptyList()
        runCatching {
            val raw = metaFile.readText(StandardCharsets.UTF_8)
            json.decodeFromString(ListSerializer(StackedCookieRecord.serializer()), raw)
        }.getOrDefault(emptyList())
    }

    private fun writeAll(records: List<StackedCookieRecord>) {
        synchronized(lock) {
            metaFile.parentFile?.mkdirs()
            val text = json.encodeToString(ListSerializer(StackedCookieRecord.serializer()), records)
            val tmp = File(metaFile.parentFile, "${metaFile.name}.tmp")
            tmp.writeText(text, StandardCharsets.UTF_8)
            tmp.renameTo(metaFile)
        }
    }

    private fun sortRecords(records: List<StackedCookieRecord>): List<StackedCookieRecord> =
        records.sortedWith(
            compareByDescending<StackedCookieRecord> { it.active }
                .thenByDescending { it.updatedAt },
        )

    fun list(provider: String? = null): List<StackedCookieRecord> =
        sortRecords(readAll().filter { provider == null || it.provider == provider })

    fun countsByProvider(): Map<String, Int> =
        readAll().groupingBy { it.provider }.eachCount()

    fun credentials(provider: String): List<VaultCredential> =
        sortRecords(readAll().filter { it.provider == provider })
            .mapNotNull { rec ->
                val tok = secretRead("cookie_${rec.id}").trim()
                if (tok.isEmpty()) null else VaultCredential(rec, tok)
            }

    fun setActive(id: String): Boolean {
        val existing = readAll().toMutableList()
        val target = existing.firstOrNull { it.id == id } ?: return false
        var changed = false
        for (i in existing.indices) {
            val r = existing[i]
            if (r.provider != target.provider) continue
            val shouldBeActive = r.id == id
            if (r.active != shouldBeActive) {
                existing[i] = r.copy(active = shouldBeActive)
                changed = true
            }
        }
        if (changed) writeAll(existing)
        return changed
    }

    fun updateMeta(id: String, patch: Map<String, String>) {
        if (patch.isEmpty()) return
        val existing = readAll().toMutableList()
        val idx = existing.indexOfFirst { it.id == id }
        if (idx < 0) return
        val merged = existing[idx].meta + patch
        if (merged == existing[idx].meta) return
        existing[idx] = existing[idx].copy(meta = merged)
        writeAll(existing)
    }

    fun addBatch(provider: String, rawBatch: String, nowMs: Long = System.currentTimeMillis()): CookieStackOutcome {
        val items = CookieParser.splitCredentialBatch(rawBatch)
        if (items.isEmpty()) return CookieStackOutcome(0, 0, 0)
        val existing = readAll().toMutableList()
        var added = 0
        var updated = 0
        var skipped = 0

        for (item in items) {
            val parsed = CookieParser.parseCredential(provider, item, nowMs)
            if (parsed == null) {
                skipped++
                continue
            }
            val idx = existing.indexOfFirst { it.provider == parsed.provider && it.identifier == parsed.identifier }
            val hasActiveForProvider = existing.any { it.provider == parsed.provider && it.active }
            val id = if (idx >= 0) existing[idx].id else UUID.randomUUID().toString()
            secretWrite("cookie_$id", parsed.token)
            val prev = if (idx >= 0) existing[idx] else null
            // Preserve server-hydrated tier/model metadata when refreshing credentials.
            val mergedMeta = if (prev != null) prev.meta + parsed.meta else parsed.meta
            val rec = StackedCookieRecord(
                id = id,
                provider = parsed.provider,
                identifier = parsed.identifier,
                name = parsed.name,
                masked = CookieParser.maskSecret(parsed.token),
                plan = parsed.plan,
                active = prev?.active ?: !hasActiveForProvider,
                status = parsed.status,
                warning = parsed.warning,
                meta = mergedMeta,
                addedAt = prev?.addedAt ?: nowMs,
                updatedAt = nowMs,
            )
            if (idx >= 0) {
                existing[idx] = rec
                updated++
            } else {
                existing.add(rec)
                added++
            }
        }

        if (added > 0 || updated > 0) writeAll(existing)
        return CookieStackOutcome(added, updated, skipped)
    }

    fun rotateToken(id: String, newToken: String) {
        val clean = newToken.trim()
        if (clean.isEmpty()) return
        val existing = readAll().toMutableList()
        val idx = existing.indexOfFirst { it.id == id }
        if (idx < 0) return
        val cur = existing[idx]
        val parsed = CookieParser.parseCredential(cur.provider, clean)
        val stored = parsed?.token ?: clean
        secretWrite("cookie_$id", stored)
        existing[idx] = cur.copy(
            masked = CookieParser.maskSecret(stored),
            status = "active",
            warning = null,
            meta = if (parsed != null) cur.meta + parsed.meta else cur.meta,
            updatedAt = System.currentTimeMillis(),
        )
        writeAll(existing)
    }

    fun markStatus(id: String, status: String, warning: String? = null) {
        val existing = readAll().toMutableList()
        val idx = existing.indexOfFirst { it.id == id }
        if (idx < 0) return
        val cur = existing[idx]
        val cleanWarn = warning?.trim()?.takeIf { it.isNotEmpty() }
        if (cur.status == status && cur.warning == cleanWarn) return
        // Do not bump updatedAt on 'warning' so failing standby accounts cannot float ahead.
        existing[idx] = cur.copy(
            status = status,
            warning = cleanWarn,
            updatedAt = if (status == "warning") cur.updatedAt else System.currentTimeMillis(),
        )
        writeAll(existing)
    }

    fun remove(id: String) {
        secretWrite("cookie_$id", "")
        val all = readAll()
        val removed = all.firstOrNull { it.id == id }
        val next = all.filterNot { it.id == id }.toMutableList()
        if (removed?.active == true) {
            val promoteIdx = next.indexOfFirst { it.provider == removed.provider }
            if (promoteIdx >= 0) next[promoteIdx] = next[promoteIdx].copy(active = true)
        }
        writeAll(next)
    }

    fun clearProvider(provider: String) {
        val all = readAll()
        all.filter { it.provider == provider }.forEach { secretWrite("cookie_${it.id}", "") }
        writeAll(all.filterNot { it.provider == provider })
    }

    fun exportProviderJson(provider: String): String {
        val creds = credentials(provider)
        return json.encodeToString(creds.map { mapOf("provider" to it.record.provider, "name" to it.record.name, "token" to it.token) })
    }

    fun exportAllBackupJson(): String {
        val grouped = linkedMapOf<String, List<kotlinx.serialization.json.JsonObject>>()
        listOf("aistudio", "gemini", "kimi").forEach { prov ->
            val items = credentials(prov).map { cred ->
                kotlinx.serialization.json.buildJsonObject {
                    put("identifier", kotlinx.serialization.json.JsonPrimitive(cred.record.identifier))
                    put("name", kotlinx.serialization.json.JsonPrimitive(cred.record.name))
                    put("token", kotlinx.serialization.json.JsonPrimitive(cred.token))
                    put("plan", kotlinx.serialization.json.JsonPrimitive(cred.record.plan))
                    put("status", kotlinx.serialization.json.JsonPrimitive(cred.record.status))
                }
            }
            grouped[prov] = items
        }
        val payload = kotlinx.serialization.json.buildJsonObject {
            put("version", kotlinx.serialization.json.JsonPrimitive(1))
            put("format", kotlinx.serialization.json.JsonPrimitive("singularity_credentials"))
            put("exported_at", kotlinx.serialization.json.JsonPrimitive(System.currentTimeMillis() / 1000L))
            put("total_accounts", kotlinx.serialization.json.JsonPrimitive(grouped.values.sumOf { it.size }))
            put(
                "providers",
                kotlinx.serialization.json.buildJsonObject {
                    grouped.forEach { (k, arr) ->
                        put(k, kotlinx.serialization.json.JsonArray(arr))
                    }
                },
            )
        }
        return json.encodeToString(kotlinx.serialization.json.JsonObject.serializer(), payload)
    }

    fun importAllBackupJson(rawJson: String): CookieStackOutcome {
        val root = json.parseToJsonElement(rawJson.trim())
        var totalAdded = 0
        var totalUpdated = 0
        var totalSkipped = 0

        fun ingestEntry(prov: String, item: kotlinx.serialization.json.JsonElement) {
            if (prov !in setOf("aistudio", "gemini", "kimi")) {
                totalSkipped++
                return
            }
            val raw = when (item) {
                is kotlinx.serialization.json.JsonPrimitive -> item.contentOrNull.orEmpty()
                is JsonObject -> {
                    val tok = item["token"]?.jsonPrimitive?.contentOrNull
                    val r = item["raw"]?.jsonPrimitive?.contentOrNull
                    tok?.takeIf { it.isNotBlank() }
                        ?: r?.takeIf { it.isNotBlank() }
                        ?: ""
                }
                else -> ""
            }
            if (raw.isBlank()) {
                totalSkipped++
                return
            }
            val res = addBatch(prov, raw)
            totalAdded += res.added
            totalUpdated += res.updated
            totalSkipped += res.skipped
        }

        when (root) {
            is kotlinx.serialization.json.JsonArray -> {
                root.forEach { el ->
                    val obj = el as? JsonObject ?: return@forEach
                    val p = obj["provider"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                    ingestEntry(p, el)
                }
            }
            is JsonObject -> {
                val directProv = root["provider"]?.jsonPrimitive?.contentOrNull
                if (!directProv.isNullOrBlank()) ingestEntry(directProv, root)
                val provs = root["providers"] as? JsonObject
                provs?.forEach { (p, listEl) ->
                    val arr = listEl as? kotlinx.serialization.json.JsonArray ?: return@forEach
                    arr.forEach { item -> ingestEntry(p, item) }
                }
            }
            else -> error("Invalid JSON backup format")
        }
        return CookieStackOutcome(totalAdded, totalUpdated, totalSkipped)
    }
}
