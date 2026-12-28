package app.sunless.mobile.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class Access(val label: String, val desc: String) {
    @SerialName("plan") PLAN("Plan", "Read and plan. Nothing on device changes."),
    @SerialName("ask") ASK("Ask", "Reading is free. Edits and web fetches wait for your OK."),
    @SerialName("workspace") WORKSPACE("Auto", "Free inside your chosen folder. Anything outside asks."),
    @SerialName("full") FULL("Full access", "Full phone storage (/storage/emulated/0) & shell without asking."),
}

@Serializable
enum class Category(val label: String) {
    @SerialName("code") CODE("Code"),
    @SerialName("live") LIVE("Live"),
    @SerialName("research") RESEARCH("Research"),
    @SerialName("writing") WRITING("Writing"),
    @SerialName("design") DESIGN("Design"),
    @SerialName("data") DATA("Data"),
    @SerialName("general") GENERAL("General"),
}

@Serializable
enum class ConnectorKind(val label: String) {
    @SerialName("openai") OPENAI("OpenAI format"),
    @SerialName("codex_oauth") CODEX_OAUTH("ChatGPT account"),
    @SerialName("antigravity_oauth") ANTIGRAVITY_OAUTH("Google Antigravity"),
    @SerialName("aistudio") AISTUDIO("Google AI Studio"),
    @SerialName("anthropic") ANTHROPIC("Anthropic format"),
    @SerialName("google") GOOGLE("Gemini format"),
    @SerialName("ollama") OLLAMA("Ollama"),
    @SerialName("demo") DEMO("Built-in Demo"),
}

@Serializable
data class AgentConfig(
    val id: String,
    val name: String,
    val short: String,
    val maker: String,
    val kind: ConnectorKind,
    val baseUrl: String,
    val mark: String,
    val good: String,
    val accentHex: Long,
    val builtin: Boolean = true,
    val model: String = "",
    val models: List<String> = emptyList(),
    val tools: Boolean = true,
    val promptTools: Boolean = false,
    val enabled: Boolean = true,
    val alphabet: String = ".:+*#",
)

@Serializable
data class Connector(
    val id: String,
    val name: String,
    val kind: ConnectorKind = ConnectorKind.OPENAI,
    val mark: String = "",
    val baseUrl: String = "",
    val model: String = "",
    val good: String = "Custom endpoint",
    val accentHex: Long = 0xFF6366F1,
    val promptTools: Boolean = true,
)

@Serializable
data class Usage(
    val input: Long = 0,
    val output: Long = 0,
    val cached: Long = 0,
    val written: Long = 0,
    val cost: Double = 0.0,
    val saved: Double = 0.0,
    val gross: Double = 0.0,
    val kept: Long = 0,
)

@Serializable
sealed interface Act {
    @Serializable
    @SerialName("tool")
    data class Tool(val name: String, val detail: String, val ok: Boolean = true) : Act

    @Serializable
    @SerialName("edit")
    data class Edit(val path: String, val change: String) : Act

    @Serializable
    @SerialName("agent")
    data class AgentStep(
        val to: String,
        val task: String,
        val state: String = "done",
        val ms: Long = 0,
    ) : Act
}

@Serializable
data class MemoryBlock(
    val id: String,
    val title: String,
    val text: String,
    val by: String = "",
    val at: Long = System.currentTimeMillis(),
    val v: Int = 1,
)

@Serializable
data class PendingApproval(
    val id: String,
    val who: String,
    val toolName: String,
    val detail: String,
    val kind: String,
)

@Serializable
data class Attachment(
    val id: String,
    val name: String,
    val mime: String,
    val localPath: String,
    val isImage: Boolean,
    val sizeBytes: Long = 0L,
)

@Serializable
sealed class RoomEvent {
    abstract val id: String
    abstract val at: Long

    @Serializable
    @SerialName("you")
    data class You(
        override val id: String,
        override val at: Long,
        val text: String,
        val to: List<String> = emptyList(),
        val arena: Boolean = false,
        val category: Category = Category.GENERAL,
        val lead: String? = null,
        val previewHtml: String? = null,
        val attachments: List<Attachment> = emptyList(),
    ) : RoomEvent()

    @Serializable
    @SerialName("say")
    data class Say(
        override val id: String,
        override val at: Long,
        val who: String,
        val text: String,
        val acts: List<Act> = emptyList(),
        val usage: Usage? = null,
        val arena: String? = null,
        val error: String? = null,
        val ms: Long = 0,
    ) : RoomEvent()

