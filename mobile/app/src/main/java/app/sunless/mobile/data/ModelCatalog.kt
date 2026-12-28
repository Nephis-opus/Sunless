package app.sunless.mobile.data

data class ModelProviderSpec(
    val id: String,
    val label: String,
    val mark: String,
    val subtitle: String,
)

data class CatalogModelSpec(
    val id: String,
    val name: String,
    val provider: String, // antigravity | codex | gemini | kimi | connections
    val description: String,
    val context: String = "200K tokens",
    val capabilities: List<String> = listOf("chat", "streaming"),
    val agentId: String? = null,
    val agentName: String? = null,
    val mark: String? = null,
)

data class ModelVariant(
    val label: String,
    val order: Int,
    val isVariant: Boolean,
    val model: CatalogModelSpec,
)

data class ModelGroup(
    val provider: String,
    val baseId: String,
    val title: String,
    val variants: List<ModelVariant>,
)

data class ModelSection(
    val meta: ModelProviderSpec,
    val groups: List<ModelGroup>,
)

data class ResolvedAntigravityModel(
    val upstreamModel: String,
    val effort: String? = null,
    val thinkingBudget: Int = 0,
    val thinkingLevel: String? = null,
)

data class ResolvedCodexModel(
    val upstreamModel: String,
    val effort: String? = null,
)

data class ResolvedAiStudioModel(
    val upstreamModel: String,
    val effort: String? = null,
)

enum class EffortKey(
    val wireKey: String,
    val rank: Int,
    val label: String,
    val shortLabel: String,
) {
    EXTRA_LOW("extra-low", 0, "Extra-Low", "X-Low"),
    LOW("low", 1, "Low", "Low"),
    MEDIUM("medium", 2, "Medium", "Med"),
    HIGH("high", 3, "High", "High"),
    XHIGH("xhigh", 4, "X-High", "X-High"),
    MAX("max", 5, "Max", "Max"),
    ULTRA("ultra", 6, "Ultra", "Ultra"),
}

data class ThinkingOption(
    val effort: EffortKey,
    val label: String,
    val shortLabel: String,
    val modelId: String,
)

data class ModelFamily(
    val baseId: String,
    val title: String,
    val options: List<ThinkingOption>,
    val defaultModelId: String,
)

data class AgentThinkingState(
    val families: List<ModelFamily>,
    val family: ModelFamily?,
    val activeModelId: String,
    val activeEffort: EffortKey?,
    val activeIndex: Int,
)

/**
 * Singularity model catalog matching desktop/shared/models.ts and desktop/src/views/Models.tsx 1:1.
 */
object ModelCatalog {

    const val ANTIGRAVITY_DEFAULT_MODEL = "agy-gemini-3-8-flash-high"

    private val ANTIGRAVITY_THINKING_BUDGETS = mapOf(
        "xhigh" to 8192,
        "high" to 4096,
        "medium" to 2048,
        "low" to 1024,
    )

    val CODEX_REASONING_LEVELS = listOf("high", "xhigh", "max", "ultra", "medium", "low")
    private val CODEX_EFFORT_SET = CODEX_REASONING_LEVELS.toSet()

    val MODEL_PROVIDERS: List<ModelProviderSpec> = listOf(
        ModelProviderSpec(
            id = "aistudio",
            label = "AI Studio",
            mark = "aistudio",
            subtitle = "Google AI Studio web sessions stacked via built-in browser or cookies",
        ),
        ModelProviderSpec(
            id = "antigravity",
            label = "Antigravity",
            mark = "antigravity",
            subtitle = "Cloud Code frontier models (Claude, Gemini Neon/Carbon/Hydrogen/Argon & Flash)",
        ),
        ModelProviderSpec(
            id = "codex",
            label = "ChatGPT / Codex",
            mark = "codex",
            subtitle = "OpenAI subscription frontier models for coding, reasoning & agentic tasks",
        ),
        ModelProviderSpec(
            id = "gemini",
            label = "Gemini",
            mark = "gemini",
            subtitle = "Google DeepMind frontier and multi-tier thinking models",
        ),
        ModelProviderSpec(
            id = "kimi",
            label = "Kimi",
            mark = "kimi",
            subtitle = "Moonshot AI long-context reasoning and live web search models",
        ),
        ModelProviderSpec(
            id = "connections",
            label = "Connections",
            mark = "server",
            subtitle = "Live models from your connected OAuth, API keys, and connectors",
        ),
    )

    private fun effortDisplayLabel(effort: String): String =
        if (effort == "xhigh") "X-High" else effort.replaceFirstChar { it.uppercaseChar() }

