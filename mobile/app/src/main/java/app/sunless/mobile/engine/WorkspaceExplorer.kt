package app.sunless.mobile.engine

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets
import java.util.Locale

data class WorkspaceEntry(
    val name: String,
    val relativePath: String,
    val isDirectory: Boolean,
    val sizeBytes: Long = 0L,
    val mime: String = "",
)

data class WorkspaceFileContent(
    val name: String,
    val relativePath: String,
    val text: String? = null,
    val isBinary: Boolean = false,
    val isTooLarge: Boolean = false,
    val sizeBytes: Long = 0L,
    val error: String? = null,
)

/**
 * Android SAF (`DocumentFile`) workspace tree reader and file mutator.
 * Walks tree URIs cleanly so directory creation, file creation, rename, and delete work
 * reliably across Android document providers.
 */
object WorkspaceExplorer {

    const val MAX_TEXT_BYTES = 512 * 1024L

    private val BINARY_EXTENSIONS = setOf(
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico",
        "pdf", "zip", "gz", "tar", "7z", "rar",
        "apk", "aab", "jar", "aar", "dex", "class", "so", "o", "bin",
        "mp3", "mp4", "wav", "ogg", "m4a", "mov", "webm",
        "ttf", "otf", "woff", "woff2",
    )

    fun sanitizeEntryName(raw: String): String? {
        val clean = raw.trim()
        if (clean.isEmpty() || clean == "." || clean == "..") return null
        if ('/' in clean || '\\' in clean || '\u0000' in clean) return null
        return clean
    }

    fun joinRelativePath(parent: String, name: String): String {
        val p = parent.trim('/')
        val n = name.trim('/')
        return when {
            p.isEmpty() -> n
            n.isEmpty() -> p
            else -> "$p/$n"
        }
    }

    fun parentRelativePath(relativePath: String): String {
        val idx = relativePath.trim('/').lastIndexOf('/')
        return if (idx <= 0) "" else relativePath.trim('/').substring(0, idx)
    }

    fun replacePathPrefix(path: String, oldPrefix: String, newPrefix: String): String {
        val p = path.trim('/')
        val oldP = oldPrefix.trim('/')
        val newP = newPrefix.trim('/')
        return when {
            p == oldP -> newP
            p.startsWith("$oldP/") -> "$newP/${p.removePrefix("$oldP/")}"
            else -> p
        }
    }

    fun sortEntries(entries: List<WorkspaceEntry>): List<WorkspaceEntry> =
        entries.sortedWith(
            compareByDescending<WorkspaceEntry> { it.isDirectory }
                .thenBy { it.name.lowercase(Locale.ROOT) }
                .thenBy { it.name },
        )

    fun mimeTypeForFileName(name: String): String = when {
        name.endsWith(".html", true) || name.endsWith(".htm", true) -> "text/html"
        name.endsWith(".md", true) || name.endsWith(".markdown", true) -> "text/markdown"
        name.endsWith(".json", true) -> "application/json"
        name.endsWith(".css", true) -> "text/css"
        name.endsWith(".svg", true) -> "image/svg+xml"
        name.endsWith(".txt", true) -> "text/plain"
        // Use octet-stream for source extensions (.kt, .ts, .tsx, .py, etc.) so Android SAF
        // does not append a duplicate ".txt" suffix to the filename.
        else -> "application/octet-stream"
    }

    fun isLikelyText(bytes: ByteArray, fileName: String): Boolean {
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        if (ext in BINARY_EXTENSIONS) return false
        val probeLen = minOf(bytes.size, 4096)
        for (i in 0 until probeLen) {
            if (bytes[i] == 0.toByte()) return false
        }
        return true
    }

    fun formatByteSize(bytes: Long): String = when {
        bytes < 0L -> ""
        bytes < 1024L -> "$bytes B"
        bytes < 1024L * 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
        else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }

    private fun resolveRoot(context: Context, treeUriStr: String?): DocumentFile? {
        if (treeUriStr.isNullOrBlank()) return null
        return runCatching { DocumentFile.fromTreeUri(context, Uri.parse(treeUriStr)) }
            .getOrNull()
            ?.takeIf { it.exists() && it.isDirectory }
    }

    private fun walkDoc(root: DocumentFile, relativePath: String): DocumentFile? {
        val segs = relativePath.split('/').filter { it.isNotEmpty() && it != "." }
        var cur: DocumentFile = root
        for (seg in segs) {
            cur = cur.findFile(seg) ?: return null
        }
        return cur
    }