    @Serializable
    @SerialName("hands")
    data class Hands(
        override val id: String,
        override val at: Long,
        val from: String,
        val to: String,
        val ask: String,
        val answer: String,
        val acts: List<Act> = emptyList(),
        val usage: Usage? = null,
        val error: String? = null,
        val ms: Long = 0,
    ) : RoomEvent()

    @Serializable
    @SerialName("pick")
    data class Pick(
        override val id: String,
        override val at: Long,
        val arena: String,
        val who: String,
    ) : RoomEvent()

    @Serializable
    @SerialName("note")
    data class Note(
        override val id: String,
        override val at: Long,
        val text: String,
        val tone: String = "info",
    ) : RoomEvent()

    @Serializable
    @SerialName("image")
    data class Image(
        override val id: String,
        override val at: Long,
        val by: String,
        val forWho: String = "",
        val prompt: String = "",
        val localPath: String,
        val mime: String = "image/png",
        val workspacePath: String? = null,
        val size: String? = null,
        val usage: Usage? = null,
    ) : RoomEvent()
}

@Serializable
data class RoomMeta(
    val id: String,
    val name: String,
    val created: Long,
    val updated: Long,
    val crew: List<String>,
    val access: Access = Access.WORKSPACE,
    val packId: String? = null,
    val workspaceUri: String? = null,
    val workspaceLabel: String? = null,
    val blocks: List<MemoryBlock> = emptyList(),
    val seen: Map<String, Map<String, Int>> = emptyMap(),
    val savedFull: Long = 0L,
    val savedSent: Long = 0L,
    val pinned: Boolean = false,
    val archived: Boolean = false,
    val demo: Boolean = false,
    val lastPreview: String = "",
)

data class LiveTurn(
    val id: String,
    val who: String,
    val kind: String = "say",
    val from: String? = null,
    val ask: String? = null,
    val arena: String? = null,
    val text: String = "",
    val acts: List<Act> = emptyList(),
    val now: String = "",
    val started: Long = System.currentTimeMillis(),
)

@Serializable
data class Rating(val r: Int = 1000, val n: Int = 0)

@Serializable
data class DayStat(
    val day: String,
    val cost: Double = 0.0,
    val tokens: Long = 0,
    val input: Long = 0,
    val cached: Long = 0,
    val saved: Double = 0.0,
    val kept: Long = 0,
)

@Serializable
data class Spent(val until: Long, val reason: String)

@Serializable
data class Ledger(
    val today: Map<String, Usage> = emptyMap(),
    val todayDate: String = "",
    val week: Map<String, Usage> = emptyMap(),
    val agentDays: Map<String, Map<String, Usage>> = emptyMap(),
    val rooms: Map<String, Usage> = emptyMap(),
    val ratings: Map<Category, Map<String, Rating>> = emptyMap(),
    val days: List<DayStat> = emptyList(),
    val arenaWins: Map<String, Int> = emptyMap(),
    val spent: Map<String, Spent> = emptyMap(),
)

@Serializable
data class CookieAccount(
    val id: String,
    val provider: String, // gemini | kimi | antigravity | codex
    val label: String,
    val email: String = "",
    val tier: String = "",
    val addedAt: Long = System.currentTimeMillis(),
    val status: String = "ready", // ready | ok | bad | rate-limited
    val note: String = "",
)

@Serializable
data class WorkspaceBookmark(
    val uri: String,
    val label: String,
)

