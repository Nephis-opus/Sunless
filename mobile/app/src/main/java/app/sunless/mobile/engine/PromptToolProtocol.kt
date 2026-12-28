package app.sunless.mobile.engine

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Prompt-injected tool protocol & <tool_call> parser for custom/web-scraped OpenAI endpoints
 * that drop OpenAI's API `"tools"` field, strip `role: "system"`, or reject `role: "tool"`.
 */
object PromptToolProtocol {
    private val lenientJson = Json { ignoreUnknownKeys = true; isLenient = true }
    private val fullTagRegex = Regex("""<(?:tool_call|sg_tool)>\s*([\s\S]*?)\s*</(?:tool_call|sg_tool)>""", RegexOption.IGNORE_CASE)
    private val openTagRegex = Regex("""<(?:tool_call|sg_tool)>[\s\S]*$""", RegexOption.IGNORE_CASE)
    private val fenceRegex = Regex("""^```(?:json)?\s*|\s*```$""", setOf(RegexOption.IGNORE_CASE))

    data class Extraction(
        val cleanText: String,
        val toolCalls: List<ToolCall>,
    )

    fun renderInstructions(
        tools: List<JsonObject>,
        workspaceLabel: String?,
        hasWorkspace: Boolean,
        workspaceTreeSummary: String,
    ): String {
        if (tools.isEmpty()) return ""
        val toolLines = tools.joinToString("\n") { schema ->
            val name = schema["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val desc = schema["description"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val propsObj = schema["parameters"]?.jsonObject?.get("properties")?.jsonObject
            val required = schema["parameters"]?.jsonObject?.get("required")?.jsonArray
                ?.mapNotNull { it.jsonPrimitive.contentOrNull }
                ?.toSet()
                .orEmpty()
            val paramsStr = propsObj?.entries?.joinToString(", ") { (k, v) ->
                val type = v.jsonObject["type"]?.jsonPrimitive?.contentOrNull ?: "string"
                val reqMark = if (k in required) "*" else "?"
                "$k:$type$reqMark"
            }.orEmpty()
            "- $name($paramsStr): $desc"
        }

        return buildString {
            appendLine("## Environment & Tool Execution")
            if (hasWorkspace) {
                appendLine("You ARE inside a live project workspace (${workspaceLabel ?: "SAF folder"}).")
                appendLine("You CAN inspect directories, search, read, create, edit, rename, delete files, and run workspace shell commands via tools.")
                appendLine("NEVER say you cannot see files, lack workspace access, or have no terminal when tools are listed below — call a tool first.")
                if (workspaceTreeSummary.isNotBlank()) {
                    appendLine()
                    appendLine("Current workspace files:")
                    appendLine(workspaceTreeSummary.trimEnd())
                }
            } else {
                appendLine("No local folder is attached yet, so file/command tools are unavailable; web_fetch, remember, and crew handoffs remain available.")
            }
            appendLine()
            appendLine("Available tools (* = required):")
            appendLine(toolLines)
            appendLine()
            appendLine("To invoke a tool, output one or more blocks in this exact format:")
            appendLine("<tool_call>")
            val example = if (hasWorkspace) {
                """{"name":"run_command","arguments":{"command":"ls -la"}}"""
            } else {
                """{"name":"web_fetch","arguments":{"url":"https://example.com"}}"""
            }
            appendLine(example)
            appendLine("</tool_call>")
            append("Wait for tool results before guessing file contents or outputs.")
        }
    }

    /**
     * Compact primer folded into the first user message when `promptTools` is enabled so even
     * web-scraped proxies that silently drop `role: "system"` still know about the workspace and tools.
     */
    fun compactUserPrimer(
        tools: List<JsonObject>,
        workspaceLabel: String?,
        hasWorkspace: Boolean,
        workspaceTreeSummary: String,
        tagName: String = "tool_call",
    ): String {
        if (tools.isEmpty()) return ""
        val names = tools.mapNotNull { it["name"]?.jsonPrimitive?.contentOrNull }.joinToString(", ")
        return buildString {
            append("[Sunless Environment")
            if (hasWorkspace) {
                append(" · Workspace attached: ${workspaceLabel ?: "Project folder"}")
            }
            appendLine("]")
            appendLine("Active tools: $names")
            if (hasWorkspace && workspaceTreeSummary.isNotBlank()) {
                appendLine("Workspace tree:")
                appendLine(workspaceTreeSummary.trimEnd())
            }
            append(
                "To inspect/edit files or run workspace commands, reply with " +
                    "<$tagName>{\"name\":\"...\",\"arguments\":{...}}</$tagName>. " +
                    "Do not claim you lack file/workspace access.",
            )
        }
    }

    fun extractToolCalls(rawText: String, allowedNames: Set<String>? = null): Extraction {
        val calls = mutableListOf<ToolCall>()
        val cleaned = fullTagRegex.replace(rawText) { match ->
            val payload = match.groupValues[1]
                .trim()
                .replace(fenceRegex, "")
                .trim()
            val parsed = parseToolPayload(payload, calls.size, allowedNames)
            if (parsed.isNotEmpty()) {
                calls.addAll(parsed)
                ""
            } else {
                match.value
            }
        }
        val normalizedText = cleaned
            .replace(Regex("""\n{3,}"""), "\n\n")
            .trim()
        return Extraction(cleanText = normalizedText, toolCalls = calls)
    }

    /**
     * Strips complete and trailing unclosed `<tool_call>` blocks during live streaming so
     * partial tool JSON isn't flashed verbatim in the chat bubble.
     */
    fun stripToolTagsForDisplay(rawText: String): String {
        val withoutClosed = fullTagRegex.replace(rawText, "")
        return openTagRegex.replace(withoutClosed, "")
            .replace(Regex("""\n{3,}"""), "\n\n")
            .trimEnd()
    }

    private fun parseToolPayload(
        payload: String,
        startIndex: Int,
        allowedNames: Set<String>?,
    ): List<ToolCall> {
        val element = runCatching { lenientJson.parseToJsonElement(payload) }.getOrNull() ?: return emptyList()
        val objects = when (element) {
            is JsonObject -> listOf(element)
            is kotlinx.serialization.json.JsonArray -> element.mapNotNull { it as? JsonObject }
            else -> emptyList()
        }
        return objects.mapIndexedNotNull { offset, obj ->
            val name = (obj["name"] ?: obj["tool"])?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            if (name.isEmpty()) return@mapIndexedNotNull null
            if (allowedNames != null && name !in allowedNames) return@mapIndexedNotNull null
            val args = (obj["arguments"] as? JsonObject)
                ?: (obj["args"] as? JsonObject)
                ?: (obj["parameters"] as? JsonObject)
                ?: buildJsonObject {}
            ToolCall(
                id = "ptc_${startIndex + offset}_$name",
                name = name,
                args = args,
            )
        }
    }
}
