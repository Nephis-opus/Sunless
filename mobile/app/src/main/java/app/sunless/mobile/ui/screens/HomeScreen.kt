package app.sunless.mobile.ui.screens

import android.content.Intent
import android.net.Uri
import android.text.format.DateUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.carousel.HorizontalMultiBrowseCarousel
import androidx.compose.material3.carousel.rememberCarouselState
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.RoomMeta
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.SunlessLogo
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.OrionSheet
import app.sunless.mobile.ui.components.SwipeRow
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.packPolygon
import app.sunless.mobile.ui.components.reveal
import app.sunless.mobile.ui.components.springClick
import app.sunless.mobile.ui.components.tonal

@Composable
fun HomeScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current

    val rooms by vm.rooms.collectAsStateWithLifecycle()
    val runtimes by vm.runtimes.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()
    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()

    val agents = remember(settings, vaultVer) { vm.allAgents() }
    val readyIds = remember(settings, vaultVer, ledger) { vm.readyAgentIds() }

    val activeRooms = remember(rooms) { rooms.filter { !it.archived }.sortedWith(compareByDescending<RoomMeta> { it.pinned }.thenByDescending { it.updated }) }
    val pinned = remember(activeRooms) { activeRooms.filter { it.pinned } }
    val recent = remember(activeRooms) { activeRooms.filter { !it.pinned } }
    val archived = remember(rooms) { rooms.filter { it.archived }.sortedByDescending { it.updated } }

    var showNewSheet by rememberSaveable { mutableStateOf(false) }
    var showArchived by rememberSaveable { mutableStateOf(false) }
    var preselectedPackId by rememberSaveable { mutableStateOf<String?>(null) }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding(),
            contentPadding = PaddingValues(top = 12.dp, bottom = 120.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item(key = "header") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(MaterialTheme.colorScheme.primaryContainer),
                            contentAlignment = Alignment.Center,
                        ) {
                            SunlessLogo(size = 26.dp, tint = MaterialTheme.colorScheme.onPrimaryContainer)
                        }
                        Column {
                            Text("Sunless", style = MaterialTheme.typography.headlineSmallEmphasized)
                            Text(
                                text = if (settings.demoMode) "${readyIds.size} crew ready · Demo active"
                                else "${readyIds.size} agents connected",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    FilledTonalButton(
                        onClick = {
                            haptics.play(H.LIGHT)
                            vm.setTab("crew")
                        },
                    ) {
                        Icon(Sym.Crew, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Crew")
                    }
                }
            }

            item(key = "packs_title") {
                Text(
                    text = "Starter Packs",
                    style = MaterialTheme.typography.titleMediumEmphasized,
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }

            item(key = "packs_carousel") {
                val carouselState = rememberCarouselState { CatalogDefaults.packs.size }
                HorizontalMultiBrowseCarousel(
                    state = carouselState,
                    preferredItemWidth = 268.dp,
                    itemSpacing = 10.dp,
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(172.dp),
                ) { idx ->
                    val pack = CatalogDefaults.packs[idx]
                    val accent = Color(pack.accentHex)
                    val tone = tonal(accent, settings.isDark)
                    Surface(
                        color = tone.container,
                        modifier = Modifier
                            .fillMaxSize()
                            .maskClip(RoundedCornerShape(26.dp))
                            .border(1.dp, tone.border.copy(alpha = 0.45f), RoundedCornerShape(26.dp))
                            .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(26.dp)) {
                                preselectedPackId = pack.id
                                showNewSheet = true
                            },
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(16.dp),
                            verticalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(38.dp)
                                        .clip(packPolygon(pack.shape).toShape())
                                        .background(accent),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(Sym.Sparkles, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                                }
                                Surface(
                                    color = accent.copy(alpha = 0.18f),
                                    shape = CircleShape,
                                ) {
                                    Text(
                                        text = "${pack.crew.size} crew",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                    )
                                }
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(
                                    text = pack.name,
                                    style = MaterialTheme.typography.titleMediumEmphasized,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = pack.line,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }

            if (activeRooms.isEmpty()) {
                item(key = "empty_rooms") {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        shape = RoundedCornerShape(26.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                    ) {
                        Column(
                            modifier = Modifier.padding(22.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("Start your first crew room", style = MaterialTheme.typography.titleLargeEmphasized)
                            Text(
                                "Pick two or three models, attach a phone folder if needed, or launch the Interactive Page demo right inside WebView.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Button(
                                    onClick = {
                                        haptics.play(H.CONFIRM)
                                        val pack = CatalogDefaults.packs.first()
                                        val crew = if (settings.demoMode || readyIds.all { it.startsWith("demo") }) {
                                            listOf("demo-claude", "demo-gemini", "demo-codex")
                                        } else {
                                            readyIds.take(3).ifEmpty { listOf("gemini-api", "claude-api") }
                                        }
                                        vm.createRoom(
                                            name = pack.name,
                                            crew = crew,
                                            packId = pack.id,
                                            starterPrompt = pack.ideas.first(),
                                            isDemo = crew.all { it.startsWith("demo-") },
                                        )
                                    },
                                ) {
                                    Text("Try Interactive HTML Demo")
                                }
                                FilledTonalButton(onClick = { showNewSheet = true }) {
                                    Text("Custom Room")
                                }
                            }
                        }
                    }
                }
            }

            if (pinned.isNotEmpty()) {
                item(key = "pinned_hdr") {
                    Text(
                        text = "Pinned",
                        style = MaterialTheme.typography.labelLargeEmphasized,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(horizontal = 20.dp),
                    )
                }
                itemsIndexed(pinned, key = { _, r -> "pin_${r.id}" }) { idx, room ->
                    RoomRowItem(
                        room = room,
                        index = idx,
                        busy = runtimes[room.id]?.busy == true,
                        agents = agents,
                        onOpen = { vm.openRoom(room.id) },
                        onPin = {
                            haptics.play(H.SELECTION)
                            vm.togglePin(room.id)
                        },
                        onArchive = {
                            haptics.play(H.LIGHT)
                            vm.setArchived(room.id, true)
                            vm.toast("Archived ${room.name}")
                        },
                    )
                }
            }

            if (recent.isNotEmpty()) {
                item(key = "recent_hdr") {
                    Text(
                        text = if (pinned.isEmpty()) "Rooms" else "Recent",
                        style = MaterialTheme.typography.labelLargeEmphasized,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp),
                    )
                }
                itemsIndexed(recent, key = { _, r -> "rec_${r.id}" }) { idx, room ->
                    RoomRowItem(
                        room = room,
                        index = idx + pinned.size,
                        busy = runtimes[room.id]?.busy == true,
                        agents = agents,
                        onOpen = { vm.openRoom(room.id) },
                        onPin = {
                            haptics.play(H.SELECTION)
                            vm.togglePin(room.id)
                        },
                        onArchive = {
                            haptics.play(H.LIGHT)
                            vm.setArchived(room.id, true)
                            vm.toast("Archived ${room.name}")
                        },
                    )
                }
            }

            if (archived.isNotEmpty()) {
                item(key = "arch_toggle") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(onClick = { showArchived = !showArchived }) {
                            Text(if (showArchived) "Hide archived (${archived.size})" else "Show archived (${archived.size})")
                        }
                    }
                }
                if (showArchived) {
                    itemsIndexed(archived, key = { _, r -> "arch_${r.id}" }) { _, room ->
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceContainerLowest,
                            shape = RoundedCornerShape(20.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(room.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(room.lastPreview.ifBlank { "Archived room" }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton(onClick = { vm.setArchived(room.id, false) }) { Text("Restore") }
                                    TextButton(onClick = { vm.deleteRoom(room.id) }) {
                                        Text("Delete", color = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        FloatingActionButton(
            onClick = {
                haptics.play(H.LIGHT)
                preselectedPackId = null
                showNewSheet = true
            },
            containerColor = MaterialTheme.colorScheme.primary,
            contentColor = MaterialTheme.colorScheme.onPrimary,
            shape = RoundedCornerShape(20.dp),
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 20.dp, bottom = 104.dp),
        ) {
            Icon(Sym.Add, contentDescription = "New Room")
        }
    }

    if (showNewSheet) {
        NewRoomSheet(
            agents = agents,
            readyIds = readyIds,
            initialPackId = preselectedPackId,
            onDismiss = { showNewSheet = false },
            onCreate = { name, crew, access, packId, folderUri, folderLabel, starter ->
                val isDemo = crew.all { it.startsWith("demo-") }
                vm.createRoom(
                    name = name,
                    crew = crew,
                    access = access,
                    packId = packId,
                    workspaceUri = folderUri,
                    workspaceLabel = folderLabel,
                    starterPrompt = starter,
                    isDemo = isDemo,
                )
                showNewSheet = false
            },
        )
    }
}

@Composable
private fun RoomRowItem(
    room: RoomMeta,
    index: Int,
    busy: Boolean,
    agents: List<AgentConfig>,
    onOpen: () -> Unit,
    onPin: () -> Unit,
    onArchive: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val calm = LocalCalm.current
    val crewConfigs = room.crew.mapNotNull { id -> agents.firstOrNull { it.id == id } }
    val relTime = remember(room.updated) {
        DateUtils.getRelativeTimeSpanString(
            room.updated,
            System.currentTimeMillis(),
            DateUtils.MINUTE_IN_MILLIS,
            DateUtils.FORMAT_ABBREV_RELATIVE,
        ).toString()
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .reveal(index, key = "home_rooms"),
    ) {
        SwipeRow(
            pinned = room.pinned,
            onPin = onPin,
            onArchive = onArchive,
            onThresholdHaptic = { haptics.play(H.SELECTION) },
            calm = calm,
        ) {
            Surface(
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                shape = RoundedCornerShape(24.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(24.dp), onClick = onOpen),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    // Overlapping brand avatar stack
                    Box(modifier = Modifier.size(width = 56.dp, height = 40.dp)) {
                        crewConfigs.take(3).forEachIndexed { idx, ag ->
                            Box(
                                modifier = Modifier
                                    .offset(x = (idx * 13).dp, y = if (idx % 2 == 1) 4.dp else 0.dp)
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                                    .border(1.5.dp, Color(ag.accentHex).copy(alpha = 0.6f), CircleShape),
                                contentAlignment = Alignment.Center,
                            ) {
                                BrandMark(mark = ag.mark, size = 16.dp)
                            }
                        }
                    }

                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = room.name,
                                style = MaterialTheme.typography.titleMediumEmphasized,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            if (room.pinned) {
                                Icon(Sym.Pin, contentDescription = "Pinned", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(13.dp))
                            }
                            if (busy) {
                                Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = CircleShape) {
                                    Text(
                                        "Live",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                    )
                                }
                            }
                        }
                        Text(
                            text = room.lastPreview.ifBlank {
                                crewConfigs.joinToString(" · ") { it.short }.ifBlank { "Tap to open room" }
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }

                    Column(
                        horizontalAlignment = Alignment.End,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(relTime, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceContainerHighest,
                            shape = CircleShape,
                        ) {
                            Text(
                                text = room.access.label,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NewRoomSheet(
    agents: List<AgentConfig>,
    readyIds: Set<String>,
    initialPackId: String?,
    onDismiss: () -> Unit,
    onCreate: (
        name: String,
        crew: List<String>,
        access: Access,
        packId: String?,
        folderUri: String?,
        folderLabel: String?,
        starterPrompt: String?,
    ) -> Unit,
) {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    val ctx = LocalContext.current

    val initialPack = CatalogDefaults.packs.firstOrNull { it.id == initialPackId }
    var roomName by rememberSaveable { mutableStateOf(initialPack?.name ?: "") }
    var selectedPackId by rememberSaveable { mutableStateOf(initialPackId) }
    var access by remember { mutableStateOf(Access.WORKSPACE) }
    var folderUri by rememberSaveable { mutableStateOf(settings.defaultWorkspaceUri) }
    var folderLabel by rememberSaveable { mutableStateOf(settings.defaultWorkspaceLabel) }
    var starterPrompt by rememberSaveable { mutableStateOf(initialPack?.ideas?.firstOrNull().orEmpty()) }

    val defaultCrew = remember(agents, readyIds, initialPackId) {
        val packCrew = initialPack?.crew.orEmpty().filter { it in readyIds }
        when {
            packCrew.isNotEmpty() -> packCrew
            readyIds.any { !it.startsWith("demo-") } -> readyIds.filterNot { it.startsWith("demo-") }.take(3)
            else -> listOf("demo-claude", "demo-gemini", "demo-codex").filter { id -> agents.any { it.id == id } }
        }
    }
    var pickedCrew by remember { mutableStateOf(defaultCrew.ifEmpty { agents.take(2).map { it.id } }) }

    val treeLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            runCatching { ctx.contentResolver.takePersistableUriPermission(uri, flags) }
            folderUri = uri.toString()
            folderLabel = vm.resolveTreeLabel(uri)
        }
    }

    OrionSheet(onDismiss = onDismiss) {
        Text("New Crew Room", style = MaterialTheme.typography.headlineSmallEmphasized)

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            OutlinedTextField(
                value = roomName,
                onValueChange = { roomName = it },
                label = { Text("Room name") },
                placeholder = { Text("e.g. Landing Page Sprint") },
                singleLine = true,
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            Text("Starter Pack (optional)", style = MaterialTheme.typography.labelLargeEmphasized)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = selectedPackId == null,
                    onClick = { selectedPackId = null },
                    label = { Text("Blank Room") },
                )
                CatalogDefaults.packs.forEach { pack ->
                    FilterChip(
                        selected = selectedPackId == pack.id,
                        onClick = {
                            selectedPackId = pack.id
                            if (roomName.isBlank()) roomName = pack.name
                            if (starterPrompt.isBlank()) starterPrompt = pack.ideas.firstOrNull().orEmpty()
                        },
                        label = { Text(pack.name) },
                    )
                }
            }

            Text("Crew Members (${pickedCrew.size} selected)", style = MaterialTheme.typography.labelLargeEmphasized)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                agents.forEach { agent ->
                    val on = agent.id in pickedCrew
                    val ready = agent.id in readyIds
                    FilterChip(
                        selected = on,
                        onClick = {
                            haptics.play(H.SELECTION)
                            pickedCrew = if (on) {
                                if (pickedCrew.size > 1) pickedCrew - agent.id else pickedCrew
                            } else {
                                pickedCrew + agent.id
                            }
                        },
                        leadingIcon = { BrandMark(agent.mark, size = 16.dp) },
                        label = {
                            Text(if (ready) agent.short else "${agent.short} (no key)")
                        },
                    )
                }
            }

            Text("Tool Permission", style = MaterialTheme.typography.labelLargeEmphasized)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Access.entries.forEach { mode ->
                    val sel = access == mode
                    Surface(
                        color = if (sel) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                        contentColor = if (sel) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .weight(1f)
                            .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(14.dp)) {
                                if (mode == Access.FULL && !app.sunless.mobile.engine.DeviceStorage.hasAllFilesAccess(ctx)) {
                                    app.sunless.mobile.engine.DeviceStorage.openAllFilesAccessSettings(ctx)
                                }
                                access = mode
                            },
                    ) {
                        Box(modifier = Modifier.padding(vertical = 10.dp), contentAlignment = Alignment.Center) {
                            Text(mode.label, style = MaterialTheme.typography.labelMediumEmphasized)
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Workspace Folder", style = MaterialTheme.typography.labelLargeEmphasized)
                    Text(
                        folderLabel ?: if (access == Access.FULL) "Whole phone (/storage/emulated/0)" else "None attached",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                OutlinedButton(onClick = { treeLauncher.launch(null) }) {
                    Text(if (folderLabel == null) "Attach" else "Change")
                }
            }

            OutlinedTextField(
                value = starterPrompt,
                onValueChange = { starterPrompt = it },
                label = { Text("First message (optional)") },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            Button(
                onClick = {
                    haptics.play(H.CONFIRM)
                    onCreate(
                        roomName.ifBlank { initialPack?.name ?: "Crew Room" },
                        pickedCrew,
                        access,
                        selectedPackId,
                        folderUri,
                        folderLabel,
                        starterPrompt.ifBlank { null },
                    )
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
            ) {
                Text("Create & Open Room", style = MaterialTheme.typography.labelLargeEmphasized)
            }
        }
    }
}