@Serializable
data class Settings(
    val onboarded: Boolean = false,
    val demoMode: Boolean = false,
    val paletteId: String = "singularity",
    val look: String = "singularity", // singularity | neyra
    val themeMode: String = "dark", // light | dark | dusk | oled
    val profileName: String = "",
    val profileAvatarB64: String = "",
    val gatewayPort: Int = 6969,
    val gatewayToken: String = "",
    val activeModelId: String = "agy-gemini-3-8-flash-high",
    val notify: Boolean = false,
    val materialYou: Boolean = false,
    val customPaletteSeedHex: Long = 0xFF6366F1,
    val customPaletteTertiaryHex: Long = 0xFFA3E635,
    val customPaletteCurve: String = "balanced", // soft | balanced | vivid
    val customPaletteEnabled: Boolean = false,
    val navDock: String = "vibrant", // pill | bar | icons | labels | vibrant | shapes
    val disableAnimations: Boolean = false,
    val highRefreshRate: Boolean = true,
    val perf: String = "balanced", // lite | balanced | boost
    val routeMode: String = "best", // best | order
    val hapticsEnabled: Boolean = true,
    val defaultCrew: List<String> = listOf("gemini-api", "claude-api", "openai-api"),
    val defaultWorkspaceUri: String? = null,
    val defaultWorkspaceLabel: String? = null,
    val recentWorkspaces: List<WorkspaceBookmark> = emptyList(),
    val models: Map<String, String> = mapOf(
        "gemini-api" to "gemini-3.8-flash",
        "claude-api" to "claude-sonnet-4-5",
        "openai-api" to "gpt-4o",
        "grok-api" to "grok-3-mini",
        "deepseek-api" to "deepseek-chat",
        "kimi-oauth" to "kimi-k3.1-pro",
        "openrouter" to "anthropic/claude-sonnet-4",
        "demo" to "singularity-demo-crew",
    ),
    val budgets: Map<String, Double> = emptyMap(),
    val disabled: List<String> = emptyList(),
    val connectors: List<Connector> = emptyList(),
    val habits: List<String> = listOf("plain", "sources"),
    val searchKeyPresent: Boolean = false,
) {
    val isDark: Boolean get() = themeMode != "light"
    val isDusk: Boolean get() = themeMode == "dusk"
    val isOled: Boolean get() = themeMode == "oled"
    val calm: Boolean get() = disableAnimations || perf == "lite"
}

data class Pack(
    val id: String,
    val name: String,
    val line: String,
    val brief: String,
    val shape: String,
    val accentHex: Long,
    val ideas: List<String>,
    val crew: List<String>,
)

data class Habit(
    val id: String,
    val name: String,
    val line: String,
    val rule: String,
)

