package app.sunless.mobile.ui.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.BuildConfig
import app.sunless.mobile.R
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Settings
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.Notifier
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.HySailsLogo
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalReveal
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import app.sunless.mobile.ui.theme.PaletteMaker
import app.sunless.mobile.ui.theme.Palettes
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    val reveal = LocalReveal.current
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    @Suppress("DEPRECATION")
    val clipboard = LocalClipboardManager.current

    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()

    val bg = MaterialTheme.colorScheme.background
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.42f)
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainerHigh
    val line = MaterialTheme.colorScheme.outlineVariant

    val allAgents = remember(settings, vaultVer, ledger) { vm.allAgents() }
    val readyIds = remember(settings, vaultVer, ledger) { vm.readyAgentIds() }
    val usableAgents = remember(allAgents, readyIds, settings.demoMode) {
        SettingsLogic.usableDefaultAgents(allAgents, readyIds, settings.demoMode)
    }
    val usableIdSet = remember(usableAgents) { usableAgents.mapTo(HashSet()) { it.id } }
    val customConnectors = remember(allAgents) {
        allAgents.filter { !it.builtin && it.kind != ConnectorKind.DEMO }
    }

    val resolvedMainId = remember(settings.routeMode, settings.defaultCrew, usableAgents) {
        SettingsLogic.resolvedMainAgentId(settings.routeMode, settings.defaultCrew, usableAgents)
    }

    var studioExpanded by rememberSaveable { mutableStateOf(false) }
    var habitsExpanded by rememberSaveable { mutableStateOf(false) }
    var logoTargetId by remember { mutableStateOf<String?>(null) }
    var notifDeniedHint by remember { mutableStateOf(false) }
    var copiedPath by remember { mutableStateOf(false) }

    LaunchedEffect(copiedPath) {
        if (copiedPath) {
            delay(1600)
            copiedPath = false
        }
    }

    val folderPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree(),
    ) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            }
            vm.setWorkspace(null, uri)
            haptics.play(H.CONFIRM)
        }
    }

    val notifPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            notifDeniedHint = false
            vm.updateSettings { it.copy(notify = true) }
            haptics.play(H.CONFIRM)
        } else {
            notifDeniedHint = true
            vm.updateSettings { it.copy(notify = false) }
            haptics.play(H.WARNING)
        }
    }

    val dataPath = remember { Store.dataDir.absolutePath }
    val keystoreActive = remember(vaultVer) { Store.vault.isEncrypted() }

    CompositionLocalProvider(LocalContentColor provides ink) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .background(bg)
                .navigationBarsPadding(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 36.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            item(key = "pagehead") {
                Text(
                    text = "Make Singularity feel right on your phone — tune your theme, default crew, and hardware preferences.",
                    fontSize = 13.5.sp,
                    lineHeight = 19.sp,
                    color = dim,
                )
            }

            // 1. APPEARANCE
            item(key = "appearance") {
                SettingsGroup(title = "APPEARANCE", sheet = sheet, line = line) {
                    StackedSettingRow(
                        label = "Theme",
                        sub = "Surface and contrast mode",
                        ink = ink,
                        dim = dim,
                    ) {
                        SettingsSegmentedControl(
                            choices = SettingsLogic.themeModeChoices,
                            selectedId = settings.themeMode,
                            ink = ink,
                            bg = bg,
                            dim = dim,
                            well = well,
                            line = line,
                            onSelect = { nextMode, center ->
                                if (nextMode != settings.themeMode) {
                                    haptics.play(H.SELECTION)
                                    val apply = { vm.updateSettings { it.copy(themeMode = nextMode) } }
                                    if (settings.disableAnimations) apply() else reveal.reveal(center, apply)
                                }
                            },
                        )
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    ColorsStudioAccordion(
                        settings = settings,
                        expanded = studioExpanded,
                        onToggle = {
                            haptics.play(H.LIGHT)
                            studioExpanded = !studioExpanded
                        },
                        ink = ink,
                        bg = bg,
                        dim = dim,
                        faint = faint,
                        well = well,
                        line = line,
                        onUpdateSettings = { vm.updateSettings(it) },
                    )
                }
            }

            // 2. ROOMS
            item(key = "rooms") {
                SettingsGroup(title = "ROOMS", sheet = sheet, line = line) {
                    StackedSettingRow(
                        label = "Default crew",
                        sub = "Agents added when you open a new chat",
                        ink = ink,
                        dim = dim,
                    ) {
                        if (usableAgents.isEmpty()) {
                            Text(
                                text = "Add an API key or custom connector in Agents to pick your default crew.",
                                fontSize = 12.5.sp,
                                lineHeight = 17.sp,
                                color = dim,
                            )
                        } else {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                usableAgents.forEach { agent ->
                                    val on = agent.id in settings.defaultCrew
                                    AgentToggleChip(
                                        label = agent.short,
                                        mark = agent.mark,
                                        selected = on,
                                        ink = ink,
                                        bg = bg,
                                        dim = dim,
                                        well = well,
                                        line = line,
                                        onClick = {
                                            haptics.play(H.SELECTION)
                                            val next = SettingsLogic.toggleDefaultCrew(
                                                current = settings.defaultCrew,
                                                agentId = agent.id,
                                                minOneIn = usableIdSet,
                                            )
                                            vm.updateSettings { it.copy(defaultCrew = next) }
                                        },
                                    )
                                }
                            }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    StackedSettingRow(
                        label = "Main agent",
                        sub = if (resolvedMainId == null) {
                            "Auto (Elo) picks the strongest fit per prompt"
                        } else {
                            "Pinned lead replies first in new chats"
                        },
                        ink = ink,
                        dim = dim,
                    ) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            AgentToggleChip(
                                label = "Auto (Elo)",
                                mark = null,
                                selected = resolvedMainId == null,
                                ink = ink,
                                bg = bg,
                                dim = dim,
                                well = well,
                                line = line,
                                onClick = {
                                    haptics.play(H.SELECTION)
                                    val (crew, mode) = SettingsLogic.promoteMainAgent(settings.defaultCrew, null)
                                    vm.updateSettings { it.copy(defaultCrew = crew, routeMode = mode) }
                                },
                            )
                            usableAgents.forEach { agent ->
                                AgentToggleChip(
                                    label = agent.short,
                                    mark = agent.mark,
                                    selected = resolvedMainId == agent.id,
                                    ink = ink,
                                    bg = bg,
                                    dim = dim,
                                    well = well,
                                    line = line,
                                    onClick = {
                                        haptics.play(H.SELECTION)
                                        val (crew, mode) = SettingsLogic.promoteMainAgent(settings.defaultCrew, agent.id)
                                        vm.updateSettings { it.copy(defaultCrew = crew, routeMode = mode) }
                                    },
                                )
                            }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    val notifOn = settings.notify && Notifier.hasPermission(context)
                    InlineSettingRow(
                        label = "Notifications",
                        sub = if (notifDeniedHint) {
                            "Permission blocked — allow notifications in Android settings"
                        } else {
                            "Alert when a reply finishes or needs approval in background"
                        },
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = notifOn) { target ->
                            haptics.play(H.SELECTION)
                            if (!target) {
                                notifDeniedHint = false
                                vm.updateSettings { it.copy(notify = false) }
                            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !Notifier.hasPermission(context)) {
                                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                notifDeniedHint = false
                                vm.updateSettings { it.copy(notify = true) }
                            }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Default folder",
                        sub = settings.defaultWorkspaceLabel ?: "Optional folder shared with new rooms",
                        ink = ink,
                        dim = dim,
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (settings.defaultWorkspaceUri != null) {
                                MonoPillButton(
                                    text = "Clear",
                                    compact = true,
                                    onClick = {
                                        haptics.play(H.LIGHT)
                                        vm.setWorkspace(null, null)
                                    },
                                )
                            }
                            MonoPillButton(
                                text = if (settings.defaultWorkspaceUri != null) "Change" else "Choose",
                                compact = true,
                                onClick = {
                                    haptics.play(H.LIGHT)
                                    folderPicker.launch(null)
                                },
                            )
                        }
                    }
                }
            }

            // 3. YOUR CONNECTORS (custom icon customization, shown only if user added custom connectors)
            if (customConnectors.isNotEmpty()) {
                item(key = "connectors") {
                    SettingsGroup(title = "YOUR CONNECTORS", sheet = sheet, line = line) {
                        customConnectors.forEachIndexed { idx, agent ->
                            ConnectorIconRow(
                                agent = agent,
                                ink = ink,
                                dim = dim,
                                well = well,
                                line = line,
                                onPickLogo = {
                                    haptics.play(H.LIGHT)
                                    logoTargetId = agent.id
                                },
                            )
                            if (idx < customConnectors.lastIndex) {
                                HorizontalDivider(thickness = 1.dp, color = line)
                            }
                        }
                    }
                }
            }

            // 4. PHONE (strictly working hardware controls)
            item(key = "phone") {
                SettingsGroup(title = "PHONE", sheet = sheet, line = line) {
                    InlineSettingRow(
                        label = "120 Hz display",
                        sub = "Prefer highest display refresh rate",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.highRefreshRate) { on ->
                            haptics.play(H.SELECTION)
                            vm.updateSettings { it.copy(highRefreshRate = on) }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Reduce motion",
                        sub = "Snap transitions instead of spring curves",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.disableAnimations) { on ->
                            haptics.play(H.SELECTION)
                            vm.updateSettings { it.copy(disableAnimations = on) }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Haptics",
                        sub = "Tactile ticks on buttons, picks, and swipes",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.hapticsEnabled) { on ->
                            vm.updateSettings { it.copy(hapticsEnabled = on) }
                            if (on) haptics.play(H.CONFIRM)
                        }
                    }
                }
            }

            // 5. CREW HABITS
            item(key = "habits") {
                SettingsGroup(title = "CREW HABITS", sheet = sheet, line = line) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                role = Role.Button,
                            ) {
                                haptics.play(H.LIGHT)
                                habitsExpanded = !habitsExpanded
                            }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(
                            modifier = Modifier.weight(1f).padding(end = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = "Agent behavior rules",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Medium,
                                color = ink,
                            )
                            Text(
                                text = "${settings.habits.size} of ${CatalogDefaults.habits.size} active across rooms",
                                fontSize = 12.sp,
                                color = dim,
                            )
                        }
                        Text(
                            text = if (habitsExpanded) "Hide" else "Configure",
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace,
                            color = dim,
                        )
                    }

                    AnimatedVisibility(
                        visible = habitsExpanded,
                        enter = expandVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeIn(tween(180)),
                        exit = shrinkVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeOut(tween(130)),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            CatalogDefaults.habits.forEach { habit ->
                                HorizontalDivider(thickness = 1.dp, color = line)
                                InlineSettingRow(
                                    label = habit.name,
                                    sub = habit.line,
                                    ink = ink,
                                    dim = dim,
                                ) {
                                    MonoSwitch(checked = habit.id in settings.habits) {
                                        haptics.play(H.SELECTION)
                                        vm.toggleHabit(habit.id)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 6. DATA & ABOUT
            item(key = "data") {
                SettingsGroup(title = "DATA", sheet = sheet, line = line) {
                    InlineSettingRow(
                        label = "Stored on this phone",
                        sub = SettingsLogic.shortPathLabel(dataPath),
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoPillButton(
                            text = if (copiedPath) "Copied" else "Copy",
                            compact = true,
                            onClick = {
                                haptics.play(H.LIGHT)
                                clipboard.setText(AnnotatedString(dataPath))
                                copiedPath = true
                            },
                        )
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Keychain",
                        sub = if (keystoreActive) "API keys encrypted in Android Keystore" else "Private app storage",
                        ink = ink,
                        dim = dim,
                    ) {
                        Text(
                            text = if (keystoreActive) "AES-256-GCM" else "Local",
                            fontSize = 11.5.sp,
                            fontFamily = FontFamily.Monospace,
                            color = dim,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(well)
                                .border(1.dp, line, RoundedCornerShape(6.dp))
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Welcome screens",
                        sub = "Replay the first-run introduction",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoPillButton(
                            text = "Show again",
                            compact = true,
                            onClick = {
                                haptics.play(H.LIGHT)
                                vm.updateSettings { it.copy(onboarded = false) }
                            },
                        )
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    // App Version + Maker footer (PC Maker.tsx parity)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                HySailsLogo(size = 22.dp, tint = ink)
                                Text(
                                    text = "Sunless",
                                    fontSize = 14.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ink,
                                )
                            }
                            Text(
                                text = "v${BuildConfig.VERSION_NAME}",
                                fontSize = 11.5.sp,
                                fontFamily = FontFamily.Monospace,
                                color = faint,
                            )
                        }

                        var updateStatus by remember { mutableStateOf("") }
                        var checkingUpdate by remember { mutableStateOf(false) }
                        var pendingUpdate by remember { mutableStateOf<app.sunless.mobile.engine.AppUpdateInfo?>(null) }
                        val updateScope = rememberCoroutineScope()
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = updateStatus.ifBlank { "Updates via GitHub Releases" },
                                fontSize = 12.sp,
                                color = dim,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(8.dp))
                            val upd = pendingUpdate
                            if (upd != null && upd.hasUpdate) {
                                TextButton(
                                    onClick = {
                                        val started = app.sunless.mobile.engine.AppUpdater.downloadAndInstall(context, upd)
                                        updateStatus = if (started) "Downloading v${upd.latestVersion}…" else "Allow installs from Sunless, then tap again."
                                    },
                                ) {
                                    Text("Install v${upd.latestVersion}", fontSize = 12.sp, color = ink)
                                }
                            } else {
                                TextButton(
                                    enabled = !checkingUpdate,
                                    onClick = {
                                        checkingUpdate = true
                                        updateStatus = "Checking…"
                                        updateScope.launch {
                                            val res = app.sunless.mobile.engine.AppUpdater.checkForUpdate()
                                            checkingUpdate = false
                                            res.onSuccess { info ->
                                                pendingUpdate = info
                                                updateStatus = when {
                                                    info.hasUpdate -> "v${info.latestVersion} available"
                                                    else -> "Up to date (v${info.currentVersion})"
                                                }
                                            }.onFailure { err ->
                                                updateStatus = err.message ?: "Update check failed"
                                            }
                                        }
                                    },
                                ) {
                                    Text(if (checkingUpdate) "Checking…" else "Check updates", fontSize = 12.sp, color = ink)
                                }
                            }
                        }

                        HorizontalDivider(thickness = 1.dp, color = line)

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) {
                                    haptics.play(H.LIGHT)
                                    runCatching { uriHandler.openUri("https://github.com/Nephis-opus/Sunless") }
                                }
                                .padding(vertical = 2.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Image(
                                painter = painterResource(id = R.drawable.maker_avatar),
                                contentDescription = "InsomniacZero",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(38.dp)
                                    .clip(CircleShape)
                                    .border(1.dp, line, CircleShape),
                            )
                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(1.dp),
                            ) {
                                Text(
                                    text = "MADE BY",
                                    fontSize = 10.sp,
                                    fontFamily = FontFamily.Monospace,
                                    letterSpacing = 0.08.sp,
                                    color = faint,
                                )
                                Text(
                                    text = "InsomniacZero",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = ink,
                                )
                                Text(
                                    text = "@Insomniac-Zero",
                                    fontSize = 12.sp,
                                    color = dim,
                                )
                            }
                            Text(
                                text = "GitHub ↗",
                                fontSize = 12.sp,
                                fontFamily = FontFamily.Monospace,
                                color = dim,
                            )
                        }
                    }
                }
            }
        }
    }

    val logoAgent = logoTargetId?.let { id -> customConnectors.firstOrNull { it.id == id } }
    if (logoAgent != null) {
        LogoPickerSheet(
            currentMark = logoAgent.mark,
            onSelect = { mark ->
                vm.updateConnectorMark(logoAgent.id, mark)
                logoTargetId = null
            },
            onDismiss = { logoTargetId = null },
        )
    }
}

