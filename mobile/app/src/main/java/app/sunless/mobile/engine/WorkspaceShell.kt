package app.sunless.mobile.engine

import android.content.Context
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.Act
import java.util.Locale

/**
 * Sandboxed shell-command interpreter operating directly over the attached Android SAF workspace.
 * Enables models trained on terminal commands (`ls`, `cat`, `find`, `grep`, `rg`, `head`, `tail`,
 * `wc`, `tree`, `pwd`, `cd`, `mkdir`, `touch`, `mv`, `rm`, `echo >`) to inspect and edit files
 * smoothly inside Android's SAF permission boundary.
 */
object WorkspaceShell {
    private val mutatingCommands = setOf("mkdir", "touch", "mv", "rm")

    fun splitCommandChain(raw: String): List<Pair<String, String>> {
        val result = mutableListOf<Pair<String, String>>()
        val cur = StringBuilder()
        var quote: Char? = null
        var escape = false
        var nextOp = "&&"
        var i = 0
        while (i < raw.length) {
            val ch = raw[i]
            if (escape) {
                cur.append(ch)
                escape = false
                i++
                continue
            }
            if (ch == '\\' && quote != '\'') {
                cur.append(ch)
                escape = true
                i++
                continue
            }
            if (quote != null) {
                if (ch == quote) quote = null
                cur.append(ch)
                i++
                continue
            }
            if (ch == '"' || ch == '\'') {
                quote = ch
                cur.append(ch)
                i++
                continue
            }
            if (ch == '&' && i + 1 < raw.length && raw[i + 1] == '&') {
                val cmd = cur.toString().trim()
                if (cmd.isNotEmpty()) result += nextOp to cmd
                cur.clear()
                nextOp = "&&"
                i += 2
                continue
            }
            if (ch == ';') {
                val cmd = cur.toString().trim()
                if (cmd.isNotEmpty()) result += nextOp to cmd
                cur.clear()
                nextOp = ";"
                i++
                continue
            }
            cur.append(ch)
            i++
        }
        val tail = cur.toString().trim()
        if (tail.isNotEmpty()) result += nextOp to tail
        return result
    }

    fun splitPipeline(command: String): List<String> {
        val parts = mutableListOf<String>()
        val cur = StringBuilder()
        var quote: Char? = null
        var escape = false
        for (ch in command) {
            if (escape) {
                cur.append(ch)
                escape = false
                continue
            }
            if (ch == '\\' && quote != '\'') {
                cur.append(ch)
                escape = true
                continue
            }
            if (quote != null) {
                if (ch == quote) quote = null
                cur.append(ch)
                continue
            }
            if (ch == '"' || ch == '\'') {
                quote = ch
                cur.append(ch)
                continue
            }
            if (ch == '|') {
                val part = cur.toString().trim()
                if (part.isNotEmpty()) parts += part
                cur.clear()
                continue
            }
            cur.append(ch)
        }
        val tail = cur.toString().trim()
        if (tail.isNotEmpty()) parts += tail
        return parts
    }

    fun tokenizeArgs(segment: String): List<String> {
        val tokens = mutableListOf<String>()
        val cur = StringBuilder()
        var hasToken = false
        var quote: Char? = null
        var escape = false
        for (ch in segment) {
            if (escape) {
                val mapped = when (ch) {
                    'n' -> if (quote == '"') '\n' else ch
                    't' -> if (quote == '"') '\t' else ch
                    else -> ch
                }
                cur.append(mapped)
                escape = false
                hasToken = true
                continue
            }
            if (ch == '\\' && quote != '\'') {
                escape = true
                hasToken = true
                continue
            }
            if (quote != null) {
                if (ch == quote) {
                    quote = null
                } else {
                    cur.append(ch)
                }
                hasToken = true
                continue
            }
            if (ch == '"' || ch == '\'') {
                quote = ch
                hasToken = true
                continue
            }
            if (ch.isWhitespace()) {
                if (hasToken) {
                    tokens += cur.toString()
                    cur.clear()
                    hasToken = false
                }
                continue
            }
            cur.append(ch)
            hasToken = true
        }
        if (hasToken) tokens += cur.toString()
        return tokens
    }