object CatalogDefaults {
    val builtinAgents: List<AgentConfig> = listOf(
        AgentConfig(
            id = "codex-oauth",
            name = "Codex (ChatGPT)",
            short = "Codex",
            maker = "OpenAI",
            kind = ConnectorKind.CODEX_OAUTH,
            baseUrl = "https://chatgpt.com/backend-api/codex",
            mark = "codex",
            good = "Your ChatGPT Go/Plus/Pro subscription + workspace tools",
            accentHex = 0xFF7A9DFF,
            model = "gpt-6-luna-medium",
            models = listOf("gpt-6-luna", "gpt-5.6-terra", "gpt-5.6-luna"),
            alphabet = ".-01",
        ),
        AgentConfig(
            id = "aistudio",
            name = "AI Studio",
            short = "AI Studio",
            maker = "Google",
            kind = ConnectorKind.AISTUDIO,
            baseUrl = "https://alkalimakersuite-pa.clients6.google.com",
            mark = "aistudio",
            good = "Stacked Google AI Studio web sessions · Helium, Hydrogen, Neon, Argon & Nano Banana",
            accentHex = 0xFF3186FF,
            model = "ais-gemini-helium-high",
            models = listOf(
                "ais-gemini-helium-high",
                "ais-gemini-4-hydrogen-high",
                "ais-gemini-4-neon-high",
                "ais-gemini-4-argon-high",
                "ais-gemini-3.8-flash-high",
            ),
            alphabet = "AS01",
        ),
        AgentConfig(
            id = "antigravity-oauth",
            name = "Antigravity (Google)",
            short = "Antigravity",
            maker = "Google",
            kind = ConnectorKind.ANTIGRAVITY_OAUTH,
            baseUrl = "https://daily-cloudcode-pa.sandbox.googleapis.com",
            mark = "antigravity",
            good = "Your Google account · Gemini 3.8+ / 4 & Pro/Ultra Claude",
            accentHex = 0xFF4285F4,
            model = "agy-gemini-3-8-flash-high",
            models = listOf(
                "agy-gemini-3-8-flash-high",
                "agy-gemini-4-hydrogen-high",
                "agy-gemini-4-neon-high",
                "agy-gemini-4-carbon-medium",
                "agy-gemini-4-argon-high",
                "agy-claude-sonnet-5-5-high",
                "agy-claude-opus-5-5-high",
            ),
            alphabet = "AG01",
        ),
        AgentConfig(
            id = "gemini-api",
            name = "Gemini API",
            short = "Gemini",
            maker = "Google",
            kind = ConnectorKind.GOOGLE,
            baseUrl = "https://generativelanguage.googleapis.com/v1beta",
            mark = "gemini",
            good = "Research, long context, free tier available",
            accentHex = 0xFF3186FF,
            model = "gemini-3.8-flash",
            models = listOf("gemini-3.8-flash", "gemini-3.8-pro", "gemini-4-argon"),
            alphabet = ".,oO0@",
        ),
        AgentConfig(
            id = "claude-api",
            name = "Claude API",
            short = "Claude",
            maker = "Anthropic",
            kind = ConnectorKind.ANTHROPIC,
            baseUrl = "https://api.anthropic.com/v1",
            mark = "claude",
            good = "Design, writing, careful code, prompt caching",
            accentHex = 0xFFD97757,
            model = "claude-sonnet-4-5",
            models = listOf("claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-1"),
            alphabet = ".:-=+*#%@",
        ),
        AgentConfig(
            id = "openai-api",
            name = "OpenAI API",
            short = "ChatGPT",
            maker = "OpenAI",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://api.openai.com/v1",
            mark = "openai",
            good = "Balanced reasoning, structured coding & data",
            accentHex = 0xFF10A37F,
            model = "gpt-4o",
            models = listOf("gpt-4o", "gpt-4.1", "o4-mini"),
            alphabet = ".-01",
        ),
        AgentConfig(
            id = "grok-api",
            name = "xAI Grok",
            short = "Grok",
            maker = "xAI",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://api.x.ai/v1",
            mark = "grok",
            good = "Fast takes, live reasoning & web synthesis",
            accentHex = 0xFF8B949E,
            model = "grok-3-mini",
            models = listOf("grok-3-mini", "grok-3"),
            alphabet = ".:/\\|X#",
        ),
        AgentConfig(
            id = "openrouter",
            name = "OpenRouter",
            short = "Router",
            maker = "OpenRouter",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://openrouter.ai/api/v1",
            mark = "openrouter",
            good = "300+ models behind one API key",
            accentHex = 0xFFC8FF00,
            model = "anthropic/claude-sonnet-4",
            models = listOf("anthropic/claude-sonnet-4", "google/gemini-2.5-flash", "deepseek/deepseek-chat-v3-0324"),
            alphabet = ".:+*#",
        ),
        AgentConfig(
            id = "deepseek-api",
            name = "DeepSeek API",
            short = "DeepSeek",
            maker = "DeepSeek",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://api.deepseek.com/v1",
            mark = "deepseek",
            good = "Low-cost coding & step-by-step analysis",
            accentHex = 0xFF4D6BFE,
            model = "deepseek-chat",
            models = listOf("deepseek-chat", "deepseek-reasoner"),
            alphabet = ".:-=+*#%@",
        ),
        AgentConfig(
            id = "kimi-oauth",
            name = "Kimi (Moonshot)",
            short = "Kimi",
            maker = "Moonshot AI",
            kind = ConnectorKind.OPENAI,
            baseUrl = "https://www.kimi.com/apiv2",
            mark = "kimi",
            good = "Long-context Kimi K3.1, Thinking & Research via stacked token",
            accentHex = 0xFF6E7BF2,
            model = "kimi-k3.1-pro",
            models = listOf("kimi-k3.1-pro", "kimi-k3.1-pro-thinking", "kimi-k3"),
            alphabet = ".:+*#",
        ),
    )

    val demoAgents: List<AgentConfig> = listOf(
        AgentConfig(
            id = "demo-claude",
            name = "Claude (Demo)",
            short = "Claude",
            maker = "Demo Crew",
            kind = ConnectorKind.DEMO,
            baseUrl = "demo://claude",
            mark = "claude",
            good = "Architecture, UI craft & synthesis",
            accentHex = 0xFFD97757,
            model = "demo-sonnet",
            alphabet = ".:-=+*#%@",
        ),
        AgentConfig(
            id = "demo-gemini",
            name = "Gemini (Demo)",
            short = "Gemini",
            maker = "Demo Crew",
            kind = ConnectorKind.DEMO,
            baseUrl = "demo://gemini",
            mark = "gemini",
            good = "Research, web sweep & data breakdown",
            accentHex = 0xFF3186FF,
            model = "demo-flash",
            alphabet = ".,oO0@",
        ),
        AgentConfig(
            id = "demo-codex",
            name = "Codex (Demo)",
            short = "Codex",
            maker = "Demo Crew",
            kind = ConnectorKind.DEMO,
            baseUrl = "demo://codex",
            mark = "codex",
            good = "Clean code, HTML artifacts & verification",
            accentHex = 0xFF7A9DFF,
            model = "demo-codex",
            alphabet = ".-01",
        ),
    )

