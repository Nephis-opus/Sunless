package app.sunless.mobile.ui.components

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView

internal sealed interface MdBlock {
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Code(val lang: String, val body: String) : MdBlock
    data class Paragraph(val text: String) : MdBlock
    data class Bullet(val marker: String, val text: String) : MdBlock
    data class Table(
        val headers: List<String>,
        val rows: List<List<String>>,
        val alignments: List<TextAlign> = emptyList(),
    ) : MdBlock
}

internal fun splitTableRow(line: String): List<String> {
    var raw = line.trim()
    if (raw.startsWith('|')) raw = raw.removePrefix("|")
    if (raw.endsWith('|')) raw = raw.removeSuffix("|")
    return raw.split('|').map { it.trim() }
}

internal fun isTableDelimiterRow(line: String): Boolean {
    val trimmed = line.trim()
    if (!trimmed.contains('-') || !trimmed.contains('|')) return false
    val cols = splitTableRow(trimmed)
    if (cols.isEmpty()) return false
    val delimRe = Regex("""^:?-+:?$""")
    return cols.all { delimRe.matches(it.trim()) }
}

internal fun parseMarkdownBlocks(raw: String): List<MdBlock> {
    val lines = raw.lines()
    val out = mutableListOf<MdBlock>()
    var i = 0
    val paraBuf = StringBuilder()

    fun flushPara() {
        val t = paraBuf.toString().trim()
        if (t.isNotEmpty()) out += MdBlock.Paragraph(t)
        paraBuf.setLength(0)
    }

    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trim()
        if (trimmed.startsWith("```")) {
            flushPara()
            val lang = trimmed.removePrefix("```").trim()
            val code = StringBuilder()
            i++
            while (i < lines.size && !lines[i].trim().startsWith("```")) {
                if (code.isNotEmpty()) code.append('\n')
                code.append(lines[i])
                i++
            }
            out += MdBlock.Code(lang, code.toString())
            i++
            continue
        }
        // GFM table detection: current line has '|' and next line is a delimiter row
        if (trimmed.contains('|') && i + 1 < lines.size && isTableDelimiterRow(lines[i + 1])) {
            flushPara()
            val headers = splitTableRow(trimmed)
            val delimCols = splitTableRow(lines[i + 1].trim())
            val alignments = delimCols.map { col ->
                val c = col.trim()
                when {
                    c.startsWith(':') && c.endsWith(':') -> TextAlign.Center
                    c.endsWith(':') -> TextAlign.End
                    else -> TextAlign.Start
                }
            }
            i += 2
            val rows = mutableListOf<List<String>>()
            while (i < lines.size) {
                val rowLine = lines[i].trim()
                if (rowLine.isEmpty() || !rowLine.contains('|') || rowLine.startsWith("```") || rowLine.startsWith('#')) {
                    break
                }
                rows += splitTableRow(rowLine)
                i++
            }
            out += MdBlock.Table(headers, rows, alignments)
            continue
        }
        val headingMatch = Regex("""^(#{1,3})\s+(.+)$""").matchEntire(trimmed)
        if (headingMatch != null) {
            flushPara()
            out += MdBlock.Heading(headingMatch.groupValues[1].length, headingMatch.groupValues[2])
            i++
            continue
        }
        val bulletMatch = Regex("""^([-*•]|\d+\.)\s+(.+)$""").matchEntire(trimmed)
        if (bulletMatch != null) {
            flushPara()
            out += MdBlock.Bullet(bulletMatch.groupValues[1], bulletMatch.groupValues[2])
            i++
            continue
        }
        if (trimmed.isEmpty()) {
            flushPara()
        } else {
            if (paraBuf.isNotEmpty()) paraBuf.append(' ')
            paraBuf.append(trimmed)
        }
        i++
    }
    flushPara()
    return out
}

@Composable
private fun rememberInlineMarkdown(
    text: String,
    codeBg: Color,
    linkColor: Color,
): AnnotatedString = remember(text, codeBg, linkColor) {
    buildAnnotatedString {
        var idx = 0
        while (idx < text.length) {
            when {
                text.startsWith("**", idx) -> {
                    val end = text.indexOf("**", idx + 2)
                    if (end > idx + 2) {
                        pushStyle(SpanStyle(fontWeight = FontWeight.SemiBold))
                        append(text.substring(idx + 2, end))
                        pop()
                        idx = end + 2
                        continue
                    }
                }
                text[idx] == '`' -> {
                    val end = text.indexOf('`', idx + 1)
                    if (end > idx + 1) {
                        pushStyle(
                            SpanStyle(
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.5.sp,
                                background = codeBg,
                            ),
                        )
                        append(" ${text.substring(idx + 1, end)} ")
                        pop()
                        idx = end + 1
                        continue
                    }
                }
                text[idx] == '*' && idx + 1 < text.length && text[idx + 1] != ' ' -> {
                    val end = text.indexOf('*', idx + 1)
                    if (end > idx + 1) {
                        pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                        append(text.substring(idx + 1, end))
                        pop()
                        idx = end + 1
                        continue
                    }
                }
                text[idx] == '[' -> {
                    val closeBracket = text.indexOf("](", idx + 1)
                    val closeParen = if (closeBracket > idx) text.indexOf(')', closeBracket + 2) else -1
                    if (closeBracket > idx && closeParen > closeBracket) {
                        pushStyle(
                            SpanStyle(
                                color = linkColor,
                                textDecoration = TextDecoration.Underline,
                                fontWeight = FontWeight.Medium,
                            ),
                        )
                        append(text.substring(idx + 1, closeBracket))
                        pop()
                        idx = closeParen + 1
                        continue
                    }
                }
            }
            append(text[idx])
            idx++
        }
    }
}

