package app.sunless.mobile.engine

import app.sunless.mobile.data.Category
import app.sunless.mobile.data.Connector
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Rating
import app.sunless.mobile.data.Usage
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Direct Kotlin port of HySails's shared/route.ts, shared/prices.ts, and shared/logos.ts.
 */
object RouterAndPrices {

    private val categoryRegexes: List<Pair<Category, Regex>> = listOf(
        Category.LIVE to Regex("""\b(today|right now|this week|trending|latest|breaking|news|tweets?|posts? on x|on x\b|twitter|people (are )?saying|sentiment|viral|launch(ed)? (yesterday|today))\b""", RegexOption.IGNORE_CASE),
        Category.CODE to Regex("""\b(bug|fix|refactor|test|tests|build|compile|function|class|api|endpoint|typescript|javascript|kotlin|compose|python|rust|react|deploy|repo|commit|lint|error|stack ?trace|code|script|cli|database|sql|migration|html)\b""", RegexOption.IGNORE_CASE),
        Category.DATA to Regex("""\b(csv|spreadsheet|excel|dataset|chart|plot|analy[sz]e|statistics|metrics|dashboard|numbers|forecast|pivot|json file)\b""", RegexOption.IGNORE_CASE),
        Category.DESIGN to Regex("""\b(design|layout|ui|ux|figma|logo|colou?rs?|typography|font|landing page|mockup|wireframe|icon|image|illustration|brand)\b""", RegexOption.IGNORE_CASE),
        Category.WRITING to Regex("""\b(write|rewrite|draft|essay|blog|post|copy|email|tweet thread|story|article|edit (my|this) text|tone|proofread|summari[sz]e|newsletter)\b""", RegexOption.IGNORE_CASE),
        Category.RESEARCH to Regex("""\b(research|compare|find out|sources|papers?|study|studies|market|competitors?|investigate|explain|why does|how does|look into)\b""", RegexOption.IGNORE_CASE),
    )

    fun classify(text: String): Category {
        var best = Category.GENERAL
        var most = 0
        for ((cat, re) in categoryRegexes) {
            val hits = re.findAll(text).count()
            if (hits > most) {
                best = cat
                most = hits
            }
        }
        return best
    }

    private val priors: Map<String, Map<Category, Int>> = mapOf(
        "claude-api" to mapOf(Category.CODE to 1060, Category.WRITING to 1060, Category.DESIGN to 1050, Category.RESEARCH to 1030),
        "demo-claude" to mapOf(Category.CODE to 1060, Category.WRITING to 1060, Category.DESIGN to 1050, Category.RESEARCH to 1030),
        "openai-api" to mapOf(Category.CODE to 1050, Category.DATA to 1040, Category.WRITING to 1030),
        "demo-codex" to mapOf(Category.CODE to 1070, Category.DATA to 1030),
        "grok-api" to mapOf(Category.LIVE to 1120, Category.RESEARCH to 1030),
        "gemini-api" to mapOf(Category.RESEARCH to 1050, Category.DATA to 1050, Category.DESIGN to 1010),
        "demo-gemini" to mapOf(Category.RESEARCH to 1050, Category.DATA to 1050, Category.DESIGN to 1010),
        "deepseek-api" to mapOf(Category.CODE to 1045, Category.DATA to 1020),
        "ollama" to mapOf(Category.GENERAL to 980),
    )

    fun rating(ratings: Map<Category, Map<String, Rating>>, cat: Category, id: String): Rating =
        ratings[cat]?.get(id) ?: Rating(r = priors[id]?.get(cat) ?: 1000, n = 0)

    fun score(
        ratings: Map<Category, Map<String, Rating>>,
        cat: Category,
        winner: String,
        losers: List<String>,
    ): Map<Category, Map<String, Rating>> {
        val next = ratings.mapValues { (_, m) -> m.toMutableMap() }.toMutableMap()
        val table = next.getOrPut(cat) { mutableMapOf() }
        val w = rating(ratings, cat, winner)
        var gain = 0
        for (id in losers) {
            if (id == winner) continue
            val l = rating(ratings, cat, id)
            val expect = 1.0 / (1.0 + 10.0.pow((l.r - w.r) / 400.0))
            val k = if (l.n < 10) 32 else 20
            val delta = (k * (1.0 - expect)).roundToInt()
            gain += delta
            table[id] = Rating(r = l.r - delta, n = l.n + 1)
        }
        table[winner] = Rating(r = w.r + gain, n = w.n + 1)
        return next
    }

