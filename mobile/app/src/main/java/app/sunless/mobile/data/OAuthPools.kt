package app.sunless.mobile.data

import app.sunless.mobile.engine.AntigravityAccountCheck
import app.sunless.mobile.engine.AntigravityOAuth
import app.sunless.mobile.engine.AntigravityOAuthBundle
import app.sunless.mobile.engine.CodexAccountCheck
import app.sunless.mobile.engine.CodexOAuth
import app.sunless.mobile.engine.CodexOAuthBundle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlin.math.roundToLong

@Serializable
data class QuotaWindow(
    val label: String,
    val pct: Int,
    val resetAtMs: Long? = null,
)

@Serializable
data class AntigravityPoolEntry(
    val id: String,
    val bundle: AntigravityOAuthBundle,
    val tierLabel: String = "",
    val plan: String = "free", // free | jio-pro | plus | ai-pro | ultra
    val autoPlan: String = "",
    val planOverride: String? = null,
    val modelCount: Int = 0,
    val models: List<String> = emptyList(),
    val rawModels: List<String> = emptyList(),
    val windows: List<QuotaWindow> = emptyList(),
    val geminiPct: Int? = null,
    val thirdPartyPct: Int? = null,
    val cooldownUntil: Long? = null,
    val geminiDrainedUntil: Long? = null,
    val thirdPartyDrainedUntil: Long? = null,
    val unsupportedModels: Map<String, Long> = emptyMap(),
    val ready: Boolean = true,
    val note: String? = null,
    val updatedAtMs: Long = System.currentTimeMillis(),
)

data class AntigravityPick(
    val account: AntigravityPoolEntry,
    val switched: Boolean,
    val pool: AntigravityPool,
)

@Serializable
data class AntigravityPool(
    val activeId: String = "",
    val accounts: List<AntigravityPoolEntry> = emptyList(),
)

@Serializable
data class CodexPoolEntry(
    val id: String,
    val bundle: CodexOAuthBundle,
    val planType: String = "",
    val modelCount: Int = 0,
    val models: List<String> = emptyList(),
    val windows: List<QuotaWindow> = emptyList(),
    val ready: Boolean = true,
    val note: String? = null,
    val updatedAtMs: Long = System.currentTimeMillis(),
)

@Serializable
data class CodexPool(
    val activeId: String = "",
    val accounts: List<CodexPoolEntry> = emptyList(),
)

/**
 * Multi-account encrypted KeyVault persistence for OAuth providers (Antigravity & Codex),
 * keeping single-account keys `"antigravity-oauth"` / `"codex-oauth"` synchronized for active routing.
 */
object OAuthPools {
    private const val AGY_POOL_KEY = "antigravity-oauth-pool"
    private const val AGY_SINGLE_KEY = "antigravity-oauth"
    private const val CODEX_POOL_KEY = "codex-oauth-pool"
    private const val CODEX_SINGLE_KEY = "codex-oauth"

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val _agyPoolVersion = MutableStateFlow(0L)
    val agyPoolVersion: StateFlow<Long> = _agyPoolVersion.asStateFlow()

    private fun computeScopedAntigravityModels(
        rawModels: List<String>,
        fallbackModels: List<String>,
        plan: String,
    ): List<String> {
        val cleanedRaw = rawModels.filterNot { it.contains("hydrogen-sonar", ignoreCase = true) }
        val cleanedFallback = fallbackModels.filterNot { it.contains("hydrogen-sonar", ignoreCase = true) }
        val source = cleanedRaw.ifEmpty { cleanedFallback }
        return if (source.isNotEmpty()) {
            ModelCatalog.canonicalizeAntigravityModels(source, plan)
        } else {
            ModelCatalog.filterAntigravityModelsByPlan(ModelCatalog.ANTIGRAVITY_CATALOG_MODELS, plan)
        }
    }

    fun agyKeyOf(bundle: AntigravityOAuthBundle): String =
        bundle.email.trim().lowercase().ifBlank {
            bundle.projectId.trim().lowercase().ifBlank {
                "agy_${CookieParser.fingerprint(bundle.refreshToken.ifBlank { bundle.accessToken })}"
            }
        }