@Composable
fun MarkdownBody(
    markdown: String,
    modifier: Modifier = Modifier,
    onPreviewHtml: ((String) -> Unit)? = null,
    onCopied: ((String) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    val blocks = remember(markdown) { parseMarkdownBlocks(markdown) }
    val ink = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.40f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val well = MaterialTheme.colorScheme.surfaceContainer
    val codeBg = ink.copy(alpha = 0.06f)

    val bodyStyle = remember {
        TextStyle(
            fontFamily = FontFamily.SansSerif,
            fontWeight = FontWeight.Normal,
            fontSize = 14.sp,
            lineHeight = 22.5.sp,
        )
    }

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        blocks.forEachIndexed { blockIdx, block ->
            when (block) {
                is MdBlock.Heading -> {
                    val sizeSp = when (block.level) {
                        1 -> 18.sp
                        2 -> 16.sp
                        else -> 14.5.sp
                    }
                    SelectionContainer {
                        Text(
                            text = rememberInlineMarkdown(block.text, codeBg, ink),
                            style = TextStyle(
                                fontFamily = FontFamily.SansSerif,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = sizeSp,
                                lineHeight = (sizeSp.value * 1.35f).sp,
                                letterSpacing = (-0.2).sp,
                            ),
                            color = ink,
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                }
                is MdBlock.Paragraph -> {
                    SelectionContainer {
                        Text(
                            text = rememberInlineMarkdown(block.text, codeBg, ink),
                            style = bodyStyle,
                            color = ink,
                        )
                    }
                }
                is MdBlock.Bullet -> {
                    SelectionContainer {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = if (block.marker in listOf("-", "*", "•")) "–" else block.marker,
                                style = bodyStyle,
                                color = faint,
                            )
                            Text(
                                text = rememberInlineMarkdown(block.text, codeBg, ink),
                                style = bodyStyle,
                                color = ink,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
                is MdBlock.Code -> {
                    if (block.lang.trim().equals("a2ui", ignoreCase = true)) {
                        A2UISurfaceView(
                            raw = block.body,
                            blockKey = "${markdown.hashCode()}:$blockIdx",
                            onToast = onCopied,
                        )
                    } else {
                    val isHtml = block.lang.equals("html", ignoreCase = true) ||
                        block.lang.equals("htm", ignoreCase = true) ||
                        block.body.contains("<html", ignoreCase = true)
                    Surface(
                        color = well,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, line),
                        tonalElevation = 0.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 11.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = block.lang.ifBlank { "code" }.lowercase(),
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    color = faint,
                                )
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (isHtml && onPreviewHtml != null && block.body.length > 30) {
                                        Text(
                                            text = "Preview HTML",
                                            fontSize = 11.5.sp,
                                            fontWeight = FontWeight.Medium,
                                            color = ink,
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(6.dp))
                                                .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(6.dp))
                                                .background(ink.copy(alpha = 0.05f))
                                                .clickable { onPreviewHtml(block.body) }
                                                .padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                    Text(
                                        text = "Copy",
                                        fontSize = 11.5.sp,
                                        color = dim,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(6.dp))
                                            .clickable {
                                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                                cm?.setPrimaryClip(ClipData.newPlainText("code", block.body))
                                                onCopied?.invoke("Code copied")
                                            }
                                            .padding(horizontal = 6.dp, vertical = 3.dp),
                                    )
                                }
                            }
                            HorizontalDivider(thickness = 1.dp, color = line)
                            SelectionContainer {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState())
                                        .padding(horizontal = 11.dp, vertical = 10.dp),
                                ) {
                                    Text(
                                        text = block.body,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 12.sp,
                                        lineHeight = 18.sp,
                                        color = ink,
                                    )
                                }
                            }
                        }
                    }
                    }
                }
                is MdBlock.Table -> {
                    MarkdownTable(
                        table = block,
                        codeBg = codeBg,
                        ink = ink,
                        dim = dim,
                        line = line,
                        well = well,
                    )
                }
            }
        }
    }
}

