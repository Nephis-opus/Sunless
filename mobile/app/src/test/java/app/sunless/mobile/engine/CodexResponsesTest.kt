package app.sunless.mobile.engine

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CodexResponsesTest {

    @Test
    fun buildCodexResponsesBody_formatsInputAndFlatTools() {
        val tool = buildJsonObject {
            put("name", "read_file")
            put("description", "Read a file")
            putJsonObject("parameters") {
                put("type", "object")
            }
        }
        val messages = listOf(
            ChatMessage(role = "user", text = "inspect README.md"),
            ChatMessage(
                role = "assistant",
                text = "Checking",
                toolCalls = listOf(
                    ToolCall(
                        id = "call_1",
                        name = "read_file",
                        args = buildJsonObject { put("path", "README.md") },
                    ),
                ),
            ),
            ChatMessage(role = "tool", text = "# HySails", toolCallId = "call_1", toolName = "read_file"),
        )

        val body = SseClient.buildCodexResponsesBody(
            model = "gpt-5.6-luna",
            system = "System rules",
            messages = messages,
            tools = listOf(tool),
        )

        assertEquals("gpt-5.6-luna", body["model"]?.jsonPrimitive?.content)
        assertEquals("System rules", body["instructions"]?.jsonPrimitive?.content)
        assertEquals("false", body["store"]?.jsonPrimitive?.content)
        assertEquals("true", body["stream"]?.jsonPrimitive?.content)

        val input = body["input"]!!.jsonArray
        assertEquals(4, input.size)
        assertEquals("message", input[0].jsonObject["type"]?.jsonPrimitive?.content)
        assertEquals("user", input[0].jsonObject["role"]?.jsonPrimitive?.content)
        assertEquals("assistant", input[1].jsonObject["role"]?.jsonPrimitive?.content)
        assertEquals("function_call", input[2].jsonObject["type"]?.jsonPrimitive?.content)
        assertEquals("call_1", input[2].jsonObject["call_id"]?.jsonPrimitive?.content)
        assertEquals("function_call_output", input[3].jsonObject["type"]?.jsonPrimitive?.content)
        assertEquals("# HySails", input[3].jsonObject["output"]?.jsonPrimitive?.content)

        val toolsArr = body["tools"]!!.jsonArray
        assertEquals(2, toolsArr.size)
        assertEquals("function", toolsArr[0].jsonObject["type"]?.jsonPrimitive?.content)
        assertEquals("read_file", toolsArr[0].jsonObject["name"]?.jsonPrimitive?.content)
        assertEquals("image_generation", toolsArr[1].jsonObject["type"]?.jsonPrimitive?.content)

        val noImageBody = SseClient.buildCodexResponsesBody(
            model = "gpt-5.6-luna",
            system = "System rules",
            messages = messages,
            tools = listOf(tool),
            includeImageGenTool = false,
        )
        assertEquals(1, noImageBody["tools"]!!.jsonArray.size)
    }

    @Test
    fun accumulator_collectsTextToolCallsAndCachedUsage() = runBlocking {
        val acc = SseClient.CodexResponsesAccumulator()
        val deltas = mutableListOf<String>()

        acc.onEvent("response.output_text.delta", """{"type":"response.output_text.delta","delta":"Working "}""") { deltas += it }
        acc.onEvent("response.output_text.delta", """{"type":"response.output_text.delta","delta":"on it"}""") { deltas += it }
        acc.onEvent(
            "response.output_item.added",
            """{"type":"response.output_item.added","output_index":1,"item":{"id":"fc_1","type":"function_call","call_id":"call_99","name":"run_command","arguments":""}}""",
        ) {}
        acc.onEvent(
            "response.function_call_arguments.delta",
            """{"type":"response.function_call_arguments.delta","item_id":"fc_1","output_index":1,"delta":"{\"command\":\"ls"}""",
        ) {}
        acc.onEvent(
            "response.function_call_arguments.delta",
            """{"type":"response.function_call_arguments.delta","item_id":"fc_1","output_index":1,"delta":" -la\"}"}""",
        ) {}
        acc.onEvent(
            "response.completed",
            """{"type":"response.completed","response":{"usage":{"input_tokens":1200,"input_tokens_details":{"cached_tokens":900},"output_tokens":45}}}""",
        ) {}

        assertEquals(listOf("Working ", "on it"), deltas)
        assertEquals("Working on it", acc.text.toString())
        val calls = acc.buildToolCalls()
        assertEquals(1, calls.size)
        assertEquals("call_99", calls[0].id)
        assertEquals("run_command", calls[0].name)
        assertEquals("ls -la", calls[0].args["command"]?.jsonPrimitive?.content)
        assertEquals(300L, acc.inputTok)
        assertEquals(900L, acc.cachedRead)
        assertEquals(45L, acc.outputTok)
    }

    @Test
    fun accumulator_handlesPromptToolFallbackAndFailureEvent() = runBlocking {
        val acc = SseClient.CodexResponsesAccumulator()
        acc.onEvent("response.failed", """{"type":"response.failed","response":{"error":{"message":"Quota exceeded"}}}""") {}
        assertEquals("Quota exceeded", acc.streamError)
        assertTrue(acc.buildToolCalls().isEmpty())

        // Also check valid JSON fallback if .done carries full arguments
        val acc2 = SseClient.CodexResponsesAccumulator()
        acc2.onEvent(
            "response.output_item.done",
            """{"type":"response.output_item.done","output_index":0,"item":{"id":"fc_2","type":"function_call","call_id":"call_2","name":"list_files","arguments":"{\"path\":\"src\"}"}}""",
        ) {}
        val calls = acc2.buildToolCalls()
        assertEquals(1, calls.size)
        assertEquals("src", calls[0].args["path"]?.jsonPrimitive?.content)
        assertEquals("call_2", Json.parseToJsonElement("""{"id":"call_2"}""").jsonObject["id"]?.jsonPrimitive?.content)
    }

    @Test
    fun accumulator_capturesImageGenerationCallAndMakeImageSchema() = runBlocking {
        val acc = SseClient.CodexResponsesAccumulator()
        acc.onEvent(
            "response.output_item.done",
            """{"type":"response.output_item.done","output_index":0,"item":{"id":"ig_1","type":"image_generation_call","revised_prompt":"fluffy orange cat","result":"aVZCT1J3MEtHZ28="}}""",
        ) {}
        assertEquals(1, acc.images.size)
        assertEquals("aVZCT1J3MEtHZ28=", acc.images[0].base64)
        assertEquals("fluffy orange cat", acc.images[0].prompt)

        val schemas = AndroidTools.schemasJson(hasWorkspace = false, hasCrew = false, canMakeImage = true)
        assertTrue(schemas.any { it["name"]?.jsonPrimitive?.content == "make_image" })
    }
}
