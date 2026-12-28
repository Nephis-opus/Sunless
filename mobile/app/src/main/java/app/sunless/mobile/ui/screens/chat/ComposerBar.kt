package app.sunless.mobile.ui.screens.chat

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import coil3.compose.AsyncImage
import java.io.File
import kotlin.math.max

@Composable
fun ComposerBar(
    draft: String,
    onDraftChange: (String) -> Unit,
    attachments: List<Attachment>,
    onRemoveAttachment: (String) -> Unit,
    crewIds: List<String>,
    agents: List<AgentConfig>,
    readyIds: Set<String>,
    access: Access,
    arenaMode: Boolean,
    busy: Boolean,
    activePackId: String?,
    thinkingLabel: String? = null,
    unavailableCount: Int = 0,
    hasWorkspaceFolder: Boolean = false,
    inputFocused: Boolean,
    onInputFocusChange: (Boolean) -> Unit,
    keepExpanded: Boolean,
    suspendImeCollapse: Boolean,
    onOpenPlus: () -> Unit,
    onOpenCrew: () -> Unit,
    onOpenThinking: () -> Unit = {},
    onOpenAccess: () -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHaptics.current
    val focusManager = LocalFocusManager.current
    val density = LocalDensity.current

    val ink = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.38f)
    val ground = MaterialTheme.colorScheme.background
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline
    val bad = MaterialTheme.colorScheme.error

    var tfv by remember { mutableStateOf(TextFieldValue(draft, TextRange(draft.length))) }
    if (tfv.text != draft) {
        tfv = TextFieldValue(draft, TextRange(draft.length))
    }

    val imeBottom = WindowInsets.ime.getBottom(density)
    val isImeVisible = imeBottom > 0
    var wasImeVisible by remember { mutableStateOf(false) }

    LaunchedEffect(isImeVisible, suspendImeCollapse) {
        if (isImeVisible) {
            wasImeVisible = true
        } else if (wasImeVisible && !suspendImeCollapse) {
            wasImeVisible = false
            if (inputFocused) {
                focusManager.clearFocus()
            }
        }
    }

    BackHandler(enabled = inputFocused && !suspendImeCollapse) {
        focusManager.clearFocus()
    }

    val agentById = remember(agents) { agents.associateBy { it.id } }
    val crewAgents = remember(crewIds, agentById) {
        crewIds.mapNotNull { agentById[it] }
    }

    val cursorPos = tfv.selection.end.coerceIn(0, tfv.text.length)
    val suggestions = remember(tfv.text, cursorPos, crewIds, agents, readyIds, activePackId) {
        computeComposerSuggestions(
            text = tfv.text,
            cursor = cursorPos,
            crew = crewIds,
            agents = agents,
            readyIds = readyIds,
            packs = CatalogDefaults.packs,
            activePackId = activePackId,
        )
    }

    val isShell = draft.startsWith("!")
    val canSend = draft.isNotBlank() || attachments.isNotEmpty()
    val showStop = busy && !canSend
    val expanded = inputFocused || keepExpanded
    val showThinkPill = expanded && !isShell && thinkingLabel != null

    val leadShort = crewAgents.firstOrNull()?.short ?: "crew"
    val placeholder = when {
        isShell -> if (hasWorkspaceFolder) "Shell command in attached folder\u2026" else "Attach a folder first, or type !pwd"
        attachments.isNotEmpty() && draft.isEmpty() -> "Add a note, or send attached files"
        arenaMode -> "Ask ${crewAgents.size} agents side by side…"
        crewAgents.size <= 1 -> "Message $leadShort…"
        else -> "Message the crew…"
    }

    val softPillFill = ink.copy(alpha = 0.08f)
    val gapPx = with(density) { 6.dp.roundToPx() }
    val rowGapPx = with(density) { 8.dp.roundToPx() }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Floating @mention & /playbook autocomplete list above composer
        AnimatedVisibility(
            visible = suggestions.isNotEmpty(),
            enter = expandVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeIn(tween(150)),
            exit = shrinkVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeOut(tween(110)),
        ) {
            Surface(
                color = sheet,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, line2),
                tonalElevation = 0.dp,
                shadowElevation = 0.dp,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 216.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    suggestions.forEachIndexed { idx, sug ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    haptics.play(H.SELECTION)
                                    val end = tfv.selection.end.coerceIn(0, tfv.text.length)
                                    val start = sug.replaceStart.coerceIn(0, end)
                                    val nextText = tfv.text.substring(0, start) + sug.insert + tfv.text.substring(end)
                                    val pos = start + sug.insert.length
                                    tfv = TextFieldValue(nextText, TextRange(pos))
                                    onDraftChange(nextText)
                                }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(9.dp),
                        ) {
                            if (sug.mark != null) {
                                BrandMark(
                                    mark = sug.mark,
                                    size = 14.dp,
                                    monochromeTint = brandMonochromeTint(sug.mark, ink),
                                )
                            } else {
                                Text(
                                    text = "/",
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = dim,
                                )
                            }
                            Text(
                                text = sug.label,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = ink,
                            )
                            Text(
                                text = sug.hint,
                                fontSize = 12.sp,
                                color = dim,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (idx < suggestions.lastIndex) {
                            HorizontalDivider(thickness = 1.dp, color = line)
                        }
                    }
                }
            }
        }

        // Main Composer Surface — seamless 1-row resting <-> 2-row active card with NO separator line or boxed button outlines
        Surface(
            color = well,
            shape = RoundedCornerShape(if (expanded || attachments.isNotEmpty()) 22.dp else 26.dp),
            border = BorderStroke(1.dp, line),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier
                .fillMaxWidth()
                .animateContentSize(animationSpec = MaterialTheme.motionScheme.defaultSpatialSpec()),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // Attached photos/files preview strip
                AnimatedVisibility(
                    visible = attachments.isNotEmpty(),
                    enter = expandVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeIn(tween(160)),
                    exit = shrinkVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeOut(tween(110)),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 4.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        attachments.forEach { att ->
                            ComposerAttachmentChip(
                                attachment = att,
                                ink = ink,
                                dim = dim,
                                sheet = sheet,
                                line = line,
                                onRemove = {
                                    haptics.play(H.SELECTION)
                                    onRemoveAttachment(att.id)
                                },
                            )
                        }
                    }
                }

                // Single persistent Layout keeping BasicTextField mounted across resting <-> active transitions (zero focus loss)
                Layout(
                    modifier = Modifier.fillMaxWidth(),
                    content = {
                        // 1. Clean Multiline Input Field
                        Box(
                            modifier = Modifier
                                .layoutId("input")
                                .heightIn(min = 34.dp, max = 148.dp)
                                .padding(horizontal = 6.dp, vertical = 6.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            if (tfv.text.isEmpty()) {
                                Text(
                                    text = placeholder,
                                    fontSize = 15.sp,
                                    lineHeight = 20.sp,
                                    color = faint,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            BasicTextField(
                                value = tfv,
                                onValueChange = { next ->
                                    tfv = next
                                    if (next.text != draft) {
                                        onDraftChange(next.text)
                                    }
                                },
                                textStyle = TextStyle(
                                    fontFamily = FontFamily.SansSerif,
                                    fontSize = 15.sp,
                                    lineHeight = 20.sp,
                                    color = ink,
                                ),
                                cursorBrush = SolidColor(ink),
                                keyboardOptions = KeyboardOptions(
                                    capitalization = KeyboardCapitalization.Sentences,
                                ),
                                maxLines = 6,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .onFocusChanged { focus ->
                                        if (!focus.isFocused) wasImeVisible = false
                                        onInputFocusChange(focus.isFocused)
                                    },
                            )
                        }

                        // 2. Soft Circular + Trigger (unboxed)
                        Box(
                            modifier = Modifier
                                .layoutId("plus")
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(softPillFill)
                                .clickable(role = Role.Button) {
                                    haptics.play(H.SELECTION)
                                    onOpenPlus()
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Sym.Add,
                                contentDescription = "Add photos, files, Side by side, or folder",
                                tint = ink,
                                modifier = Modifier.size(17.dp),
                            )
                        }

                        // 3. Soft Pill Agent/Model Selector OR Shell Indicator (only shown when active; zero box border)
                        if (isShell) {
                            Row(
                                modifier = Modifier
                                    .layoutId("agents")
                                    .height(34.dp)
                                    .alpha(if (expanded) 1f else 0f)
                                    .clip(CircleShape)
                                    .background(softPillFill)
                                    .padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                Icon(
                                    imageVector = Sym.Cpu,
                                    contentDescription = null,
                                    tint = ink,
                                    modifier = Modifier.size(12.dp),
                                )
                                Text(
                                    text = if (hasWorkspaceFolder) "Runs on folder" else "No folder",
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.5.sp,
                                    color = if (hasWorkspaceFolder) ink else bad,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        } else {
                            Row(
                                modifier = Modifier
                                    .layoutId("agents")
                                    .height(34.dp)
                                    .alpha(if (expanded) 1f else 0f)
                                    .clip(CircleShape)
                                    .background(softPillFill)
                                    .clickable(enabled = expanded, role = Role.Button) {
                                        haptics.play(H.SELECTION)
                                        onOpenCrew()
                                    }
                                    .padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy((-4).dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    crewAgents.take(4).forEach { ag ->
                                        Box(
                                            modifier = Modifier
                                                .size(17.dp)
                                                .clip(CircleShape)
                                                .background(well),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            BrandMark(
                                                mark = ag.mark,
                                                size = 11.5.dp,
                                                monochromeTint = brandMonochromeTint(ag.mark, ink),
                                            )
                                        }
                                    }
                                }
                                Text(
                                    text = if (crewAgents.size == 1) crewAgents.first().short else "${crewAgents.size} agents",
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f, fill = false),
                                )
                                if (unavailableCount > 0) {
                                    Text(
                                        text = "$unavailableCount!",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = bad,
                                    )
                                }
                                Icon(
                                    imageVector = Sym.ChevronDown,
                                    contentDescription = "Choose agents and models",
                                    tint = dim,
                                    modifier = Modifier.size(11.dp),
                                )
                            }
                        }

                        // 3b. Soft Pill Thinking Depth Trigger (shown when expanded & model supports variable effort)
                        Row(
                            modifier = Modifier
                                .layoutId("think")
                                .height(34.dp)
                                .alpha(if (showThinkPill) 1f else 0f)
                                .clip(CircleShape)
                                .background(softPillFill)
                                .clickable(enabled = showThinkPill, role = Role.Button) {
                                    haptics.play(H.SELECTION)
                                    onOpenThinking()
                                }
                                .padding(horizontal = 9.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Sym.Sparkles,
                                contentDescription = null,
                                tint = ink,
                                modifier = Modifier.size(12.dp),
                            )
                            Text(
                                text = thinkingLabel ?: "Think",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = ink,
                                maxLines = 1,
                            )
                            Icon(
                                imageVector = Sym.ChevronDown,
                                contentDescription = "Thinking depth",
                                tint = faint,
                                modifier = Modifier.size(10.dp),
                            )
                        }

                        // 4. Soft Pill Access Mode Trigger (unboxed; replaces voice icon)
                        Row(
                            modifier = Modifier
                                .layoutId("access")
                                .height(34.dp)
                                .clip(CircleShape)
                                .background(softPillFill)
                                .clickable(role = Role.Button) {
                                    haptics.play(H.SELECTION)
                                    onOpenAccess()
                                }
                                .padding(horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            ModeIcon(
                                access = access,
                                size = 13.dp,
                                normalTint = ink,
                                badTint = bad,
                            )
                            Text(
                                text = shortAccessLabel(access),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = if (access == Access.FULL) bad else dim,
                                maxLines = 1,
                            )
                            Icon(
                                imageVector = Sym.ChevronDown,
                                contentDescription = "Change access mode",
                                tint = faint,
                                modifier = Modifier.size(10.dp),
                            )
                        }

                        // 5. Circular Send ↑ / Stop ■ (highlights solid --ink ONLY when draft/attachments non-empty)
                        if (showStop) {
                            Box(
                                modifier = Modifier
                                    .layoutId("send")
                                    .size(34.dp)
                                    .clip(CircleShape)
                                    .background(softPillFill)
                                    .clickable(role = Role.Button) {
                                        haptics.play(H.WARNING)
                                        onStop()
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = Sym.Stop,
                                    contentDescription = "Stop",
                                    tint = ink,
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                        } else {
                            Box(
                                modifier = Modifier
                                    .layoutId("send")
                                    .size(34.dp)
                                    .clip(CircleShape)
                                    .background(if (canSend) ink else ink.copy(alpha = 0.12f))
                                    .clickable(enabled = canSend, role = Role.Button) {
                                        haptics.play(H.CONFIRM)
                                        focusManager.clearFocus()
                                        onSend()
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = Sym.Up,
                                    contentDescription = "Send",
                                    tint = if (canSend) ground else ink.copy(alpha = 0.34f),
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    },
                ) { measurables, constraints ->
                    val maxW = constraints.maxWidth
                    val childConstraints = Constraints(minWidth = 0, maxWidth = maxW)

                    val inputM = measurables.first { it.layoutId == "input" }
                    val plusM = measurables.first { it.layoutId == "plus" }
                    val accessM = measurables.first { it.layoutId == "access" }
                    val sendM = measurables.first { it.layoutId == "send" }
                    val agentsM = measurables.first { it.layoutId == "agents" }
                    val thinkM = measurables.first { it.layoutId == "think" }

                    val plusP = plusM.measure(childConstraints)
                    val accessP = accessM.measure(childConstraints)
                    val sendP = sendM.measure(childConstraints)

                    if (!expanded) {
                        // Resting 1-row: [+] [input...] [Access] [Send]
                        val usedW = plusP.width + accessP.width + sendP.width + gapPx * 3
                        val availInputW = max(1, maxW - usedW)
                        val inputP = inputM.measure(Constraints(minWidth = availInputW, maxWidth = availInputW))

                        val totalH = maxOf(inputP.height, plusP.height, accessP.height, sendP.height)
                        layout(maxW, totalH) {
                            plusP.placeRelative(0, totalH - plusP.height)
                            inputP.placeRelative(plusP.width + gapPx, (totalH - inputP.height) / 2)
                            sendP.placeRelative(maxW - sendP.width, totalH - sendP.height)
                            accessP.placeRelative(maxW - sendP.width - gapPx - accessP.width, totalH - accessP.height)
                        }
                    } else {
                        // Focused 2-row: Top clean full-width [input], Bottom [+] [agents] [think?] ... [Access] [Send]
                        val inputP = inputM.measure(Constraints(minWidth = maxW, maxWidth = maxW))
                        val rightGroupW = accessP.width + gapPx + sendP.width
                        val midAvail = max(0, maxW - plusP.width - gapPx - rightGroupW - gapPx)
                        val thinkP = if (showThinkPill) {
                            thinkM.measure(Constraints(minWidth = 0, maxWidth = midAvail))
                        } else null
                        val availAgentsW = if (thinkP != null) {
                            max(0, midAvail - thinkP.width - gapPx)
                        } else midAvail
                        val agentsP = agentsM.measure(Constraints(minWidth = 0, maxWidth = availAgentsW))

                        val row2H = maxOf(plusP.height, agentsP.height, thinkP?.height ?: 0, accessP.height, sendP.height)
                        val row2Top = inputP.height + rowGapPx
                        val totalH = row2Top + row2H

                        layout(maxW, totalH) {
                            inputP.placeRelative(0, 0)
                            plusP.placeRelative(0, row2Top + (row2H - plusP.height) / 2)
                            agentsP.placeRelative(plusP.width + gapPx, row2Top + (row2H - agentsP.height) / 2)
                            thinkP?.placeRelative(
                                plusP.width + gapPx + agentsP.width + gapPx,
                                row2Top + (row2H - thinkP.height) / 2,
                            )
                            sendP.placeRelative(maxW - sendP.width, row2Top + (row2H - sendP.height) / 2)
                            accessP.placeRelative(
                                maxW - sendP.width - gapPx - accessP.width,
                                row2Top + (row2H - accessP.height) / 2,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ComposerAttachmentChip(
    attachment: Attachment,
    ink: Color,
    dim: Color,
    sheet: Color,
    line: Color,
    onRemove: () -> Unit,
) {
    val file = remember(attachment.localPath) { File(attachment.localPath) }
    val ext = remember(attachment.name) {
        attachment.name.substringAfterLast('.', "FILE").uppercase().take(4)
    }

    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(sheet)
            .border(1.dp, line, RoundedCornerShape(10.dp))
            .padding(start = 4.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (attachment.isImage && file.exists()) {
            AsyncImage(
                model = file,
                contentDescription = attachment.name,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(6.dp)),
            )
        } else {
            Box(
                modifier = Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(ink.copy(alpha = 0.08f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = ext,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
            }
        }
        Column(modifier = Modifier.widthIn(max = 128.dp)) {
            Text(
                text = attachment.name,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val sz = formatCompactSize(attachment.sizeBytes)
            if (sz.isNotEmpty()) {
                Text(
                    text = sz,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                    color = dim,
                )
            }
        }
        Box(
            modifier = Modifier
                .size(20.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Sym.Close,
                contentDescription = "Remove ${attachment.name}",
                tint = dim,
                modifier = Modifier.size(12.dp),
            )
        }
    }
}