    fun resolveRelativePath(cwd: String, rawArg: String): String {
        val arg = rawArg.trim()
        val combined = when {
            arg.isEmpty() || arg == "." -> cwd
            arg.startsWith("/") -> arg.trim('/')
            cwd.isEmpty() -> arg
            else -> "$cwd/$arg"
        }
        val stack = ArrayDeque<String>()
        for (seg in combined.split('/', '\\')) {
            when (seg.trim()) {
                "", "." -> Unit
                ".." -> if (stack.isNotEmpty()) stack.removeLast()
                else -> stack.addLast(seg.trim())
            }
        }
        return stack.joinToString("/")
    }

    fun globToRegex(glob: String): Regex {
        val sb = StringBuilder("^")
        for (ch in glob) {
            when (ch) {
                '*' -> sb.append(".*")
                '?' -> sb.append(".")
                '.', '(', ')', '+', '|', '^', '$', '@', '%', '[', ']', '{', '}', '\\' -> sb.append('\\').append(ch)
                else -> sb.append(ch)
            }
        }
        sb.append('$')
        return Regex(sb.toString(), RegexOption.IGNORE_CASE)
    }

    fun isMutatingPipeline(rawCommand: String): Boolean =
        splitCommandChain(rawCommand).any { (_, seg) ->
            splitPipeline(seg).any { stage ->
                val tokens = tokenizeArgs(stage)
                val cmd = tokens.firstOrNull()?.lowercase(Locale.ROOT).orEmpty()
                cmd in mutatingCommands ||
                    tokens.any { it == ">" || it == ">>" || it.startsWith(">") }
            }
        }

    suspend fun run(
        context: Context,
        workspaceUri: String?,
        rawCommand: String,
        access: Access,
        onRequestApproval: suspend (toolName: String, detail: String, kind: String) -> Boolean,
    ): ToolOutcome {
        val cmdTrimmed = rawCommand.trim()
        if (cmdTrimmed.isEmpty()) {
            return ToolOutcome("Empty command.", Act.Tool("run_command", "(empty)", ok = false))
        }
        if (workspaceUri.isNullOrBlank()) {
            return ToolOutcome("No SAF workspace folder attached.", Act.Tool("run_command", cmdTrimmed.take(60), ok = false))
        }

        val mutating = isMutatingPipeline(cmdTrimmed)
        if (mutating) {
            if (access == Access.PLAN) {
                return ToolOutcome("Denied: room is in Plan (read-only) mode.", Act.Tool("run_command", cmdTrimmed.take(60), ok = false))
            }
            if (access == Access.ASK) {
                val ok = onRequestApproval("run_command", cmdTrimmed.take(120), "write")
                if (!ok) {
                    return ToolOutcome("User declined command: $cmdTrimmed", Act.Tool("run_command", cmdTrimmed.take(60), ok = false))
                }
            }
        }

        val chain = splitCommandChain(cmdTrimmed)
        var cwd = ""
        val outputs = mutableListOf<String>()
        var lastOk = true

        for ((op, cmd) in chain) {
            if (op == "&&" && !lastOk) break
            val (ok, out, nextCwd) = executeSinglePipeline(context, workspaceUri, cwd, cmd, access)
            cwd = nextCwd
            lastOk = ok
            if (out.isNotBlank()) outputs += out
        }

        val combined = outputs.joinToString("\n").trim().take(24_000)
        return ToolOutcome(
            content = combined.ifEmpty { if (lastOk) "(done)" else "(failed)" },
            act = Act.Tool("run_command", cmdTrimmed.take(60), ok = lastOk),
        )
    }

