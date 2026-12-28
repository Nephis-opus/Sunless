package app.sunless.mobile.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.Act
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Attachment
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.Category
import app.sunless.mobile.data.JsonCodec
import app.sunless.mobile.data.LiveTurn
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.RoomEvent
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.data.WorkspaceBookmark
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.ui.components.AgentStrip
import app.sunless.mobile.ui.components.AsciiBand
import app.sunless.mobile.ui.components.AsciiPatterns
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LoaderSpin
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.MarkdownBody
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.WebViewPreviewSheet
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.screens.chat.AccessModeSheet
import app.sunless.mobile.ui.screens.chat.AsciiHeadline
import app.sunless.mobile.ui.screens.chat.AttachToolsSheet
import app.sunless.mobile.ui.screens.chat.ComposerBar
import app.sunless.mobile.ui.screens.chat.CrewSheet
import app.sunless.mobile.ui.screens.chat.HeroDialogues
import app.sunless.mobile.ui.screens.chat.KoiPondCanvas
import app.sunless.mobile.ui.screens.chat.ThinkSheet
import app.sunless.mobile.ui.screens.chat.WorkspaceFolderChip
import app.sunless.mobile.ui.screens.chat.cleanLiveStreamingText
import app.sunless.mobile.ui.screens.chat.unavailableReason
import app.sunless.mobile.ui.screens.chat.formatClockTime
import app.sunless.mobile.ui.screens.chat.formatCompactSize
import app.sunless.mobile.ui.screens.chat.formatElapsedClock
import app.sunless.mobile.ui.screens.chat.isConversationEmpty
import app.sunless.mobile.ui.screens.chat.resolveSendTargets
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.Locale
import kotlin.math.roundToInt

private sealed interface TimelineRow {
    val rowKey: String

    data class Single(
        val event: RoomEvent,
        val grouped: Boolean = false,
    ) : TimelineRow {
        override val rowKey: String get() = event.id
    }

    data class ArenaGroup(
        val arenaId: String,
        val replies: List<RoomEvent.Say>,
        val liveContenders: List<LiveTurn>,
        val winnerId: String?,
        val category: Category,
    ) : TimelineRow {
        override val rowKey: String get() = "arena_$arenaId"
    }
}

private data class ArenaContender(
    val who: String,
    val text: String,
    val acts: List<Act>,
    val live: Boolean,
    val error: String?,
    val ms: Long,
    val started: Long,
)

