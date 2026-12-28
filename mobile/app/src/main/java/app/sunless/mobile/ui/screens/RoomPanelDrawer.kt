package app.sunless.mobile.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Ledger
import app.sunless.mobile.data.MemoryBlock
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.data.Settings
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.engine.WorkspaceEntry
import app.sunless.mobile.engine.WorkspaceExplorer
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.Sym
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

/**
 * 1:1 Android port of HySails Desktop's chat right sidebar (`Panel`, `Field`, `Crew`,
 * `Progress`, `Memory`, `Receipt`, and `CacheClock` in `src/views/Room.tsx`).
 */
@Composable
fun RoomPanelDrawer(
    room: RoomMeta,
    events: List<RoomEvent>,
    runtime: RoomRuntime,
    agents: List<AgentConfig>,
    readyAgentIds: Set<String>,
    ledger: Ledger,
    settings: Settings,
    visible: Boolean,
    showCloseButton: Boolean,
    onClose: () -> Unit,
    onUpdateBlock: (blockId: String, newText: String?) -> Unit,
    onSetWorkspace: (Uri) -> Unit = {},
    onToast: (String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val ctx = LocalContext.current
    val haptics = LocalHaptics.current
    val ground = MaterialTheme.colorScheme.background
    val well = MaterialTheme.colorScheme.surfaceContainer
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.38f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val warn = MaterialTheme.colorScheme.secondary

    val effectiveTreeUri = room.workspaceUri ?: settings.defaultWorkspaceUri
    val effectiveTreeLabel = room.workspaceLabel ?: settings.defaultWorkspaceLabel
    var openedFile by remember(room.id, effectiveTreeUri) { mutableStateOf<WorkspaceEntry?>(null) }
    var treeRefreshSignal by remember(room.id, effectiveTreeUri) { mutableIntStateOf(0) }

    val treeLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            runCatching { ctx.contentResolver.takePersistableUriPermission(uri, flags) }
            onSetWorkspace(uri)
        }
    }

    val crewConfigs = remember(room.crew, agents) {
        room.crew.mapNotNull { id -> agents.firstOrNull { it.id == id } }
    }
    val planSteps = remember(events, crewConfigs) {
        RoomPlanLogic.extractPlan(events, crewConfigs)
    }
    val sortedBlocks = remember(room.blocks) {
        RoomPlanLogic.sortMemoryBlocks(room.blocks)
    }
    val receipt = remember(events) {
        RoomPlanLogic.buildReceipt(events)
    }
    val panelStatus = remember(runtime.pending, runtime.turns, events.size) {
        RoomPlanLogic.panelStatus(runtime.pending, runtime.turns, events.isNotEmpty())
    }

    val hasWarmCaches = remember(receipt) {
        receipt.rows.any { it.lastCacheAt > 0L }
    }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(visible, hasWarmCaches) {
        nowMs = System.currentTimeMillis()
        if (!visible || !hasWarmCaches) return@LaunchedEffect
        while (true) {
            delay(1_000L)
            nowMs = System.currentTimeMillis()
        }
    }

    var expandedBlockId by remember(room.id) { mutableStateOf<String?>(null) }
    var editingBlockId by remember(room.id) { mutableStateOf<String?>(null) }
    var editDraft by remember(room.id) { mutableStateOf("") }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ground)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        // Header row: status dot + status caption + trailing close icon
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val dotColor by animateColorAsState(
                targetValue = when (panelStatus.tone) {
                    PanelStatusTone.WAIT -> warn
                    PanelStatusTone.RUN -> ink
                    PanelStatusTone.IDLE -> faint
                },
                animationSpec = tween(220),
                label = "panelStatusDot",
            )
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(dotColor),
            )
            Text(
                text = panelStatus.label,
                color = if (panelStatus.tone == PanelStatusTone.WAIT) warn else dim,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (showCloseButton) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button, onClick = {
                            haptics.play(H.LIGHT)
                            onClose()
                        }),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Sym.Close,
                        contentDescription = "Close room details",
                        tint = dim,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }

        HorizontalDivider(color = line, thickness = 1.dp)

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // 1. Workspace worktree file explorer at the very top
            WorkspaceTreeSection(
                roomId = room.id,
                treeUri = effectiveTreeUri,
                workspaceLabel = effectiveTreeLabel,
                visible = visible,
                refreshSignal = treeRefreshSignal,
                onPickFolder = { treeLauncher.launch(null) },
                onOpenFile = { entry -> openedFile = entry },
                onRenameEntrySync = { oldPath, renamed ->
                    openedFile = openedFile?.let { cur ->
                        val nextRel = WorkspaceExplorer.replacePathPrefix(cur.relativePath, oldPath, renamed.relativePath)
                        if (nextRel != cur.relativePath) {
                            cur.copy(
                                name = if (cur.relativePath == oldPath) renamed.name else cur.name,
                                relativePath = nextRel,
                            )
                        } else cur
                    }
                },
                onToast = onToast,
            )

            HorizontalDivider(color = line, thickness = 1.dp)

            // 2. Living ASCII Field
            RoomAsciiField(
                crew = crewConfigs,
                activeWho = runtime.turns.firstOrNull()?.who,
                hold = runtime.pending != null,
                running = runtime.turns.isNotEmpty(),
                visible = visible,
                well = well,
                line = line,
                ink = ink,
                warn = warn,
                faint = faint,
            )

            // 2. Crew section
            PanelSection(
                title = "Crew",
                trailing = crewConfigs.size.toString(),
                ink = ink,
                faint = faint,
                line = line,
            ) {
                if (crewConfigs.isEmpty()) {
                    Text(
                        text = "No crew selected yet.",
                        color = faint,
                        fontSize = 12.sp,
                    )
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        crewConfigs.forEachIndexed { idx, a ->
                            val isMain = idx == 0
                            val liveTurn = runtime.turns.firstOrNull { it.who == a.id }
                            val spentRecord = ledger.spent[a.id]
                            val spentPaused = spentRecord != null && spentRecord.until > nowMs
                            val isReady = a.id in readyAgentIds
                            val todayUsage = ledger.today[a.id]
                            val todayTok = todayUsage?.let {
                                it.input + it.output + it.cached + it.written
                            } ?: 0L
                            val todayCost = todayUsage?.cost ?: 0.0
                            val budget = settings.budgets[a.id] ?: 0.0

                            val waitingForThis = runtime.pending != null &&
                                runtime.pending.who.equals(a.short, ignoreCase = true)

                            val primaryState = when {
                                waitingForThis -> "Waiting for your OK"
                                liveTurn != null && isMain && crewConfigs.size > 1 -> "Main, working"
                                liveTurn != null -> "Working"
                                spentPaused -> spentRecord.reason.ifBlank { "Paused" }
                                !a.enabled -> "Disabled"
                                !isReady -> "Needs setup"
                                isMain && crewConfigs.size > 1 -> "Main"
                                else -> "On call"
                            }
                            val statusParts = buildList {
                                add(primaryState)
                                if (todayTok > 0L) {
                                    add("${RoomPlanLogic.formatTokens(todayTok)} tok")
                                    if (todayCost > 0.0) {
                                        add(RoomPlanLogic.formatCost(todayCost))
                                    }
                                }
                            }

                            val muted = !a.enabled || !isReady || spentPaused

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                BrandMark(
                                    mark = a.mark,
                                    size = 18.dp,
                                    monochromeTint = if (muted) faint else null,
                                )
                                Column(
                                    modifier = Modifier.weight(1f),
                                    verticalArrangement = Arrangement.spacedBy(1.dp),
                                ) {
                                    Text(
                                        text = a.short,
                                        color = if (muted) dim else ink,
                                        fontSize = 13.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = statusParts.joinToString(" · "),
                                        color = when {
                                            waitingForThis -> warn
                                            liveTurn != null -> ink.copy(alpha = 0.78f)
                                            else -> faint
                                        },
                                        fontSize = 11.5.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (budget > 0.0) {
                                    BudgetMeter(spent = todayCost, budget = budget)
                                }
                            }
                        }
                    }
                }
            }

            // 3. Progress section (checklist steps)
            if (planSteps.isNotEmpty()) {
                val doneCount = planSteps.count { it.done }
                PanelSection(
                    title = "Progress",
                    trailing = "$doneCount of ${planSteps.size}",
                    ink = ink,
                    faint = faint,
                    line = line,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            planSteps.forEach { step ->
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(4.dp)
                                        .clip(RoundedCornerShape(2.dp))
                                        .background(if (step.done) ink else ink.copy(alpha = 0.14f)),
                                )
                            }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            planSteps.forEach { step ->
                                val ownerShort = agents.firstOrNull { it.id == step.who }?.short ?: step.who
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.Top,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                ) {
                                    Text(
                                        text = if (step.done) "■" else "□",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                        color = if (step.done) ink else faint,
                                        modifier = Modifier.padding(top = 1.dp),
                                    )
                                    Text(
                                        text = step.text,
                                        color = if (step.done) dim else ink,
                                        fontSize = 12.sp,
                                        lineHeight = 16.sp,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (ownerShort.isNotBlank()) {
                                        Text(
                                            text = ownerShort,
                                            fontFamily = FontFamily.Monospace,
                                            fontSize = 10.5.sp,
                                            color = faint,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 4. Shared memory section
            val totalMemoryTokens = remember(sortedBlocks) {
                sortedBlocks.sumOf { RoomPlanLogic.estimateTokens(it.text) }.toLong()
            }
            val savedTokens = remember(room.savedFull, room.savedSent) {
                RoomPlanLogic.savedDeltaTokens(room.savedFull, room.savedSent)
            }
            PanelSection(
                title = "Shared memory",
                trailing = "${RoomPlanLogic.formatTokens(totalMemoryTokens)} tok",
                ink = ink,
                faint = faint,
                line = line,
            ) {
                if (sortedBlocks.isEmpty()) {
                    Text(
                        text = "The brief, answers between agents, changed files and your decisions collect here. Pin any message to add it.",
                        color = faint,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                } else {
                    val behindSummaryIds = remember(sortedBlocks, room.crew, room.seen) {
                        room.crew.filter { cid ->
                            sortedBlocks.any { b -> room.seen[cid]?.get(b.id) != b.v }
                        }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        sortedBlocks.forEach { block ->
                            val expanded = expandedBlockId == block.id
                            val editing = editingBlockId == block.id
                            val behindIds = RoomPlanLogic.behindCrewIds(block, room.crew, room.seen)
                            val blockTok = RoomPlanLogic.estimateTokens(block.text)
                            val editable = !block.title.equals("files", ignoreCase = true)
                            val removable = !block.title.equals("brief", ignoreCase = true)

                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(well.copy(alpha = 0.65f))
                                    .border(1.dp, line, RoundedCornerShape(8.dp))
                                    .clickable(enabled = !editing, role = Role.Button) {
                                        haptics.play(H.SELECTION)
                                        expandedBlockId = if (expanded) null else block.id
                                    }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        text = block.title,
                                        color = ink,
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Text(
                                        text = "~$blockTok tok",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.5.sp,
                                        color = faint,
                                    )
                                    if (behindIds.isEmpty()) {
                                        Text(
                                            text = "current",
                                            fontFamily = FontFamily.Monospace,
                                            fontSize = 10.5.sp,
                                            color = faint,
                                        )
                                    } else {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                                        ) {
                                            behindIds.take(3).forEach { cid ->
                                                val mark = agents.firstOrNull { it.id == cid }?.mark ?: cid
                                                BrandMark(mark = mark, size = 11.dp)
                                            }
                                            Text(
                                                text = "behind",
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 10.5.sp,
                                                color = warn,
                                            )
                                        }
                                    }
                                }

                                AnimatedVisibility(visible = expanded) {
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        if (editing) {
                                            BasicTextField(
                                                value = editDraft,
                                                onValueChange = { editDraft = it },
                                                textStyle = TextStyle(
                                                    color = ink,
                                                    fontSize = 12.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    lineHeight = 16.sp,
                                                ),
                                                cursorBrush = SolidColor(ink),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(6.dp))
                                                    .background(ground)
                                                    .border(1.dp, ink.copy(alpha = 0.25f), RoundedCornerShape(6.dp))
                                                    .padding(8.dp),
                                            )
                                            Row(
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            ) {
                                                PanelMiniAction(
                                                    label = "Save",
                                                    color = ink,
                                                    border = ink.copy(alpha = 0.45f),
                                                    onClick = {
                                                        haptics.play(H.LIGHT)
                                                        onUpdateBlock(block.id, editDraft)
                                                        editingBlockId = null
                                                    },
                                                )
                                                PanelMiniAction(
                                                    label = "Cancel",
                                                    color = dim,
                                                    border = line,
                                                    onClick = { editingBlockId = null },
                                                )
                                            }
                                        } else {
                                            Text(
                                                text = block.text,
                                                color = dim,
                                                fontSize = 12.sp,
                                                lineHeight = 17.sp,
                                            )
                                            if (editable || removable) {
                                                Row(
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                ) {
                                                    if (editable) {
                                                        PanelMiniAction(
                                                            label = "Edit",
                                                            color = ink,
                                                            border = line,
                                                            onClick = {
                                                                haptics.play(H.LIGHT)
                                                                editDraft = block.text
                                                                editingBlockId = block.id
                                                            },
                                                        )
                                                    }
                                                    if (removable) {
                                                        PanelMiniAction(
                                                            label = "Remove",
                                                            color = warn,
                                                            border = line,
                                                            onClick = {
                                                                haptics.play(H.LIGHT)
                                                                onUpdateBlock(block.id, null)
                                                                if (expandedBlockId == block.id) expandedBlockId = null
                                                            },
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        if (behindSummaryIds.isNotEmpty() || savedTokens > 0L) {
                            val behindNames = behindSummaryIds.mapNotNull { id ->
                                agents.firstOrNull { it.id == id }?.short
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                if (behindNames.isNotEmpty()) {
                                    Text(
                                        text = "${behindNames.joinToString(", ")} will sync on next turn",
                                        color = faint,
                                        fontSize = 11.sp,
                                    )
                                }
                                if (savedTokens > 0L) {
                                    Text(
                                        text = "Delta sync saved ~${RoomPlanLogic.formatTokens(savedTokens)} tok",
                                        fontFamily = FontFamily.Monospace,
                                        color = faint,
                                        fontSize = 11.sp,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 5. Receipt section
            if (receipt.rows.isNotEmpty()) {
                PanelSection(
                    title = "Receipt",
                    trailing = RoomPlanLogic.formatCost(receipt.totalCost),
                    ink = ink,
                    faint = faint,
                    line = line,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                        receipt.rows.forEach { row ->
                            val agent = agents.firstOrNull { it.id == row.agentId }
                            val short = agent?.short ?: row.agentId
                            val mark = agent?.mark ?: row.agentId
                            val elapsedCache = nowMs - row.lastCacheAt
                            val cacheRemaining = if (row.lastCacheAt > 0L && elapsedCache in 0L until RoomPlanLogic.CACHE_TTL_MS) {
                                RoomPlanLogic.CACHE_TTL_MS - elapsedCache
                            } else {
                                0L
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    BrandMark(mark = mark, size = 15.dp)
                                    Text(
                                        text = short,
                                        color = ink,
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Text(
                                        text = "${row.turns}t · ${RoomPlanLogic.formatSeconds(row.ms)} · ${RoomPlanLogic.formatTokens(row.tokens)}",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.5.sp,
                                        color = faint,
                                    )
                                    Text(
                                        text = RoomPlanLogic.formatCost(row.cost),
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = if (row.cost > 0.0) ink else faint,
                                    )
                                }
                                if (cacheRemaining > 0L) {
                                    val frac = (cacheRemaining.toFloat() / RoomPlanLogic.CACHE_TTL_MS).coerceIn(0f, 1f)
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(start = 23.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(
                                            text = "cache ${RoomPlanLogic.formatMmSs(cacheRemaining)}",
                                            fontFamily = FontFamily.Monospace,
                                            fontSize = 10.sp,
                                            color = faint,
                                        )
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .height(3.dp)
                                                .clip(RoundedCornerShape(2.dp))
                                                .background(well),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxWidth(frac)
                                                    .height(3.dp)
                                                    .clip(RoundedCornerShape(2.dp))
                                                    .background(ink.copy(alpha = 0.55f)),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        if (savedTokens > 0L) {
                            Text(
                                text = "Shared memory kept ~${RoomPlanLogic.formatTokens(savedTokens)} tok from repeating",
                                color = faint,
                                fontSize = 11.sp,
                            )
                        }
                    }
                }
            }
        }
    }

    val currentUri = effectiveTreeUri
    val currentFile = openedFile
    if (currentUri != null && currentFile != null) {
        WorkspaceFileSheet(
            treeUri = currentUri,
            entry = currentFile,
            onDismiss = { openedFile = null },
            onSaved = { treeRefreshSignal += 1 },
            onEntryRenamed = { updated ->
                openedFile = updated
                treeRefreshSignal += 1
            },
            onToast = onToast,
        )
    }
}

@Composable
private fun PanelSection(
    title: String,
    trailing: String,
    ink: Color,
    faint: Color,
    line: Color,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(color = line, thickness = 1.dp)
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = title,
                color = ink,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            if (trailing.isNotBlank()) {
                Text(
                    text = trailing,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    color = faint,
                )
            }
        }
        content()
    }
}

@Composable
private fun PanelMiniAction(
    label: String,
    color: Color,
    border: Color,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .border(1.dp, border, RoundedCornerShape(6.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 9.dp, vertical = 4.dp),
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = color,
        )
    }
}

/**
 * Interactive living ASCII wave field matching PC `Field` (`src/ui/Field.tsx`):
 * spatial crew sources with per-agent alphabets, brighter focus on active speakers,
 * slow amber ripple when holding for approval, and calm static fallback under `LocalCalm`.
 */
@Composable
private fun RoomAsciiField(
    crew: List<AgentConfig>,
    activeWho: String?,
    hold: Boolean,
    running: Boolean,
    visible: Boolean,
    well: Color,
    line: Color,
    ink: Color,
    warn: Color,
    faint: Color,
) {
    val calm = LocalCalm.current
    var timeSec by remember { mutableFloatStateOf(0f) }
    var tapPos by remember { mutableStateOf<Offset?>(null) }
    var tapAt by remember { mutableFloatStateOf(-10f) }

    LaunchedEffect(calm, visible, running, hold) {
        if (calm || !visible) return@LaunchedEffect
        var prevNanos = 0L
        while (true) {
            withFrameNanos { nanos ->
                if (prevNanos == 0L) {
                    prevNanos = nanos
                } else {
                    val dt = ((nanos - prevNanos) / 1_000_000_000f).coerceIn(0f, 0.05f)
                    prevNanos = nanos
                    val speed = when {
                        hold -> 0.55f
                        running -> 1.85f
                        else -> 0.9f
                    }
                    timeSec += dt * speed
                }
            }
        }
    }

    val textMeasurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val glyphStyle = remember(density) {
        TextStyle(
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Normal,
            fontSize = 10.5.sp,
        )
    }
    val ambientChars = "#%*+=-:."
    val glyphLayouts = remember(textMeasurer, glyphStyle, crew) {
        val uniqueChars = buildSet {
            ambientChars.forEach(::add)
            crew.forEach { a -> a.alphabet.forEach(::add) }
        }
        uniqueChars.associateWith { ch -> textMeasurer.measure(ch.toString(), glyphStyle) }
    }
    val cellAdvance = remember(glyphLayouts) {
        val m = glyphLayouts['#'] ?: glyphLayouts.values.first()
        Offset(m.size.width.toFloat().coerceAtLeast(8f), m.size.height.toFloat().coerceAtLeast(13f))
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .height(92.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(well)
            .border(1.dp, line, RoundedCornerShape(10.dp))
            .pointerInput(Unit) {
                detectTapGestures { offset ->
                    tapPos = offset
                    tapAt = timeSec
                }
            },
    ) {
        val wPx = with(density) { maxWidth.toPx() }
        val hPx = with(density) { maxHeight.toPx() }
        val cols = max(12, floor((wPx - 12f) / cellAdvance.x).toInt())
        val rows = max(4, floor((hPx - 10f) / cellAdvance.y).toInt())
        val padX = (wPx - cols * cellAdvance.x) * 0.5f
        val padY = (hPx - rows * cellAdvance.y) * 0.5f

        Canvas(modifier = Modifier.fillMaxSize()) {
            val tap = tapPos
            val tapElapsed = timeSec - tapAt
            val sourceCount = crew.size.coerceAtLeast(1)

            for (r in 0 until rows) {
                for (c in 0 until cols) {
                    val nx = c.toFloat() / cols.coerceAtLeast(1)
                    val ny = r.toFloat() / rows.coerceAtLeast(1)

                    var bestWeight = 0f
                    var bestSourceIdx = 0
                    var waveSum = 0f

                    for (s in 0 until sourceCount) {
                        val sx = (s + 0.5f) / sourceCount
                        val sy = 0.5f + 0.18f * sin(timeSec * 0.6f + s * 1.9f)
                        val dist = hypot(nx - sx, (ny - sy) * 0.55f)
                        val agent = crew.getOrNull(s)
                        val isActive = agent != null && agent.id == activeWho
                        val w = exp(-dist * if (isActive) 3.2f else 5.0f) * if (isActive) 1.45f else 1.0f
                        if (w > bestWeight) {
                            bestWeight = w
                            bestSourceIdx = s
                        }
                        waveSum += sin(dist * 14f - timeSec * 2.6f + s * 1.3f) * w
                    }

                    val shimmer = cos(nx * 9f + timeSec * 1.1f) * sin(ny * 7f - timeSec * 0.9f) * 0.25f
                    var energy = (0.38f + waveSum * 0.42f + shimmer).coerceIn(0f, 1f)

                    if (tap != null && tapElapsed in 0f..1.6f) {
                        val px = padX + c * cellAdvance.x
                        val py = padY + r * cellAdvance.y
                        val td = hypot(px - tap.x, py - tap.y) / 90f
                        val ring = exp(-(td - tapElapsed * 1.8f) * (td - tapElapsed * 1.8f) * 5f)
                        energy = (energy + ring * 0.45f * (1f - tapElapsed / 1.6f)).coerceIn(0f, 1f)
                    }

                    val sourceAgent = crew.getOrNull(bestSourceIdx)
                    val alphaString = sourceAgent?.alphabet?.ifEmpty { ambientChars } ?: ambientChars
                    val pool = if (bestWeight > 0.32f) alphaString else ambientChars
                    val h = ((c * 73856093 xor r * 19349663) and 0x7fff) / 32767f
                    val charIdx = ((energy * 0.7f + h * 0.3f) * (pool.length - 1))
                        .toInt()
                        .coerceIn(0, pool.length - 1)
                    val ch = pool[charIdx]

                    val activeSource = sourceAgent != null && sourceAgent.id == activeWho
                    val glyphColor = when {
                        hold && bestWeight > 0.4f -> warn.copy(alpha = (0.28f + energy * 0.52f).coerceIn(0.15f, 0.85f))
                        activeSource -> ink.copy(alpha = (0.28f + energy * 0.62f).coerceIn(0.15f, 0.92f))
                        else -> faint.copy(alpha = (0.14f + energy * 0.46f).coerceIn(0.12f, 0.65f))
                    }

                    val layout = glyphLayouts[ch] ?: continue
                    drawText(
                        textLayoutResult = layout,
                        color = glyphColor,
                        topLeft = Offset(padX + c * cellAdvance.x, padY + r * cellAdvance.y),
                    )
                }
            }
        }
    }
}