@Composable
private fun MarkdownTable(
    table: MdBlock.Table,
    codeBg: Color,
    ink: Color,
    dim: Color,
    line: Color,
    well: Color,
    modifier: Modifier = Modifier,
) {
    if (table.headers.isEmpty() && table.rows.isEmpty()) return

    val colCount = maxOf(table.headers.size, table.rows.maxOfOrNull { it.size } ?: 0)
    if (colCount == 0) return

    fun colWeight(c: Int): Float = if (colCount == 2 && c == 0) 1.7f else 1f

    Surface(
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, line),
        color = well.copy(alpha = 0.5f),
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // Header Row
            if (table.headers.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(line.copy(alpha = 0.25f))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    for (c in 0 until colCount) {
                        val headerText = table.headers.getOrNull(c).orEmpty()
                        val align = table.alignments.getOrNull(c) ?: TextAlign.Start
                        Box(
                            modifier = Modifier
                                .weight(colWeight(c))
                                .padding(end = if (c < colCount - 1) 10.dp else 0.dp),
                        ) {
                            Text(
                                text = rememberInlineMarkdown(headerText, codeBg, ink),
                                style = TextStyle(
                                    fontFamily = FontFamily.SansSerif,
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 12.5.sp,
                                    lineHeight = 16.5.sp,
                                    textAlign = align,
                                ),
                                color = ink,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
                HorizontalDivider(color = line, thickness = 1.dp)
            }

            // Body Rows
            table.rows.forEachIndexed { rIdx, row ->
                val bg = if (rIdx % 2 == 1) line.copy(alpha = 0.08f) else Color.Transparent
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(bg)
                        .padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    for (c in 0 until colCount) {
                        val cellText = row.getOrNull(c).orEmpty()
                        val align = table.alignments.getOrNull(c) ?: TextAlign.Start
                        Box(
                            modifier = Modifier
                                .weight(colWeight(c))
                                .padding(end = if (c < colCount - 1) 10.dp else 0.dp),
                        ) {
                            Text(
                                text = rememberInlineMarkdown(cellText, codeBg, ink),
                                style = TextStyle(
                                    fontFamily = FontFamily.SansSerif,
                                    fontWeight = FontWeight.Normal,
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                    textAlign = align,
                                ),
                                color = ink,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
                if (rIdx < table.rows.lastIndex) {
                    HorizontalDivider(color = line.copy(alpha = 0.5f), thickness = 0.5.dp)
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebViewPreviewSheet(
    html: String,
    title: String = "Interactive Preview",
    onDismiss: () -> Unit,
    onSaveHtml: ((String) -> Unit)? = null,
) {
    val s = LocalS.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var pageTitle by remember { mutableStateOf(title) }
    val ink = MaterialTheme.colorScheme.onSurface
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline
    val webBgHex = if (s.isDark) "#080807" else "#FBFAF7"

    // Safe across Window boundaries per Orion Store shared-element rule
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = ink,
        tonalElevation = 0.dp,
        scrimColor = Color.Black.copy(alpha = 0.45f),
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
    ) {
        CompositionLocalProvider(LocalShared provides null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(580.dp)
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = pageTitle,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "sandbox preview · runs on device",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            color = dim,
                        )
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (onSaveHtml != null) {
                            Text(
                                text = "Save",
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = ink,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .border(1.dp, line2, RoundedCornerShape(8.dp))
                                    .clickable { onSaveHtml(html) }
                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                            )
                        }
                        Text(
                            text = "Close",
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = ground,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(ink)
                                .clickable(onClick = onDismiss)
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                        )
                    }
                }

                AndroidView(
                    modifier = Modifier
                        .fillMaxSize()
                        .clip(RoundedCornerShape(10.dp))
                        .border(1.dp, line, RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainerLowest),
                    factory = { context ->
                        WebView(context).apply {
                            setBackgroundColor(android.graphics.Color.parseColor(webBgHex))
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.builtInZoomControls = true
                            settings.displayZoomControls = false
                            settings.cacheMode = WebSettings.LOAD_DEFAULT
                            webViewClient = WebViewClient()
                            webChromeClient = object : WebChromeClient() {
                                override fun onReceivedTitle(view: WebView?, t: String?) {
                                    if (!t.isNullOrBlank() && t != "about:blank" && !t.startsWith("https://hysails.local")) {
                                        pageTitle = t
                                    }
                                }
                            }
                            tag = html.hashCode()
                            loadDataWithBaseURL("https://hysails.local/", html, "text/html", "utf-8", null)
                        }
                    },
                    update = { webView ->
                        if (webView.tag != html.hashCode()) {
                            webView.tag = html.hashCode()
                            webView.loadDataWithBaseURL("https://hysails.local/", html, "text/html", "utf-8", null)
                        }
                    },
                )
            }
        }
    }
}
