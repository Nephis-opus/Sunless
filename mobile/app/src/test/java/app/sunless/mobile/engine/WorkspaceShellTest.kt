package app.sunless.mobile.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceShellTest {

    @Test
    fun splitCommandChainAndPipeline_handlesQuotesAndChains() {
        val chain = WorkspaceShell.splitCommandChain("""cd "my dir" && grep -i "a | b" src/app.kt | head -n 5; pwd""")
        assertEquals(3, chain.size)
        assertEquals("&&" to """cd "my dir"""", chain[0])
        assertEquals("&&" to """grep -i "a | b" src/app.kt | head -n 5""", chain[1])
        assertEquals(";" to "pwd", chain[2])

        val pipes = WorkspaceShell.splitPipeline(chain[1].second)
        assertEquals(2, pipes.size)
        assertEquals("""grep -i "a | b" src/app.kt""", pipes[0])
        assertEquals("head -n 5", pipes[1])
    }

    @Test
    fun tokenizeArgs_handlesSingleDoubleQuotesAndEscapes() {
        val tokens = WorkspaceShell.tokenizeArgs("""echo "hello world" 'a && b' plain\ text""")
        assertEquals(listOf("echo", "hello world", "a && b", "plain text"), tokens)
    }

    @Test
    fun resolveRelativePath_clampsTraversalAboveRoot() {
        assertEquals("src/ui", WorkspaceShell.resolveRelativePath("src", "ui"))
        assertEquals("lib/util.kt", WorkspaceShell.resolveRelativePath("src/ui", "../../lib/util.kt"))
        assertEquals("", WorkspaceShell.resolveRelativePath("src", "../../../.."))
    }

    @Test
    fun isMutatingPipeline_detectsWritesAndRedirectsSafely() {
        assertFalse(WorkspaceShell.isMutatingPipeline("ls -la && grep -n main src/Main.kt | head -n 10"))
        assertTrue(WorkspaceShell.isMutatingPipeline("mkdir -p src/new"))
        assertTrue(WorkspaceShell.isMutatingPipeline("echo hi > notes.txt"))
        assertTrue(WorkspaceShell.isMutatingPipeline("ls && rm old.txt"))
    }
}
