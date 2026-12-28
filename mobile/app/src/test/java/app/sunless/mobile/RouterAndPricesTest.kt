package app.sunless.mobile

import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Category
import app.sunless.mobile.data.Connector
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Rating
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.engine.ContextBuilder
import app.sunless.mobile.engine.RouterAndPrices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RouterAndPricesTest {

    @Test
    fun classifyDetectsCategoriesAccurately() {
        assertEquals(Category.CODE, RouterAndPrices.classify("Fix the Kotlin Compose stack trace and SQL migration"))
        assertEquals(Category.LIVE, RouterAndPrices.classify("What is breaking news and trending on X right now today?"))
        assertEquals(Category.RESEARCH, RouterAndPrices.classify("Compare competitors and research papers for vector search"))
        assertEquals(Category.DESIGN, RouterAndPrices.classify("Refine typography, color palette, and mobile wireframe UX"))
        assertEquals(Category.GENERAL, RouterAndPrices.classify("Hello crew!"))
    }

    @Test
    fun eloScoreZeroSumAndRouting() {
        val initial: Map<Category, Map<String, Rating>> = emptyMap()
        val after = RouterAndPrices.score(
            ratings = initial,
            cat = Category.CODE,
            winner = "gemini-api",
            losers = listOf("claude-api"),
        )
        val gem = RouterAndPrices.rating(after, Category.CODE, "gemini-api")
        val claude = RouterAndPrices.rating(after, Category.CODE, "claude-api")
        assertTrue(gem.r > 1000)
        assertTrue(claude.r < 1060)
        assertEquals(1, gem.n)
        assertEquals(1, claude.n)

        val picked = RouterAndPrices.route(
            ratings = emptyMap(),
            cat = Category.CODE,
            candidateIds = listOf("gemini-api", "ollama"),
            freeBonusIds = setOf("ollama"),
        )
        // ollama base prior 1000 + 40 free bonus = 1040 vs gemini-api 1000 in CODE
        assertEquals("ollama", picked)
    }

    @Test
    fun pricingAndCacheSavingsComputation() {
        val u = RouterAndPrices.computeUsage(
            model = "claude-sonnet-4-5",
            inputFresh = 1_000_000,
            cachedRead = 1_000_000,
            cacheWritten = 0,
            output = 1_000_000,
            kept = 500,
        )
        // 3.00 + 0.30 + 15.00 = 18.30, saved = (3.00 - 0.30) = 2.70
        assertEquals(18.30, u.cost, 0.001)
        assertEquals(2.70, u.saved, 0.001)
        assertEquals(500L, u.kept)

        val local = RouterAndPrices.computeUsage(
            model = "llama3.2",
            inputFresh = 1200,
            cachedRead = 0,
            cacheWritten = 0,
            output = 300,
            isFreeLocal = true,
        )
        assertEquals(0.0, local.cost, 0.0)
    }

    @Test
    fun logoDetectionMatchesEndpoints() {
        assertEquals("openrouter", RouterAndPrices.logoOf(Connector("1", "OR", baseUrl = "https://openrouter.ai/api/v1")))
        assertEquals("deepseek", RouterAndPrices.logoOf(Connector("2", "DS", baseUrl = "https://api.deepseek.com/v1")))
        assertEquals("ollama", RouterAndPrices.logoOf(Connector("3", "Box", kind = ConnectorKind.OLLAMA, baseUrl = "http://192.168.1.20:11434/api")))
        assertEquals("server", RouterAndPrices.logoOf(Connector("4", "Custom", kind = ConnectorKind.OPENAI, baseUrl = "https://llm.my.domain/v1")))
    }

    @Test
    fun contextBuilderExtractsHtmlAndTrimsByStep12() {
        val md = "Here is a widget:\n```html\n<!doctype html><html><body><h1>Hi from HySails</h1></body></html>\n```"
        val html = ContextBuilder.extractHtmlBlock(md)
        assertNotNull(html)
        assertTrue(html!!.contains("Hi from HySails"))
        assertNull(ContextBuilder.extractHtmlBlock("no html block here"))

        val fakeAgent = AgentConfig("gemini-api", "Gemini API", "Gemini", "Google", ConnectorKind.GOOGLE, "", "gemini", "", 0)
        val asks = ContextBuilder.parseAtHandoffs(
            "Opening thought.\n@Gemini: verify the Kotlin Gradle wrapper\nDone.",
            crewIds = listOf("gemini-api", "claude-api"),
            agents = listOf(fakeAgent),
        )
        assertEquals(listOf("gemini-api" to "verify the Kotlin Gradle wrapper"), asks)

        val bigEvents = (0 until 30).map { i ->
            RoomEvent.You(id = "e$i", at = i.toLong(), text = "X".repeat(1200))
        }
        val trimmed = ContextBuilder.conversationBlocks(bigEvents, emptyMap())
        assertTrue(trimmed.size < bigEvents.size)
        // Trimmed count drops in multiples of STEP (12) -> 30 - 12 = 18
        assertEquals(18, trimmed.size)
    }
}
