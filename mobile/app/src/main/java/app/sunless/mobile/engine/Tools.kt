package app.sunless.mobile.engine

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.Act
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.Store
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.Request
import java.nio.charset.StandardCharsets

data class ToolOutcome(
    val content: String,
    val act: Act? = null,
    val previewHtml: String? = null,
    val images: List<GeneratedImage> = emptyList(),
)

/**
 * Android-native tool executor enforcing HySails Access modes:
 * - PLAN: strictly read-only (refuses write/edit/web_fetch or asks)
 * - ASK: reads allowed, writes & external fetches go through user approval callback
 * - WORKSPACE: reads & writes inside SAF DocumentFile folder allowed automatically
 * - FULL: all workspace & web tools run automatically
 */
object AndroidTools {

    fun schemasJson(
        hasWorkspace: Boolean,
        hasCrew: Boolean,
        canMakeImage: Boolean = false,
        fullPhoneAccess: Boolean = false,
    ): List<JsonObject> = buildList {
        if (hasCrew) {
            add(toolSchema(
                name = "ask_crewmate",
                description = "Ask another AI agent in the room a specific question and get their response mid-turn without ending yours. Their reply is posted visibly in the room chat for the user, so never quote, repeat, or relay it.",
                props = mapOf(
                    "who" to ("string" to "Crewmate id or short name (e.g. gemini-api, claude-api, claude, gemini, codex)"),
                    "question" to ("string" to "Clear, self-contained question for the crewmate"),
                ),
                required = listOf("who", "question"),
            ))
        }
        add(toolSchema(
            name = "remember",
            description = "Save a concise reusable finding to shared room memory so every agent in the crew can read it without re-sending the whole chat.",
            props = mapOf(
                "title" to ("string" to "Short heading for the memory block"),
                "text" to ("string" to "Concise factual finding"),
            ),
            required = listOf("title", "text"),
        ))
        add(toolSchema(
            name = "web_fetch",
            description = "Fetch a public HTTPS URL and return readable plain text (HTML tags stripped).",
            props = mapOf(
                "url" to ("string" to "Full https:// URL to read"),
            ),
            required = listOf("url"),
        ))
        if (canMakeImage) {
            add(toolSchema(
                name = "make_image",
                description = "Generate an image with OpenAI GPT-Image-2.6 (gpt-image-2.6-flare / gpt-image-2.6-sunburst) or ChatGPT Codex and show it inline in the chat.",
                props = mapOf(
                    "prompt" to ("string" to "Clear, detailed visual prompt describing what to generate"),
                    "size" to ("string" to "Optional size: 1024x1024, 1536x1024, 1024x1536, or auto"),
                    "quality" to ("string" to "Optional preset: flare/medium (fast, default) or sunburst/high (detailed)"),
                ),
                required = listOf("prompt"),
            ))
        }
        if (hasWorkspace) {
            add(toolSchema(
                name = "run_command",
                description = "Run a workspace shell command inside the attached SAF folder (supports pwd, cd, ls, tree, find, cat, head, tail, wc, grep, rg, echo, mkdir, touch, mv, rm, |, &&, >).",
                props = mapOf(
                    "command" to ("string" to "Shell command to run inside the workspace root, e.g. 'ls -la' or 'grep -n Main src'"),
                ),
                required = listOf("command"),
            ))
            add(toolSchema(
                name = "list_files",
                description = "List files and folders inside the phone's SAF project workspace.",
                props = mapOf(
                    "subdir" to ("string" to "Optional relative subfolder path, empty for root"),
                    "recursive" to ("boolean" to "Set true to list nested subfolders recursively"),
                ),
                required = emptyList(),
            ))
            add(toolSchema(
                name = "search_files",
                description = "Search filenames and UTF-8 file contents inside the attached SAF workspace.",
                props = mapOf(
                    "query" to ("string" to "Case-insensitive text or filename fragment to search for"),
                    "subdir" to ("string" to "Optional relative subfolder to scope the search"),
                ),
                required = listOf("query"),
            ))
            add(toolSchema(
                name = "read_file",
                description = "Read UTF-8 text from a file inside the attached SAF workspace.",
                props = mapOf(
                    "path" to ("string" to "Relative path such as index.html or notes/spec.md"),
                    "start_line" to ("integer" to "Optional 1-based start line"),
                    "end_line" to ("integer" to "Optional 1-based end line"),
                ),
                required = listOf("path"),
            ))
            add(toolSchema(
                name = "write_file",
                description = "Create or overwrite a UTF-8 file inside the attached SAF workspace (also supports live HTML preview for .html files).",
                props = mapOf(
                    "path" to ("string" to "Relative path such as app.html or docs/summary.md"),
                    "content" to ("string" to "Complete file contents"),
                ),
                required = listOf("path", "content"),
            ))
            add(toolSchema(
                name = "rename_file",
                description = "Rename a file or folder inside the attached SAF workspace.",
                props = mapOf(
                    "path" to ("string" to "Current relative path"),
                    "new_name" to ("string" to "New filename or folder name (same directory)"),
                ),
                required = listOf("path", "new_name"),
            ))
            add(toolSchema(
                name = "delete_file",
                description = "Delete a file or folder inside the attached SAF workspace or phone storage.",
                props = mapOf(
                    "path" to ("string" to "Relative path or phone path to remove"),
                ),
                required = listOf("path"),
            ))
        }
        if (fullPhoneAccess) {
            add(toolSchema(
                name = "list_apps",
                description = "List installed apps on the user's phone with package name, total size (app + data + cache), and last-used date to find heavy or unused apps.",
                props = mapOf(
                    "include_system" to ("boolean" to "Set true to include system apps (default false, user apps only)"),
                    "sort_by" to ("string" to "Sort order: 'size' (largest first, default), 'unused' (oldest used first), or 'name'"),
                    "unused_days" to ("integer" to "Optional filter: only apps not opened in at least this many days (e.g. 30 or 60)"),
                    "limit" to ("integer" to "Max apps to return (default 80)"),
                ),
                required = emptyList(),
            ))
            add(toolSchema(
                name = "uninstall_app",
                description = "Open Android's native 1-tap uninstall confirmation dialog for a specific app package name.",
                props = mapOf(
                    "package_name" to ("string" to "Exact Android package name, e.g. com.example.app"),
                ),
                required = listOf("package_name"),
            ))
        }
    }