    fun codexKeyOf(bundle: CodexOAuthBundle): String =
        bundle.email.trim().lowercase().ifBlank {
            bundle.accountId.trim().lowercase().ifBlank {
                "codex_${CookieParser.fingerprint(bundle.refreshToken.ifBlank { bundle.accessToken })}"
            }
        }

    internal fun normalizeLoadedAntigravityPool(
        pool: AntigravityPool,
        now: Long = System.currentTimeMillis(),
    ): Pair<AntigravityPool, Boolean> {
        var migrated = false
        val cleanedAccounts = pool.accounts.map { acc ->
            val prunedUnsupported = acc.unsupportedModels.filterValues { it > now }
            val hasLegacySonar = acc.models.any { it.contains("hydrogen-sonar", ignoreCase = true) }
            val effPlan = acc.planOverride?.takeIf { it.isNotBlank() } ?: acc.plan
            if (hasLegacySonar || prunedUnsupported.size != acc.unsupportedModels.size) {
                migrated = true
                val nextModels = if (hasLegacySonar) {
                    computeScopedAntigravityModels(acc.rawModels, acc.models, effPlan)
                } else {
                    acc.models
                }
                acc.copy(
                    autoPlan = acc.autoPlan.ifBlank { acc.plan },
                    models = nextModels,
                    modelCount = nextModels.size,
                    unsupportedModels = prunedUnsupported,
                )
            } else {
                acc
            }
        }
        val out = if (migrated) pool.copy(accounts = cleanedAccounts) else pool
        return out to migrated
    }

    fun loadAntigravity(vault: KeyVault): AntigravityPool {
        val rawPool = vault.get(AGY_POOL_KEY)
        if (rawPool.isNotBlank()) {
            runCatching { json.decodeFromString<AntigravityPool>(rawPool) }
                .getOrNull()
                ?.takeIf { it.accounts.isNotEmpty() }
                ?.let { pool ->
                    val (out, migrated) = normalizeLoadedAntigravityPool(pool)
                    if (migrated) saveAntigravity(vault, out)
                    return out
                }
        }
        val legacyRaw = vault.get(AGY_SINGLE_KEY)
        val legacy = AntigravityOAuth.decodeBundle(legacyRaw) ?: return AntigravityPool()
        val id = agyKeyOf(legacy)
        val (autoPlan, autoTier) = AntigravityOAuth.resolveAccountPlan(
            tierId = legacy.tierId,
            rawTierLabel = legacy.tierLabel,
        )
        val scoped = ModelCatalog.filterAntigravityModelsByPlan(ModelCatalog.ANTIGRAVITY_CATALOG_MODELS, autoPlan)
        val entry = AntigravityPoolEntry(
            id = id,
            bundle = legacy.copy(tierLabel = autoTier),
            tierLabel = autoTier,
            plan = autoPlan,
            autoPlan = autoPlan,
            modelCount = scoped.size,
            models = scoped,
        )
        val migrated = AntigravityPool(activeId = id, accounts = listOf(entry))
        saveAntigravity(vault, migrated)
        return migrated
    }

    fun saveAntigravity(vault: KeyVault, pool: AntigravityPool) {
        if (pool.accounts.isEmpty()) {
            vault.set(AGY_POOL_KEY, "")
            vault.set(AGY_SINGLE_KEY, "")
            _agyPoolVersion.value += 1L
            return
        }
        val activeEntry = pool.accounts.firstOrNull { it.id == pool.activeId } ?: pool.accounts.first()
        val normalized = pool.copy(activeId = activeEntry.id)
        vault.set(AGY_POOL_KEY, json.encodeToString(normalized))
        vault.set(AGY_SINGLE_KEY, AntigravityOAuth.encodeBundle(activeEntry.bundle))
        _agyPoolVersion.value += 1L
    }

