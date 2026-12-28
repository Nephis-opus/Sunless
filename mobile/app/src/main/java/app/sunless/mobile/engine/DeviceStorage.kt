package app.sunless.mobile.engine

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.ContextCompat
import app.sunless.mobile.data.Act
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Direct device-storage access (`/storage/emulated/0`) and native shell execution
 * used when a room is in Full Access (`Access.FULL`) mode with `MANAGE_EXTERNAL_STORAGE`.
 */
object DeviceStorage {

    fun primaryRoot(): File =
        runCatching { Environment.getExternalStorageDirectory() }.getOrNull()
            ?.takeIf { it.absolutePath.isNotBlank() }
            ?: File("/storage/emulated/0")

    fun hasAllFilesAccess(context: Context): Boolean = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
            ) == PackageManager.PERMISSION_GRANTED
        }
    }.getOrDefault(false)

    fun openAllFilesAccessSettings(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val appSettings = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val started = runCatching { context.startActivity(appSettings) }.isSuccess
            if (!started) {
                runCatching {
                    context.startActivity(
                        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        },
                    )
                }
            }
        }
    }

    fun resolvePath(rawPath: String, root: File = primaryRoot()): File {
        val clean = rawPath.trim()
        if (clean.isEmpty() || clean == "." || clean == "/") {
            return if (clean == "/") File("/") else root
        }
        return when {
            clean == "~" || clean.startsWith("~/") -> {
                val rel = clean.removePrefix("~").trimStart('/')
                if (rel.isEmpty()) root else File(root, rel)
            }
            clean.startsWith("/") -> File(clean)
            else -> File(root, clean.trimStart('/'))
        }
    }

    private fun displayRelPath(file: File, base: File): String {
        val basePath = base.absolutePath.trimEnd('/')
        val full = file.absolutePath
        return when {
            full == basePath -> "."
            full.startsWith("$basePath/") -> full.removePrefix("$basePath/")
            else -> full
        }
    }

    fun isAndroidProtectedPath(file: File): Boolean {
        val path = file.absolutePath
        return path.contains("/Android/data", ignoreCase = true) ||
            path.contains("/Android/obb", ignoreCase = true)
    }

    fun listDirectory(
        rawPath: String,
        recursive: Boolean = false,
        maxDepth: Int = 4,
        maxEntries: Int = 140,
        root: File = primaryRoot(),
    ): Result<List<WorkspaceEntry>> = runCatching {
        val target = resolvePath(rawPath, root)
        if (isAndroidProtectedPath(target)) {
            error("Android OS protects Android/data & obb without root. All other phone storage is fully accessible.")
        }
        if (!target.exists() || !target.isDirectory) {
            error("Directory not found: ${target.absolutePath}")
        }
        if (!recursive) {
            val children = target.listFiles()?.toList().orEmpty().map { f ->
                WorkspaceEntry(
                    name = f.name,
                    relativePath = displayRelPath(f, root),
                    isDirectory = f.isDirectory,
                    sizeBytes = if (f.isDirectory) 0L else f.length(),
                )
            }
            return@runCatching WorkspaceExplorer.sortEntries(children).take(maxEntries)
        }
        val out = mutableListOf<WorkspaceEntry>()
        fun walk(dir: File, depth: Int) {
            if (out.size >= maxEntries || depth > maxDepth) return
            val children = dir.listFiles()?.toList().orEmpty()
                .sortedWith(compareByDescending<File> { it.isDirectory }.thenBy { it.name.lowercase(Locale.ROOT) })
            for (f in children) {
                if (out.size >= maxEntries) break
                if (f.name == "Android" && dir == root) continue
                out += WorkspaceEntry(
                    name = f.name,
                    relativePath = displayRelPath(f, root),
                    isDirectory = f.isDirectory,
                    sizeBytes = if (f.isDirectory) 0L else f.length(),
                )
                if (f.isDirectory && depth < maxDepth) {
                    walk(f, depth + 1)
                }
            }
        }
        walk(target, 0)
        out
    }

    fun searchFiles(
        subdir: String,
        query: String,
        maxDepth: Int = 4,
        maxEntries: Int = 160,
        maxMatches: Int = 60,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val startDir = resolvePath(subdir, root)
        if (isAndroidProtectedPath(startDir)) {
            error("Android OS protects Android/data & obb without root. All other phone storage is fully accessible.")
        }
        if (!startDir.exists() || !startDir.isDirectory) {
            error("Directory not found: ${startDir.absolutePath}")
        }
        val q = query.trim()
        if (q.isEmpty()) error("Missing query.")
        val qLow = q.lowercase(Locale.ROOT)
        val nameHits = mutableListOf<String>()
        val textHits = mutableListOf<String>()
        var visited = 0

        fun walk(dir: File, depth: Int) {
            if (visited >= maxEntries || textHits.size >= maxMatches || depth > maxDepth) return
            val children = dir.listFiles()?.toList().orEmpty()
                .sortedWith(compareByDescending<File> { it.isDirectory }.thenBy { it.name.lowercase(Locale.ROOT) })
            for (f in children) {
                if (visited >= maxEntries || textHits.size >= maxMatches) break
                if (f.name == "Android" && dir == root) continue
                visited++
                val rel = displayRelPath(f, root)
                if (f.name.lowercase(Locale.ROOT).contains(qLow) && nameHits.size < 25) {
                    nameHits += if (f.isDirectory) "[DIR] $rel" else "[FILE] $rel"
                }
                if (f.isFile && f.length() in 1L..WorkspaceExplorer.MAX_TEXT_BYTES) {
                    val bytes = runCatching { f.readBytes() }.getOrNull()
                    if (bytes != null && WorkspaceExplorer.isLikelyText(bytes, f.name)) {
                        val raw = bytes.toString(StandardCharsets.UTF_8)
                        raw.lineSequence().forEachIndexed { idx, line ->
                            if (textHits.size < maxMatches && line.lowercase(Locale.ROOT).contains(qLow)) {
                                textHits += "$rel:${idx + 1}: ${line.trim().take(200)}"
                            }
                        }
                    }
                } else if (f.isDirectory && depth < maxDepth) {
                    walk(f, depth + 1)
                }
            }
        }

        walk(startDir, 0)
        buildString {
            if (nameHits.isNotEmpty()) appendLine(nameHits.joinToString("\n"))
            if (textHits.isNotEmpty()) append(textHits.joinToString("\n"))
        }.trim().ifEmpty { "No matches for '$q' under ${startDir.absolutePath}." }
    }

    fun readFileText(
        rawPath: String,
        startLine: Int? = null,
        endLine: Int? = null,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val f = resolvePath(rawPath, root)
        if (!f.exists() || !f.isFile) error("File not found: ${f.absolutePath}")
        if (f.length() > WorkspaceExplorer.MAX_TEXT_BYTES * 2) {
            error("File too large to read directly (${WorkspaceExplorer.formatByteSize(f.length())})")
        }
        val raw = f.readText(StandardCharsets.UTF_8)
        if (startLine != null || endLine != null) {
            val lines = raw.lines()
            val from = ((startLine ?: 1) - 1).coerceIn(0, lines.size)
            val to = (endLine ?: lines.size).coerceIn(from, lines.size)
            (from until to).joinToString("\n") { idx -> "${idx + 1}: ${lines[idx]}" }
        } else {
            raw
        }.take(24_000)
    }

    fun writeFileText(
        rawPath: String,
        content: String,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val f = resolvePath(rawPath, root)
        f.parentFile?.mkdirs()
        f.writeText(content, StandardCharsets.UTF_8)
        f.absolutePath
    }

    fun writeBinaryFile(
        relativePath: String,
        bytes: ByteArray,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val clean = relativePath.trimStart('/')
        val f = File(root, clean)
        f.parentFile?.mkdirs()
        f.writeBytes(bytes)
        f.absolutePath
    }

    fun renameFile(
        rawPath: String,
        rawNewName: String,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val newName = WorkspaceExplorer.sanitizeEntryName(rawNewName) ?: error("Invalid new name")
        val src = resolvePath(rawPath, root)
        if (!src.exists()) error("Not found: ${src.absolutePath}")
        val parent = src.parentFile ?: error("Cannot rename root")
        val dst = File(parent, newName)
        if (dst.exists()) error("'$newName' already exists")
        if (!src.renameTo(dst)) error("Rename failed for ${src.absolutePath}")
        dst.absolutePath
    }

    fun deleteFile(
        rawPath: String,
        root: File = primaryRoot(),
    ): Result<String> = runCatching {
        val target = resolvePath(rawPath, root)
        if (!target.exists()) error("Not found: ${target.absolutePath}")
        if (target.canonicalFile == root.canonicalFile || target.absolutePath == "/") {
            error("Refusing to delete storage root")
        }
        if (!target.deleteRecursively()) error("Delete failed for ${target.absolutePath}")
        target.absolutePath
    }

    fun snapshotRoot(maxEntries: Int = 30, root: File = primaryRoot()): String {
        val list = root.listFiles()?.toList().orEmpty()
        if (list.isEmpty()) return "${root.absolutePath} (empty or unreadable)"
        val sorted = list.sortedWith(compareByDescending<File> { it.isDirectory }.thenBy { it.name.lowercase(Locale.ROOT) })
        return buildString {
            appendLine("${root.absolutePath}/")
            for (f in sorted.take(maxEntries)) {
                if (f.isDirectory) {
                    appendLine("  ${f.name}/")
                } else {
                    appendLine("  ${f.name} (${WorkspaceExplorer.formatByteSize(f.length())})")
                }
            }
            if (sorted.size > maxEntries) {
                append("  ... (${sorted.size - maxEntries} more items)")
            }
        }.trimEnd()
    }

    fun runNativeShell(
        command: String,
        workingDir: File = primaryRoot(),
        timeoutSeconds: Long = 20L,
    ): ToolOutcome? = runCatching {
        val dir = if (workingDir.exists() && workingDir.isDirectory) workingDir else File("/")
        val proc = ProcessBuilder("/system/bin/sh", "-c", command)
            .directory(dir)
            .redirectErrorStream(true)
            .start()
        val finished = proc.waitFor(timeoutSeconds, TimeUnit.SECONDS)
        if (!finished) {
            proc.destroyForcibly()
            return ToolOutcome(
                content = "Command timed out after ${timeoutSeconds}s: $command",
                act = Act.Tool("run_command", command.take(60), ok = false),
            )
        }
        val out = proc.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
            .trim()
            .take(24_000)
        val code = proc.exitValue()
        ToolOutcome(
            content = out.ifEmpty { if (code == 0) "(done)" else "(exit code $code)" },
            act = Act.Tool("run_command", command.take(60), ok = code == 0),
        )
    }.getOrNull()
}