    suspend fun workspaceSnapshot(
        context: Context,
        workspaceUri: String?,
        access: Access = Access.WORKSPACE,
    ): String = if (!workspaceUri.isNullOrBlank()) {
        WorkspaceExplorer.snapshotTree(context, workspaceUri)
    } else if (access == Access.FULL && DeviceStorage.hasAllFilesAccess(context)) {
        DeviceStorage.snapshotRoot()
    } else {
        ""
    }

    private fun toolSchema(
        name: String,
        description: String,
        props: Map<String, Pair<String, String>>,
        required: List<String>,
    ): JsonObject = buildJsonObject {
        put("name", name)
        put("description", description)
        putJsonObject("parameters") {
            put("type", "object")
            putJsonObject("properties") {
                for ((k, v) in props) {
                    putJsonObject(k) {
                        put("type", v.first)
                        put("description", v.second)
                    }
                }
            }
            putJsonArray("required") {
                required.forEach { add(JsonPrimitive(it)) }
            }
        }
    }

    suspend fun runTool(
        context: Context,
        name: String,
        args: JsonObject,
        access: Access,
        workspaceUri: String?,
        onRemember: suspend (title: String, text: String) -> Unit,
        onAskCrewmate: suspend (who: String, ask: String) -> String,
        onRequestApproval: suspend (toolName: String, detail: String, kind: String) -> Boolean,
    ): ToolOutcome = withContext(Dispatchers.IO) {
        fun arg(k: String) = args[k]?.jsonPrimitive?.contentOrNull.orEmpty()

        when (name) {
            "remember" -> {
                val title = arg("title").ifBlank { "Note" }
                val text = arg("text")
                onRemember(title, text)
                ToolOutcome(
                    content = "Saved memory block \"$title\".",
                    act = Act.Tool("remember", title, ok = true),
                )
            }

            "ask_crewmate" -> {
                val who = arg("who")
                val q = arg("question")
                val ans = onAskCrewmate(who, q)
                ToolOutcome(
                    content = "[Shown visibly to the user in chat — do NOT quote, paraphrase, or repeat this reply; only add your own response or next step.]\n\n$ans",
                    act = Act.AgentStep(to = who, task = q.take(80), state = "done"),
                )
            }

            "web_fetch" -> {
                val url = arg("url")
                if (!url.startsWith("http://") && !url.startsWith("https://")) {
                    return@withContext ToolOutcome("Invalid URL: must start with https:// or http://", Act.Tool("web_fetch", url, ok = false))
                }
                if (access == Access.PLAN) {
                    return@withContext ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("web_fetch", url, ok = false))
                }
                if (access == Access.ASK || access == Access.WORKSPACE) {
                    if (!onRequestApproval("web_fetch", url, "network")) {
                        return@withContext ToolOutcome("User declined fetching $url", Act.Tool("web_fetch", url, ok = false))
                    }
                }
                val fetched = fetchUrl(url)
                ToolOutcome(
                    content = fetched.getOrElse { "Fetch error: ${it.message}" },
                    act = Act.Tool("web_fetch", url, ok = fetched.isSuccess),
                )
            }

            "run_command" -> {
                val cmd = arg("command")
                if (access == Access.FULL) {
                    if (DeviceStorage.hasAllFilesAccess(context)) {
                        val nativeRes = DeviceStorage.runNativeShell(cmd, DeviceStorage.primaryRoot())
                        if (nativeRes != null) return@withContext nativeRes
                    } else if (workspaceUri.isNullOrBlank()) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("run_command", cmd.take(60), ok = false),
                        )
                    }
                }
                WorkspaceShell.run(
                    context = context,
                    workspaceUri = workspaceUri,
                    rawCommand = cmd,
                    access = access,
                    onRequestApproval = onRequestApproval,
                )
            }

            "list_files" -> {
                val sub = arg("subdir")
                val recursive = args["recursive"]?.jsonPrimitive?.booleanOrNull == true ||
                    arg("recursive").equals("true", ignoreCase = true)
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || sub.trim().startsWith("/") || sub.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("list_files", sub.ifBlank { "/" }, ok = false),
                        )
                    }
                    val entriesRes = DeviceStorage.listDirectory(sub, recursive = recursive)
                    return@withContext entriesRes.fold(
                        onSuccess = { entries ->
                            val listing = entries.take(140).joinToString("\n") { e ->
                                val tag = if (e.isDirectory) "[DIR]" else WorkspaceExplorer.formatByteSize(e.sizeBytes)
                                val shown = if (recursive) e.relativePath else e.name
                                "$shown  $tag"
                            }
                            ToolOutcome(
                                content = listing.ifEmpty { "(empty folder)" },
                                act = Act.Tool("list_files", sub.ifBlank { "/storage/emulated/0" }, ok = true),
                            )
                        },
                        onFailure = {
                            ToolOutcome(it.message ?: "Directory not found: $sub", Act.Tool("list_files", sub, ok = false))
                        },
                    )
                }
                if (workspaceUri.isNullOrBlank()) {
                    return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("list_files", "none", ok = false))
                }
                val entriesRes = if (recursive) {
                    WorkspaceExplorer.collectEntries(context, workspaceUri, sub, maxDepth = 4, maxEntries = 140)
                } else {
                    WorkspaceExplorer.listDirectory(context, workspaceUri, sub)
                }
                entriesRes.fold(
                    onSuccess = { entries ->
                        val listing = entries.take(140).joinToString("\n") { e ->
                            val tag = if (e.isDirectory) "[DIR]" else WorkspaceExplorer.formatByteSize(e.sizeBytes)
                            val shown = if (recursive) e.relativePath else e.name
                            "$shown  $tag"
                        }
                        ToolOutcome(
                            content = listing.ifEmpty { "(empty folder)" },
                            act = Act.Tool("list_files", sub.ifBlank { "/" }, ok = true),
                        )
                    },
                    onFailure = {
                        ToolOutcome(
                            content = it.message ?: "Directory not found: $sub",
                            act = Act.Tool("list_files", sub, ok = false),
                        )
                    },
                )
            }

            "search_files" -> {
                val query = arg("query").trim()
                if (query.isEmpty()) {
                    return@withContext ToolOutcome("Missing query.", Act.Tool("search_files", "empty", ok = false))
                }
                val sub = arg("subdir")
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || sub.trim().startsWith("/") || sub.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("search_files", query, ok = false),
                        )
                    }
                    val res = DeviceStorage.searchFiles(sub, query)
                    return@withContext res.fold(
                        onSuccess = { ToolOutcome(it, Act.Tool("search_files", query.take(40), ok = true)) },
                        onFailure = { ToolOutcome("Search failed: ${it.message}", Act.Tool("search_files", query, ok = false)) },
                    )
                }
                if (workspaceUri.isNullOrBlank()) {
                    return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("search_files", "none", ok = false))
                }
                val entries = WorkspaceExplorer.collectEntries(context, workspaceUri, sub, maxDepth = 4, maxEntries = 160)
                    .getOrElse {
                        return@withContext ToolOutcome("Search failed: ${it.message}", Act.Tool("search_files", query, ok = false))
                    }
                val nameHits = entries
                    .filter { it.name.contains(query, ignoreCase = true) }
                    .take(25)
                    .map { "[FILE] ${it.relativePath}" }
                val textHits = WorkspaceShell.searchEntriesText(
                    context = context,
                    treeUri = workspaceUri,
                    files = entries.filter { !it.isDirectory },
                    query = query,
                    ignoreCase = true,
                    filesOnly = false,
                    maxMatches = 60,
                )
                val combined = buildString {
                    if (nameHits.isNotEmpty()) appendLine(nameHits.joinToString("\n"))
                    if (textHits.isNotEmpty()) append(textHits)
                }.trim()
                ToolOutcome(
                    content = combined.ifEmpty { "No matches for '$query'." },
                    act = Act.Tool("search_files", query.take(40), ok = true),
                )
            }

            "read_file" -> {
                val path = arg("path")
                val startLine = args["start_line"]?.jsonPrimitive?.intOrNull
                val endLine = args["end_line"]?.jsonPrimitive?.intOrNull
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || path.trim().startsWith("/") || path.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("read_file", path, ok = false),
                        )
                    }
                    val res = DeviceStorage.readFileText(path, startLine, endLine)
                    return@withContext ToolOutcome(
                        content = res.getOrElse { "Read error: ${it.message}" },
                        act = Act.Tool("read_file", path, ok = res.isSuccess),
                    )
                }
                val root = resolveWorkspace(context, workspaceUri)
                    ?: return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("read_file", path, ok = false))
                val doc = findDoc(root, path)
                    ?: return@withContext ToolOutcome("File not found: $path", Act.Tool("read_file", path, ok = false))
                val text = runCatching {
                    context.contentResolver.openInputStream(doc.uri)?.use { stream ->
                        stream.readBytes().toString(StandardCharsets.UTF_8)
                    } ?: ""
                }
                val formatted = text.map { raw ->
                    if (startLine != null || endLine != null) {
                        val lines = raw.lines()
                        val from = ((startLine ?: 1) - 1).coerceIn(0, lines.size)
                        val to = (endLine ?: lines.size).coerceIn(from, lines.size)
                        (from until to).joinToString("\n") { idx -> "${idx + 1}: ${lines[idx]}" }
                    } else {
                        raw
                    }
                }
                ToolOutcome(
                    content = formatted.getOrElse { "Read error: ${it.message}" }.take(24_000),
                    act = Act.Tool("read_file", path, ok = text.isSuccess),
                )
            }

            "write_file" -> {
                val path = arg("path")
                val content = arg("content")
                if (access == Access.PLAN) {
                    return@withContext ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("write_file", path, ok = false))
                }
                if (access == Access.ASK) {
                    if (!onRequestApproval("write_file", "$path (${content.length} chars)", "write")) {
                        return@withContext ToolOutcome("User declined writing $path", Act.Tool("write_file", path, ok = false))
                    }
                }
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || path.trim().startsWith("/") || path.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("write_file", path, ok = false),
                        )
                    }
                    val wrote = DeviceStorage.writeFileText(path, content)
                    val htmlPreview = if (wrote.isSuccess && (path.endsWith(".html", true) || path.endsWith(".htm", true))) content else null
                    return@withContext ToolOutcome(
                        content = wrote.fold(
                            onSuccess = { "Wrote $it (${content.length} bytes)." },
                            onFailure = { "Write failed: ${it.message}" },
                        ),
                        act = if (wrote.isSuccess) Act.Edit(path, "${content.length} chars") else Act.Tool("write_file", path, ok = false),
                        previewHtml = htmlPreview,
                    )
                }
                val root = resolveWorkspace(context, workspaceUri)
                    ?: return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("write_file", path, ok = false))
                val wrote = writeDoc(context, root, path, content)
                val htmlPreview = if (wrote.isSuccess && (path.endsWith(".html", true) || path.endsWith(".htm", true))) content else null
                ToolOutcome(
                    content = if (wrote.isSuccess) "Wrote $path (${content.length} bytes)." else "Write failed: ${wrote.exceptionOrNull()?.message}",
                    act = if (wrote.isSuccess) Act.Edit(path, "${content.length} chars") else Act.Tool("write_file", path, ok = false),
                    previewHtml = htmlPreview,
                )
            }

            "rename_file" -> {
                val path = arg("path")
                val newName = arg("new_name")
                if (access == Access.PLAN) {
                    return@withContext ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("rename_file", path, ok = false))
                }
                if (access == Access.ASK) {
                    if (!onRequestApproval("rename_file", "$path -> $newName", "write")) {
                        return@withContext ToolOutcome("User declined renaming $path", Act.Tool("rename_file", path, ok = false))
                    }
                }
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || path.trim().startsWith("/") || path.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("rename_file", path, ok = false),
                        )
                    }
                    val res = DeviceStorage.renameFile(path, newName)
                    return@withContext res.fold(
                        onSuccess = { dst -> ToolOutcome("Renamed $path -> $dst", Act.Edit(dst, "renamed")) },
                        onFailure = { ToolOutcome("Rename failed: ${it.message}", Act.Tool("rename_file", path, ok = false)) },
                    )
                }
                if (workspaceUri.isNullOrBlank()) {
                    return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("rename_file", path, ok = false))
                }
                val res = WorkspaceExplorer.renameEntry(context, workspaceUri, path, newName)
                res.fold(
                    onSuccess = { entry ->
                        ToolOutcome("Renamed $path -> ${entry.relativePath}", Act.Edit(entry.relativePath, "renamed"))
                    },
                    onFailure = {
                        ToolOutcome("Rename failed: ${it.message}", Act.Tool("rename_file", path, ok = false))
                    },
                )
            }

            "delete_file" -> {
                val path = arg("path")
                if (access == Access.PLAN) {
                    return@withContext ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("delete_file", path, ok = false))
                }
                if (access == Access.ASK) {
                    if (!onRequestApproval("delete_file", path, "write")) {
                        return@withContext ToolOutcome("User declined deleting $path", Act.Tool("delete_file", path, ok = false))
                    }
                }
                if (access == Access.FULL && (workspaceUri.isNullOrBlank() || path.trim().startsWith("/") || path.trim().startsWith("~"))) {
                    if (!DeviceStorage.hasAllFilesAccess(context)) {
                        return@withContext ToolOutcome(
                            "All files access is not enabled yet. Allow 'All files access' for HySails in Android Settings.",
                            Act.Tool("delete_file", path, ok = false),
                        )
                    }
                    val res = DeviceStorage.deleteFile(path)
                    return@withContext res.fold(
                        onSuccess = { deleted -> ToolOutcome("Deleted $deleted", Act.Tool("delete_file", path, ok = true)) },
                        onFailure = { ToolOutcome("Delete failed: ${it.message}", Act.Tool("delete_file", path, ok = false)) },
                    )
                }
                if (workspaceUri.isNullOrBlank()) {
                    return@withContext ToolOutcome("No SAF workspace folder attached.", Act.Tool("delete_file", path, ok = false))
                }
                val res = WorkspaceExplorer.deleteEntry(context, workspaceUri, path)
                res.fold(
                    onSuccess = { ToolOutcome("Deleted $path", Act.Tool("delete_file", path, ok = true)) },
                    onFailure = { ToolOutcome("Delete failed: ${it.message}", Act.Tool("delete_file", path, ok = false)) },
                )
            }

            "make_image" -> {
                val prompt = arg("prompt").trim()
                if (prompt.isBlank()) {
                    return@withContext ToolOutcome("Error: prompt is required", Act.Tool("make_image", "missing prompt", ok = false))
                }
                if (access == Access.PLAN) {
                    return@withContext ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("make_image", prompt.take(60), ok = false))
                }
                if (access == Access.ASK) {
                    if (!onRequestApproval("make_image", prompt.take(120), "network")) {
                        return@withContext ToolOutcome("User declined image generation.", Act.Tool("make_image", prompt.take(60), ok = false))
                    }
                }
                val size = arg("size").ifBlank { "1024x1024" }
                val quality = arg("quality").ifBlank { "medium" }
                val openAiKey = Store.vault.get("openai-api").trim()
                val codexKey = Store.vault.get("codex-oauth").trim()
                val customCodex = Store.settings.value.connectors.firstOrNull { it.kind == ConnectorKind.CODEX_OAUTH }
                val generated = when {
                    openAiKey.isNotBlank() -> SseClient.generateImageOpenAi(
                        apiKey = openAiKey,
                        prompt = prompt,
                        size = size,
                        quality = quality,
                    )
                    codexKey.isNotBlank() -> SseClient.generateImageCodexOAuth(
                        rawKey = codexKey,
                        agentId = "codex-oauth",
                        model = Store.settings.value.models["codex-oauth"].orEmpty(),
                        prompt = prompt,
                    )
                    customCodex != null && Store.vault.get(customCodex.id).isNotBlank() -> SseClient.generateImageCodexOAuth(
                        rawKey = Store.vault.get(customCodex.id),
                        agentId = customCodex.id,
                        model = Store.settings.value.models[customCodex.id] ?: customCodex.model,
                        prompt = prompt,
                    )
                    else -> return@withContext ToolOutcome(
                        "Image generation requires an OpenAI API key or Sign in with ChatGPT (Codex) in Cookies.",
                        Act.Tool("make_image", "no credentials", ok = false),
                    )
                }
                generated.fold(
                    onSuccess = { img ->
                        ToolOutcome(
                            content = "Generated image for \"$prompt\" and displayed it inline in the room.",
                            act = Act.Tool("make_image", prompt.take(80), ok = true),
                            images = listOf(if (img.prompt.isBlank()) img.copy(prompt = prompt) else img),
                        )
                    },
                    onFailure = { err ->
                        ToolOutcome(
                            content = "Image generation failed: ${err.message ?: "unknown error"}",
                            act = Act.Tool("make_image", prompt.take(60), ok = false),
                        )
                    },
                )
            }

            "list_apps", "uninstall_app" -> ToolOutcome(
                "App inspection and uninstall tools are disabled on Sunless Android.",
                Act.Tool(name, "disabled", ok = false),
            )

            else -> ToolOutcome("Unknown tool: $name", Act.Tool(name, "unknown", ok = false))
        }
    }

    private fun fetchUrl(url: String): Result<String> = runCatching {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "SunlessAndroid/0.2")
            .build()
        Net.client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error("HTTP ${res.code}")
            val body = res.body.string()
            val stripped = body
                .replace(Regex("""<script[\s\S]*?</script>""", RegexOption.IGNORE_CASE), " ")
                .replace(Regex("""<style[\s\S]*?</style>""", RegexOption.IGNORE_CASE), " ")
                .replace(Regex("""<[^>]+>"""), " ")
                .replace(Regex("""\s+"""), " ")
                .trim()
            stripped.take(14_000)
        }
    }

    private fun resolveWorkspace(context: Context, uriStr: String?): DocumentFile? {
        if (uriStr.isNullOrBlank()) return null
        return runCatching { DocumentFile.fromTreeUri(context, Uri.parse(uriStr)) }.getOrNull()
    }

    private fun cleanSegments(path: String): List<String> =
        path.split('/', '\\').map { it.trim() }.filter { it.isNotEmpty() && it != "." && it != ".." }

    private fun findDoc(root: DocumentFile, path: String): DocumentFile? {
        val segs = cleanSegments(path)
        if (segs.isEmpty()) return null
        var cur = root
        for (i in 0 until segs.lastIndex) {
            cur = cur.findFile(segs[i])?.takeIf { it.isDirectory } ?: return null
        }
        return cur.findFile(segs.last())
    }

    private fun writeDoc(context: Context, root: DocumentFile, path: String, content: String): Result<Unit> = runCatching {
        val segs = cleanSegments(path)
        if (segs.isEmpty()) error("Invalid file path")
        var cur = root
        for (i in 0 until segs.lastIndex) {
            val existing = cur.findFile(segs[i])
            cur = when {
                existing != null && existing.isDirectory -> existing
                existing == null -> cur.createDirectory(segs[i]) ?: error("Could not create folder ${segs[i]}")
                else -> error("Path conflict at ${segs[i]}")
            }
        }
        val name = segs.last()
        val mime = WorkspaceExplorer.mimeTypeForFileName(name)
        val target = cur.findFile(name) ?: cur.createFile(mime, name) ?: error("Could not create file $name")
        val stream = runCatching {
            context.contentResolver.openOutputStream(target.uri, "wt")
        }.getOrNull() ?: context.contentResolver.openOutputStream(target.uri, "rwt")
            ?: context.contentResolver.openOutputStream(target.uri)
            ?: error("Unable to open output stream")
        stream.use { out ->
            out.write(content.toByteArray(StandardCharsets.UTF_8))
            out.flush()
        }
    }
}