@Composable
fun RoomScreen(
    showMenuButton: Boolean = true,
    rightPanelOpen: Boolean = false,
    onOpenSidebar: () -> Unit = {},
    onToggleRightPanel: () -> Unit = {},
) {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    val ctx = LocalContext.current
    val density = LocalDensity.current
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val imeOpen = WindowInsets.ime.getBottom(density) > 0

    val rooms by vm.rooms.collectAsStateWithLifecycle()
    val activeId by vm.activeRoomId.collectAsStateWithLifecycle()
    val runtimes by vm.runtimes.collectAsStateWithLifecycle()
    val eventsVersion by vm.eventsVersion.collectAsStateWithLifecycle()
    val sharedIncoming by vm.sharedIncomingText.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()
    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()
    val agentModels by vm.agentModels.collectAsStateWithLifecycle()
    val agyPool by vm.agyPool.collectAsStateWithLifecycle()
    val codexPool by vm.codexPool.collectAsStateWithLifecycle()

    LaunchedEffect(rooms.size, activeId) {
        vm.ensureActiveRoom()
    }

    val room = remember(rooms, activeId) {
        rooms.firstOrNull { it.id == activeId } ?: rooms.firstOrNull { !it.archived }
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val ground = MaterialTheme.colorScheme.background
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline
    val warn = MaterialTheme.colorScheme.secondary
    val bad = MaterialTheme.colorScheme.error

    if (room == null) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(ground)
                .statusBarsPadding()
                .navigationBarsPadding(),
            contentAlignment = Alignment.Center,
        ) {
            LoaderSpin(size = 14.dp, color = dim)
        }
        return
    }

    val runtime = runtimes[room.id] ?: RoomRuntime()
    val events = remember(room.id, eventsVersion) { vm.eventsFor(room.id) }
    val agents = remember(settings, vaultVer) { vm.allAgents() }
    val readyIds = remember(settings, vaultVer, ledger) { vm.readyAgentIds() }
    val includeDemoForRoom = settings.demoMode || room.demo || room.crew.any { it.startsWith("demo-") }
    val roomAgents = remember(agents, includeDemoForRoom) {
        if (includeDemoForRoom) (agents + CatalogDefaults.demoAgents).distinctBy { it.id } else agents
    }
    val roomReadyIds = remember(readyIds, includeDemoForRoom) {
        if (includeDemoForRoom) readyIds + CatalogDefaults.demoAgents.map { it.id } else readyIds
    }
    val agentById = remember(agents) {
        (agents + CatalogDefaults.demoAgents).associateBy { it.id }
    }

    val attachmentSaver = remember {
        Saver<List<Attachment>, String>(
            save = { list -> JsonCodec.encodeToString(ListSerializer(Attachment.serializer()), list) },
            restore = { raw ->
                runCatching { JsonCodec.decodeFromString(ListSerializer(Attachment.serializer()), raw) }
                    .getOrDefault(emptyList())
            },
        )
    }

    var draft by rememberSaveable(room.id) { mutableStateOf("") }
    var attachments by rememberSaveable(room.id, stateSaver = attachmentSaver) { mutableStateOf(emptyList()) }
    var arenaMode by rememberSaveable(room.id) { mutableStateOf(false) }
    var pendingCameraPath by rememberSaveable(room.id) { mutableStateOf<String?>(null) }

    var inputFocused by remember { mutableStateOf(false) }
    var showPlusSheet by remember { mutableStateOf(false) }
    var showCrewSheet by remember { mutableStateOf(false) }
    var showAccessSheet by remember { mutableStateOf(false) }
    var showThinkSheet by remember { mutableStateOf(false) }
    var previewHtml by remember { mutableStateOf<String?>(null) }
    var lightboxAttachment by remember { mutableStateOf<Attachment?>(null) }

    // Turn elapsed clock ticks once every 500ms only when live turns exist
    var liveClockMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(runtime.turns.isNotEmpty()) {
        if (runtime.turns.isEmpty()) return@LaunchedEffect
        while (true) {
            liveClockMs = System.currentTimeMillis()
            delay(500L)
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val path = pendingCameraPath
        pendingCameraPath = null
        if (ok && path != null) {
            scope.launch {
                val att = vm.importCapturedPhoto(File(path))
                if (att != null) {
                    attachments = (attachments + att).distinctBy { it.localPath }.take(12)
                } else {
                    vm.toast("Could not save captured photo")
                }
            }
        }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(maxItems = 6),
    ) { uris ->
        if (uris.isNotEmpty()) {
            scope.launch {
                val imported = vm.importAttachmentsFromUris(uris)
                if (imported.isNotEmpty()) {
                    attachments = (attachments + imported).distinctBy { it.localPath }.take(12)
                }
            }
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNotEmpty()) {
            scope.launch {
                val imported = vm.importAttachmentsFromUris(uris)
                if (imported.isNotEmpty()) {
                    attachments = (attachments + imported).distinctBy { it.localPath }.take(12)
                }
            }
        }
    }

    val treeLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            runCatching { ctx.contentResolver.takePersistableUriPermission(uri, flags) }
            vm.setWorkspace(room.id, uri)
        }
    }

    val timeline = remember(events, runtime.turns) { buildTimelineRows(events, runtime.turns) }
    val standaloneLiveTurns = remember(runtime.turns) { runtime.turns.filter { it.arena == null } }
    val isEmpty = isConversationEmpty(events, runtime.turns)
    val listState = rememberLazyListState()

    LaunchedEffect(isEmpty, timeline.size, standaloneLiveTurns.size) {
        if (!isEmpty) {
            val total = timeline.size + standaloneLiveTurns.size
            if (total > 0) {
                listState.animateScrollToItem(total - 1)
            }
        }
    }

    val crewAgents = remember(room.crew, agentById) {
        room.crew.mapNotNull { agentById[it] }
    }
    val activeAgy = remember(agyPool) { ModelCatalog.activeAntigravityAccount(agyPool) }
    val agyPlan = activeAgy?.let { it.planOverride?.takeIf { p -> p.isNotBlank() } ?: it.plan }
    val unavailableCount = remember(crewAgents, roomReadyIds, ledger, settings.budgets) {
        crewAgents.count { unavailableReason(it, roomReadyIds, ledger, settings.budgets) != null }
    }
    val thinkingLabel = remember(crewAgents, settings.models, agentModels, agyPool, codexPool, agyPlan) {
        val adjustable = crewAgents.mapNotNull { ag ->
            val liveIds = ModelCatalog.resolveAgentAvailableModels(ag, agentModels, agyPool, codexPool)
            val st = ModelCatalog.getAgentThinkingState(
                agentId = ag.id,
                selectedModelId = settings.models[ag.id],
                fallbackAgentModel = ag.model,
                liveModelIds = liveIds,
                customAgentModels = ag.models,
                agyPlan = if (ag.id == "antigravity-oauth") agyPlan else null,
            )
            val fam = st.family
            if (fam != null && fam.options.size > 1 && st.activeIndex >= 0) {
                fam.options[st.activeIndex].shortLabel
            } else null
        }
        when {
            adjustable.isEmpty() -> null
            adjustable.distinct().size == 1 -> adjustable.first()
            else -> "Think"
        }
    }
    val heroCrewLabel = remember(crewAgents) {
        if (crewAgents.size == 1) {
            crewAgents.first().short.lowercase()
        } else {
            val raw = crewAgents.joinToString(" + ") { it.short.lowercase() }
            raw.ifBlank { "sunless" }.take(48)
        }
    }
    val heroPattern = remember(room.id) { AsciiPatterns.nextPattern() }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ground)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        // Minimal Monochrome Top Bar (52.dp)
        MinimalChatTopBar(
            room = room,
            ink = ink,
            faint = faint,
            ground = ground,
            well = well,
            line = line,
            showMenuButton = showMenuButton,
            rightPanelOpen = rightPanelOpen,
            onOpenMenu = {
                haptics.play(H.SELECTION)
                onOpenSidebar()
            },
            onNewChat = {
                haptics.play(H.LIGHT)
                vm.createBlankChat(switchTab = true)
            },
            onTogglePanel = {
                haptics.play(H.SELECTION)
                onToggleRightPanel()
            },
        )

        // Main Chat Canvas: Vertically Centered Empty Hero (1:1 PC Koi + Rotating Headline + Folder Menu) OR Monochrome Timeline
        if (isEmpty) {
            EmptyHeroCanvas(
                room = room,
                isDark = settings.isDark,
                calm = settings.calm,
                recentWorkspaces = settings.recentWorkspaces,
                hasReadyAgents = roomReadyIds.isNotEmpty() || room.demo,
                ink = ink,
                dim = dim,
                faint = faint,
                sheet = sheet,
                line = line,
                line2 = line2,
                onDismissFocus = { focusManager.clearFocus() },
                onPickFolder = { treeLauncher.launch(null) },
                onSelectRecentFolder = { bm -> vm.selectRecentWorkspace(room.id, bm) },
                onClearFolder = { vm.setWorkspace(room.id, null) },
                onSetupAgent = { vm.setTab("cookies") },
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
            )
        } else {
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(top = 12.dp, bottom = 14.dp),
            ) {
                itemsIndexed(
                    items = timeline,
                    key = { _, row -> row.rowKey },
                ) { idx, row ->
                    val isThread = isThreadRow(row)
                    val connectTop = isThread && idx > 0 && isThreadRow(timeline[idx - 1])
                    val connectBottom = isThread && (
                        (idx < timeline.lastIndex && isThreadRow(timeline[idx + 1])) ||
                            (idx == timeline.lastIndex && standaloneLiveTurns.isNotEmpty())
                        )

                    when (row) {
                        is TimelineRow.Single -> when (val ev = row.event) {
                            is RoomEvent.You -> YouBubble(
                                ev = ev,
                                agents = agentById,
                                ink = ink,
                                dim = dim,
                                faint = faint,
                                well = well,
                                line = line,
                                onTapImage = { att -> lightboxAttachment = att },
                            )

                            is RoomEvent.Say -> AgentSayRow(
                                event = ev,
                                agent = agentById[ev.who],
                                grouped = row.grouped,
                                connectTop = connectTop,
                                connectBottom = connectBottom,
                                ink = ink,
                                dim = dim,
                                faint = faint,
                                well = well,
                                line = line,
                                bad = bad,
                                onPreviewHtml = { html -> previewHtml = html },
                                onPin = { vm.pinMessageToMemory(room.id, ev.who, ev.text) },
                                onToast = { msg -> vm.toast(msg) },
                            )

                            is RoomEvent.Hands -> CrewHandsRow(
                                event = ev,
                                from = agentById[ev.from],
                                to = agentById[ev.to],
                                connectTop = connectTop,
                                connectBottom = connectBottom,
                                ink = ink,
                                dim = dim,
                                faint = faint,
                                line = line,
                                line2 = line2,
                                bad = bad,
                                onPreviewHtml = { html -> previewHtml = html },
                                onToast = { msg -> vm.toast(msg) },
                            )

                            is RoomEvent.Note -> NoteThreadRow(
                                text = ev.text,
                                tone = ev.tone,
                                connectTop = connectTop,
                                connectBottom = connectBottom,
                                dim = dim,
                                faint = faint,
                                warn = warn,
                                bad = bad,
                                line = line,
                            )

                            is RoomEvent.Image -> GeneratedImageRow(
                                event = ev,
                                agent = agentById[ev.by],
                                grouped = row.grouped,
                                connectTop = connectTop,
                                connectBottom = connectBottom,
                                ink = ink,
                                dim = dim,
                                faint = faint,
                                well = well,
                                line = line,
                                onTapImage = { att -> lightboxAttachment = att },
                            )

                            is RoomEvent.Pick -> Unit
                        }

                        is TimelineRow.ArenaGroup -> ArenaTimelineRow(
                            group = row,
                            agentById = agentById,
                            connectTop = connectTop,
                            connectBottom = connectBottom,
                            ink = ink,
                            dim = dim,
                            faint = faint,
                            well = well,
                            line = line,
                            line2 = line2,
                            bad = bad,
                            onVote = { winnerId ->
                                haptics.play(H.CONFIRM)
                                vm.pickWinner(room.id, row.arenaId, winnerId, row.category)
                            },
                            onPreviewHtml = { html -> previewHtml = html },
                            onToast = { msg -> vm.toast(msg) },
                        )
                    }
                }

                itemsIndexed(
                    items = standaloneLiveTurns,
                    key = { _, turn -> "live_${turn.id}" },
                ) { idx, turn ->
                    val connectTop = idx > 0 || (timeline.lastOrNull()?.let(::isThreadRow) == true)
                    val connectBottom = idx < standaloneLiveTurns.lastIndex
                    LiveTurnThreadRow(
                        turn = turn,
                        agent = agentById[turn.who],
                        from = turn.from?.let { agentById[it] },
                        nowMs = liveClockMs,
                        connectTop = connectTop,
                        connectBottom = connectBottom,
                        ink = ink,
                        dim = dim,
                        faint = faint,
                        line = line,
                        line2 = line2,
                    )
                }
            }
        }

        // Pending Tool Approval Banner ("Needs you" — Amber ONLY per plan)
        runtime.pending?.let { pending ->
            Surface(
                color = well,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, line2),
                tonalElevation = 0.dp,
                shadowElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(warn),
                        )
                        Text(
                            text = "Needs you",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = warn,
                        )
                        Text(
                            text = "${pending.who} · ${pending.toolName}",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.5.sp,
                            color = dim,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Text(
                        text = pending.detail,
                        fontSize = 13.sp,
                        color = ink,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Allow once",
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = ground,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(ink)
                                .clickable {
                                    haptics.play(H.CONFIRM)
                                    vm.resolveApproval(pending.id, true)
                                }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                        )
                        Text(
                            text = "Don't run",
                            fontSize = 12.5.sp,
                            color = dim,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .border(1.dp, line2, RoundedCornerShape(8.dp))
                                .clickable {
                                    haptics.play(H.WARNING)
                                    vm.resolveApproval(pending.id, false)
                                }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                        )
                    }
                }
            }
        }

        // Incoming Android Share Banner (monochrome hairline strip)
        sharedIncoming?.let { incoming ->
            Surface(
                color = sheet,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, line2),
                tonalElevation = 0.dp,
                shadowElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = incoming.take(80),
                        fontSize = 12.sp,
                        color = dim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = "Paste",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .border(1.dp, line, RoundedCornerShape(6.dp))
                            .clickable {
                                draft = if (draft.isBlank()) incoming else "$draft\n$incoming"
                                vm.clearSharedText()
                            }
                            .padding(horizontal = 9.dp, vertical = 4.dp),
                    )
                    Icon(
                        imageVector = Sym.Close,
                        contentDescription = "Dismiss shared text",
                        tint = dim,
                        modifier = Modifier
                            .size(16.dp)
                            .clickable { vm.clearSharedText() },
                    )
                }
            }
        }

        // Bottom Prompt Bar (1-A Focus Expansion)
        ComposerBar(
            draft = draft,
            onDraftChange = { draft = it },
            attachments = attachments,
            onRemoveAttachment = { id -> attachments = attachments.filterNot { it.id == id } },
            crewIds = room.crew,
            agents = roomAgents,
            readyIds = roomReadyIds,
            access = room.access,
            arenaMode = arenaMode && room.crew.size > 1,
            busy = runtime.busy,
            activePackId = room.packId,
            thinkingLabel = thinkingLabel,
            unavailableCount = unavailableCount,
            hasWorkspaceFolder = !room.workspaceUri.isNullOrBlank(),
            inputFocused = inputFocused,
            onInputFocusChange = { inputFocused = it },
            keepExpanded = showCrewSheet || showThinkSheet,
            suspendImeCollapse = showCrewSheet || showPlusSheet || showAccessSheet || showThinkSheet,
            onOpenPlus = { showPlusSheet = true },
            onOpenCrew = { showCrewSheet = true },
            onOpenThinking = { showThinkSheet = true },
            onOpenAccess = { showAccessSheet = true },
            onSend = {
                val msg = draft.trim()
                val atts = attachments
                if (msg.isNotEmpty() || atts.isNotEmpty()) {
                    val useArena = arenaMode && room.crew.size > 1
                    val targets = resolveSendTargets(
                        text = msg,
                        explicitTargets = emptyList(),
                        arenaMode = useArena,
                        agents = roomAgents,
                    )
                    draft = ""
                    attachments = emptyList()
                    vm.sendPrompt(
                        roomId = room.id,
                        text = msg,
                        targets = targets,
                        arena = useArena,
                        attachments = atts,
                    )
                }
            },
            onStop = { vm.stopRoom(room.id) },
        )
    }

    if (showPlusSheet) {
        AttachToolsSheet(
            arenaMode = arenaMode && room.crew.size > 1,
            canArena = room.crew.size > 1,
            workspaceLabel = room.workspaceLabel,
            onCamera = {
                val (uri, file) = vm.createCameraCaptureTarget()
                pendingCameraPath = file.absolutePath
                cameraLauncher.launch(uri)
            },
            onPhotos = {
                photoPickerLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                )
            },
            onFiles = {
                filePickerLauncher.launch(arrayOf("*/*"))
            },
            onToggleArena = {
                if (room.crew.size > 1) arenaMode = !arenaMode
            },
            onPickFolder = { treeLauncher.launch(null) },
            onDetachFolder = { vm.setWorkspace(room.id, null) },
            onDismiss = { showPlusSheet = false },
        )
    }

    if (showCrewSheet) {
        CrewSheet(
            agents = roomAgents,
            crew = room.crew,
            readyIds = roomReadyIds,
            modelsMap = settings.models,
            agentModelsMap = agentModels,
            agyPool = agyPool,
            codexPool = codexPool,
            ledger = ledger,
            budgets = settings.budgets,
            onToggleCrew = { id -> vm.toggleRoomCrew(room.id, id) },
            onPromoteLead = { id -> vm.promoteRoomLead(room.id, id) },
            onFetchModels = { ag -> vm.fetchAgentModels(ag) },
            onSelectModel = { id, model -> vm.setAgentModel(id, model) },
            onSeeAllAgents = { vm.setTab("cookies") },
            onDismiss = { showCrewSheet = false },
        )
    }

    if (showThinkSheet) {
        ThinkSheet(
            crewAgents = crewAgents,
            modelsMap = settings.models,
            agentModelsMap = agentModels,
            agyPool = agyPool,
            codexPool = codexPool,
            onFetchModels = { ag -> vm.fetchAgentModels(ag) },
            onSelectModel = { id, model -> vm.setAgentModel(id, model) },
            onDismiss = { showThinkSheet = false },
        )
    }

    if (showAccessSheet) {
        AccessModeSheet(
            current = room.access,
            onSelect = { acc -> vm.setRoomAccess(room.id, acc) },
            onDismiss = { showAccessSheet = false },
        )
    }

    previewHtml?.let { html ->
        WebViewPreviewSheet(
            html = html,
            onDismiss = { previewHtml = null },
            onSaveHtml = { body ->
                val name = "sunless-app-${System.currentTimeMillis() % 10000}.html"
                vm.saveHtmlToWorkspace(room.id, name, body)
            },
        )
    }

    lightboxAttachment?.let { att ->
        ImageLightboxDialog(
            attachment = att,
            onDismiss = { lightboxAttachment = null },
            onToast = { msg -> vm.toast(msg) },
        )
    }
}