    val packs: List<Pack> = listOf(
        Pack(
            id = "build-page",
            name = "Interactive Page",
            line = "Build & preview live HTML tools right inside Singularity",
            brief = "Design a responsive, self-contained HTML+CSS+JS micro-app or dashboard, save it to workspace if attached, and include a runnable HTML block so the user can preview it immediately in WebView.",
            shape = "cookie9",
            accentHex = 0xFF6366F1,
            ideas = listOf(
                "Build a sleek dark-mode Pomodoro & habit tracker HTML app I can preview right now",
                "Create an interactive compound-interest calculator with sliders",
            ),
            crew = listOf("claude-api", "gemini-api"),
        ),
        Pack(
            id = "research-brief",
            name = "Crew Research",
            line = "One agent synthesizes, another fact-checks & challenges",
            brief = "Investigate carefully, ask @crewmate to cross-check claims or fetch referenced web pages, and produce an actionable summary with zero filler.",
            shape = "sunny",
            accentHex = 0xFF3186FF,
            ideas = listOf(
                "Compare React Native vs Jetpack Compose M3 Expressive for solo Android devs",
                "Summarize what changed in Android 16 for privacy and background work",
            ),
            crew = listOf("gemini-api", "claude-api", "grok-api"),
        ),
        Pack(
            id = "code-review",
            name = "Second Opinion",
            line = "Spot bugs, edge cases & tighten architecture across models",
            brief = "Review code or specifications rigorously. Focus on race conditions, lifecycle safety, offline behavior, and minimal fixes.",
            shape = "gem",
            accentHex = 0xFFD97757,
            ideas = listOf(
                "Audit my SAF file reader design for Android 16 scoped storage edge cases",
                "Design an offline-first SSE retry loop in Kotlin Coroutines",
            ),
            crew = listOf("claude-api", "openai-api", "deepseek-api"),
        ),
        Pack(
            id = "write-polish",
            name = "Crisp Writing",
            line = "Draft, tighten tone, strip hype & check structure",
            brief = "Draft clear, punchy copy. Have another crewmate critique clarity before finalizing.",
            shape = "clover",
            accentHex = 0xFFA3E635,
            ideas = listOf(
                "Write a tight Play Store launch description for my new app",
                "Turn rough bullet notes into a clear project pitch",
            ),
            crew = listOf("claude-api", "openai-api"),
        ),
    )

    // Ported faithfully from shared/habits.ts
    val habits: List<Habit> = listOf(
        Habit("prove", "Prove it", "Verify claims against real tool output before asserting.", "Never claim a file write or fetch succeeded without invoking the tool first and quoting the real output."),
        Habit("needs", "Say what you need", "End every turn with Done / Next / Needs you.", "End every turn with three short lines: \"Done:\", \"Next:\" and \"Needs you:\" (write \"nothing\" when nothing does)."),
        Habit("loops", "No loops", "After two failed tries at the same thing, stop and explain.", "If the same approach fails twice, stop. Explain what you tried, the likely cause, and wait."),
        Habit("plan", "Plan first", "Start larger work with a short checklist and confirm.", "Before work touching multiple files or stages, write a short checklist and wait for agreement."),
        Habit("small", "Small changes", "Change only what the task needs. No side refactors.", "Change only what the task needs. Mention extra improvements instead of doing unrequested rewrites."),
        Habit("tidy", "Tidy folder", "Keep workspace files clean and organized.", "Put files where they belong and remove temporary scratch artifacts before finishing."),
        Habit("unsure", "Ask when unsure", "Ask one crisp question instead of guessing ambiguity.", "When a request could reasonably mean two different things, ask one short question before starting."),
        Habit("sources", "Cite sources", "Link every fact fetched from the web or docs.", "For every fact from fetched pages or external sources, include the URL or source right next to it."),
        Habit("plain", "Plain words", "Short answers without filler, apologies, or hype.", "Answer in plain words. Lead with the answer, keep it concise, no filler or hype."),
    )
}