    suspend fun listDirectory(
        context: Context,
        treeUriStr: String,
        relativeDirPath: String = "",
    ): Result<List<WorkspaceEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val dir = walkDoc(root, relativeDirPath)
                ?.takeIf { it.isDirectory }
                ?: error("Folder not found")
            val entries = dir.listFiles().mapNotNull { doc ->
                val n = doc.name?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                WorkspaceEntry(
                    name = n,
                    relativePath = joinRelativePath(relativeDirPath, n),
                    isDirectory = doc.isDirectory,
                    sizeBytes = if (doc.isDirectory) 0L else doc.length(),
                    mime = doc.type.orEmpty(),
                )
            }
            sortEntries(entries)
        }
    }

    suspend fun readFileContent(
        context: Context,
        treeUriStr: String,
        entry: WorkspaceEntry,
    ): WorkspaceFileContent = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val doc = walkDoc(root, entry.relativePath)?.takeIf { !it.isDirectory }
                ?: error("File not found")
            val len = doc.length()
            if (len > MAX_TEXT_BYTES) {
                return@runCatching WorkspaceFileContent(
                    name = entry.name,
                    relativePath = entry.relativePath,
                    isTooLarge = true,
                    sizeBytes = len,
                )
            }
            val rawBytes = context.contentResolver.openInputStream(doc.uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(8192)
                var total = 0L
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > MAX_TEXT_BYTES) {
                        return@runCatching WorkspaceFileContent(
                            name = entry.name,
                            relativePath = entry.relativePath,
                            isTooLarge = true,
                            sizeBytes = total,
                        )
                    }
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            } ?: error("Unable to read file")

            if (!isLikelyText(rawBytes, entry.name)) {
                WorkspaceFileContent(
                    name = entry.name,
                    relativePath = entry.relativePath,
                    isBinary = true,
                    sizeBytes = rawBytes.size.toLong(),
                )
            } else {
                WorkspaceFileContent(
                    name = entry.name,
                    relativePath = entry.relativePath,
                    text = rawBytes.toString(StandardCharsets.UTF_8),
                    sizeBytes = rawBytes.size.toLong(),
                )
            }
        }.getOrElse { err ->
            WorkspaceFileContent(
                name = entry.name,
                relativePath = entry.relativePath,
                error = err.message ?: "Read failed",
            )
        }
    }

    suspend fun writeFileText(
        context: Context,
        treeUriStr: String,
        relativePath: String,
        content: String,
    ): Result<Long> = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val doc = walkDoc(root, relativePath)?.takeIf { !it.isDirectory }
                ?: error("File not found")
            val bytes = content.toByteArray(StandardCharsets.UTF_8)
            val stream = runCatching {
                context.contentResolver.openOutputStream(doc.uri, "wt")
            }.getOrNull() ?: context.contentResolver.openOutputStream(doc.uri, "rwt")
                ?: context.contentResolver.openOutputStream(doc.uri)
                ?: error("Unable to open file for writing")
            stream.use { out ->
                out.write(bytes)
                out.flush()
            }
            bytes.size.toLong()
        }
    }

    suspend fun writeBinaryFile(
        context: Context,
        treeUriStr: String,
        relativePath: String,
        bytes: ByteArray,
        mime: String = "image/png",
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val segments = relativePath.trim('/').split('/').filter { it.isNotBlank() && it != "." && it != ".." }
            if (segments.isEmpty()) error("Invalid relative path")
            var dir = root
            for (seg in segments.dropLast(1)) {
                val existing = dir.findFile(seg)
                dir = when {
                    existing != null && existing.isDirectory -> existing
                    existing != null -> error("'$seg' is a file")
                    else -> dir.createDirectory(seg) ?: error("Could not create folder '$seg'")
                }
            }
            val fileName = segments.last()
            val target = dir.findFile(fileName)?.takeIf { !it.isDirectory }
                ?: dir.createFile(mime, fileName)
                ?: error("Could not create '$fileName'")
            val stream = runCatching {
                context.contentResolver.openOutputStream(target.uri, "wt")
            }.getOrNull() ?: context.contentResolver.openOutputStream(target.uri)
                ?: error("Unable to open file for writing")
            stream.use { out ->
                out.write(bytes)
                out.flush()
            }
            segments.joinToString("/")
        }
    }

    suspend fun createFile(
        context: Context,
        treeUriStr: String,
        parentRelPath: String,
        rawName: String,
    ): Result<WorkspaceEntry> = withContext(Dispatchers.IO) {
        runCatching {
            val name = sanitizeEntryName(rawName) ?: error("Invalid file name")
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val parent = walkDoc(root, parentRelPath)?.takeIf { it.isDirectory }
                ?: error("Target folder not found")
            if (parent.findFile(name) != null) error("'$name' already exists")
            val mime = mimeTypeForFileName(name)
            val created = parent.createFile(mime, name) ?: error("Could not create '$name'")
            val actualName = created.name ?: name
            WorkspaceEntry(
                name = actualName,
                relativePath = joinRelativePath(parentRelPath, actualName),
                isDirectory = false,
                sizeBytes = 0L,
                mime = created.type.orEmpty(),
            )
        }
    }

    suspend fun createFolder(
        context: Context,
        treeUriStr: String,
        parentRelPath: String,
        rawName: String,
    ): Result<WorkspaceEntry> = withContext(Dispatchers.IO) {
        runCatching {
            val name = sanitizeEntryName(rawName) ?: error("Invalid folder name")
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val parent = walkDoc(root, parentRelPath)?.takeIf { it.isDirectory }
                ?: error("Target folder not found")
            if (parent.findFile(name) != null) error("'$name' already exists")
            val created = parent.createDirectory(name) ?: error("Could not create folder '$name'")
            val actualName = created.name ?: name
            WorkspaceEntry(
                name = actualName,
                relativePath = joinRelativePath(parentRelPath, actualName),
                isDirectory = true,
            )
        }
    }

    suspend fun renameEntry(
        context: Context,
        treeUriStr: String,
        relativePath: String,
        rawNewName: String,
    ): Result<WorkspaceEntry> = withContext(Dispatchers.IO) {
        runCatching {
            val newName = sanitizeEntryName(rawNewName) ?: error("Invalid name")
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val parentRel = parentRelativePath(relativePath)
            val parent = walkDoc(root, parentRel)?.takeIf { it.isDirectory }
                ?: error("Parent folder not found")
            val target = walkDoc(root, relativePath) ?: error("Item not found")
            if (target.name == newName) {
                return@runCatching WorkspaceEntry(
                    name = newName,
                    relativePath = relativePath,
                    isDirectory = target.isDirectory,
                    sizeBytes = if (target.isDirectory) 0L else target.length(),
                    mime = target.type.orEmpty(),
                )
            }
            if (parent.findFile(newName) != null) error("'$newName' already exists")
            val ok = target.renameTo(newName)
            if (!ok) error("Provider rejected rename")
            val actualName = target.name ?: newName
            WorkspaceEntry(
                name = actualName,
                relativePath = joinRelativePath(parentRel, actualName),
                isDirectory = target.isDirectory,
                sizeBytes = if (target.isDirectory) 0L else target.length(),
                mime = target.type.orEmpty(),
            )
        }
    }

    suspend fun deleteEntry(
        context: Context,
        treeUriStr: String,
        relativePath: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val target = walkDoc(root, relativePath) ?: error("Item not found")
            if (!target.delete()) error("Could not delete '${target.name ?: relativePath}'")
        }
    }

    suspend fun collectEntries(
        context: Context,
        treeUriStr: String,
        relativeDirPath: String = "",
        maxDepth: Int = 4,
        maxEntries: Int = 250,
    ): Result<List<WorkspaceEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val root = resolveRoot(context, treeUriStr) ?: error("Workspace folder unavailable")
            val start = walkDoc(root, relativeDirPath)?.takeIf { it.isDirectory }
                ?: error("Folder not found")
            val out = mutableListOf<WorkspaceEntry>()
            fun walk(dir: DocumentFile, rel: String, depth: Int) {
                if (out.size >= maxEntries || depth > maxDepth) return
                val children = dir.listFiles().mapNotNull { doc ->
                    val n = doc.name?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                    Triple(doc, n, WorkspaceEntry(
                        name = n,
                        relativePath = joinRelativePath(rel, n),
                        isDirectory = doc.isDirectory,
                        sizeBytes = if (doc.isDirectory) 0L else doc.length(),
                        mime = doc.type.orEmpty(),
                    ))
                }.sortedWith(
                    compareByDescending<Triple<DocumentFile, String, WorkspaceEntry>> { it.third.isDirectory }
                        .thenBy { it.second.lowercase(Locale.ROOT) }
                        .thenBy { it.second },
                )
                for ((doc, _, entry) in children) {
                    if (out.size >= maxEntries) break
                    out += entry
                    if (doc.isDirectory && depth < maxDepth) {
                        walk(doc, entry.relativePath, depth + 1)
                    }
                }
            }
            walk(start, relativeDirPath.trim('/'), 0)
            out
        }
    }

    suspend fun snapshotTree(
        context: Context,
        treeUriStr: String?,
        maxEntries: Int = 40,
        maxDepth: Int = 2,
    ): String {
        if (treeUriStr.isNullOrBlank()) return ""
        val entries = collectEntries(
            context = context,
            treeUriStr = treeUriStr,
            relativeDirPath = "",
            maxDepth = maxDepth,
            maxEntries = maxEntries,
        ).getOrNull().orEmpty()
        if (entries.isEmpty()) return "(empty folder)"
        return buildString {
            for (e in entries) {
                val depth = e.relativePath.count { it == '/' }
                val indent = "  ".repeat(depth)
                if (e.isDirectory) {
                    appendLine("$indent${e.name}/")
                } else {
                    appendLine("$indent${e.name} (${formatByteSize(e.sizeBytes)})")
                }
            }
            if (entries.size >= maxEntries) {
                append("  ... (more entries — use list_files or run_command)")
            }
        }.trimEnd()
    }
}