    fun upsertAntigravity(
        vault: KeyVault,
        bundle: AntigravityOAuthBundle,
        check: AntigravityAccountCheck? = null,
        setActive: Boolean = true,
    ): AntigravityPool {
        val cur = loadAntigravity(vault)
        val now = System.currentTimeMillis()
        val id = agyKeyOf(bundle)
        val existing = cur.accounts.firstOrNull { it.id == id }
        val override = existing?.planOverride
        val detectedPlan = check?.plan ?: existing?.autoPlan?.ifBlank { null } ?: existing?.plan ?: "free"
        val resolvedPlan = override ?: detectedPlan
        val resolvedTier = if (!override.isNullOrBlank()) {
            AntigravityOAuth.planDisplayLabel(override)
        } else {
            check?.tierLabel?.ifBlank { null } ?: existing?.tierLabel ?: bundle.tierLabel.ifBlank { AntigravityOAuth.planDisplayLabel(resolvedPlan) }
        }
        val windows = buildList {
            check?.geminiPct?.let { add(QuotaWindow("Gemini", it, check.geminiResetAtMs)) }
            if (resolvedPlan == "ai-pro" || resolvedPlan == "ultra") {
                check?.thirdPartyPct?.let { add(QuotaWindow("Claude/OSS", it, check.thirdPartyResetAtMs)) }
            }
        }.ifEmpty {
            existing?.windows?.filter {
                resolvedPlan == "ai-pro" || resolvedPlan == "ultra" || it.label != "Claude/OSS"
            } ?: emptyList()
        }
        val rawModels = when {
            check != null && check.rawModels.isNotEmpty() -> check.rawModels
            check != null && check.models.isNotEmpty() -> check.models
            else -> existing?.rawModels.orEmpty()
        }
        val scopedModels = if (check != null) {
            computeScopedAntigravityModels(rawModels, check.models, resolvedPlan)
        } else {
            computeScopedAntigravityModels(rawModels, existing?.models.orEmpty(), resolvedPlan)
        }
        val gemPct = check?.geminiPct ?: existing?.geminiPct
        val thirdPct = if (resolvedPlan == "ai-pro" || resolvedPlan == "ultra") {
            check?.thirdPartyPct ?: existing?.thirdPartyPct
        } else null
        val geminiDrained = if (check != null) {
            when {
                check.geminiPct != null && check.geminiPct > 0 -> null
                check.geminiPct == 0 -> existing?.geminiDrainedUntil?.takeIf { it > now } ?: check.geminiResetAtMs ?: (now + 15L * 60_000L)
                else -> existing?.geminiDrainedUntil
            }
        } else existing?.geminiDrainedUntil
        val thirdDrained = if (check != null) {
            when {
                check.thirdPartyPct != null && check.thirdPartyPct > 0 -> null
                check.thirdPartyPct == 0 -> existing?.thirdPartyDrainedUntil?.takeIf { it > now } ?: check.thirdPartyResetAtMs ?: (now + 15L * 60_000L)
                else -> existing?.thirdPartyDrainedUntil
            }
        } else existing?.thirdPartyDrainedUntil

        val entry = AntigravityPoolEntry(
            id = id,
            bundle = (check?.updatedBundle ?: bundle).copy(tierLabel = resolvedTier),
            tierLabel = resolvedTier,
            plan = resolvedPlan,
            autoPlan = detectedPlan,
            planOverride = override,
            modelCount = scopedModels.size,
            models = scopedModels,
            rawModels = rawModels,
            windows = windows,
            geminiPct = gemPct,
            thirdPartyPct = thirdPct,
            cooldownUntil = if (check != null) null else existing?.cooldownUntil,
            geminiDrainedUntil = geminiDrained,
            thirdPartyDrainedUntil = thirdDrained,
            unsupportedModels = if (check != null) emptyMap() else (existing?.unsupportedModels ?: emptyMap()),
            ready = true,
            note = check?.note ?: existing?.note,
            updatedAtMs = now,
        )
        val nextList = if (existing != null) {
            cur.accounts.map { if (it.id == id) entry else it }
        } else {
            cur.accounts + entry
        }
        val nextPool = cur.copy(
            activeId = if (setActive || cur.activeId.isBlank()) id else cur.activeId,
            accounts = nextList,
        )
        saveAntigravity(vault, nextPool)
        return nextPool
    }