    private suspend fun executeSinglePipeline(
        context: Context,
        treeUri: String,
        initialCwd: String,
        pipelineStr: String,
        access: Access,
    ): Triple<Boolean, String, String> {
        val stages = splitPipeline(pipelineStr)
        if (stages.isEmpty()) return Triple(true, "", initialCwd)

        var cwd = initialCwd
        var pipeText: String? = null
        var ok = true

        for ((idx, stage) in stages.withIndex()) {
            val res = executeStage(context, treeUri, cwd, stage, if (idx == 0) null else pipeText, access)
            ok = res.first
            pipeText = res.second
            cwd = res.third
            if (!ok) break
        }
        return Triple(ok, pipeText.orEmpty(), cwd)
    }

    private suspend fun executeStage(
        context: Context,
        treeUri: String,
        cwd: String,
        stage: String,
        stdin: String?,
        access: Access,
    ): Triple<Boolean, String, String> {
        val tokens = tokenizeArgs(stage)
        if (tokens.isEmpty()) return Triple(true, "", cwd)

        // Detect simple `> file` or `>> file` output redirection
        var redirectMode: String? = null
        var redirectTarget: String? = null
        val cleaned = mutableListOf<String>()
        var i = 0
        while (i < tokens.size) {
            val t = tokens[i]
            when {
                (t == ">" || t == ">>") && i + 1 < tokens.size -> {
                    redirectMode = t
                    redirectTarget = tokens[i + 1]
                    i += 2
                }
                else -> {
                    cleaned += t
                    i++
                }
            }
        }
        val cmd = cleaned.firstOrNull()?.lowercase(Locale.ROOT).orEmpty()
        val args = if (cleaned.size > 1) cleaned.drop(1) else emptyList()

        val result: Triple<Boolean, String, String> = when (cmd) {
            "pwd" -> Triple(true, if (cwd.isEmpty()) "/" else "/$cwd", cwd)
            "cd" -> {
                val target = resolveRelativePath(cwd, args.firstOrNull().orEmpty())
                if (target.isEmpty()) {
                    Triple(true, "", "")
                } else {
                    val listed = WorkspaceExplorer.listDirectory(context, treeUri, target)
                    if (listed.isSuccess) Triple(true, "", target)
                    else Triple(false, "cd: no such directory: $target", cwd)
                }
            }
            "ls" -> {
                val flags = args.filter { it.startsWith("-") }.joinToString("")
                val recursive = 'R' in flags || 'r' in flags
                val longFmt = 'l' in flags
                val pathArg = args.firstOrNull { !it.startsWith("-") }.orEmpty()
                val target = resolveRelativePath(cwd, pathArg)
                val listed = if (recursive) {
                    WorkspaceExplorer.collectEntries(context, treeUri, target, maxDepth = 4, maxEntries = 150)
                } else {
                    WorkspaceExplorer.listDirectory(context, treeUri, target)
                }
                listed.fold(
                    onSuccess = { entries ->
                        val text = if (entries.isEmpty()) {
                            "(empty)"
                        } else {
                            entries.joinToString("\n") { e ->
                                val relShown = if (target.isEmpty()) e.relativePath else e.relativePath.removePrefix("$target/")
                                val suffix = if (e.isDirectory) "/" else ""
                                if (longFmt) {
                                    val sizeCol = if (e.isDirectory) "<DIR>" else WorkspaceExplorer.formatByteSize(e.sizeBytes)
                                    "${sizeCol.padEnd(10)} $relShown$suffix"
                                } else {
                                    "$relShown$suffix"
                                }
                            }
                        }
                        Triple(true, text, cwd)
                    },
                    onFailure = { Triple(false, "ls: ${it.message}", cwd) },
                )
            }
            "tree" -> {
                val pathArg = args.firstOrNull { !it.startsWith("-") }.orEmpty()
                val target = resolveRelativePath(cwd, pathArg)
                val entries = WorkspaceExplorer.collectEntries(context, treeUri, target, maxDepth = 4, maxEntries = 120)
                entries.fold(
                    onSuccess = { list ->
                        val lines = list.map { e ->
                            val rel = if (target.isEmpty()) e.relativePath else e.relativePath.removePrefix("$target/")
                            val depth = rel.count { it == '/' }
                            val pad = "  ".repeat(depth)
                            "$pad${e.name}${if (e.isDirectory) "/" else ""}"
                        }
                        Triple(true, lines.joinToString("\n").ifEmpty { "(empty)" }, cwd)
                    },
                    onFailure = { Triple(false, "tree: ${it.message}", cwd) },
                )
            }
            "find" -> {
                val pathArg = args.firstOrNull { !it.startsWith("-") }.orEmpty()
                val nameIdx = args.indexOfFirst { it == "-name" || it == "-iname" }
                val pattern = if (nameIdx >= 0 && nameIdx + 1 < args.size) args[nameIdx + 1] else null
                val regex = pattern?.let { globToRegex(it) }
                val target = resolveRelativePath(cwd, pathArg)
                val entries = WorkspaceExplorer.collectEntries(context, treeUri, target, maxDepth = 5, maxEntries = 250)
                entries.fold(
                    onSuccess = { list ->
                        val matched = list.filter { regex == null || regex.containsMatchIn(it.name) }
                            .joinToString("\n") { it.relativePath }
                        Triple(true, matched.ifEmpty { "(no matches)" }, cwd)
                    },
                    onFailure = { Triple(false, "find: ${it.message}", cwd) },
                )
            }
            "cat" -> {
                if (stdin != null && args.isEmpty()) {
                    Triple(true, stdin, cwd)
                } else if (args.isEmpty()) {
                    Triple(false, "cat: missing file operand", cwd)
                } else {
                    val parts = mutableListOf<String>()
                    var allOk = true
                    for (raw in args.filter { !it.startsWith("-") }) {
                        val rel = resolveRelativePath(cwd, raw)
                        val content = WorkspaceExplorer.readFileContent(
                            context,
                            treeUri,
                            WorkspaceEntry(name = rel.substringAfterLast('/'), relativePath = rel, isDirectory = false),
                        )
                        when {
                            content.error != null -> {
                                parts += "cat: $rel: ${content.error}"
                                allOk = false
                            }
                            content.isBinary -> {
                                parts += "cat: $rel: binary file (${content.sizeBytes} bytes)"
                                allOk = false
                            }
                            else -> parts += content.text.orEmpty()
                        }
                    }
                    Triple(allOk, parts.joinToString("\n"), cwd)
                }
            }
            "head", "tail" -> {
                var n = 20
                val positional = mutableListOf<String>()
                var idx = 0
                while (idx < args.size) {
                    val a = args[idx]
                    when {
                        a == "-n" && idx + 1 < args.size -> {
                            n = args[idx + 1].toIntOrNull()?.coerceAtLeast(1) ?: n
                            idx += 2
                        }
                        a.startsWith("-n") && a.length > 2 -> {
                            n = a.drop(2).toIntOrNull()?.coerceAtLeast(1) ?: n
                            idx++
                        }
                        a.startsWith("-") && a.drop(1).all { it.isDigit() } -> {
                            n = a.drop(1).toIntOrNull()?.coerceAtLeast(1) ?: n
                            idx++
                        }
                        else -> {
                            positional += a
                            idx++
                        }
                    }
                }
                val textResult = if (stdin != null && positional.isEmpty()) {
                    Result.success(stdin)
                } else if (positional.isEmpty()) {
                    Result.failure(IllegalArgumentException("$cmd: missing file operand"))
                } else {
                    val rel = resolveRelativePath(cwd, positional.first())
                    val fc = WorkspaceExplorer.readFileContent(
                        context,
                        treeUri,
                        WorkspaceEntry(name = rel.substringAfterLast('/'), relativePath = rel, isDirectory = false),
                    )
                    if (fc.error != null) Result.failure(IllegalStateException(fc.error))
                    else if (fc.isBinary) Result.failure(IllegalStateException("binary file"))
                    else Result.success(fc.text.orEmpty())
                }
                textResult.fold(
                    onSuccess = { body ->
                        val lines = body.lines()
                        val slice = if (cmd == "head") lines.take(n) else lines.takeLast(n)
                        Triple(true, slice.joinToString("\n"), cwd)
                    },
                    onFailure = { Triple(false, "$cmd: ${it.message}", cwd) },
                )
            }
            "wc" -> {
                val flags = args.filter { it.startsWith("-") }.joinToString("")
                val positional = args.filter { !it.startsWith("-") }
                val text = if (stdin != null && positional.isEmpty()) {
                    stdin
                } else {
                    val rel = resolveRelativePath(cwd, positional.firstOrNull().orEmpty())
                    val fc = WorkspaceExplorer.readFileContent(
                        context,
                        treeUri,
                        WorkspaceEntry(name = rel.substringAfterLast('/'), relativePath = rel, isDirectory = false),
                    )
                    if (fc.text == null) return Triple(false, "wc: ${fc.error ?: "unreadable"}", cwd)
                    fc.text
                }
                val lines = if (text.isEmpty()) 0 else text.count { it == '\n' } + if (text.endsWith('\n')) 0 else 1
                val words = text.trim().split(Regex("\\s+")).count { it.isNotEmpty() }
                val bytes = text.toByteArray().size
                val out = when {
                    'l' in flags -> "$lines"
                    'w' in flags -> "$words"
                    'c' in flags -> "$bytes"
                    else -> "$lines lines, $words words, $bytes bytes"
                }
                Triple(true, out, cwd)
            }
            "grep", "rg" -> {
                val flags = args.filter { it.startsWith("-") }.joinToString("")
                val ignoreCase = 'i' in flags
                val filesOnly = 'l' in flags
                val positional = args.filter { !it.startsWith("-") }
                val pattern = positional.firstOrNull()
                    ?: return Triple(false, "$cmd: missing pattern", cwd)

                if (stdin != null && positional.size == 1) {
                    val matches = stdin.lines().mapIndexedNotNull { lineNo, line ->
                        if (line.contains(pattern, ignoreCase = ignoreCase)) "${lineNo + 1}:$line" else null
                    }
                    Triple(true, matches.joinToString("\n").ifEmpty { "(no matches)" }, cwd)
                } else {
                    val targetArg = positional.getOrNull(1).orEmpty()
                    val target = resolveRelativePath(cwd, targetArg)
                    val entries = WorkspaceExplorer.collectEntries(context, treeUri, target, maxDepth = 4, maxEntries = 120)
                        .getOrNull()
                    val candidateFiles = if (entries != null) {
                        entries.filter { !it.isDirectory }
                    } else {
                        listOf(WorkspaceEntry(name = target.substringAfterLast('/'), relativePath = target, isDirectory = false))
                    }
                    val out = searchEntriesText(context, treeUri, candidateFiles, pattern, ignoreCase, filesOnly)
                    Triple(true, out.ifEmpty { "(no matches)" }, cwd)
                }
            }
            "echo" -> Triple(true, args.joinToString(" "), cwd)
            "mkdir" -> {
                val positional = args.filter { !it.startsWith("-") }
                if (positional.isEmpty()) Triple(false, "mkdir: missing directory name", cwd)
                else {
                    val rel = resolveRelativePath(cwd, positional.first())
                    val parent = WorkspaceExplorer.parentRelativePath(rel)
                    val name = rel.substringAfterLast('/')
                    val created = WorkspaceExplorer.createFolder(context, treeUri, parent, name)
                    created.fold(
                        onSuccess = { Triple(true, "Created directory $rel", cwd) },
                        onFailure = { Triple(false, "mkdir: ${it.message}", cwd) },
                    )
                }
            }
            "touch" -> {
                val positional = args.filter { !it.startsWith("-") }
                if (positional.isEmpty()) Triple(false, "touch: missing file path", cwd)
                else {
                    val rel = resolveRelativePath(cwd, positional.first())
                    val parent = WorkspaceExplorer.parentRelativePath(rel)
                    val name = rel.substringAfterLast('/')
                    val created = WorkspaceExplorer.createFile(context, treeUri, parent, name)
                    created.fold(
                        onSuccess = { Triple(true, "Created $rel", cwd) },
                        onFailure = { Triple(false, "touch: ${it.message}", cwd) },
                    )
                }
            }
            "mv" -> {
                val positional = args.filter { !it.startsWith("-") }
                if (positional.size < 2) {
                    Triple(false, "mv: usage: mv <src> <new_name>", cwd)
                } else {
                    val src = resolveRelativePath(cwd, positional[0])
                    val dst = resolveRelativePath(cwd, positional[1])
                    if (WorkspaceExplorer.parentRelativePath(src) != WorkspaceExplorer.parentRelativePath(dst)) {
                        Triple(false, "mv: cross-directory move not supported over SAF; rename within the same folder", cwd)
                    } else {
                        val renamed = WorkspaceExplorer.renameEntry(context, treeUri, src, dst.substringAfterLast('/'))
                        renamed.fold(
                            onSuccess = { Triple(true, "Renamed $src -> ${it.relativePath}", cwd) },
                            onFailure = { Triple(false, "mv: ${it.message}", cwd) },
                        )
                    }
                }
            }
            "rm" -> {
                val positional = args.filter { !it.startsWith("-") }
                if (positional.isEmpty()) {
                    Triple(false, "rm: missing path", cwd)
                } else {
                    val rel = resolveRelativePath(cwd, positional.first())
                    if (rel.isEmpty()) {
                        Triple(false, "rm: refusing to delete workspace root", cwd)
                    } else {
                        WorkspaceExplorer.deleteEntry(context, treeUri, rel).fold(
                            onSuccess = { Triple(true, "Deleted $rel", cwd) },
                            onFailure = { Triple(false, "rm: ${it.message}", cwd) },
                        )
                    }
                }
            }
            else -> Triple(
                false,
                "Unknown command '$cmd'. Sandbox workspace commands available: pwd, cd, ls, tree, find, cat, head, tail, wc, grep, rg, echo, mkdir, touch, mv, rm.",
                cwd,
            )
        }

        if (redirectMode != null && redirectTarget != null && result.first) {
            if (access == Access.PLAN) {
                return Triple(false, "Denied: room is in Plan (read-only) mode.", cwd)
            }
            val rel = resolveRelativePath(cwd, redirectTarget)
            val parent = WorkspaceExplorer.parentRelativePath(rel)
            val name = rel.substringAfterLast('/')
            val existing = WorkspaceExplorer.readFileContent(
                context,
                treeUri,
                WorkspaceEntry(name = name, relativePath = rel, isDirectory = false),
            )
            val finalContent = if (redirectMode == ">>" && existing.text != null) {
                existing.text + (if (existing.text.endsWith("\n") || existing.text.isEmpty()) "" else "\n") + result.second
            } else {
                result.second
            }
            if (existing.error != null) {
                WorkspaceExplorer.createFile(context, treeUri, parent, name).getOrElse {
                    return Triple(false, "redirect create failed: ${it.message}", cwd)
                }
            }
            val wrote = WorkspaceExplorer.writeFileText(context, treeUri, rel, finalContent)
            return wrote.fold(
                onSuccess = { bytes -> Triple(true, "Wrote $rel ($bytes bytes)", cwd) },
                onFailure = { Triple(false, "redirect write failed: ${it.message}", cwd) },
            )
        }
        return result
    }

    suspend fun searchEntriesText(
        context: Context,
        treeUri: String,
        files: List<WorkspaceEntry>,
        query: String,
        ignoreCase: Boolean = true,
        filesOnly: Boolean = false,
        maxMatches: Int = 80,
    ): String {
        val matches = mutableListOf<String>()
        for (file in files) {
            if (matches.size >= maxMatches) break
            val fc = WorkspaceExplorer.readFileContent(context, treeUri, file)
            val text = fc.text ?: continue
            var fileHit = false
            text.lines().forEachIndexed { lineIdx, line ->
                if (matches.size < maxMatches && line.contains(query, ignoreCase = ignoreCase)) {
                    if (filesOnly) {
                        if (!fileHit) {
                            matches += file.relativePath
                            fileHit = true
                        }
                    } else {
                        matches += "${file.relativePath}:${lineIdx + 1}: ${line.trimEnd().take(200)}"
                    }
                }
            }
        }
        return matches.joinToString("\n")
    }
}
