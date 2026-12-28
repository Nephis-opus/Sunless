package app.sunless.mobile.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptToolProtocolTest {

    @Test
    fun renderInstructions_includesWorkspaceTreeAndTools() {
        val schemas = AndroidTools.schemasJson(hasWorkspace = true, hasCrew = true)
        val out = PromptToolProtocol.renderInstructions(
            tools = schemas,
            workspaceLabel = "MyRepo",
            hasWorkspace = true,
            workspaceTreeSummary = "src/\n  main.kt (120 B)",
        )
        assertTrue(out.contains("MyRepo"))
        assertTrue(out.contains("run_command"))
        assertTrue(out.contains("read_file"))
        assertTrue(out.contains("src/"))
        assertTrue(out.contains("<tool_call>"))
    }

    @Test
    fun extractToolCalls_parsesSingleAndMultipleWithProseCleanup() {
        val raw = """
            Let me inspect the workspace first.
            <tool_call>
            ```json
            {"name":"run_command","arguments":{"command":"ls -la"}}
            ```
            </tool_call>
            And read index.html too:
            <tool_call>
            {"name":"read_file","arguments":{"path":"index.html"}}
            </tool_call>
        """.trimIndent()

        val extracted = PromptToolProtocol.extractToolCalls(raw, setOf("run_command", "read_file"))
        assertEquals(2, extracted.toolCalls.size)
        assertEquals("run_command", extracted.toolCalls[0].name)
        assertEquals("ls -la", extracted.toolCalls[0].args["command"].toString().trim('"'))
        assertEquals("read_file", extracted.toolCalls[1].name)
        assertFalse(extracted.cleanText.contains("<tool_call>"))
        assertTrue(extracted.cleanText.contains("Let me inspect the workspace first."))
    }

    @Test
    fun extractToolCalls_ignoresDisallowedOrBrokenJson() {
        val raw = """
            <tool_call>{"name":"unknown_tool","arguments":{}}</tool_call>
            <tool_call>{not json</tool_call>
        """.trimIndent()
        val extracted = PromptToolProtocol.extractToolCalls(raw, setOf("read_file"))
        assertTrue(extracted.toolCalls.isEmpty())
    }

    @Test
    fun stripToolTagsForDisplay_hidesPartialTrailingToolTag() {
        val partial = "Checking files...\n<tool_call>\n{\"name\":\"read_file\""
        assertEquals("Checking files...", PromptToolProtocol.stripToolTagsForDisplay(partial))
    }
}