    fun withAntigravityPlanOverride(
        cur: AntigravityPool,
        id: String,
        planOverride: String?,
        nowMs: Long = System.currentTimeMillis(),
    ): AntigravityPool = cur.copy(
        accounts = cur.accounts.map { entry ->
            if (entry.id != id) entry
            else {
                val baseAuto = entry.autoPlan.ifBlank { entry.plan }
                val effPlan = planOverride ?: baseAuto
                val effLabel = AntigravityOAuth.planDisplayLabel(effPlan)
                val scopedModels = computeScopedAntigravityModels(entry.rawModels, entry.models, effPlan)
                val filteredWindows = entry.windows.filter {
                    effPlan == "ai-pro" || effPlan == "ultra" || it.label != "Claude/OSS"
                }
                entry.copy(
                    planOverride = planOverride,
                    plan = effPlan,
                    autoPlan = baseAuto,
                    tierLabel = effLabel,
                    bundle = entry.bundle.copy(tierLabel = effLabel),
                    models = scopedModels,
                    modelCount = scopedModels.size,
                    windows = filteredWindows,
                    cooldownUntil = null,
                    geminiDrainedUntil = null,
                    thirdPartyDrainedUntil = null,
                    unsupportedModels = emptyMap(),
                    updatedAtMs = nowMs,
                )
            }
        },
    )

    fun setAntigravityPlanOverride(vault: KeyVault, id: String, planOverride: String?): AntigravityPool {
        val next = withAntigravityPlanOverride(loadAntigravity(vault), id, planOverride)
        saveAntigravity(vault, next)
        return next
    }

    fun quotaBucketForModel(model: String): String {
        val lower = model.lowercase()
        return if ("claude" in lower || "gpt" in lower) "thirdParty" else "gemini"
    }

    fun accountSupportsModel(entry: AntigravityPoolEntry, model: String): Boolean {
        val effPlan = entry.planOverride?.takeIf { it.isNotBlank() } ?: entry.plan
        val canon = ModelCatalog.canonicalizeAntigravityId(model)
        if (effPlan.isNotBlank() && ModelCatalog.filterAntigravityModelsByPlan(listOf(canon), effPlan).isEmpty()) {
            return false
        }
        val rawOrScoped = entry.rawModels.ifEmpty { entry.models }
        if (rawOrScoped.isEmpty()) return true
        val allowed = ModelCatalog.canonicalizeAntigravityModels(rawOrScoped, effPlan.ifBlank { null })
        return model in rawOrScoped || canon in allowed
    }

    fun isAccountAvailableForModel(
        entry: AntigravityPoolEntry,
        model: String,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        if ((entry.cooldownUntil ?: 0L) > nowMs) return false
        if ((entry.unsupportedModels[model] ?: 0L) > nowMs) return false
        val bucket = quotaBucketForModel(model)
        return if (bucket == "thirdParty") {
            if ((entry.thirdPartyDrainedUntil ?: 0L) > nowMs) return false
            entry.thirdPartyPct == null || entry.thirdPartyPct > 0
        } else {
            if ((entry.geminiDrainedUntil ?: 0L) > nowMs) return false
            entry.geminiPct == null || entry.geminiPct > 0
        }
    }

    fun pickAntigravityAccount(
        pool: AntigravityPool,
        model: String,
        tried: Set<String> = emptySet(),
        nowMs: Long = System.currentTimeMillis(),
    ): AntigravityPick? {
        if (pool.accounts.isEmpty()) return null
        val active = pool.accounts.firstOrNull { it.id == pool.activeId } ?: pool.accounts.first()
        if (active.id !in tried && isAccountAvailableForModel(active, model, nowMs) && accountSupportsModel(active, model)) {
            val switched = active.id != pool.activeId
            val updatedPool = if (switched) pool.copy(activeId = active.id) else pool
            return AntigravityPick(active, switched, updatedPool)
        }
        pool.accounts.firstOrNull {
            it.id != active.id && it.id !in tried && isAccountAvailableForModel(it, model, nowMs) && accountSupportsModel(it, model)
        }?.let { candidate ->
            return AntigravityPick(candidate, switched = true, pool = pool.copy(activeId = candidate.id))
        }
        if (active.id !in tried && isAccountAvailableForModel(active, model, nowMs)) {
            val switched = active.id != pool.activeId
            val updatedPool = if (switched) pool.copy(activeId = active.id) else pool
            return AntigravityPick(active, switched, updatedPool)
        }
        pool.accounts.firstOrNull {
            it.id != active.id && it.id !in tried && isAccountAvailableForModel(it, model, nowMs)
        }?.let { candidate ->
            return AntigravityPick(candidate, switched = true, pool = pool.copy(activeId = candidate.id))
        }
        return null
    }