@Composable
private fun MinimalChatTopBar(
    room: RoomMeta,
    ink: Color,
    faint: Color,
    ground: Color,
    well: Color,
    line: Color,
    showMenuButton: Boolean,
    rightPanelOpen: Boolean,
    onOpenMenu: () -> Unit,
    onNewChat: () -> Unit,
    onTogglePanel: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(ground)
            .height(52.dp)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showMenuButton) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button, onClick = onOpenMenu),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Menu,
                    contentDescription = "Open navigation menu",
                    tint = ink,
                    modifier = Modifier.size(20.dp),
                )
            }
        } else {
            Spacer(Modifier.width(40.dp))
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .padding(horizontal = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = room.name,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (room.workspaceLabel != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = Sym.Folder,
                        contentDescription = null,
                        tint = faint,
                        modifier = Modifier.size(10.5.dp),
                    )
                    Text(
                        text = room.workspaceLabel,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.5.sp,
                        color = faint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(role = Role.Button, onClick = onNewChat),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Sym.Add,
                contentDescription = "New chat",
                tint = ink,
                modifier = Modifier.size(20.dp),
            )
        }

        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(if (rightPanelOpen) well else Color.Transparent)
                .then(
                    if (rightPanelOpen) Modifier.border(1.dp, line, RoundedCornerShape(10.dp))
                    else Modifier,
                )
                .clickable(role = Role.Button, onClick = onTogglePanel),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Sym.Panel,
                contentDescription = if (rightPanelOpen) "Close room details" else "Open room details",
                tint = ink,
                modifier = Modifier.size(19.dp),
            )
        }
    }
}