    val MODEL_CATALOG: List<CatalogModelSpec> = buildList {
        // Google Antigravity
        listOf(
            "high" to "Flagship Claude Opus 5.5 in Antigravity with deep high-budget multi-step reasoning.",
            "medium" to "Balanced Claude Opus 5.5 in Antigravity with medium reasoning budget.",
            "low" to "Rapid responsive Claude Opus 5.5 in Antigravity with low reasoning budget.",
        ).forEach { (eff, desc) ->
            add(
                CatalogModelSpec(
                    id = "agy-claude-opus-5-5-$eff",
                    name = "Claude Opus 5.5 (${effortDisplayLabel(eff)})",
                    provider = "antigravity",
                    context = "200K tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = desc,
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf(
            "high" to "Frontier Claude Sonnet 5.5 in Antigravity with deep high-budget reasoning.",
            "medium" to "Balanced Claude Sonnet 5.5 in Antigravity with medium reasoning budget.",
            "low" to "Fast responsive Claude Sonnet 5.5 in Antigravity with low reasoning budget.",
        ).forEach { (eff, desc) ->
            add(
                CatalogModelSpec(
                    id = "agy-claude-sonnet-5-5-$eff",
                    name = "Claude Sonnet 5.5 (${effortDisplayLabel(eff)})",
                    provider = "antigravity",
                    context = "200K tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = desc,
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf("low" to "Low", "medium" to "Medium", "high" to "High", "xhigh" to "XHigh").forEach { (eff, title) ->
            add(
                CatalogModelSpec(
                    id = "agy-gemini-4-neon-$eff",
                    name = "Gemini 4 Neon $title (AGY)",
                    provider = "antigravity",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = "Google DeepMind Gemini 4 Neon ${if (eff == "xhigh") "Extra High" else title} Reasoning in Antigravity.",
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf("low" to "Low", "medium" to "Medium", "high" to "High").forEach { (eff, title) ->
            add(
                CatalogModelSpec(
                    id = "agy-gemini-4-carbon-$eff",
                    name = "Gemini 4 Carbon $title (AGY)",
                    provider = "antigravity",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = "Google DeepMind Gemini 4 Carbon $title Reasoning in Antigravity.",
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf("low" to "Low", "medium" to "Medium", "high" to "High", "xhigh" to "XHigh").forEach { (eff, title) ->
            add(
                CatalogModelSpec(
                    id = "agy-gemini-4-hydrogen-$eff",
                    name = "Gemini 4 Hydrogen $title (AGY)",
                    provider = "antigravity",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = "Google DeepMind Gemini 4 Hydrogen ${if (eff == "xhigh") "Extra High" else title} Reasoning in Antigravity.",
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf("high" to "High", "medium" to "Medium", "low" to "Low").forEach { (eff, title) ->
            add(
                CatalogModelSpec(
                    id = "agy-gemini-4-argon-$eff",
                    name = "Gemini 4 Argon $title (AGY)",
                    provider = "antigravity",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = "Google DeepMind Gemini 4 Argon $title Reasoning in Antigravity.",
                    agentId = "antigravity-oauth",
                ),
            )
        }
        listOf("low" to "Low", "medium" to "Medium", "high" to "High").forEach { (eff, title) ->
            add(
                CatalogModelSpec(
                    id = "agy-gemini-3-8-flash-$eff",
                    name = "Gemini 3.8 Flash $title (AGY)",
                    provider = "antigravity",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "code", "streaming", "vision"),
                    description = "Google DeepMind Gemini 3.8 Flash $title Reasoning in Antigravity.",
                    agentId = "antigravity-oauth",
                ),
            )
        }

        // OpenAI ChatGPT / Codex Subscription
        listOf("high", "xhigh", "max", "medium", "low").forEach { effort ->
            add(
                CatalogModelSpec(
                    id = "gpt-6-luna-$effort",
                    name = "GPT-6 Luna (${effortDisplayLabel(effort)})",
                    provider = "codex",
                    context = "400K tokens",
                    capabilities = listOf("chat", "reasoning", "code", "tools", "streaming"),
                    description = "Next-generation GPT-6 Luna in ChatGPT / Codex ($effort reasoning).",
                    agentId = "codex-oauth",
                    mark = "codex",
                ),
            )
        }
        listOf("high", "xhigh", "max", "ultra", "medium", "low").forEach { effort ->
            add(
                CatalogModelSpec(
                    id = "gpt-5.6-terra-$effort",
                    name = "GPT-5.6 Terra (${effortDisplayLabel(effort)})",
                    provider = "codex",
                    context = "400K tokens",
                    capabilities = listOf("chat", "reasoning", "code", "tools", "streaming"),
                    description = "High-capacity GPT-5.6 Terra in ChatGPT / Codex ($effort reasoning).",
                    agentId = "codex-oauth",
                    mark = "codex",
                ),
            )
        }
        listOf("high", "xhigh", "max", "medium", "low").forEach { effort ->
            add(
                CatalogModelSpec(
                    id = "gpt-5.6-luna-$effort",
                    name = "GPT-5.6 Luna (${effortDisplayLabel(effort)})",
                    provider = "codex",
                    context = "400K tokens",
                    capabilities = listOf("chat", "reasoning", "code", "tools", "streaming"),
                    description = "Fast, capable GPT-5.6 Luna in ChatGPT / Codex ($effort reasoning).",
                    agentId = "codex-oauth",
                    mark = "codex",
                ),
            )
        }

        // Google Gemini Web
        listOf(
            "high" to "Google DeepMind Gemini 4 Argon with High Thinking (extra thorough deep reasoning).",
            "medium" to "Google DeepMind Gemini 4 Argon with Medium Thinking (balanced depth reasoning).",
            "low" to "Google DeepMind Gemini 4 Argon with Low Thinking (quick and efficient reasoning).",
        ).forEach { (eff, desc) ->
            add(
                CatalogModelSpec(
                    id = "gemini-4-argon-$eff",
                    name = "Gemini 4 Argon (${effortDisplayLabel(eff)})",
                    provider = "gemini",
                    context = "1M tokens",
                    capabilities = listOf("chat", "reasoning", "vision", "code", "streaming"),
                    description = desc,
                ),
            )
        }
        listOf(
            "high" to "Google Gemini 3.1 Pro with High Thinking (extra thorough deep reasoning).",
            "medium" to "Google Gemini 3.1 Pro with Medium Thinking (balanced depth reasoning).",
            "low" to "Google Gemini 3.1 Pro with Low Thinking (quick and efficient reasoning).",
        ).forEach { (eff, desc) ->
            add(
                CatalogModelSpec(
                    id = "gemini-3.1-pro-$eff",
                    name = "Gemini 3.1 Pro (${effortDisplayLabel(eff)})",
                    provider = "gemini",
                    context = "2M tokens",
                    capabilities = listOf("chat", "reasoning", "vision", "code", "streaming"),
                    description = desc,
                ),
            )
        }

        // Moonshot Kimi
        add(
            CatalogModelSpec(
                id = "kimi-k3.1-pro",
                name = "Kimi K3.1 Pro Flagship",
                provider = "kimi",
                context = "1M tokens",
                capabilities = listOf("chat", "reasoning", "web", "streaming"),
                description = "Flagship 2.8T MoE frontier model with native 1M context and agentic reasoning.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3.1-pro-thinking",
                name = "Kimi K3.1 Pro Thinking",
                provider = "kimi",
                context = "1M tokens",
                capabilities = listOf("chat", "reasoning", "web", "streaming"),
                description = "Autonomous chain-of-thought problem solving with deep thinking trace.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3.1-pro-search",
                name = "Kimi K3.1 Pro Search",
                provider = "kimi",
                context = "1M tokens",
                capabilities = listOf("chat", "web", "search", "streaming"),
                description = "Live web retrieval with source citation and verification on 1M context.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3.1-pro-thinking-search",
                name = "Kimi K3.1 Pro Thinking Search",
                provider = "kimi",
                context = "1M tokens",
                capabilities = listOf("chat", "reasoning", "web", "search", "streaming"),
                description = "Dual-mode deep reasoning combined with live web search and grounding.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3.1-pro-highspeed",
                name = "Kimi K3.1 Pro Highspeed",
                provider = "kimi",
                context = "1M tokens",
                capabilities = listOf("chat", "reasoning", "streaming", "fast"),
                description = "High-throughput, lower-latency K3.1 variant optimized for fast iterative coding.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3",
                name = "Kimi K3 Flagship",
                provider = "kimi",
                context = "200K tokens",
                capabilities = listOf("chat", "web", "streaming"),
                description = "Long-context leader with web retrieval and advanced instruction following.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3-thinking",
                name = "Kimi K3 Thinking",
                provider = "kimi",
                context = "200K tokens",
                capabilities = listOf("chat", "reasoning", "web", "streaming"),
                description = "Extended autonomous reasoning and mathematical problem solving.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3-search",
                name = "Kimi K3 Search",
                provider = "kimi",
                context = "200K tokens",
                capabilities = listOf("chat", "web", "search"),
                description = "Live web grounding with source citation and verification.",
            ),
        )
        add(
            CatalogModelSpec(
                id = "kimi-k3-thinking-search",
                name = "Kimi K3 Thinking Search",
                provider = "kimi",
                context = "200K tokens",
                capabilities = listOf("chat", "reasoning", "web", "search"),
                description = "Deep reasoning combined with live web retrieval.",
            ),
        )
    }

    val ANTIGRAVITY_CATALOG_MODELS: List<String> =
        MODEL_CATALOG.filter { it.provider == "antigravity" }.map { it.id }

    val ANTIGRAVITY_GEMINI_38_MODELS: List<String> =
        ANTIGRAVITY_CATALOG_MODELS.filter { it.lowercase().startsWith("agy-gemini-3-8-flash") }

    val ANTIGRAVITY_HYDROGEN_MODELS: List<String> =
        ANTIGRAVITY_CATALOG_MODELS.filter { it.lowercase().startsWith("agy-gemini-4-hydrogen") }

    private data class VariantPattern(val regex: Regex, val label: String, val order: Int)

    private val VARIANT_PATTERNS = listOf(
        VariantPattern(Regex("-(?:thinking-search|think-search)$", RegexOption.IGNORE_CASE), "Thinking + Search", 4),
        VariantPattern(Regex("-(?:thinking|think)$", RegexOption.IGNORE_CASE), "Thinking", 2),
        VariantPattern(Regex("-search$", RegexOption.IGNORE_CASE), "Search", 3),
        VariantPattern(Regex("-highspeed$", RegexOption.IGNORE_CASE), "Highspeed", 5),
        VariantPattern(Regex("-ultra$", RegexOption.IGNORE_CASE), "Ultra", -2),
        VariantPattern(Regex("-max$", RegexOption.IGNORE_CASE), "Max", -1),
        VariantPattern(Regex("-(?:xhigh|extra-high)$", RegexOption.IGNORE_CASE), "X-High", 0),
        VariantPattern(Regex("-(?:minimal|extra-low)$", RegexOption.IGNORE_CASE), "Minimal", 4),
        VariantPattern(Regex("-high$", RegexOption.IGNORE_CASE), "High", 1),
        VariantPattern(Regex("-medium$", RegexOption.IGNORE_CASE), "Medium", 2),
        VariantPattern(Regex("-low$", RegexOption.IGNORE_CASE), "Low", 3),
    )

    data class VariantInfo(
        val baseId: String,
        val label: String,
        val order: Int,
        val isVariant: Boolean,
    )

    fun getModelVariantInfo(modelId: String): VariantInfo {
        val id = modelId.trim()
        val lower = id.lowercase()
        for (p in VARIANT_PATTERNS) {
            val match = p.regex.find(lower)
            if (match != null) {
                return VariantInfo(
                    baseId = id.substring(0, match.range.first),
                    label = p.label,
                    order = p.order,
                    isVariant = true,
                )
            }
        }
        return VariantInfo(baseId = id, label = "Base", order = 1, isVariant = false)
    }

    fun getCleanModelTitle(name: String, baseId: String): String {
        var clean = name.ifBlank { baseId }.trim()
        clean = clean.replace(
            Regex("\\s*\\((?:Ultra|Max|High|Medium|Low|Extra-Low|XHigh|X-High|Thinking|Search|Default|Highspeed)\\)", RegexOption.IGNORE_CASE),
            "",
        )
        clean = clean.replace(Regex("\\b(?:Ultra|Max|High|Medium|Low|Minimal|Extra-Low|XHigh|X-High)\\b"), "")
        clean = clean.replace(Regex("\\s+(?:Thinking\\s+Search|Thinking|Search|Highspeed|Flagship)$", RegexOption.IGNORE_CASE), "")
        clean = clean.replace(Regex("\\s*\\(AGY\\)\\s*$", RegexOption.IGNORE_CASE), "")
        clean = clean.replace(Regex("\\s{2,}"), " ")
        return clean.trim().ifBlank { baseId }
    }

    fun groupModelsList(models: List<CatalogModelSpec>): List<ModelGroup> {
        val map = linkedMapOf<String, MutableList<ModelVariant>>()
        val metaByKey = linkedMapOf<String, Triple<String, String, String>>()
        for (m in models) {
            val info = getModelVariantInfo(m.id)
            val key = "${m.provider}::${info.baseId.lowercase()}"
            val list = map.getOrPut(key) {
                metaByKey[key] = Triple(m.provider, info.baseId, getCleanModelTitle(m.name, info.baseId))
                mutableListOf()
            }
            list += ModelVariant(
                label = info.label,
                order = info.order,
                isVariant = info.isVariant,
                model = m,
            )
        }
        return map.entries.map { (key, list) ->
            val (provider, baseId, title) = metaByKey.getValue(key)
            val sorted = list.sortedWith(compareBy<ModelVariant>({ it.order }, { it.label }))
            ModelGroup(
                provider = provider,
                baseId = baseId,
                title = title,
                variants = sorted,
            )
        }
    }

    fun isAntigravity38Model(modelId: String): Boolean {
        val clean = modelId.trim().lowercase()
        return clean.contains("gemini-3-8") || clean.contains("gemini-3.8")
    }

    fun isAntigravityHydrogenModel(modelId: String): Boolean {
        val clean = modelId.trim().lowercase()
        return (clean.contains("hydrogen") && !clean.contains("sonar")) ||
            Regex("m52[5678]").containsMatchIn(clean)
    }

    fun isAntigravityNeonModel(modelId: String): Boolean {
        val clean = modelId.trim().lowercase()
        return clean.contains("neon") || Regex("m53[2345]").containsMatchIn(clean)
    }

    fun filterAntigravityModelsByPlan(models: List<String>, plan: String?): List<String> {
        if (models.isEmpty()) return emptyList()
        if (plan == "free" || plan == "plus" || plan == "jio-pro") {
            return models.filter { isAntigravity38Model(it) || isAntigravityHydrogenModel(it) }
        }
        return models
    }

    private fun extractAntigravityEffort(raw: String): Pair<String, String?> {
        var cleaned = raw.trim().lowercase()
            .removePrefix("models/")
            .replace(Regex("^(?:agy|antigravity)[/_-]"), "")
            .replace(Regex("-tiered$"), "")

        val suffixes = listOf(
            "-extra-high" to "xhigh",
            "-xhigh" to "xhigh",
            "-extra" to "xhigh",
            "-high" to "high",
            "-medium" to "medium",
            "-low" to "low",
            "-thinking" to "high",
        )
        for ((suffix, effort) in suffixes) {
            if (cleaned.contains(suffix)) {
                cleaned = cleaned.replace(suffix, "")
                return cleaned to effort
            }
        }
        return cleaned to null
    }

    fun resolveAntigravityModel(modelName: String): ResolvedAntigravityModel {
        val (base, effort) = extractAntigravityEffort(modelName)
        return when {
            base.contains("opus") -> {
                val eff = effort ?: "medium"
                ResolvedAntigravityModel("claude-opus-5-5-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 2048)
            }
            base.contains("sonnet") -> {
                val eff = effort ?: "medium"
                ResolvedAntigravityModel("claude-sonnet-5-5-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 2048)
            }
            base.contains("neon") -> {
                val eff = effort ?: "high"
                ResolvedAntigravityModel("gemini-4-neon-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 4096)
            }
            base.contains("carbon") -> {
                val eff = if (effort == "xhigh") "high" else (effort ?: "medium")
                ResolvedAntigravityModel("gemini-4-carbon-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 2048)
            }
            base.contains("hydrogen") && !base.contains("sonar") -> {
                val eff = effort ?: "high"
                ResolvedAntigravityModel("gemini-4-hydrogen-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 4096)
            }
            base.contains("argon") || (base.contains("gemini-4") && !base.contains("sonar")) -> {
                val eff = if (effort == "xhigh") "high" else (effort ?: "medium")
                ResolvedAntigravityModel("gemini-4-argon-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 2048)
            }
            base.contains("gemini-3-8") || base.contains("gemini-3.8") -> {
                val eff = if (effort == "xhigh") "high" else (effort ?: "high")
                ResolvedAntigravityModel("gemini-3.8-flash-$eff", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 4096)
            }
            base.contains("gemini-3-flash") -> {
                val eff = effort ?: "high"
                ResolvedAntigravityModel("gemini-3-flash-agent", eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 4096)
            }
            base.contains("gemini-3-5") || base.contains("gemini-3.5") -> {
                val eff = effort ?: "medium"
                val upstream = when {
                    base.contains("lite") -> "gemini-3.5-flash-lite"
                    eff == "low" || base.contains("extra-low") -> "gemini-3.5-flash-extra-low"
                    else -> "gemini-3.5-flash-low"
                }
                ResolvedAntigravityModel(upstream, eff, ANTIGRAVITY_THINKING_BUDGETS[eff] ?: 2048)
            }
            base.contains("gemini-2-5-pro") || base.contains("gemini-2.5-pro") ->
                ResolvedAntigravityModel("gemini-2.5-pro", effort ?: "high", 8192)
            base.contains("gpt-oss") || base.contains("oss-120b") ->
                ResolvedAntigravityModel("gpt-oss-120b-medium", effort ?: "medium", ANTIGRAVITY_THINKING_BUDGETS["medium"] ?: 2048)
            else -> ResolvedAntigravityModel(
                upstreamModel = base.ifBlank { modelName.trim() },
                effort = effort,
                thinkingBudget = effort?.let { ANTIGRAVITY_THINKING_BUDGETS[it] } ?: 0,
            )
        }
    }

    fun canonicalizeAntigravityId(modelName: String): String {
        val trimmed = modelName.trim()
        val lower = trimmed.lowercase()
        MODEL_CATALOG.firstOrNull { it.provider == "antigravity" && it.id == lower }?.let { return it.id }

        val resolved = resolveAntigravityModel(trimmed)
        val u = resolved.upstreamModel
        val eff = resolved.effort
        return when {
            u.startsWith("claude-opus-5-5-") ->
                "agy-claude-opus-5-5-${if (eff in setOf("high", "medium", "low")) eff else "high"}"
            u.startsWith("claude-sonnet-5-5-") ->
                "agy-claude-sonnet-5-5-${if (eff in setOf("high", "medium", "low")) eff else "high"}"
            u.startsWith("gemini-4-neon-") ->
                "agy-gemini-4-neon-${eff ?: "high"}"
            u.startsWith("gemini-4-carbon-") ->
                "agy-gemini-4-carbon-${if (eff in setOf("high", "medium", "low")) eff else "medium"}"
            u.startsWith("gemini-4-hydrogen-") && !u.contains("sonar") ->
                "agy-gemini-4-hydrogen-${eff ?: "high"}"
            u.startsWith("gemini-4-argon-") ->
                "agy-gemini-4-argon-${if (eff in setOf("high", "medium", "low")) eff else "high"}"
            u.startsWith("gemini-3.8-flash-") ->
                "agy-gemini-3-8-flash-${if (eff in setOf("high", "medium", "low")) eff else "high"}"
            else -> trimmed
        }
    }

    fun canonicalizeAntigravityModels(rawUpstreamIds: List<String>, plan: String?): List<String> {
        if (rawUpstreamIds.isEmpty()) return emptyList()
        if (!plan.isNullOrBlank()) {
            return filterAntigravityModelsByPlan(ANTIGRAVITY_CATALOG_MODELS, plan)
        }
        val frontierRe = Regex("(?:claude|opus|sonnet|carbon|argon|m3[67]|gpt-oss)", RegexOption.IGNORE_CASE)
        val hasFrontierAccess = rawUpstreamIds.any { id ->
            isAntigravityNeonModel(id) || frontierRe.containsMatchIn(id)
        }
        return if (hasFrontierAccess) {
            ANTIGRAVITY_CATALOG_MODELS
        } else {
            filterAntigravityModelsByPlan(ANTIGRAVITY_CATALOG_MODELS, "free")
        }
    }

    fun pickAntigravityFallbackModel(currentModel: String?, availableModels: List<String>): String? {
        if (availableModels.isEmpty()) return null
        if (!currentModel.isNullOrBlank()) {
            val canon = canonicalizeAntigravityId(currentModel)
            if (canon in availableModels) return canon
            if (currentModel in availableModels) return currentModel
        }
        return availableModels.firstOrNull { it == ANTIGRAVITY_DEFAULT_MODEL }
            ?: availableModels.firstOrNull { isAntigravity38Model(it) }
            ?: availableModels.first()
    }

    fun resolveCodexModel(modelName: String): ResolvedCodexModel {
        val cleaned = modelName.trim().replace(Regex("^codex/", RegexOption.IGNORE_CASE), "")
        val lower = cleaned.lowercase()
        val suffixes = listOf(
            "-extra-high" to "xhigh",
            "-ultra" to "ultra",
            "-max" to "max",
            "-xhigh" to "xhigh",
            "-high" to "high",
            "-medium" to "medium",
            "-low" to "low",
        )
        for ((suffix, effort) in suffixes) {
            if (lower.endsWith(suffix) && cleaned.length > suffix.length) {
                return ResolvedCodexModel(upstreamModel = cleaned.dropLast(suffix.length), effort = effort)
            }
        }
        return ResolvedCodexModel(upstreamModel = cleaned)
    }

    private val LEGACY_FAKE_CODEX_RE = Regex("^gpt-5\\.[234](?:$|[-.])", RegexOption.IGNORE_CASE)

    fun isRemovedCodexPlaceholder(id: String): Boolean =
        LEGACY_FAKE_CODEX_RE.containsMatchIn(id.trim())

    fun expandCodexModels(entries: List<Pair<String, List<String>>>): List<String> {
        val out = mutableListOf<String>()
        val seen = linkedSetOf<String>()
        for ((rawSlug, rawLevelsInput) in entries) {
            val slug = rawSlug.trim()
            if (slug.isEmpty() || isRemovedCodexPlaceholder(slug)) continue
            val lastSeg = slug.substringAfterLast('-').lowercase()
            if (lastSeg in CODEX_EFFORT_SET) {
                if (seen.add(slug)) out += slug
                continue
            }
            val cleanedLevels = rawLevelsInput.map { it.trim().lowercase() }.filter { it in CODEX_EFFORT_SET }
            val levels = if (cleanedLevels.isNotEmpty()) {
                CODEX_REASONING_LEVELS.filter { it in cleanedLevels }
            } else {
                listOf("high", "xhigh", "max", "medium", "low")
            }
            for (level in levels) {
                val id = "$slug-$level"
                if (seen.add(id)) out += id
            }
        }
        return out
    }

    val AI_STUDIO_EFFORT_LEVELS: List<String> = listOf("minimal", "low", "medium", "high", "xhigh")
    private val AI_STUDIO_EFFORT_SUFFIX_RE = Regex("-(minimal|extra-low|low|medium|high|xhigh|extra-high|max|ultra)$", RegexOption.IGNORE_CASE)

    fun stripAiStudioModelPrefix(modelName: String): String =
        modelName.trim().replace(Regex("^(?:models/|aistudio/|ais-)+", RegexOption.IGNORE_CASE), "")

    fun resolveAiStudioUpstreamModel(modelName: String): ResolvedAiStudioModel {
        val bare = stripAiStudioModelPrefix(modelName)
        if (bare.isEmpty()) return ResolvedAiStudioModel("", null)
        val match = AI_STUDIO_EFFORT_SUFFIX_RE.find(bare) ?: return ResolvedAiStudioModel(bare, null)
        val upstreamModel = bare.substring(0, match.range.first)
        val raw = match.groupValues[1].lowercase()
        val effort = when (raw) {
            "minimal", "extra-low" -> "minimal"
            "low" -> "low"
            "medium" -> "medium"
            "xhigh", "extra-high", "max", "ultra" -> "xhigh"
            else -> "high"
        }
        return ResolvedAiStudioModel(upstreamModel, effort)
    }

    fun isAiStudioImageModel(modelName: String): Boolean {
        val clean = resolveAiStudioUpstreamModel(modelName).upstreamModel
        return Regex("(?:^gemini-.*image|^gemini-nano-banana|^nano-banana)", RegexOption.IGNORE_CASE).containsMatchIn(clean)
    }

    fun aiStudioDefaultEffortsForModel(modelName: String): List<String> {
        val upstream = resolveAiStudioUpstreamModel(modelName).upstreamModel
        if (upstream.isEmpty() || isAiStudioImageModel(upstream)) return emptyList()
        if (Regex("flash", RegexOption.IGNORE_CASE).containsMatchIn(upstream)) return listOf("minimal", "low", "medium", "high")
        if (Regex("^gemini-helium$", RegexOption.IGNORE_CASE).containsMatchIn(upstream)) return listOf("minimal", "low", "medium", "high", "xhigh")
        if (Regex("^gemini-4-(?:hydrogen|neon)", RegexOption.IGNORE_CASE).containsMatchIn(upstream)) return listOf("low", "medium", "high", "xhigh")
        if (Regex("2\\.5|3|4|thinking|pro|argon|carbon", RegexOption.IGNORE_CASE).containsMatchIn(upstream)) return listOf("low", "medium", "high")
        return emptyList()
    }

    fun canonicalizeAiStudioId(modelName: String): String {
        val (upstream, effort) = resolveAiStudioUpstreamModel(modelName)
        if (upstream.isEmpty()) return ""
        return if (effort != null) "ais-$upstream-$effort" else "ais-$upstream"
    }

    fun sectionForAgent(agentId: String): String = when (agentId) {
        "aistudio" -> "aistudio"
        "antigravity-oauth" -> "antigravity"
        "codex-oauth", "codex" -> "codex"
        "gemini-api" -> "gemini"
        "kimi-oauth" -> "kimi"
        else -> "connections"
    }

    fun activeAntigravityAccount(pool: AntigravityPool): AntigravityPoolEntry? =
        pool.accounts.firstOrNull { it.id == pool.activeId } ?: pool.accounts.firstOrNull()

    fun activeCodexAccount(pool: CodexPool): CodexPoolEntry? =
        pool.accounts.firstOrNull { it.id == pool.activeId } ?: pool.accounts.firstOrNull()

    fun buildLiveCatalogModels(
        agents: List<AgentConfig>,
        agentModels: Map<String, List<String>>,
        readyAgentIds: Set<String>,
        agyPool: AntigravityPool = AntigravityPool(),
        codexPool: CodexPool = CodexPool(),
    ): List<CatalogModelSpec> {
        val targets = agents.filter { it.kind != ConnectorKind.DEMO && it.id in readyAgentIds }
        val collected = mutableListOf<CatalogModelSpec>()

        for (agent in targets) {
            val ids: List<String> = when (agent.id) {
                "antigravity-oauth" -> {
                    val active = activeAntigravityAccount(agyPool)
                    val effectivePlan = active?.let { it.planOverride?.takeIf { p -> p.isNotBlank() } ?: it.plan }
                    val raw = agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                        ?: active?.models?.takeIf { it.isNotEmpty() }
                        ?: emptyList()
                    if (raw.isNotEmpty()) {
                        canonicalizeAntigravityModels(raw, effectivePlan)
                    } else if (active != null) {
                        filterAntigravityModelsByPlan(ANTIGRAVITY_CATALOG_MODELS, effectivePlan)
                    } else {
                        agent.models.map { canonicalizeAntigravityId(it) }.distinct()
                    }
                }
                "codex-oauth" -> {
                    val active = activeCodexAccount(codexPool)
                    val raw = (active?.models?.filterNot(::isRemovedCodexPlaceholder)?.takeIf { it.isNotEmpty() }
                        ?: agentModels[agent.id]?.filterNot(::isRemovedCodexPlaceholder)?.takeIf { it.isNotEmpty() }
                        ?: agent.models.filterNot(::isRemovedCodexPlaceholder))
                    expandCodexModels(raw.map { it to emptyList() })
                }
                "aistudio" -> {
                    val live = agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                    val hasMultipleEfforts = live != null && live
                        .groupBy { extractEffortKey(it, "aistudio").first.lowercase() }
                        .values.any { it.size > 1 }
                    if (hasMultipleEfforts) live else catalogFallbackIds("aistudio")
                }
                else -> {
                    agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                        ?: agent.models.takeIf { it.isNotEmpty() }
                        ?: listOfNotNull(agent.model.takeIf { it.isNotBlank() })
                }
            }
            val section = sectionForAgent(agent.id)
            for (id in ids) {
                collected += CatalogModelSpec(
                    id = id,
                    name = prettyName(id),
                    provider = section,
                    description = "Served via ${agent.name} (${agent.maker}).",
                    capabilities = if (agent.tools) listOf("chat", "tools", "streaming") else listOf("chat", "streaming"),
                    agentId = agent.id,
                    agentName = agent.name,
                    mark = agent.mark,
                )
            }
        }
        return collected
    }

    fun buildMergedCatalog(
        agents: List<AgentConfig>,
        agentModels: Map<String, List<String>>,
        readyAgentIds: Set<String>,
        agyPool: AntigravityPool = AntigravityPool(),
        codexPool: CodexPool = CodexPool(),
    ): List<CatalogModelSpec> {
        val activeAgy = activeAntigravityAccount(agyPool)
        val agyReady = "antigravity-oauth" in readyAgentIds && activeAgy?.ready != false
        val liveModels = buildLiveCatalogModels(agents, agentModels, readyAgentIds, agyPool, codexPool)

        val map = linkedMapOf<String, CatalogModelSpec>()
        for (item in MODEL_CATALOG) {
            if (item.provider == "antigravity" && agyReady) continue
            map["${item.provider}::${item.id.lowercase()}"] = item
        }
        val staticById = MODEL_CATALOG.associateBy { it.id.lowercase() }
        for (item in liveModels) {
            if (item.provider == "antigravity" && !item.id.lowercase().startsWith("agy-")) continue
            if (item.provider == "codex" && resolveCodexModel(item.id).effort == null) {
                val barePrefix = "codex::${item.id.lowercase()}-"
                if (map.keys.any { it.startsWith(barePrefix) }) continue
            }
            val key = "${item.provider}::${item.id.lowercase()}"
            val existing = map[key] ?: staticById[item.id.lowercase()]
            map[key] = if (existing == null) {
                item
            } else {
                existing.copy(
                    agentId = item.agentId ?: existing.agentId,
                    agentName = item.agentName ?: existing.agentName,
                    mark = item.mark ?: existing.mark,
                )
            }
        }
        return map.values.toList()
    }

    fun buildVisibleSections(
        settings: Settings,
        agents: List<AgentConfig>,
        agentModels: Map<String, List<String>>,
        readyAgentIds: Set<String>,
        agyPool: AntigravityPool = AntigravityPool(),
        codexPool: CodexPool = CodexPool(),
    ): List<ModelSection> {
        val merged = buildMergedCatalog(
            agents = agents,
            agentModels = agentModels,
            readyAgentIds = readyAgentIds,
            agyPool = agyPool,
            codexPool = codexPool,
        )
        val allGroups = groupModelsList(merged)
        val activeAgy = activeAntigravityAccount(agyPool)
        val agyAccountName = activeAgy?.bundle?.email?.trim()?.ifBlank { activeAgy.id }
            ?.takeIf { it.isNotBlank() && ("antigravity-oauth" in readyAgentIds) }

        return MODEL_PROVIDERS.mapNotNull { meta ->
            val groups = allGroups.filter { it.provider == meta.id }
            if (groups.isEmpty()) return@mapNotNull null
            val subtitle = if (meta.id == "antigravity" && agyAccountName != null) {
                val tier = activeAgy.tierLabel.trim()
                if (tier.isNotBlank()) "$agyAccountName · $tier tier" else agyAccountName
            } else {
                meta.subtitle
            }
            ModelSection(
                meta = meta.copy(subtitle = subtitle),
                groups = groups,
            )
        }
    }

    /** Backwards-compatible flat list used by LocalGatewayServer /v1/models and tests. */
    fun all(
        settings: Settings,
        agentModels: Map<String, List<String>>,
        readyAgentIds: Set<String> = emptySet(),
        agyPool: AntigravityPool = AntigravityPool(),
        codexPool: CodexPool = CodexPool(),
    ): List<CatalogModelSpec> {
        val customAsAgents = settings.connectors.map { c ->
            AgentConfig(
                id = c.id,
                name = c.name,
                short = c.name.ifBlank { "Custom" },
                maker = "Custom",
                kind = c.kind,
                baseUrl = c.baseUrl,
                mark = c.mark.ifBlank { "server" },
                good = c.good,
                accentHex = c.accentHex,
                builtin = false,
                model = c.model,
            )
        }
        val agents = CatalogDefaults.builtinAgents + customAsAgents
        return buildMergedCatalog(
            agents = agents,
            agentModels = agentModels,
            readyAgentIds = readyAgentIds,
            agyPool = agyPool,
            codexPool = codexPool,
        )
    }

    fun prettyName(id: String): String {
        val clean = id.trim()
        if (clean.isEmpty()) return id
        return clean.substringAfter('/')
            .replace(Regex("^(?:agy|ais)-", RegexOption.IGNORE_CASE), "")
            .replace('-', ' ')
            .replace('_', ' ')
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .joinToString(" ") { w -> w.replaceFirstChar { c -> c.uppercaseChar() } }
            .ifBlank { clean }
    }

    private val EFFORT_SUFFIXES: List<Pair<Regex, EffortKey>> = listOf(
        Regex("-(?:minimal|extra-low)(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.EXTRA_LOW,
        Regex("-(?:xhigh|extra-high)(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.XHIGH,
        Regex("-ultra(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.ULTRA,
        Regex("-max(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.MAX,
        Regex("-high(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.HIGH,
        Regex("-medium(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.MEDIUM,
        Regex("-low(?:-tiered)?$", RegexOption.IGNORE_CASE) to EffortKey.LOW,
    )

    private fun normalizeForAgent(modelId: String, agentId: String?): String {
        val trimmed = modelId.trim()
        if (trimmed.isEmpty()) return ""
        return when (agentId) {
            "antigravity-oauth" -> canonicalizeAntigravityId(trimmed)
            "aistudio" -> canonicalizeAiStudioId(trimmed)
            else -> trimmed
        }
    }

    fun extractEffortKey(modelId: String, agentId: String? = null): Pair<String, EffortKey?> {
        val normalized = normalizeForAgent(modelId, agentId)
        for ((re, effort) in EFFORT_SUFFIXES) {
            val match = re.find(normalized)
            if (match != null && match.range.first > 0) {
                return normalized.substring(0, match.range.first) to effort
            }
        }
        return normalized to null
    }

    fun formatBaseModelName(modelId: String, agentId: String? = null): String {
        val normalized = normalizeForAgent(modelId, agentId)
        if (normalized.isEmpty()) return ""
        val (baseId, _) = extractEffortKey(normalized, agentId)
        val cat = MODEL_CATALOG.firstOrNull { it.id.equals(normalized, ignoreCase = true) }
            ?: MODEL_CATALOG.firstOrNull { extractEffortKey(it.id, agentId).first.equals(baseId, ignoreCase = true) }
        if (cat != null) return getCleanModelTitle(cat.name, baseId)

        val stripPrefix = baseId.replace(Regex("^(?:agy|ais)-", RegexOption.IGNORE_CASE), "")
        fun cap(w: String): String = w.replaceFirstChar { it.uppercaseChar() }

        Regex("^claude-([a-z]+)-(\\d+)-(\\d+)", RegexOption.IGNORE_CASE).find(stripPrefix)?.let { m ->
            return "Claude ${cap(m.groupValues[1])} ${m.groupValues[2]}.${m.groupValues[3]}"
        }
        Regex("^gpt-([\\d.]+)(?:-(.+))?$", RegexOption.IGNORE_CASE).find(stripPrefix)?.let { m ->
            val suffix = m.groupValues[2].takeIf { it.isNotBlank() }?.split('-')?.joinToString(" ", transform = ::cap)
            return if (suffix != null) "GPT-${m.groupValues[1]} $suffix" else "GPT-${m.groupValues[1]}"
        }
        Regex("^gemini-(\\d+)-(\\d+)-(.+)$", RegexOption.IGNORE_CASE).find(stripPrefix)?.let { m ->
            val rest = m.groupValues[3].split('-').joinToString(" ", transform = ::cap)
            return "Gemini ${m.groupValues[1]}.${m.groupValues[2]} $rest"
        }
        if (stripPrefix.startsWith("gemini-", ignoreCase = true)) {
            return stripPrefix.split('-').mapIndexed { idx, w ->
                if (idx == 0 || w.firstOrNull()?.isLetter() == true) cap(w) else w
            }.joinToString(" ")
        }
        return getCleanModelTitle(baseId, baseId)
    }

    private fun catalogFallbackIds(agentId: String, customAgentModels: List<String> = emptyList()): List<String> = when (agentId) {
        "aistudio" -> listOf(
            "ais-gemini-helium",
            "ais-gemini-4-hydrogen",
            "ais-gemini-4-neon",
            "ais-gemini-4-argon",
            "ais-gemini-3.8-flash",
        ).flatMap { base -> aiStudioDefaultEffortsForModel(base).map { e -> "$base-$e" } }
        "antigravity-oauth" -> ANTIGRAVITY_CATALOG_MODELS
        "codex-oauth" -> MODEL_CATALOG.filter { it.agentId == "codex-oauth" }.map { it.id }
        "gemini-api" -> MODEL_CATALOG.filter { it.provider == "gemini" }.map { it.id }
        else -> {
            val fromCat = MODEL_CATALOG.filter { it.agentId == agentId }.map { it.id }
            if (fromCat.isNotEmpty()) fromCat else customAgentModels
        }
    }

    private fun catalogOptionsByBase(agentId: String, customAgentModels: List<String> = emptyList()): Map<String, List<ThinkingOption>> {
        val byBase = linkedMapOf<String, MutableList<ThinkingOption>>()
        for (id in catalogFallbackIds(agentId, customAgentModels)) {
            val (baseId, effort) = extractEffortKey(id, agentId)
            if (effort == null) continue
            val key = baseId.lowercase()
            val list = byBase.getOrPut(key) { mutableListOf() }
            if (list.none { it.effort == effort }) {
                list += ThinkingOption(effort = effort, label = effort.label, shortLabel = effort.shortLabel, modelId = id)
            }
        }
        return byBase
    }

    /**
     * Resolves the canonical live/entitled model ID list for an agent, respecting active OAuth accounts
     * (especially Antigravity account entitlements/tier overrides so unentitled models never leak).
     */
    fun resolveAgentAvailableModels(
        agent: AgentConfig,
        agentModels: Map<String, List<String>>,
        agyPool: AntigravityPool = AntigravityPool(),
        codexPool: CodexPool = CodexPool(),
    ): List<String> {
        return when (agent.id) {
            "antigravity-oauth" -> {
                val active = activeAntigravityAccount(agyPool)
                val effectivePlan = active?.let { it.planOverride?.takeIf { p -> p.isNotBlank() } ?: it.plan }
                val cached = agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                val poolModels = active?.models?.takeIf { it.isNotEmpty() }
                val raw = cached ?: poolModels
                if (!raw.isNullOrEmpty()) {
                    canonicalizeAntigravityModels(raw, effectivePlan)
                } else if (active != null) {
                    filterAntigravityModelsByPlan(ANTIGRAVITY_CATALOG_MODELS, effectivePlan)
                } else {
                    ANTIGRAVITY_CATALOG_MODELS
                }
            }
            "codex-oauth" -> {
                val active = activeCodexAccount(codexPool)
                val cached = agentModels[agent.id].orEmpty().filterNot(::isRemovedCodexPlaceholder)
                val poolModels = active?.models.orEmpty().filterNot(::isRemovedCodexPlaceholder)
                (cached + poolModels).distinct()
            }
            "aistudio" -> {
                val live = agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                val hasMultipleEfforts = live != null && live
                    .groupBy { extractEffortKey(it, "aistudio").first.lowercase() }
                    .values.any { it.size > 1 }
                if (hasMultipleEfforts) live else catalogFallbackIds("aistudio")
            }
            else -> {
                agentModels[agent.id]?.takeIf { it.isNotEmpty() }
                    ?: agent.models.takeIf { it.isNotEmpty() }
                    ?: listOfNotNull(agent.model.takeIf { it.isNotBlank() })
            }
        }
    }

    /**
     * Builds deduplicated model families for an agent, collapsing effort variants (`-low`..`-ultra`)
     * into one base entry with sorted thinking options (`X-Low` -> `Ultra`).
     */
    fun buildAgentModelFamilies(
        agentId: String,
        liveModelIds: List<String> = emptyList(),
        customAgentModels: List<String> = emptyList(),
        agyPlan: String? = null,
    ): List<ModelFamily> {
        val cleanedLive = liveModelIds
            .map { normalizeForAgent(it, agentId) }
            .filter { it.isNotEmpty() && !(agentId == "codex-oauth" && isRemovedCodexPlaceholder(it)) }

        val rawIds = if (cleanedLive.isNotEmpty()) {
            if (agentId == "antigravity-oauth") {
                val agyOnly = cleanedLive.filter { it.startsWith("agy-", ignoreCase = true) }
                if (!agyPlan.isNullOrBlank()) filterAntigravityModelsByPlan(agyOnly, agyPlan) else agyOnly
            } else {
                cleanedLive
            }
        } else {
            val baseCatalog = catalogFallbackIds(agentId, customAgentModels)
            if (agentId == "antigravity-oauth" && !agyPlan.isNullOrBlank()) {
                filterAntigravityModelsByPlan(baseCatalog, agyPlan)
            } else {
                baseCatalog
            }
        }

        val effectiveIds = rawIds.ifEmpty {
            val fb = catalogFallbackIds(agentId, customAgentModels)
            if (agentId == "antigravity-oauth" && !agyPlan.isNullOrBlank()) filterAntigravityModelsByPlan(fb, agyPlan) else fb
        }

        val suffixedPrefixes = effectiveIds
            .map { extractEffortKey(it, agentId) }
            .filter { it.second != null }
            .map { it.first.lowercase() }
            .toSet()

        class MutableEntry(
            val baseId: String,
            val title: String,
            val options: LinkedHashMap<EffortKey, ThinkingOption> = linkedMapOf(),
            val fallbackId: String,
        )

        val map = linkedMapOf<String, MutableEntry>()
        for (id in effectiveIds) {
            val (baseId, effort) = extractEffortKey(id, agentId)
            val lowerBase = baseId.lowercase()
            if (effort == null && lowerBase in suffixedPrefixes) continue

            val entry = map.getOrPut(lowerBase) {
                MutableEntry(
                    baseId = baseId,
                    title = formatBaseModelName(id, agentId),
                    fallbackId = id,
                )
            }
            if (effort != null && effort !in entry.options) {
                entry.options[effort] = ThinkingOption(
                    effort = effort,
                    label = effort.label,
                    shortLabel = effort.shortLabel,
                    modelId = id,
                )
            }
        }

        val catalogByBase = catalogOptionsByBase(agentId, customAgentModels)
        for ((lowerBase, entry) in map) {
            if (entry.options.isNotEmpty()) continue
            val catalogOpts = catalogByBase[lowerBase]
            if (!catalogOpts.isNullOrEmpty()) {
                catalogOpts.forEach { opt -> entry.options.putIfAbsent(opt.effort, opt) }
                continue
            }
            if (agentId == "codex-oauth") {
                for (id in expandCodexModels(listOf(entry.baseId to emptyList()))) {
                    val (_, effort) = extractEffortKey(id, agentId)
                    if (effort != null && effort !in entry.options) {
                        entry.options[effort] = ThinkingOption(
                            effort = effort,
                            label = effort.label,
                            shortLabel = effort.shortLabel,
                            modelId = id,
                        )
                    }
                }
            }
        }

        val families = map.values.map { entry ->
            val sortedOptions = entry.options.values.sortedBy { it.effort.rank }
            val defaultOpt = sortedOptions.firstOrNull { it.effort == EffortKey.HIGH }
                ?: sortedOptions.firstOrNull { it.effort == EffortKey.MEDIUM }
                ?: sortedOptions.firstOrNull()
            ModelFamily(
                baseId = entry.baseId,
                title = entry.title,
                options = sortedOptions,
                defaultModelId = defaultOpt?.modelId ?: entry.fallbackId,
            )
        }

        // For Codex, merge static catalog families alongside live ones so user always sees full reasoning families
        if (agentId == "codex-oauth" && liveModelIds.isNotEmpty()) {
            val out = families.toMutableList()
            val seen = out.map { it.baseId.lowercase() }.toHashSet()
            for (cf in buildAgentModelFamilies(agentId = agentId, liveModelIds = emptyList())) {
                if (seen.add(cf.baseId.lowercase())) {
                    out += cf
                }
            }
            return out
        }
        return families
    }

    fun pickThinkingOption(
        family: ModelFamily,
        preferredEffort: EffortKey? = null,
        fallbackEffort: EffortKey = EffortKey.MEDIUM,
    ): String {
        if (family.options.isEmpty()) return family.defaultModelId
        val target = preferredEffort ?: fallbackEffort
        family.options.firstOrNull { it.effort == target }?.let { return it.modelId }
        if (preferredEffort != null) {
            val targetRank = preferredEffort.rank
            val best = family.options.minWith(
                compareBy<ThinkingOption> { kotlin.math.abs(it.effort.rank - targetRank) }
                    .thenByDescending { it.effort.rank },
            )
            return best.modelId
        }
        return family.defaultModelId
    }

    fun getAgentThinkingState(
        agentId: String,
        selectedModelId: String?,
        fallbackAgentModel: String?,
        liveModelIds: List<String> = emptyList(),
        customAgentModels: List<String> = emptyList(),
        agyPlan: String? = null,
    ): AgentThinkingState {
        val families = buildAgentModelFamilies(agentId, liveModelIds, customAgentModels, agyPlan)
        val rawCandidate = selectedModelId?.takeIf { it.isNotBlank() } ?: fallbackAgentModel.orEmpty()
        val rawActive = normalizeForAgent(rawCandidate, agentId)
        val (baseId, effort) = extractEffortKey(rawActive, agentId)
        var family = if (rawActive.isNotEmpty()) {
            families.firstOrNull { it.baseId.equals(baseId, ignoreCase = true) }
        } else {
            families.firstOrNull()
        }

        if (family == null && rawActive.isNotEmpty() && liveModelIds.isNotEmpty()) {
            if (agentId == "antigravity-oauth") {
                val fb = pickAntigravityFallbackModel(null, liveModelIds)
                val fbBase = fb?.let { extractEffortKey(it, agentId).first.lowercase() }.orEmpty()
                family = (if (fbBase.isNotEmpty()) families.firstOrNull { it.baseId.equals(fbBase, ignoreCase = true) } else null)
                    ?: families.firstOrNull()
            } else {
                val catalogFamilies = buildAgentModelFamilies(agentId, emptyList(), customAgentModels, agyPlan)
                family = catalogFamilies.firstOrNull { it.baseId.equals(baseId, ignoreCase = true) }
                    ?: families.firstOrNull()
            }
        }

        if (family == null || family.options.isEmpty()) {
            return AgentThinkingState(
                families = families,
                family = family,
                activeModelId = rawActive.ifEmpty { family?.defaultModelId.orEmpty() },
                activeEffort = effort,
                activeIndex = -1,
            )
        }

        val effectiveEffort = effort ?: if (agentId == "codex-oauth") EffortKey.MEDIUM else EffortKey.HIGH
        val matchedId = pickThinkingOption(family, effectiveEffort)
        val activeIdx = family.options.indexOfFirst { it.modelId == matchedId }.coerceAtLeast(0)
        return AgentThinkingState(
            families = families,
            family = family,
            activeModelId = matchedId,
            activeEffort = family.options.getOrNull(activeIdx)?.effort ?: effectiveEffort,
            activeIndex = activeIdx,
        )
    }
}