    fun markAntigravityModelUnsupported(
        pool: AntigravityPool,
        accountId: String,
        model: String,
        untilMs: Long = System.currentTimeMillis() + 6L * 3600_000L,
    ): AntigravityPool {
        val nextAccounts = pool.accounts.map { acc ->
            if (acc.id != accountId) acc
            else acc.copy(unsupportedModels = acc.unsupportedModels + (model to untilMs))
        }
        return pool.copy(accounts = nextAccounts)
    }

    fun parseAntigravityRetryDelayMs(errText: String): Long {
        val hms = Regex("""reset (?:after|in)\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?""", RegexOption.IGNORE_CASE).find(errText)
        if (hms != null && (hms.groupValues[1].isNotEmpty() || hms.groupValues[2].isNotEmpty() || hms.groupValues[3].isNotEmpty())) {
            val h = hms.groupValues[1].toLongOrNull() ?: 0L
            val m = hms.groupValues[2].toLongOrNull() ?: 0L
            val s = hms.groupValues[3].toLongOrNull() ?: 0L
            val ms = (h * 3600L + m * 60L + s) * 1000L
            if (ms > 0L) return ms.coerceIn(5_000L, 24L * 3600_000L)
        }
        val simple = Regex("""(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b""", RegexOption.IGNORE_CASE).find(errText)
        if (simple != null) {
            val n = simple.groupValues[1].toDoubleOrNull() ?: 0.0
            val unit = simple.groupValues[2].lowercase()
            val mul = when {
                unit.startsWith("h") -> 3_600_000.0
                unit.startsWith("m") -> 60_000.0
                else -> 1_000.0
            }
            val ms = (n * mul).roundToLong()
            if (ms > 0L) return ms.coerceIn(5_000L, 24L * 3600_000L)
        }
        return 15L * 60_000L
    }

    private fun isTransientCapacityError(errText: String): Boolean {
        val hasCapacity = Regex(
            """\b(?:MODEL_CAPACITY_EXHAUSTED|capacity|overloaded|service unavailable|unavailable|too many requests|concurrent|rate.?limit(?:ed)?|RESOURCE_EXHAUSTED|429)\b""",
            RegexOption.IGNORE_CASE,
        ).containsMatchIn(errText)
        val hasQuotaReset = Regex("""\bquota\b|reset (?:after|in)""", RegexOption.IGNORE_CASE).containsMatchIn(errText)
        return hasCapacity && !hasQuotaReset
    }

    fun markAntigravityAccountDrained(
        pool: AntigravityPool,
        accountId: String,
        model: String,
        errText: String,
        nowMs: Long = System.currentTimeMillis(),
    ): AntigravityPool {
        val delayMs = parseAntigravityRetryDelayMs(errText)
        if (isTransientCapacityError(errText)) {
            val isServerCapacity = Regex(
                """\b(?:MODEL_CAPACITY_EXHAUSTED|capacity|overloaded|service unavailable|unavailable)\b""",
                RegexOption.IGNORE_CASE,
            ).containsMatchIn(errText)
            val capMs = if (isServerCapacity) 60_000L else 30_000L
            val cooldownUntil = nowMs + minOf(delayMs, capMs)
            return pool.copy(
                accounts = pool.accounts.map { acc ->
                    if (acc.id == accountId) acc.copy(cooldownUntil = cooldownUntil) else acc
                },
            )
        }
        val bucket = quotaBucketForModel(model)
        val until = nowMs + delayMs
        return pool.copy(
            accounts = pool.accounts.map { acc ->
                if (acc.id != accountId) acc
                else {
                    val nextGeminiPct = if (bucket == "gemini") 0 else acc.geminiPct
                    val nextThirdPct = if (bucket == "thirdParty") 0 else acc.thirdPartyPct
                    val nextWindows = buildList {
                        nextGeminiPct?.let {
                            add(QuotaWindow("Gemini", it, if (bucket == "gemini") until else acc.windows.firstOrNull { w -> w.label == "Gemini" }?.resetAtMs))
                        }
                        if (acc.plan == "ai-pro" || acc.plan == "ultra") {
                            nextThirdPct?.let {
                                add(QuotaWindow("Claude/OSS", it, if (bucket == "thirdParty") until else acc.windows.firstOrNull { w -> w.label == "Claude/OSS" }?.resetAtMs))
                            }
                        }
                    }.ifEmpty { acc.windows }
                    acc.copy(
                        geminiPct = nextGeminiPct,
                        thirdPartyPct = nextThirdPct,
                        windows = nextWindows,
                        geminiDrainedUntil = if (bucket == "gemini") until else acc.geminiDrainedUntil,
                        thirdPartyDrainedUntil = if (bucket == "thirdParty") until else acc.thirdPartyDrainedUntil,
                    )
                }
            },
        )
    }

