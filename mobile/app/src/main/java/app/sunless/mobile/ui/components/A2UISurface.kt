package app.sunless.mobile.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.engine.A2UIActionSpec
import app.sunless.mobile.engine.A2UIComponent
import app.sunless.mobile.engine.A2UIOption
import app.sunless.mobile.engine.A2UIParser
import kotlin.math.roundToInt

private const val A2UI_PREFS = "singularity_a2ui_submissions"

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun A2UISurfaceView(
    raw: String,
    blockKey: String,
    isStreaming: Boolean = false,
    onToast: ((String) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    val vm = LocalVm.current
    val haptics = LocalHaptics.current
    val activeRoomId = vm.activeRoomId.value

    val model = remember(raw, isStreaming) { A2UIParser.parse(raw, isStreaming) }
    val surfaceKey = "${activeRoomId ?: "room"}:$blockKey:${model.surfaceId}"

    val prefs = remember(ctx) { ctx.getSharedPreferences(A2UI_PREFS, Context.MODE_PRIVATE) }
    var submittedLabel by remember(surfaceKey) { mutableStateOf(prefs.getString(surfaceKey, null)) }
    var editingSubmitted by remember(surfaceKey) { mutableStateOf(false) }

    var data by remember(model.surfaceId) { mutableStateOf(model.dataModel) }
    val activeTabs = remember(model.surfaceId) { mutableStateMapOf<String, String>() }
    var collapsed by remember(surfaceKey) { mutableStateOf(false) }
    var showJson by remember(surfaceKey) { mutableStateOf(false) }
    var missingFields by remember(surfaceKey) { mutableStateOf(emptySet<String>()) }
    var openSelectComp by remember { mutableStateOf<A2UIComponent?>(null) }

    LaunchedEffect(model.dataModel, model.ready) {
        if (model.ready && data.isEmpty() && model.dataModel.isNotEmpty()) {
            data = model.dataModel
        }
    }

    val cs = MaterialTheme.colorScheme
    val ink = cs.onSurface
    val ground = cs.background
    val sheet = cs.surface
    val well = cs.surfaceContainer
    val dim = cs.onSurfaceVariant
    val faint = ink.copy(alpha = 0.38f)
    val line = cs.outlineVariant
    val warn = Color(0xFFDCAB22)
    val bad = Color(0xFFF2542D)

    if (!model.ready && isStreaming) {
        Surface(
            color = sheet,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, line),
            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(Modifier.size(6.dp).clip(CircleShape).background(warn))
                Text("Building surface…", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = dim)
            }
        }
        return
    }

    if (!model.ready || model.error != null) {
        Surface(
            color = well,
            shape = RoundedCornerShape(8.dp),
            border = BorderStroke(1.dp, line),
            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        ) {
            Text(
                text = raw,
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = dim,
                modifier = Modifier.padding(10.dp),
            )
        }
        return
    }

    val isReadOnly = submittedLabel != null && !editingSubmitted

    fun updateBind(pointer: String, value: Any?) {
        data = A2UIParser.setPointer(data, pointer, value)
        if (pointer in missingFields) missingFields = missingFields - pointer
    }

    fun triggerAction(action: A2UIActionSpec?) {
        if (action == null || isReadOnly) return
        if (action.kind == "app") {
            when (action.id) {
                "copy" -> {
                    val clip = action.copyText ?: A2UIParser.toMarkdown(model, data, action.label)
                    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    cm?.setPrimaryClip(ClipData.newPlainText("A2UI", clip))
                    onToast?.invoke("Copied")
                }
                "open-url" -> {
                    val safe = A2UIParser.sanitizeUrl(action.href)
                    if (safe != null) {
                        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safe))) }
                    }
                }
                else -> onToast?.invoke(action.label ?: action.id)
            }
            return
        }

        // Validate required fields
        val missing = mutableSetOf<String>()
        for (c in model.components.values) {
            val b = c.bind
            if (c.required && b != null) {
                val v = A2UIParser.getPointer(data, b)
                val empty = v == null || (v is String && v.isBlank()) || (v is List<*> && v.isEmpty())
                if (empty) missing.add(b)
            }
        }
        if (missing.isNotEmpty()) {
            missingFields = missing
            haptics.play(H.ERROR)
            onToast?.invoke("Fill required fields")
            return
        }

        val merged = if (action.payload.isEmpty()) data else data + action.payload
        val summary = if (action.includeState) {
            A2UIParser.toMarkdown(model, merged, action.label ?: action.id)
        } else {
            "**${action.label ?: action.id}**"
        }
        val rid = activeRoomId
        if (rid != null) {
            haptics.play(H.CONFIRM)
            vm.sendPrompt(rid, summary)
            val lbl = model.title ?: action.label ?: "Submitted"
            prefs.edit().putString(surfaceKey, lbl).apply()
            submittedLabel = lbl
            editingSubmitted = false
        }
    }

    // Compact submitted bar
    if (submittedLabel != null && !editingSubmitted) {
        Surface(
            color = well,
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, line),
            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("✓", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
                    Text(
                        text = submittedLabel ?: "Submitted",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Text(
                    text = "Edit",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = dim,
                    modifier = Modifier.clickable { editingSubmitted = true }.padding(horizontal = 6.dp, vertical = 4.dp),
                )
            }
        }
        return
    }

    @Composable
    fun RenderNode(id: String, depth: Int, visited: Set<String>) {
        if (depth > A2UIParser.MAX_DEPTH || id in visited) return
        val comp = model.components[id] ?: return
        val nextVisited = visited + id

        when (comp.type) {
            "Card" -> {
                val content: @Composable () -> Unit = {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (!comp.title.isNullOrBlank()) {
                            Text(comp.title, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = ink)
                        }
                        for (cid in comp.children) RenderNode(cid, depth + 1, nextVisited)
                    }
                }
                if (depth == 0) {
                    content()
                } else {
                    Surface(
                        color = well,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, line),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Box(Modifier.padding(12.dp)) { content() }
                    }
                }
            }

            "Stack" -> {
                if (comp.direction == "row") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(comp.gap.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        for (cid in comp.children) Box(Modifier.weight(1f, fill = false)) { RenderNode(cid, depth + 1, nextVisited) }
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(comp.gap.dp)) {
                        for (cid in comp.children) RenderNode(cid, depth + 1, nextVisited)
                    }
                }
            }

            "Grid" -> {
                val cols = comp.cols.coerceIn(1, 2)
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    comp.children.chunked(cols).forEach { rowIds ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            for (cid in rowIds) {
                                Box(Modifier.weight(1f)) { RenderNode(cid, depth + 1, nextVisited) }
                            }
                            repeat(cols - rowIds.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            }

            "Tabs" -> {
                if (comp.tabs.isEmpty()) return
                val activeId = activeTabs[comp.id] ?: comp.tabs.first().id
                val activeTab = comp.tabs.firstOrNull { it.id == activeId } ?: comp.tabs.first()
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        for (t in comp.tabs) {
                            val on = t.id == activeTab.id
                            Column(
                                modifier = Modifier.clickable { activeTabs[comp.id] = t.id }.padding(vertical = 4.dp),
                            ) {
                                Text(
                                    text = t.label,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                                    color = if (on) ink else dim,
                                )
                                if (on) {
                                    Spacer(Modifier.height(4.dp))
                                    Box(Modifier.height(1.5.dp).width(24.dp).background(ink))
                                }
                            }
                        }
                    }
                    HorizontalDivider(color = line)
                    RenderNode(activeTab.child, depth + 1, nextVisited)
                }
            }

            "Divider" -> HorizontalDivider(color = line)

            "Text" -> {
                val txt = comp.text ?: comp.value?.toString().orEmpty()
                when (comp.variant) {
                    "title" -> Text(txt, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = ink)
                    "caption" -> Text(txt, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = faint)
                    "mono" -> Text(txt, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = ink)
                    else -> Text(txt, fontSize = 13.5.sp, lineHeight = 19.sp, color = dim)
                }
            }

            "Badge" -> {
                Text(
                    text = (comp.label ?: comp.text.orEmpty()).uppercase(),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                    color = dim,
                )
            }

            "Metric" -> {
                val v = comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value ?: "—"
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(well)
                        .border(1.dp, line, RoundedCornerShape(8.dp))
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    if (!comp.label.isNullOrBlank()) {
                        Text(comp.label.uppercase(), fontFamily = FontFamily.Monospace, fontSize = 10.sp, color = faint)
                    }
                    Text(v.toString(), fontFamily = FontFamily.Monospace, fontSize = 17.sp, fontWeight = FontWeight.Medium, color = ink)
                    if (!comp.delta.isNullOrBlank()) {
                        Text(comp.delta, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, color = dim)
                    }
                }
            }

            "Progress" -> {
                val rawVal = (comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value)?.toString()?.toDoubleOrNull() ?: 0.0
                val frac = (rawVal / comp.max.coerceAtLeast(1.0)).toFloat().coerceIn(0f, 1f)
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(comp.label.orEmpty(), fontSize = 12.sp, color = dim)
                        Text("${(frac * 100).roundToInt()}%", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = ink)
                    }
                    Box(Modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(well)) {
                        Box(Modifier.fillMaxWidth(frac).height(4.dp).clip(CircleShape).background(ink))
                    }
                }
            }

            "Checklist" -> {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (it in comp.items) {
                        val checked = it.bind?.let { b -> A2UIParser.getPointer(data, b) as? Boolean } ?: it.checked
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !isReadOnly && it.bind != null) {
                                    it.bind?.let { b -> updateBind(b, !checked) }
                                },
                        ) {
                            Checkbox(
                                checked = checked,
                                enabled = !isReadOnly && it.bind != null,
                                onCheckedChange = { v -> it.bind?.let { b -> updateBind(b, v) } },
                                colors = CheckboxDefaults.colors(checkedColor = ink, checkmarkColor = ground, uncheckedColor = dim),
                            )
                            Text(
                                text = it.label,
                                fontSize = 13.sp,
                                color = if (checked) faint else ink,
                                textDecoration = if (checked) TextDecoration.LineThrough else TextDecoration.None,
                                modifier = Modifier.weight(1f),
                            )
                            if (!it.meta.isNullOrBlank()) {
                                Text(it.meta, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, color = faint)
                            }
                        }
                    }
                }
            }

            "Table" -> {
                Surface(
                    color = well,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, line),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column {
                        if (comp.headers.isNotEmpty()) {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp)) {
                                for (h in comp.headers) {
                                    Text(h.uppercase(), fontFamily = FontFamily.Monospace, fontSize = 10.sp, color = faint, modifier = Modifier.weight(1f))
                                }
                            }
                            HorizontalDivider(color = line)
                        }
                        for (row in comp.rows) {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp)) {
                                for (cell in row) {
                                    Text(cell, fontSize = 12.sp, color = ink, modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
            }

            "Diff" -> {
                Surface(
                    color = well,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, line),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column {
                        if (!comp.before.isNullOrBlank()) {
                            Text(
                                text = comp.before.lines().joinToString("\n") { "- $it" },
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                color = Color(0xFFF6957C),
                                modifier = Modifier.fillMaxWidth().background(bad.copy(alpha = 0.10f)).padding(8.dp),
                            )
                        }
                        if (!comp.after.isNullOrBlank()) {
                            Text(
                                text = comp.after.lines().joinToString("\n") { "+ $it" },
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                color = ink,
                                modifier = Modifier.fillMaxWidth().background(ink.copy(alpha = 0.05f)).padding(8.dp),
                            )
                        }
                    }
                }
            }

            "Code" -> {
                Surface(
                    color = well,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, line),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = comp.code ?: comp.text.orEmpty(),
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.5.sp,
                        color = ink,
                        modifier = Modifier.padding(10.dp),
                    )
                }
            }

            "Callout" -> {
                val barColor = if (comp.variant == "warn") warn else ink.copy(alpha = 0.4f)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(well)
                        .padding(10.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(Modifier.width(2.dp).height(18.dp).background(barColor))
                    Text(comp.text.orEmpty(), fontSize = 12.5.sp, color = dim)
                }
            }

            "TextInput", "TextArea" -> {
                val valStr = (comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value)?.toString().orEmpty()
                val isErr = comp.bind != null && comp.bind in missingFields
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    if (!comp.label.isNullOrBlank()) {
                        Text(
                            text = comp.label + if (comp.required) " *" else "",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            color = if (isErr) bad else dim,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(well)
                            .border(1.dp, if (isErr) bad else line, RoundedCornerShape(6.dp))
                            .padding(horizontal = 10.dp, vertical = if (comp.type == "TextArea") 8.dp else 9.dp),
                    ) {
                        if (valStr.isEmpty() && !comp.placeholder.isNullOrBlank()) {
                            Text(comp.placeholder, fontSize = 13.sp, color = faint)
                        }
                        BasicTextField(
                            value = valStr,
                            onValueChange = { next -> comp.bind?.let { updateBind(it, next) } },
                            enabled = !isReadOnly,
                            singleLine = comp.type == "TextInput",
                            minLines = if (comp.type == "TextArea") comp.rowsCount else 1,
                            textStyle = TextStyle(color = ink, fontSize = 13.sp, lineHeight = 18.sp),
                            cursorBrush = SolidColor(ink),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            "Select" -> {
                val valStr = (comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value)?.toString().orEmpty()
                val activeOpt = comp.options.firstOrNull { it.value == valStr }
                val isErr = comp.bind != null && comp.bind in missingFields
                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    if (!comp.label.isNullOrBlank()) {
                        Text(
                            text = comp.label + if (comp.required) " *" else "",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            color = if (isErr) bad else dim,
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(well)
                            .border(1.dp, if (isErr) bad else line, RoundedCornerShape(6.dp))
                            .clickable(enabled = !isReadOnly) { openSelectComp = comp }
                            .padding(horizontal = 10.dp, vertical = 9.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = activeOpt?.label ?: comp.placeholder ?: "Select…",
                            fontSize = 13.sp,
                            color = if (activeOpt != null) ink else faint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text("▾", fontSize = 12.sp, color = faint)
                    }
                }
            }

            "ChoicePills" -> {
                val rawVal = comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value
                val selected = if (comp.multiple) {
                    (rawVal as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
                } else {
                    rawVal?.toString()?.takeIf { it.isNotBlank() }?.let { listOf(it) }.orEmpty()
                }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (!comp.label.isNullOrBlank()) {
                        Text(comp.label, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        for (opt in comp.options) {
                            val on = opt.value in selected
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(if (on) ink else Color.Transparent)
                                    .border(1.dp, if (on) ink else line, RoundedCornerShape(6.dp))
                                    .clickable(enabled = !isReadOnly) {
                                        val b = comp.bind ?: return@clickable
                                        haptics.play(H.SELECTION)
                                        if (comp.multiple) {
                                            val next = if (on) selected - opt.value else selected + opt.value
                                            updateBind(b, next)
                                        } else {
                                            updateBind(b, opt.value)
                                        }
                                    }
                                    .padding(horizontal = 11.dp, vertical = 6.dp),
                            ) {
                                Text(
                                    text = opt.label,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (on) FontWeight.Medium else FontWeight.Normal,
                                    color = if (on) ground else dim,
                                )
                            }
                        }
                    }
                }
            }

            "Toggle" -> {
                val checked = (comp.bind?.let { A2UIParser.getPointer(data, it) } as? Boolean) ?: (comp.value as? Boolean) ?: false
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(comp.label.orEmpty(), fontSize = 13.sp, color = ink)
                    Switch(
                        checked = checked,
                        enabled = !isReadOnly,
                        onCheckedChange = { next -> comp.bind?.let { updateBind(it, next) } },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = ground,
                            checkedTrackColor = ink,
                            uncheckedThumbColor = dim,
                            uncheckedTrackColor = well,
                        ),
                    )
                }
            }

            "Slider" -> {
                val num = (comp.bind?.let { A2UIParser.getPointer(data, it) } ?: comp.value)?.toString()?.toFloatOrNull()
                    ?: comp.min.toFloat()
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(comp.label.orEmpty(), fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
                        Text("${num.roundToInt()}${comp.unit.orEmpty()}", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = ink)
                    }
                    Slider(
                        value = num.coerceIn(comp.min.toFloat(), comp.max.toFloat()),
                        onValueChange = { v -> comp.bind?.let { updateBind(it, v.roundToInt()) } },
                        enabled = !isReadOnly,
                        valueRange = comp.min.toFloat()..comp.max.toFloat(),
                        colors = SliderDefaults.colors(thumbColor = ink, activeTrackColor = ink, inactiveTrackColor = well),
                    )
                }
            }

            "TagInput" -> {
                val tags = (comp.bind?.let { A2UIParser.getPointer(data, it) } as? List<*>)?.mapNotNull { it?.toString() }.orEmpty()
                var draft by remember { mutableStateOf("") }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (!comp.label.isNullOrBlank()) {
                        Text(comp.label, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        for (t in tags) {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(4.dp))
                                    .background(well)
                                    .border(1.dp, line, RoundedCornerShape(4.dp))
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(t, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = ink)
                                if (!isReadOnly) {
                                    Text(
                                        "×",
                                        fontSize = 12.sp,
                                        color = faint,
                                        modifier = Modifier.clickable { comp.bind?.let { updateBind(it, tags - t) } },
                                    )
                                }
                            }
                        }
                    }
                    if (!isReadOnly) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .background(well)
                                .border(1.dp, line, RoundedCornerShape(6.dp))
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                        ) {
                            if (draft.isEmpty()) Text(comp.placeholder ?: "Add tag…", fontSize = 12.5.sp, color = faint)
                            BasicTextField(
                                value = draft,
                                onValueChange = { draft = it },
                                singleLine = true,
                                textStyle = TextStyle(color = ink, fontSize = 12.5.sp),
                                cursorBrush = SolidColor(ink),
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(onDone = {
                                    val clean = draft.trim()
                                    if (clean.isNotEmpty() && clean !in tags) {
                                        comp.bind?.let { updateBind(it, tags + clean) }
                                    }
                                    draft = ""
                                }),
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }

            "ActionBar" -> {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    HorizontalDivider(color = line)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    ) {
                        for (cid in comp.children) RenderNode(cid, depth + 1, nextVisited)
                    }
                }
            }

            "Button" -> {
                val isPrimary = comp.primary || comp.variant == "primary"
                val isDanger = comp.variant == "danger"
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (isPrimary) ink else Color.Transparent)
                        .border(
                            1.dp,
                            when {
                                isPrimary -> ink
                                isDanger -> bad.copy(alpha = 0.5f)
                                else -> line
                            },
                            RoundedCornerShape(6.dp),
                        )
                        .clickable(enabled = !isReadOnly && !comp.disabled) { triggerAction(comp.action) }
                        .padding(horizontal = 14.dp, vertical = 9.dp),
                ) {
                    Text(
                        text = comp.label ?: comp.text ?: "Continue",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = when {
                            isPrimary -> ground
                            isDanger -> bad
                            else -> ink
                        },
                    )
                }
            }

            else -> {
                for (cid in comp.children) RenderNode(cid, depth + 1, nextVisited)
            }
        }
    }

    // Main minimal Singularity monochrome surface
    Surface(
        color = sheet,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, line),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(warn))
                    Text(
                        text = model.title ?: "Interactive",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Copy",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                        modifier = Modifier.clickable {
                            val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            cm?.setPrimaryClip(ClipData.newPlainText("A2UI", A2UIParser.toMarkdown(model, data)))
                            onToast?.invoke("Copied")
                        },
                    )
                    Text(
                        text = if (showJson) "UI" else "JSON",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = if (showJson) ink else faint,
                        modifier = Modifier.clickable { showJson = !showJson },
                    )
                    Text(
                        text = if (collapsed) "Show" else "Hide",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                        modifier = Modifier.clickable { collapsed = !collapsed },
                    )
                }
            }

            if (!collapsed) {
                HorizontalDivider(color = line)
                Box(Modifier.fillMaxWidth().padding(14.dp)) {
                    if (showJson) {
                        Text(raw, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
                    } else {
                        RenderNode(model.root, 0, emptySet())
                    }
                }
            }
        }
    }

    // Native OrionSheet for Select inputs
    val selComp = openSelectComp
    if (selComp != null) {
        val currentVal = selComp.bind?.let { A2UIParser.getPointer(data, it)?.toString() }.orEmpty()
        OrionSheet(
            onDismiss = { openSelectComp = null },
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (!selComp.label.isNullOrBlank()) {
                    Text(
                        text = selComp.label,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        modifier = Modifier.padding(bottom = 6.dp),
                    )
                }
                for (opt: A2UIOption in selComp.options) {
                    val on = opt.value == currentVal
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (on) well else Color.Transparent)
                            .clickable {
                                selComp.bind?.let { updateBind(it, opt.value) }
                                haptics.play(H.SELECTION)
                                openSelectComp = null
                            }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = opt.label,
                            fontSize = 14.sp,
                            fontWeight = if (on) FontWeight.Medium else FontWeight.Normal,
                            color = ink,
                        )
                        if (on) Text("✓", fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = ink)
                    }
                }
            }
        }
    }
}