@Composable
private fun EmptyHeroCanvas(
    room: RoomMeta,
    isDark: Boolean,
    calm: Boolean,
    recentWorkspaces: List<WorkspaceBookmark>,
    hasReadyAgents: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    sheet: Color,
    line: Color,
    line2: Color,
    onDismissFocus: () -> Unit,
    onPickFolder: () -> Unit,
    onSelectRecentFolder: (WorkspaceBookmark) -> Unit,
    onClearFolder: () -> Unit,
    onSetupAgent: () -> Unit,
    modifier: Modifier = Modifier,
) {

    var heroIdx by remember(room.id) {
        mutableIntStateOf(HeroDialogues.pickIndex(-1))
    }
    LaunchedEffect(room.id, calm) {
        if (calm) return@LaunchedEffect
        while (true) {
            delay(HeroDialogues.HERO_ROTATE_MS)
            heroIdx = HeroDialogues.pickIndex(heroIdx)
        }
    }
    val headline = HeroDialogues.LINES[heroIdx.coerceIn(0, HeroDialogues.LINES.lastIndex)]

    Box(modifier = modifier) {
        KoiPondCanvas(
            isDark = isDark,
            calm = calm,
            onTapBackground = onDismissFocus,
            modifier = Modifier.fillMaxSize(),
        )

        // Top-left folder dropdown matching PC NewRoom.tsx
        WorkspaceFolderChip(
            workspaceLabel = room.workspaceLabel,
            recentWorkspaces = recentWorkspaces,
            ink = ink,
            dim = dim,
            faint = faint,
            sheet = sheet,
            line = line,
            line2 = line2,
            onPickFolder = onPickFolder,
            onSelectRecent = onSelectRecentFolder,
            onClearFolder = onClearFolder,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(horizontal = 12.dp, vertical = 10.dp),
        )

        Column(
            modifier = Modifier
                .align(Alignment.Center)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 48.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AsciiHeadline(
                    text = headline,
                    ink = ink,
                    faint = faint,
                    calm = calm,
                )
                Text(
                    text = if (room.workspaceLabel != null) {
                        "Folder · ${room.workspaceLabel} · / playbooks · @ crew · ! shell"
                    } else {
                        "Type / for playbooks · @ crewmate · ! shell"
                    },
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = dim,
                )
            }

            if (!hasReadyAgents) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(sheet.copy(alpha = 0.92f))
                        .border(1.dp, line2, RoundedCornerShape(12.dp))
                        .clickable(role = Role.Button, onClick = onSetupAgent)
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            text = "Sign in to start chatting",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = ink,
                        )
                        Text(
                            text = "Connect Kimi (Google login) or ChatGPT / Codex in Cookies",
                            fontSize = 12.sp,
                            color = dim,
                            maxLines = 2,
                        )
                    }
                    Icon(
                        imageVector = Sym.ChevronRight,
                        contentDescription = null,
                        tint = dim,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
    }
}