@Composable
private fun SettingsGroup(
    title: String,
    sheet: Color,
    line: Color,
    content: @Composable ColumnScope.() -> Unit,
) {
    val corner = 12.dp
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = title,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Medium,
            letterSpacing = 0.7.sp,
            color = dim.copy(alpha = 0.72f),
            modifier = Modifier.padding(horizontal = 4.dp),
        )
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(corner))
                .background(sheet)
                .border(1.dp, line, RoundedCornerShape(corner)),
            content = content,
        )
    }
}

@Composable
private fun InlineSettingRow(
    label: String,
    sub: String?,
    ink: Color,
    dim: Color,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .padding(end = 12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = label,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            if (!sub.isNullOrBlank()) {
                Text(
                    text = sub,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    color = dim,
                )
            }
        }
        trailing()
    }
}

@Composable
private fun StackedSettingRow(
    label: String,
    sub: String?,
    ink: Color,
    dim: Color,
    body: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = label,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            if (!sub.isNullOrBlank()) {
                Text(
                    text = sub,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    color = dim,
                )
            }
        }
        body()
    }
}

@Composable
private fun SettingsSegmentedControl(
    choices: List<SettingsLogic.Choice>,
    selectedId: String,
    ink: Color,
    bg: Color,
    dim: Color,
    well: Color,
    line: Color,
    compact: Boolean = false,
    onSelect: (id: String, center: Offset?) -> Unit,
) {
    val frameCorner = 9.dp
    val segCorner = 7.dp
    Row(
        modifier = Modifier
            .let { if (compact) it else it.fillMaxWidth() }
            .clip(RoundedCornerShape(frameCorner))
            .background(well)
            .border(1.dp, line, RoundedCornerShape(frameCorner))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        choices.forEach { choice ->
            val selected = choice.id == selectedId
            var boundsCenter by remember { mutableStateOf<Offset?>(null) }
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .then(if (compact) Modifier else Modifier.weight(1f))
                    .onGloballyPositioned { coords ->
                        boundsCenter = coords.boundsInRoot().center
                    }
                    .clip(RoundedCornerShape(segCorner))
                    .background(if (selected) ink else Color.Transparent)
                    .springClick(
                        haptic = H.SELECTION,
                        shape = RoundedCornerShape(segCorner),
                    ) {
                        onSelect(choice.id, boundsCenter)
                    }
                    .padding(horizontal = if (compact) 11.dp else 8.dp, vertical = 7.dp),
            ) {
                Text(
                    text = choice.label,
                    fontSize = 12.5.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    color = if (selected) bg else dim,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

@Composable
private fun AgentToggleChip(
    label: String,
    mark: String?,
    selected: Boolean,
    ink: Color,
    bg: Color,
    dim: Color,
    well: Color,
    line: Color,
    onClick: () -> Unit,
) {
    val corner = 8.dp
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(corner))
            .background(if (selected) ink else well)
            .border(
                width = 1.dp,
                color = if (selected) ink else line,
                shape = RoundedCornerShape(corner),
            )
            .springClick(
                haptic = H.SELECTION,
                shape = RoundedCornerShape(corner),
                onClick = onClick,
            )
            .padding(horizontal = 10.dp, vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (mark != null) {
            BrandMark(
                mark = mark,
                size = 14.dp,
                monochromeTint = brandMonochromeTint(mark, if (selected) bg else ink),
            )
        }
        Text(
            text = label,
            fontSize = 12.5.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            color = if (selected) bg else dim,
            maxLines = 1,
            softWrap = false,
        )
    }
}

@Composable
private fun ConnectorIconRow(
    agent: AgentConfig,
    ink: Color,
    dim: Color,
    well: Color,
    line: Color,
    onPickLogo: () -> Unit,
) {
    val iconCorner = 8.dp
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(iconCorner))
                .background(well)
                .border(1.dp, line, RoundedCornerShape(iconCorner))
                .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(iconCorner), onClick = onPickLogo),
        ) {
            BrandMark(
                mark = agent.mark,
                size = 18.dp,
                monochromeTint = brandMonochromeTint(agent.mark, ink),
            )
        }
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = agent.short,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            Text(
                text = agent.baseUrl.takeIf { it.isNotBlank() }?.let(SettingsLogic::shortHost) ?: agent.good,
                fontSize = 12.sp,
                color = dim,
            )
        }
        MonoPillButton(
            text = "Icon",
            compact = true,
            onClick = onPickLogo,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.ColorsStudioAccordion(
    settings: Settings,
    expanded: Boolean,
    onToggle: () -> Unit,
    ink: Color,
    bg: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    onUpdateSettings: ((Settings) -> Settings) -> Unit,
) {
    val haptics = LocalHaptics.current
    val activeSummary = when {
        settings.customPaletteEnabled -> "OKLCH Studio"
        settings.materialYou && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> "Material You"
        settings.paletteId == "singularity" || settings.paletteId == "hysails" -> "Singularity Monochrome"
        else -> Palettes.byId(settings.paletteId).label
    }
    val previewColor = when {
        settings.customPaletteEnabled -> Color(settings.customPaletteSeedHex)
        settings.materialYou -> MaterialTheme.colorScheme.primary
        settings.paletteId == "singularity" || settings.paletteId == "hysails" -> ink
        else -> Palettes.byId(settings.paletteId).primarySeed
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = onToggle,
            )
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier.weight(1f).padding(end = 12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = "Colors & Studio",
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            Text(
                text = activeSummary,
                fontSize = 12.sp,
                color = dim,
            )
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(previewColor)
                    .border(1.dp, line, CircleShape),
            )
            Text(
                text = if (expanded) "Hide" else "Customize",
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
                color = dim,
            )
        }
    }

    AnimatedVisibility(
        visible = expanded,
        enter = expandVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeIn(tween(180)),
        exit = shrinkVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) + fadeOut(tween(130)),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 14.dp, end = 14.dp, bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            HorizontalDivider(thickness = 1.dp, color = line)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                        Text("Material You", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = ink)
                        Text("Wallpaper dynamic colors", fontSize = 11.5.sp, color = dim)
                    }
                    MonoSwitch(checked = settings.materialYou) { on ->
                        haptics.play(H.SELECTION)
                        onUpdateSettings { it.copy(materialYou = on, customPaletteEnabled = if (on) false else it.customPaletteEnabled) }
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Palettes",
                    fontSize = 11.5.sp,
                    fontFamily = FontFamily.Monospace,
                    color = faint,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val chips = remember {
                        listOf(
                            app.sunless.mobile.ui.theme.PaletteSpec("singularity", "Singularity", Color(0xFF0E0E0D), Color(0xFFDCAB22)),
                        ) + Palettes.all
                    }
                    chips.forEach { pal ->
                        val active = !settings.materialYou && !settings.customPaletteEnabled && settings.paletteId == pal.id
                        val corner = 8.dp
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(corner))
                                .background(if (active) ink else well)
                                .border(1.dp, if (active) ink else line, RoundedCornerShape(corner))
                                .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(corner)) {
                                    onUpdateSettings {
                                        it.copy(
                                            paletteId = pal.id,
                                            materialYou = false,
                                            customPaletteEnabled = false,
                                        )
                                    }
                                }
                                .padding(horizontal = 9.dp, vertical = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(9.dp)
                                    .clip(CircleShape)
                                    .background(if (pal.id == "singularity" || pal.id == "hysails") (if (active) bg else ink) else pal.primarySeed),
                            )
                            Text(
                                text = pal.label,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (active) bg else dim,
                            )
                        }
                    }
                }
            }

            // Compact OKLCH Palette Studio
            var primaryHue by remember(settings.customPaletteSeedHex) {
                val hsv = FloatArray(3)
                android.graphics.Color.colorToHSV(Color(settings.customPaletteSeedHex).toArgb(), hsv)
                mutableFloatStateOf(hsv[0])
            }
            var tertiaryHue by remember(settings.customPaletteTertiaryHex) {
                val hsv = FloatArray(3)
                android.graphics.Color.colorToHSV(Color(settings.customPaletteTertiaryHex).toArgb(), hsv)
                mutableFloatStateOf(hsv[0])
            }
            val primaryColor = Color(android.graphics.Color.HSVToColor(floatArrayOf(primaryHue, 0.65f, 0.90f)))
            val tertiaryColor = Color(android.graphics.Color.HSVToColor(floatArrayOf(tertiaryHue, 0.70f, 0.92f)))
            val previewScheme = remember(primaryHue, tertiaryHue, settings.customPaletteCurve, settings.themeMode) {
                PaletteMaker.scheme(
                    primarySeed = primaryColor,
                    tertiarySeed = tertiaryColor,
                    curve = settings.customPaletteCurve,
                    dark = settings.themeMode != "light",
                )
            }

            val boxCorner = 10.dp
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(boxCorner))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(boxCorner))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "OKLCH Studio",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                    MonoSwitch(checked = settings.customPaletteEnabled) { on ->
                        haptics.play(H.SELECTION)
                        onUpdateSettings {
                            it.copy(
                                customPaletteEnabled = on,
                                materialYou = if (on) false else it.materialYou,
                                customPaletteSeedHex = primaryColor.toArgb().toLong() and 0xFFFFFFFFL,
                                customPaletteTertiaryHex = tertiaryColor.toArgb().toLong() and 0xFFFFFFFFL,
                            )
                        }
                    }
                }

                // Live OKLCH Swatch Strip + Hue Sliders
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(
                        previewScheme.primary,
                        previewScheme.secondary,
                        previewScheme.tertiary,
                        previewScheme.primaryContainer,
                    ).forEach { swatch ->
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(18.dp)
                                .clip(RoundedCornerShape(5.dp))
                                .background(swatch)
                                .border(1.dp, line, RoundedCornerShape(5.dp)),
                        )
                    }
                }

                HueStrip(
                    hue = primaryHue,
                    onHueChange = { h ->
                        primaryHue = h
                        val c = Color(android.graphics.Color.HSVToColor(floatArrayOf(h, 0.65f, 0.90f)))
                        onUpdateSettings {
                            it.copy(
                                customPaletteSeedHex = c.toArgb().toLong() and 0xFFFFFFFFL,
                                customPaletteEnabled = true,
                                materialYou = false,
                            )
                        }
                    },
                )
                HueStrip(
                    hue = tertiaryHue,
                    onHueChange = { h ->
                        tertiaryHue = h
                        val c = Color(android.graphics.Color.HSVToColor(floatArrayOf(h, 0.70f, 0.92f)))
                        onUpdateSettings {
                            it.copy(
                                customPaletteTertiaryHex = c.toArgb().toLong() and 0xFFFFFFFFL,
                                customPaletteEnabled = true,
                                materialYou = false,
                            )
                        }
                    },
                )

                val curves = listOf(
                    SettingsLogic.Choice("soft", "Soft"),
                    SettingsLogic.Choice("balanced", "Balanced"),
                    SettingsLogic.Choice("vivid", "Vivid"),
                )
                SettingsSegmentedControl(
                    choices = curves,
                    selectedId = settings.customPaletteCurve,
                    ink = ink,
                    bg = bg,
                    dim = dim,
                    well = MaterialTheme.colorScheme.surfaceContainerLow,
                    line = line,
                    onSelect = { curveId, _ ->
                        haptics.play(H.SELECTION)
                        onUpdateSettings {
                            it.copy(
                                customPaletteCurve = curveId,
                                customPaletteEnabled = true,
                                materialYou = false,
                            )
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun HueStrip(
    hue: Float,
    onHueChange: (Float) -> Unit,
) {
    val spectrum = remember {
        (0..360 step 30).map { h ->
            Color(android.graphics.Color.HSVToColor(floatArrayOf(h.toFloat(), 0.72f, 0.92f)))
        }
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .fillMaxWidth()
            .height(26.dp),
    ) {
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(8.dp)
                .clip(RoundedCornerShape(4.dp)),
        ) {
            drawRect(brush = Brush.horizontalGradient(spectrum))
        }
        Slider(
            value = hue,
            onValueChange = onHueChange,
            valueRange = 0f..360f,
            colors = SliderDefaults.colors(
                thumbColor = MaterialTheme.colorScheme.onBackground,
                activeTrackColor = Color.Transparent,
                inactiveTrackColor = Color.Transparent,
            ),
        )
    }
}