    fun formatWaitDuration(ms: Long): String {
        val secs = ((ms + 999L) / 1000L).coerceAtLeast(1L)
        if (secs < 60L) return "${secs}s"
        val mins = (secs + 59L) / 60L
        if (mins < 60L) return "${mins}m"
        val hrs = mins / 60L
        val rem = mins % 60L
        return if (rem > 0L) "${hrs}h ${rem}m" else "${hrs}h"
    }

    fun formatAntigravityUnavailable(
        pool: AntigravityPool,
        cleanModel: String,
        nowMs: Long = System.currentTimeMillis(),
    ): String {
        val bucket = quotaBucketForModel(cleanModel)
        var soonestUntil = Long.MAX_VALUE
        var anyWithQuota = false
        var unsupportedCount = 0
        for (acc in pool.accounts) {
            if ((acc.unsupportedModels[cleanModel] ?: 0L) > nowMs) unsupportedCount++
            val pct = if (bucket == "thirdParty") acc.thirdPartyPct else acc.geminiPct
            if (pct == null || pct > 0) anyWithQuota = true
            val drained = if (bucket == "thirdParty") acc.thirdPartyDrainedUntil else acc.geminiDrainedUntil
            for (ts in listOfNotNull(acc.cooldownUntil, drained)) {
                if (ts > nowMs && ts < soonestUntil) soonestUntil = ts
            }
        }
        if (unsupportedCount == pool.accounts.size && pool.accounts.isNotEmpty() && soonestUntil == Long.MAX_VALUE) {
            return "None of your stacked Antigravity accounts currently support $cleanModel. Switch models or refresh Agents."
        }
        val wait = if (soonestUntil < Long.MAX_VALUE) formatWaitDuration(soonestUntil - nowMs) else ""
        if (anyWithQuota && wait.isNotEmpty()) {
            return "All stacked Antigravity accounts are temporarily busy (rate limit); resets in $wait."
        }
        if (wait.isNotEmpty()) {
            return "All stacked Antigravity accounts have reached their quota limit for this model family. Resets in $wait."
        }
        return "All stacked Antigravity accounts have reached their quota limit for this model family. Try again after reset or check Agents."
    }

    fun markAntigravityError(vault: KeyVault, id: String, errorMsg: String): AntigravityPool {
        val cur = loadAntigravity(vault)
        val next = cur.copy(
            accounts = cur.accounts.map {
                if (it.id == id) it.copy(ready = false, note = errorMsg, updatedAtMs = System.currentTimeMillis()) else it
            },
        )
        saveAntigravity(vault, next)
        return next
    }

    fun useAntigravity(vault: KeyVault, id: String): AntigravityPool {
        val cur = loadAntigravity(vault)
        if (cur.accounts.none { it.id == id }) return cur
        val next = cur.copy(
            activeId = id,
            accounts = cur.accounts.map { acc ->
                if (acc.id == id) {
                    acc.copy(cooldownUntil = null, geminiDrainedUntil = null, thirdPartyDrainedUntil = null)
                } else {
                    acc
                }
            },
        )
        saveAntigravity(vault, next)
        return next
    }

    fun removeAntigravity(vault: KeyVault, id: String): AntigravityPool {
        val cur = loadAntigravity(vault)
        val remaining = cur.accounts.filterNot { it.id == id }
        val nextActive = if (cur.activeId == id) remaining.firstOrNull()?.id.orEmpty() else cur.activeId
        val next = AntigravityPool(activeId = nextActive, accounts = remaining)
        saveAntigravity(vault, next)
        return next
    }

    fun loadCodex(vault: KeyVault): CodexPool {
        val rawPool = vault.get(CODEX_POOL_KEY)
        if (rawPool.isNotBlank()) {
            runCatching { json.decodeFromString<CodexPool>(rawPool) }
                .getOrNull()
                ?.takeIf { it.accounts.isNotEmpty() }
                ?.let { return it }
        }
        val legacyRaw = vault.get(CODEX_SINGLE_KEY)
        val legacy = CodexOAuth.decodeBundle(legacyRaw) ?: return CodexPool()
        val id = codexKeyOf(legacy)
        val entry = CodexPoolEntry(
            id = id,
            bundle = legacy,
            planType = legacy.planType,
        )
        val migrated = CodexPool(activeId = id, accounts = listOf(entry))
        saveCodex(vault, migrated)
        return migrated
    }

