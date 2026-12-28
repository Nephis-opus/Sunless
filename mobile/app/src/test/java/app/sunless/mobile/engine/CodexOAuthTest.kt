package app.sunless.mobile.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CodexOAuthTest {

    private fun fakeJwt(payloadJson: String): String {
        val header = encodeUrl("""{"alg":"none","typ":"JWT"}""")
        val payload = encodeUrl(payloadJson)
        return "$header.$payload.sig"
    }

    private fun encodeUrl(text: String): String {
        return java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString(text.toByteArray(Charsets.UTF_8))
    }

    @Test
    fun parseJwtClaims_extractsAccountPlanEmailAndExpiry() {
        val jwt = fakeJwt(
            """
            {
              "exp": 1900000000,
              "https://api.openai.com/auth": {
                "chatgpt_account_id": "acct_go_123",
                "chatgpt_plan_type": "go"
              },
              "https://api.openai.com/profile": {
                "email": "sailor@example.com"
              }
            }
            """.trimIndent(),
        )
        val claims = CodexOAuth.parseJwtClaims(jwt)
        assertEquals("acct_go_123", claims.accountId)
        assertEquals("go", claims.planType)
        assertEquals("sailor@example.com", claims.email)
        assertEquals(1900000000_000L, claims.expiresAtMs)
    }

    @Test
    fun parseDeviceCodeStart_handlesStringAndNumericIntervals() {
        val strSession = CodexOAuth.parseDeviceCodeStart(
            """{"device_auth_id":"dev_1","user_code":"ABCD-1234","interval":"5","expires_at":"2026-11-12T12:00:00Z"}""",
        )
        assertEquals("dev_1", strSession.deviceAuthId)
        assertEquals("ABCD-1234", strSession.userCode)
        assertEquals(5L, strSession.intervalSec)

        val numSession = CodexOAuth.parseDeviceCodeStart(
            """{"device_auth_id":"dev_2","user_code":"EFGH-5678","interval":8}""",
        )
        assertEquals(8L, numSession.intervalSec)
    }

    @Test
    fun bundleRoundTrip_andCliAuthJsonFallback() {
        val original = CodexOAuthBundle(
            accessToken = "atk_1",
            refreshToken = "rtk_1",
            accountId = "acct_9",
            planType = "plus",
            email = "a@b.c",
            expiresAtMs = 1_800_000_000_000L,
        )
        val encoded = CodexOAuth.encodeBundle(original)
        val decoded = CodexOAuth.decodeBundle(encoded)
        assertEquals(original, decoded)

        val jwt = fakeJwt("""{"exp":1850000000,"https://api.openai.com/auth":{"chatgpt_account_id":"acct_cli","chatgpt_plan_type":"go"}}""")
        val cliJson = """{"tokens":{"access_token":"$jwt","refresh_token":"rtk_cli","account_id":"acct_cli"}}"""
        val cliBundle = CodexOAuth.decodeBundle(cliJson)
        assertNotNull(cliBundle)
        assertEquals("acct_cli", cliBundle?.accountId)
        assertEquals("go", cliBundle?.planType)
        assertEquals("rtk_cli", cliBundle?.refreshToken)
        assertNull(CodexOAuth.decodeBundle("   "))
    }

    @Test
    fun shouldRefresh_checksExpirySkewAndRefreshTokenPresence() {
        val fresh = CodexOAuthBundle(accessToken = "a", refreshToken = "r", expiresAtMs = 1_000_000L)
        assertFalse(CodexOAuth.shouldRefresh(fresh, nowMs = 500_000L, skewMs = 120_000L))
        assertTrue(CodexOAuth.shouldRefresh(fresh, nowMs = 900_000L, skewMs = 120_000L))

        val noRefresh = CodexOAuthBundle(accessToken = "a", refreshToken = "", expiresAtMs = 100L)
        assertFalse(CodexOAuth.shouldRefresh(noRefresh, nowMs = 500_000L))
    }

    @Test
    fun parseModelsResponse_filtersHiddenAndFallsBackWhenEmpty() {
        val body = """
            {
              "models": [
                {"slug": "gpt-6-luna", "visibility": "list"},
                {"slug": "internal-hidden", "visibility": "hide"},
                {"slug": "gpt-5.6-terra", "visibility": "list"}
              ]
            }
        """.trimIndent()
        assertEquals(listOf("gpt-6-luna", "gpt-5.6-terra"), CodexOAuth.parseModelsResponse(body, listOf("fallback")))
        assertEquals(listOf("fallback"), CodexOAuth.parseModelsResponse("""{"models":[]}""", listOf("fallback")))
    }
}