    fun route(
        ratings: Map<Category, Map<String, Rating>>,
        cat: Category,
        candidateIds: List<String>,
        freeBonusIds: Set<String> = emptySet(),
    ): String? = candidateIds.maxByOrNull { id ->
        rating(ratings, cat, id).r + if (id in freeBonusIds) 40 else 0
    }

    data class Price(val input: Double, val read: Double, val output: Double)

    private val claudeRules: List<Pair<Regex, Price>> = listOf(
        Regex("""(fable|mythos)-5-2""") to Price(8.0, 0.2, 40.0),
        Regex("""(fable|mythos)-5-1""") to Price(10.0, 0.25, 50.0),
        Regex("""(fable|mythos)-5""") to Price(10.0, 1.0, 50.0),
        Regex("""opus-5-5""") to Price(4.0, 0.2, 20.0),
        Regex("""opus-(5|4-[1-8])""") to Price(5.0, 0.5, 25.0),
        Regex("""sonnet-5""") to Price(2.0, 0.2, 10.0),
        Regex("""sonnet-4""") to Price(3.0, 0.3, 15.0),
        Regex("""haiku-5-5""") to Price(0.1, 0.01, 0.5),
        Regex("""haiku-4""") to Price(1.0, 0.1, 5.0),
    )

    private val modelRules: List<Pair<Regex, Price>> = claudeRules + listOf(
        Regex("""gemini-2\.5-pro""") to Price(1.25, 0.31, 10.0),
        Regex("""gemini-2\.[05]-flash""") to Price(0.15, 0.0375, 0.60),
        Regex("""gpt-4\.1""") to Price(2.0, 0.50, 8.0),
        Regex("""gpt-4o""") to Price(2.5, 1.25, 10.0),
        Regex("""o[34]-mini""") to Price(1.10, 0.275, 4.40),
        Regex("""grok-3-mini""") to Price(0.30, 0.075, 0.50),
        Regex("""grok-3""") to Price(3.0, 0.75, 15.0),
        Regex("""deepseek-chat""") to Price(0.27, 0.07, 1.10),
        Regex("""deepseek-reasoner""") to Price(0.55, 0.14, 2.19),
    )

    fun modelPrice(model: String, totalPromptTokens: Long = 0): Price? {
        val m = model.lowercase()
        val p = modelRules.firstOrNull { (re, _) -> re.containsMatchIn(m) }?.second ?: return null
        val longMul = if (m.contains("haiku-5-5") && totalPromptTokens > 100_000L) 5.0 else 1.0
        return Price(p.input * longMul, p.read * longMul, p.output * longMul)
    }

    fun computeUsage(
        model: String,
        inputFresh: Long,
        cachedRead: Long,
        cacheWritten: Long,
        output: Long,
        kept: Long = 0,
        isFreeLocal: Boolean = false,
    ): Usage {
        if (isFreeLocal) {
            return Usage(input = inputFresh, output = output, cached = cachedRead, written = cacheWritten, kept = kept)
        }
        val p = modelPrice(model, inputFresh + cachedRead + cacheWritten)
        if (p == null) {
            return Usage(input = inputFresh, output = output, cached = cachedRead, written = cacheWritten, kept = kept)
        }
        val cost = (inputFresh * p.input + cacheWritten * p.input * 1.25 + cachedRead * p.read + output * p.output) / 1_000_000.0
        val gross = (cachedRead * (p.input - p.read)) / 1_000_000.0
        val netSaved = (cachedRead * (p.input - p.read) - cacheWritten * p.input * 0.25) / 1_000_000.0
        return Usage(
            input = inputFresh,
            output = output,
            cached = cachedRead,
            written = cacheWritten,
            cost = cost,
            saved = netSaved,
            gross = gross,
            kept = kept,
        )
    }