    fun saveCodex(vault: KeyVault, pool: CodexPool) {
        if (pool.accounts.isEmpty()) {
            vault.set(CODEX_POOL_KEY, "")
            vault.set(CODEX_SINGLE_KEY, "")
            return
        }
        val activeEntry = pool.accounts.firstOrNull { it.id == pool.activeId } ?: pool.accounts.first()
        val normalized = pool.copy(activeId = activeEntry.id)
        vault.set(CODEX_POOL_KEY, json.encodeToString(normalized))
        vault.set(CODEX_SINGLE_KEY, CodexOAuth.encodeBundle(activeEntry.bundle))
    }

    fun upsertCodex(
        vault: KeyVault,
        bundle: CodexOAuthBundle,
        check: CodexAccountCheck? = null,
        setActive: Boolean = true,
    ): CodexPool {
        val cur = loadCodex(vault)
        val id = codexKeyOf(bundle)
        val windows = buildList {
            check?.primaryPct?.let { add(QuotaWindow(check.primaryLabel, it, check.primaryResetAtMs)) }
            check?.secondaryPct?.let { add(QuotaWindow(check.secondaryLabel, it, check.secondaryResetAtMs)) }
        }
        val existing = cur.accounts.firstOrNull { it.id == id }
        val entry = CodexPoolEntry(
            id = id,
            bundle = bundle,
            planType = check?.planType?.ifBlank { null } ?: existing?.planType ?: bundle.planType,
            modelCount = check?.models?.size ?: existing?.modelCount ?: 0,
            models = check?.models ?: existing?.models ?: emptyList(),
            windows = if (windows.isNotEmpty()) windows else existing?.windows ?: emptyList(),
            ready = true,
            note = check?.note ?: existing?.note,
            updatedAtMs = System.currentTimeMillis(),
        )
        val nextList = if (existing != null) {
            cur.accounts.map { if (it.id == id) entry else it }
        } else {
            cur.accounts + entry
        }
        val nextPool = cur.copy(
            activeId = if (setActive || cur.activeId.isBlank()) id else cur.activeId,
            accounts = nextList,
        )
        saveCodex(vault, nextPool)
        return nextPool
    }

    fun markCodexError(vault: KeyVault, id: String, errorMsg: String): CodexPool {
        val cur = loadCodex(vault)
        val next = cur.copy(
            accounts = cur.accounts.map {
                if (it.id == id) it.copy(ready = false, note = errorMsg, updatedAtMs = System.currentTimeMillis()) else it
            },
        )
        saveCodex(vault, next)
        return next
    }

    fun useCodex(vault: KeyVault, id: String): CodexPool {
        val cur = loadCodex(vault)
        if (cur.accounts.none { it.id == id }) return cur
        val next = cur.copy(activeId = id)
        saveCodex(vault, next)
        return next
    }

    fun removeCodex(vault: KeyVault, id: String): CodexPool {
        val cur = loadCodex(vault)
        val remaining = cur.accounts.filterNot { it.id == id }
        val nextActive = if (cur.activeId == id) remaining.firstOrNull()?.id.orEmpty() else cur.activeId
        val next = CodexPool(activeId = nextActive, accounts = remaining)
        saveCodex(vault, next)
        return next
    }

    fun formatResetCountdown(resetAtMs: Long?, nowMs: Long = System.currentTimeMillis()): String? {
        if (resetAtMs == null || resetAtMs <= nowMs) return null
        val totalMin = ((resetAtMs - nowMs) / 60_000L).coerceAtLeast(1L)
        val days = totalMin / 1440L
        val hours = (totalMin % 1440L) / 60L
        val mins = totalMin % 60L
        return when {
            days > 0 -> if (hours > 0) "${days}d ${hours}h" else "${days}d"
            hours > 0 -> if (mins > 0) "${hours}h ${mins}m" else "${hours}h"
            else -> "${mins}m"
        }
    }
}