private fun isThreadRow(row: TimelineRow): Boolean =
    !(row is TimelineRow.Single && row.event is RoomEvent.You)

private fun buildTimelineRows(
    events: List<RoomEvent>,
    liveTurns: List<LiveTurn>,
): List<TimelineRow> {
    val rows = mutableListOf<TimelineRow>()
    val arenaPicks = events.filterIsInstance<RoomEvent.Pick>().associate { it.arena to it.who }
    val arenaCategories = mutableMapOf<String, Category>()
    var lastCat = Category.GENERAL
    for (ev in events) {
        if (ev is RoomEvent.You) lastCat = ev.category
        if (ev is RoomEvent.Say && ev.arena != null && ev.arena !in arenaCategories) {
            arenaCategories[ev.arena] = lastCat
        }
    }
    val handledArenas = HashSet<String>()
    val byArena = events.filterIsInstance<RoomEvent.Say>().filter { it.arena != null }.groupBy { it.arena!! }
    val liveByArena = liveTurns.filter { it.arena != null }.groupBy { it.arena!! }

    var lastSpeaker = ""
    for (ev in events) {
        if (ev is RoomEvent.Pick) continue
        if (ev is RoomEvent.Say && ev.arena != null) {
            val aid = ev.arena
            if (handledArenas.add(aid)) {
                rows += TimelineRow.ArenaGroup(
                    arenaId = aid,
                    replies = byArena[aid].orEmpty(),
                    liveContenders = liveByArena[aid].orEmpty(),
                    winnerId = arenaPicks[aid],
                    category = arenaCategories[aid] ?: Category.GENERAL,
                )
            }
            lastSpeaker = ""
            continue
        }
        val speaker = when (ev) {
            is RoomEvent.Say -> ev.who
            is RoomEvent.Image -> ev.by
            else -> ev::class.simpleName.orEmpty()
        }
        val grouped = (ev is RoomEvent.Say || ev is RoomEvent.Image) && lastSpeaker == speaker
        rows += TimelineRow.Single(ev, grouped = grouped)
        lastSpeaker = speaker
    }

    for ((aid, turns) in liveByArena) {
        if (handledArenas.add(aid)) {
            rows += TimelineRow.ArenaGroup(
                arenaId = aid,
                replies = emptyList(),
                liveContenders = turns,
                winnerId = arenaPicks[aid],
                category = lastCat,
            )
        }
    }
    return rows
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun YouBubble(
    ev: RoomEvent.You,
    agents: Map<String, AgentConfig>,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    onTapImage: (Attachment) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (ev.arena || ev.to.isNotEmpty()) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (ev.arena) {
                    Icon(
                        imageVector = Sym.Split,
                        contentDescription = null,
                        tint = faint,
                        modifier = Modifier.size(11.dp),
                    )
                    Text(
                        text = "side by side",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                    )
                } else {
                    Text(
                        text = "to ${ev.to.joinToString(", ") { agents[it]?.short ?: it }}",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                    )
                }
            }
        }

        Surface(
            color = well,
            contentColor = ink,
            shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
            border = BorderStroke(1.dp, line),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(0.86f),
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = ev.text,
                    fontSize = 14.5.sp,
                    lineHeight = 21.sp,
                    color = ink,
                )

                if (ev.attachments.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        ev.attachments.forEach { att ->
                            val f = remember(att.localPath) { File(att.localPath) }
                            if (att.isImage && f.exists()) {
                                AsyncImage(
                                    model = f,
                                    contentDescription = att.name,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .size(84.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .border(1.dp, line, RoundedCornerShape(8.dp))
                                        .clickable { onTapImage(att) },
                                )
                            } else {
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(7.dp))
                                        .background(ink.copy(alpha = 0.05f))
                                        .border(1.dp, line, RoundedCornerShape(7.dp))
                                        .padding(horizontal = 8.dp, vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    Icon(
                                        imageVector = Sym.FileDoc,
                                        contentDescription = null,
                                        tint = dim,
                                        modifier = Modifier.size(13.dp),
                                    )
                                    Text(
                                        text = att.name,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                        color = ink,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun Modifier.threadGutterLine(
    lineColor: Color,
    connectTop: Boolean,
    connectBottom: Boolean,
    drawThroughMark: Boolean = false,
): Modifier = drawBehind {
    val x = 8.dp.toPx()
    val strokeW = 1.dp.toPx()
    if (drawThroughMark) {
        val topY = if (connectTop) 0f else 6.dp.toPx()
        val bottomY = if (connectBottom) size.height else (size.height - 6.dp.toPx()).coerceAtLeast(topY)
        if (bottomY > topY) {
            drawLine(lineColor, Offset(x, topY), Offset(x, bottomY), strokeW)
        }
    } else {
        if (connectTop) {
            drawLine(lineColor, Offset(x, 0f), Offset(x, 4.dp.toPx()), strokeW)
        }
        if (connectBottom) {
            val startY = 26.dp.toPx()
            if (size.height > startY) {
                drawLine(lineColor, Offset(x, startY), Offset(x, size.height), strokeW)
            }
        }
    }
}

@Composable
private fun GeneratedImageRow(
    event: RoomEvent.Image,
    agent: AgentConfig?,
    grouped: Boolean,
    connectTop: Boolean,
    connectBottom: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    onTapImage: (Attachment) -> Unit,
) {
    val file = remember(event.localPath) { File(event.localPath) }
    val sizeBytes = remember(event.localPath) { if (file.exists()) file.length() else 0L }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom, drawThroughMark = grouped)
            .padding(top = if (grouped) 2.dp else 8.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .width(16.dp)
                .padding(top = 2.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            if (!grouped) {
                BrandMark(
                    mark = agent?.mark ?: "server",
                    size = 16.dp,
                    monochromeTint = brandMonochromeTint(agent?.mark ?: "server", ink),
                )
            }
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (!grouped) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = agent?.short ?: event.by,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Text(
                        text = formatClockTime(event.at),
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                    )
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(12.dp)),
            ) {
                if (file.exists()) {
                    AsyncImage(
                        model = file,
                        contentDescription = event.prompt.ifBlank { file.name },
                        contentScale = ContentScale.FillWidth,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 120.dp, max = 380.dp)
                            .clickable {
                                onTapImage(
                                    Attachment(
                                        id = event.id,
                                        name = file.name,
                                        mime = event.mime,
                                        localPath = file.absolutePath,
                                        sizeBytes = sizeBytes,
                                        isImage = true,
                                    ),
                                )
                            },
                    )
                } else {
                    Text(
                        text = "Image file no longer on device (${file.name})",
                        fontSize = 12.sp,
                        color = dim,
                        modifier = Modifier.padding(12.dp),
                    )
                }
                if (event.prompt.isNotBlank() || !event.workspacePath.isNullOrBlank()) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        if (event.prompt.isNotBlank()) {
                            Text(
                                text = event.prompt,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                color = dim,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        event.workspacePath?.takeIf { it.isNotBlank() }?.let { wp ->
                            Text(
                                text = wp,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 10.5.sp,
                                color = faint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AgentSayRow(
    event: RoomEvent.Say,
    agent: AgentConfig?,
    grouped: Boolean,
    connectTop: Boolean,
    connectBottom: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    bad: Color,
    onPreviewHtml: (String) -> Unit,
    onPin: () -> Unit,
    onToast: (String) -> Unit,
) {
    val ctx = LocalContext.current
    val haptics = LocalHaptics.current

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom, drawThroughMark = grouped)
            .padding(top = if (grouped) 2.dp else 8.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .width(16.dp)
                .padding(top = 2.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            if (!grouped) {
                BrandMark(
                    mark = agent?.mark ?: "server",
                    size = 16.dp,
                    monochromeTint = brandMonochromeTint(agent?.mark ?: "server", ink),
                )
            }
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (!grouped) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = agent?.short ?: event.who,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Text(
                        text = formatClockTime(event.at),
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = faint,
                    )
                }
            }

            if (event.text.isNotBlank()) {
                MarkdownBody(
                    markdown = event.text,
                    onPreviewHtml = onPreviewHtml,
                    onCopied = onToast,
                )
            }

            if (!event.error.isNullOrBlank()) {
                ErrorNoticeBox(
                    error = event.error,
                    bad = bad,
                )
            }

            if (event.acts.isNotEmpty()) {
                CollapsibleActs(
                    acts = event.acts,
                    key = event.id,
                    dim = dim,
                    faint = faint,
                    well = well,
                    line = line,
                    bad = bad,
                )
            }

            val metaParts = buildList {
                if (event.ms > 0) add(String.format(Locale.US, "%.1f s", event.ms / 1000.0))
                event.usage?.let { u ->
                    val tot = u.input + u.output + u.cached
                    if (tot > 0) {
                        val tokLabel = if (tot >= 1000) String.format(Locale.US, "%.1fk tokens", tot / 1000.0) else "$tot tokens"
                        add(tokLabel)
                    }
                    if (u.cost > 0.00005) {
                        add(String.format(Locale.US, "$%.4f", u.cost))
                    }
                }
            }
            if (metaParts.isNotEmpty() || event.text.isNotBlank()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (metaParts.isNotEmpty()) {
                        Text(
                            text = metaParts.joinToString(" · "),
                            fontFamily = FontFamily.Monospace,
                            fontSize = 10.5.sp,
                            color = faint,
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    if (event.text.isNotBlank()) {
                        Text(
                            text = "Pin",
                            fontSize = 11.5.sp,
                            color = faint,
                            modifier = Modifier
                                .clip(RoundedCornerShape(5.dp))
                                .clickable {
                                    haptics.play(H.SELECTION)
                                    onPin()
                                }
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = "Copy",
                            fontSize = 11.5.sp,
                            color = faint,
                            modifier = Modifier
                                .clip(RoundedCornerShape(5.dp))
                                .clickable {
                                    haptics.play(H.SELECTION)
                                    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    cm?.setPrimaryClip(ClipData.newPlainText("reply", event.text))
                                    onToast("Copied")
                                }
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CrewHandsRow(
    event: RoomEvent.Hands,
    from: AgentConfig?,
    to: AgentConfig?,
    connectTop: Boolean,
    connectBottom: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    line: Color,
    line2: Color,
    bad: Color,
    onPreviewHtml: (String) -> Unit,
    onToast: (String) -> Unit,
) {
    val toMark = to?.mark ?: "server"
    val fromMark = from?.mark ?: "server"

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom)
            .padding(top = 6.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .width(16.dp)
                .padding(top = 2.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            BrandMark(
                mark = toMark,
                size = 16.dp,
                monochromeTint = brandMonochromeTint(toMark, ink),
            )
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(
                    text = to?.short ?: event.to,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                Text(
                    text = "answered",
                    fontSize = 12.5.sp,
                    color = dim,
                )
                BrandMark(
                    mark = fromMark,
                    size = 12.dp,
                    monochromeTint = brandMonochromeTint(fromMark, ink),
                )
                Text(
                    text = from?.short ?: event.from,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = ink,
                )
                Text(
                    text = formatClockTime(event.at),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    color = faint,
                )
            }

            // .exchange block with 1.dp left vertical hairline bar
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .drawBehind {
                        drawLine(
                            color = line2,
                            start = Offset(0f, 0f),
                            end = Offset(0f, size.height),
                            strokeWidth = 1.dp.toPx(),
                        )
                    }
                    .padding(start = 11.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (event.ask.isNotBlank()) {
                    Text(
                        text = event.ask,
                        fontSize = 12.5.sp,
                        lineHeight = 18.sp,
                        color = dim,
                    )
                }
                if (event.answer.isNotBlank()) {
                    MarkdownBody(
                        markdown = event.answer,
                        onPreviewHtml = onPreviewHtml,
                        onCopied = onToast,
                    )
                }
                if (!event.error.isNullOrBlank()) {
                    ErrorNoticeBox(error = event.error, bad = bad)
                }
            }
        }
    }
}

@Composable
private fun NoteThreadRow(
    text: String,
    tone: String,
    connectTop: Boolean,
    connectBottom: Boolean,
    dim: Color,
    faint: Color,
    warn: Color,
    bad: Color,
    line: Color,
) {
    val dotColor = when (tone) {
        "bad" -> bad
        "warn" -> warn
        else -> faint
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom)
            .padding(top = 6.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.width(16.dp),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .size(5.dp)
                    .clip(CircleShape)
                    .background(dotColor),
            )
        }
        Text(
            text = text,
            fontSize = 12.5.sp,
            color = if (tone == "bad") bad else dim,
        )
    }
}

@Composable
private fun ArenaTimelineRow(
    group: TimelineRow.ArenaGroup,
    agentById: Map<String, AgentConfig>,
    connectTop: Boolean,
    connectBottom: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    line2: Color,
    bad: Color,
    onVote: (String) -> Unit,
    onPreviewHtml: (String) -> Unit,
    onToast: (String) -> Unit,
) {
    val contenders = remember(group.replies, group.liveContenders) {
        group.replies.map { r ->
            ArenaContender(
                who = r.who,
                text = r.text,
                acts = r.acts,
                live = false,
                error = r.error,
                ms = r.ms,
                started = r.at,
            )
        } + group.liveContenders.map { t ->
            ArenaContender(
                who = t.who,
                text = cleanLiveStreamingText(t.text),
                acts = t.acts,
                live = true,
                error = null,
                ms = 0L,
                started = t.started,
            )
        }
    }
    val settled = group.liveContenders.isEmpty() && contenders.isNotEmpty()
    val snapRowState = rememberLazyListState()
    val snapFling = rememberSnapFlingBehavior(lazyListState = snapRowState)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom)
            .padding(top = 8.dp, bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .width(16.dp)
                .padding(top = 2.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            Icon(
                imageVector = Sym.Split,
                contentDescription = "Side by side",
                tint = dim,
                modifier = Modifier.size(14.dp),
            )
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.padding(end = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = "Side by side",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                Text(
                    text = when {
                        group.winnerId != null -> "· Kept ${agentById[group.winnerId]?.short ?: group.winnerId}"
                        settled -> "· Keep the answer you like best"
                        else -> "· ${group.liveContenders.size} working"
                    },
                    fontSize = 12.sp,
                    color = dim,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                val cardWidth = (maxWidth * 0.84f).coerceIn(230.dp, 340.dp)
                LazyRow(
                    state = snapRowState,
                    flingBehavior = snapFling,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(end = 16.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    items(contenders, key = { "${group.arenaId}_${it.who}" }) { item ->
                        val ag = agentById[item.who]
                        val mark = ag?.mark ?: "server"
                        val isWinner = group.winnerId == item.who
                        val dimmedOut = group.winnerId != null && !isWinner

                        Surface(
                            color = well,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(
                                width = 1.dp,
                                color = if (isWinner) ink else line,
                            ),
                            tonalElevation = 0.dp,
                            shadowElevation = 0.dp,
                            modifier = Modifier
                                .width(cardWidth)
                                .alpha(if (dimmedOut) 0.52f else 1f),
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                ) {
                                    BrandMark(
                                        mark = mark,
                                        size = 14.dp,
                                        monochromeTint = brandMonochromeTint(mark, ink),
                                    )
                                    Text(
                                        text = ag?.short ?: item.who,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = ink,
                                        modifier = Modifier.weight(1f),
                                    )
                                    when {
                                        isWinner -> Text(
                                            text = "Kept",
                                            fontFamily = FontFamily.Monospace,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Medium,
                                            color = ink,
                                        )
                                        item.live -> LoaderSpin(size = 11.dp, color = dim)
                                        item.ms > 0 -> Text(
                                            text = String.format(Locale.US, "%.1f s", item.ms / 1000.0),
                                            fontFamily = FontFamily.Monospace,
                                            fontSize = 10.5.sp,
                                            color = faint,
                                        )
                                    }
                                }

                                if (item.text.isNotBlank()) {
                                    MarkdownBody(
                                        markdown = item.text,
                                        onPreviewHtml = onPreviewHtml,
                                        onCopied = onToast,
                                    )
                                } else if (!item.error.isNullOrBlank()) {
                                    ErrorNoticeBox(error = item.error, bad = bad)
                                } else {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = "Thinking…",
                                            fontSize = 12.5.sp,
                                            color = dim,
                                        )
                                        AgentStrip(
                                            alphabet = ag?.alphabet ?: ".:+*#",
                                            length = 12,
                                            color = faint,
                                        )
                                    }
                                }

                                if (settled && group.winnerId == null && item.error == null) {
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(8.dp))
                                            .border(1.dp, line2, RoundedCornerShape(8.dp))
                                            .clickable { onVote(item.who) }
                                            .padding(horizontal = 10.dp, vertical = 6.dp),
                                    ) {
                                        Text(
                                            text = "Keep this one",
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                            color = ink,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LiveTurnThreadRow(
    turn: LiveTurn,
    agent: AgentConfig?,
    from: AgentConfig?,
    nowMs: Long,
    connectTop: Boolean,
    connectBottom: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    line: Color,
    line2: Color,
) {
    val mark = agent?.mark ?: "server"
    val cleanText = remember(turn.text, turn.kind) {
        if (turn.kind == "say") cleanLiveStreamingText(turn.text) else turn.text
    }
    val calm = LocalCalm.current
    val caretAlpha = if (calm) 1f else {
        val inf = rememberInfiniteTransition(label = "caret")
        val a by inf.animateFloat(
            initialValue = 1f,
            targetValue = 0.2f,
            animationSpec = infiniteRepeatable(tween(450), RepeatMode.Reverse),
            label = "caretAlpha",
        )
        a
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .threadGutterLine(line, connectTop, connectBottom)
            .padding(top = 8.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .width(16.dp)
                .padding(top = 2.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            BrandMark(
                mark = mark,
                size = 16.dp,
                monochromeTint = brandMonochromeTint(mark, ink),
            )
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (turn.kind == "hands" && from != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Text(
                        text = from.short,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                    )
                    Text(
                        text = "asked",
                        fontSize = 12.5.sp,
                        color = dim,
                    )
                    BrandMark(
                        mark = mark,
                        size = 12.dp,
                        monochromeTint = brandMonochromeTint(mark, ink),
                    )
                    Text(
                        text = agent?.short ?: turn.who,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                    )
                }
                if (!turn.ask.isNullOrBlank()) {
                    Text(
                        text = turn.ask,
                        fontSize = 12.5.sp,
                        color = dim,
                        modifier = Modifier
                            .drawBehind {
                                drawLine(line2, Offset.Zero, Offset(0f, size.height), 1.dp.toPx())
                            }
                            .padding(start = 10.dp),
                    )
                }
            } else {
                Text(
                    text = agent?.short ?: turn.who,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
            }

            if (cleanText.isNotBlank()) {
                MarkdownBody(markdown = cleanText)
                Box(
                    modifier = Modifier
                        .size(width = 7.dp, height = 14.dp)
                        .alpha(caretAlpha)
                        .background(ink),
                )
            }

            // PC .workline: LoaderSpin + status verb + drifting AgentStrip + live elapsed clock
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                LoaderSpin(size = 11.dp, color = dim)
                Text(
                    text = turn.now.ifBlank { "${agent?.short ?: turn.who} is thinking" },
                    fontSize = 12.sp,
                    color = dim,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                AgentStrip(
                    alphabet = agent?.alphabet ?: ".:+*#",
                    length = 12,
                    color = faint,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    text = formatElapsedClock(turn.started, nowMs),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = faint,
                )
            }
        }
    }
}

@Composable
private fun ErrorNoticeBox(
    error: String,
    bad: Color,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(bad.copy(alpha = 0.08f))
            .border(1.dp, bad.copy(alpha = 0.30f), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(
            text = error,
            fontSize = 12.5.sp,
            lineHeight = 18.sp,
            color = bad,
        )
    }
}

@Composable
private fun CollapsibleActs(
    acts: List<Act>,
    key: String,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    bad: Color,
) {
    var open by rememberSaveable(key) { mutableStateOf(false) }
    val failedCount = remember(acts) { acts.count { it is Act.Tool && !it.ok } }
    val summary = remember(acts) {
        val tools = acts.count { it is Act.Tool }
        val edits = acts.count { it is Act.Edit }
        val subs = acts.count { it is Act.AgentStep }
        buildList {
            if (tools > 0) add("$tools tool call${if (tools == 1) "" else "s"}")
            if (edits > 0) add("$edits file change${if (edits == 1) "" else "s"}")
            if (subs > 0) add("$subs handoff${if (subs == 1) "" else "s"}")
        }.joinToString(", ")
    }

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(6.dp))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                ) { open = !open }
                .padding(vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Text(
                text = summary.ifEmpty { "${acts.size} steps" },
                fontSize = 11.5.sp,
                color = dim,
            )
            if (failedCount > 0) {
                Text(
                    text = "$failedCount failed",
                    fontSize = 11.5.sp,
                    color = bad,
                )
            }
            Icon(
                imageVector = if (open) Sym.ChevronDown else Sym.ChevronRight,
                contentDescription = null,
                tint = faint,
                modifier = Modifier.size(11.dp),
            )
        }

        AnimatedVisibility(visible = open) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                acts.forEach { act ->
                    val label = when (act) {
                        is Act.Tool -> "${act.name} ${act.detail}".trim()
                        is Act.Edit -> "${act.path} (${act.change})"
                        is Act.AgentStep -> "@${act.to}: ${act.task} · ${act.state}"
                    }
                    Text(
                        text = label,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = if (act is Act.Tool && !act.ok) bad else dim,
                    )
                }
            }
        }
    }
}

private fun saveImageToPictures(context: Context, file: File, mime: String): Boolean = runCatching {
    if (!file.exists()) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, file.name)
            put(MediaStore.Images.Media.MIME_TYPE, mime.ifBlank { "image/png" })
            put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Sunless")
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val uri = context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
        context.contentResolver.openOutputStream(uri)?.use { out ->
            file.inputStream().use { inp -> inp.copyTo(out) }
        } ?: return false
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        context.contentResolver.update(uri, values, null, null)
        true
    } else {
        @Suppress("DEPRECATION")
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Sunless")
        dir.mkdirs()
        file.copyTo(File(dir, file.name), overwrite = true)
        true
    }
}.getOrDefault(false)

@Composable
private fun ImageLightboxDialog(
    attachment: Attachment,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit,
) {
    val context = LocalContext.current
    val file = remember(attachment.localPath) { File(attachment.localPath) }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xF0080807))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                )
                .padding(20.dp),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = attachment.name,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = Color(0xFFF2F0EA),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val sz = formatCompactSize(attachment.sizeBytes)
                        if (sz.isNotEmpty()) {
                            Text(
                                text = sz,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                color = Color(0x9EF2F0EA),
                            )
                        }
                    }
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .border(1.dp, Color(0x36F2F0EA), RoundedCornerShape(8.dp))
                            .clickable {
                                val ok = saveImageToPictures(context, file, attachment.mime)
                                onToast(if (ok) "Saved to Pictures/Sunless" else "Could not save image")
                            }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                    ) {
                        Text(
                            text = "Save",
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = Color(0xFFF2F0EA),
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .border(1.dp, Color(0x26F2F0EA), RoundedCornerShape(8.dp))
                            .clickable(onClick = onDismiss),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Sym.Close,
                            contentDescription = "Close preview",
                            tint = Color(0xFFF2F0EA),
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(vertical = 16.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    AsyncImage(
                        model = file,
                        contentDescription = attachment.name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp)),
                    )
                }

                Spacer(Modifier.height(8.dp))
            }
        }
    }
}