    private val logoRegexes: List<Pair<Regex, String>> = listOf(
        Regex("""openrouter\.ai""") to "openrouter",
        Regex("""generativelanguage\.googleapis|aistudio""") to "gemini",
        Regex("""models\.github|github\.ai""") to "github",
        Regex("""nvidia\.com""") to "nvidia",
        Regex("""deepseek""") to "deepseek",
        Regex("""groq\.com""") to "groq",
        Regex("""mistral\.ai""") to "mistral",
        Regex("""together\.(xyz|ai)""") to "together",
        Regex("""fireworks\.ai""") to "fireworks",
        Regex("""cerebras""") to "cerebras",
        Regex("""moonshot|kimi""") to "kimi",
        Regex("""deepinfra""") to "deepinfra",
        Regex("""perplexity""") to "perplexity",
        Regex("""anthropic|claude""") to "claude",
        Regex("""openai\.com""") to "openai",
        Regex("""x\.ai\b""") to "grok",
        Regex(""":11434|ollama""") to "ollama",
        Regex(""":1234\b|lmstudio""") to "lmstudio",
        Regex("""llama|:8080\b""") to "llamacpp",
        Regex("""qwen""") to "qwen",
        Regex("""opencode""") to "opencode",
        Regex("""qoder""") to "qoder",
        Regex("""crush""") to "crush",
        Regex("""aider""") to "aider",
        Regex("""goose""") to "goose",
        Regex("""cursor""") to "cursor",
        Regex("""\bamp\b""") to "amp",
    )

    fun modelName(id: String): String {
        val clean = id.trim()
        if (clean.isBlank()) return ""
        val alias = when (clean.lowercase()) {
            "opus" -> "Opus, newest"
            "sonnet" -> "Sonnet, newest"
            "haiku" -> "Haiku, newest"
            else -> null
        }
        if (alias != null) return alias
        val claudeMatch = Regex("""^claude-(opus|sonnet|haiku)-(\d+)-(\d+)(?:-\d{8})?$""", RegexOption.IGNORE_CASE).matchEntire(clean)
        if (claudeMatch != null) {
            val tier = claudeMatch.groupValues[1].replaceFirstChar { it.uppercaseChar() }
            return "$tier ${claudeMatch.groupValues[2]}.${claudeMatch.groupValues[3]}"
        }
        val gptMatch = Regex("""^(gpt|o\d)(.*)""", RegexOption.IGNORE_CASE).matchEntire(clean)
        if (gptMatch != null && !clean.contains('/')) {
            val rest = gptMatch.groupValues[2]
                .replace(Regex("""-(\d{4}-\d{2}-\d{2}|latest)$"""), "")
                .split('-')
                .filter { it.isNotEmpty() }
                .joinToString(" ") { part ->
                    if (part.equals("o", ignoreCase = true)) part
                    else part.replaceFirstChar { it.uppercaseChar() }
                }
            val head = if (gptMatch.groupValues[1].equals("gpt", ignoreCase = true)) {
                "GPT" + if (rest.isNotEmpty()) "-$rest" else ""
            } else {
                gptMatch.groupValues[1].lowercase() + if (rest.isNotEmpty()) " $rest" else ""
            }
            return head.replace("Mini", "Mini").replace("-4o", "-4o").replace("4o", "4o")
        }
        if (clean.startsWith("gemini-", ignoreCase = true)) {
            return clean
                .removePrefix("models/")
                .split('-')
                .joinToString(" ") { part ->
                    when (part.lowercase()) {
                        "gemini" -> "Gemini"
                        "flash" -> "Flash"
                        "pro" -> "Pro"
                        "lite" -> "Lite"
                        else -> part
                    }
                }
        }
        return clean
    }

    fun logoOf(connector: Connector): String {
        if (connector.mark.isNotBlank()) return connector.mark
        val target = connector.baseUrl.lowercase()
        return logoRegexes.firstOrNull { (re, _) -> re.containsMatchIn(target) }?.second
            ?: when (connector.kind) {
                ConnectorKind.ANTHROPIC -> "claude"
                ConnectorKind.GOOGLE, ConnectorKind.ANTIGRAVITY_OAUTH -> "gemini"
                ConnectorKind.OLLAMA -> "ollama"
                else -> "server"
            }
    }
}
