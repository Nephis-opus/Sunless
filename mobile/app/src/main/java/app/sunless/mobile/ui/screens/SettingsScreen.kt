package app.sunless.mobile.ui.screens

import android.Manifest
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.BuildConfig
import app.sunless.mobile.R
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.Notifier
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalReveal
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.SunlessLogo
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream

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
    val cookieVer by vm.cookieVersion.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()

    val bg = MaterialTheme.colorScheme.background
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.42f)
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainerHigh
    val line = MaterialTheme.colorScheme.outlineVariant

    val allAgents = remember(settings, vaultVer, cookieVer, ledger) { vm.allAgents() }
    val readyIds = remember(settings, vaultVer, cookieVer, ledger) { vm.readyAgentIds() }
    val usableAgents = remember(allAgents, readyIds) {
        SettingsLogic.usableDefaultAgents(allAgents, readyIds, demoMode = false)
    }
    val usableIdSet = remember(usableAgents) { usableAgents.mapTo(HashSet()) { it.id } }
    val leadId = remember(settings.defaultCrew, usableAgents) {
        settings.defaultCrew.firstOrNull { id -> usableAgents.any { it.id == id } }
            ?: usableAgents.firstOrNull()?.id
            ?: ""
    }

    var profileName by remember(settings.profileName) { mutableStateOf(settings.profileName) }
    var profileAvatarB64 by remember(settings.profileAvatarB64) { mutableStateOf(settings.profileAvatarB64) }
    val cleanName = profileName.trim()
    val profileDirty = cleanName != settings.profileName || profileAvatarB64 != settings.profileAvatarB64
    val avatarBitmap = remember(profileAvatarB64) {
        val raw = profileAvatarB64.substringAfter("base64,", "")
        if (raw.isBlank()) null else runCatching {
            val bytes = Base64.decode(raw, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
        }.getOrNull()
    }
    val profileInitial = (cleanName.ifBlank { settings.profileName }.ifBlank { "U" }).take(1).uppercase()

    val avatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                context.contentResolver.openInputStream(uri)?.use { stream ->
                    val decoded = BitmapFactory.decodeStream(stream)
                    if (decoded != null) {
                        val size = 256
                        val scaled = Bitmap.createScaledBitmap(decoded, size, size, true)
                        val out = ByteArrayOutputStream()
                        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
                        if (scaled !== decoded) decoded.recycle()
                        decoded.recycle()
                        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                        profileAvatarB64 = "data:image/jpeg;base64,$b64"
                    }
                }
            }
        }
    }

    var notifDeniedHint by remember { mutableStateOf(false) }
    var copiedPath by remember { mutableStateOf(false) }

    LaunchedEffect(copiedPath) {
        if (copiedPath) {
            delay(1600)
            copiedPath = false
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
    val currentThemeMode = if (settings.themeMode == "light") "light" else "dark"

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
                    text = "Profile, appearance, room defaults, and local data.",
                    fontSize = 13.5.sp,
                    lineHeight = 19.sp,
                    color = dim,
                )
            }

            // 1. PROFILE (1:1 PC Settings.tsx)
            item(key = "profile") {
                SettingsGroup(title = "PROFILE", sheet = sheet, line = line) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(56.dp)
                                    .clip(CircleShape)
                                    .background(well)
                                    .border(1.dp, line, CircleShape)
                                    .springClick(haptic = H.LIGHT, shape = CircleShape) {
                                        avatarPicker.launch("image/*")
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (avatarBitmap != null) {
                                    Image(
                                        bitmap = avatarBitmap,
                                        contentDescription = "Profile picture",
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize(),
                                    )
                                } else {
                                    Text(
                                        text = profileInitial,
                                        fontSize = 18.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = dim,
                                    )
                                }
                            }

                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                Text(
                                    text = "Display name",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = dim,
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(40.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(bg)
                                        .border(1.dp, line, RoundedCornerShape(8.dp))
                                        .padding(horizontal = 11.dp),
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    if (profileName.isEmpty()) {
                                        Text(
                                            text = "Optional display name",
                                            fontSize = 13.sp,
                                            color = faint,
                                        )
                                    }
                                    BasicTextField(
                                        value = profileName,
                                        onValueChange = { next ->
                                            if (next.length <= 64) profileName = next
                                        },
                                        singleLine = true,
                                        textStyle = TextStyle(fontSize = 13.5.sp, color = ink),
                                        cursorBrush = SolidColor(ink),
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                }
                            }
                        }

                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            MonoPillButton(
                                text = if (avatarBitmap != null) "Change picture" else "Upload picture",
                                compact = true,
                                onClick = {
                                    haptics.play(H.LIGHT)
                                    avatarPicker.launch("image/*")
                                },
                            )
                            if (avatarBitmap != null) {
                                MonoPillButton(
                                    text = "Remove",
                                    compact = true,
                                    onClick = {
                                        haptics.play(H.LIGHT)
                                        profileAvatarB64 = ""
                                    },
                                )
                            }
                            if (profileDirty) {
                                MonoPillButton(
                                    text = "Cancel",
                                    compact = true,
                                    onClick = {
                                        haptics.play(H.LIGHT)
                                        profileName = settings.profileName
                                        profileAvatarB64 = settings.profileAvatarB64
                                    },
                                )
                                MonoPillButton(
                                    text = "Save",
                                    filled = true,
                                    compact = true,
                                    onClick = {
                                        haptics.play(H.CONFIRM)
                                        vm.updateSettings {
                                            it.copy(
                                                profileName = cleanName,
                                                profileAvatarB64 = profileAvatarB64,
                                            )
                                        }
                                        vm.toast("Profile saved")
                                    },
                                )
                            }
                        }
                    }
                }
            }

            // 2. APPEARANCE (1:1 PC Settings.tsx — Dark / Light monochrome)
            item(key = "appearance") {
                SettingsGroup(title = "APPEARANCE", sheet = sheet, line = line) {
                    StackedSettingRow(
                        label = "Theme",
                        sub = "Dark is ink on black. Light is ink on paper.",
                        ink = ink,
                        dim = dim,
                    ) {
                        SettingsSegmentedControl(
                            choices = SettingsLogic.themeModeChoices,
                            selectedId = currentThemeMode,
                            ink = ink,
                            bg = bg,
                            dim = dim,
                            well = well,
                            line = line,
                            onSelect = { nextMode, center ->
                                if (nextMode != currentThemeMode) {
                                    haptics.play(H.SELECTION)
                                    val apply = {
                                        vm.updateSettings {
                                            it.copy(
                                                themeMode = nextMode,
                                                paletteId = "singularity",
                                                look = "singularity",
                                                customPaletteEnabled = false,
                                                materialYou = false,
                                            )
                                        }
                                    }
                                    if (settings.disableAnimations) apply() else reveal.reveal(center, apply)
                                }
                            },
                        )
                    }
                }
            }

            // 3. ROOMS (1:1 PC Settings.tsx — Kimi & Codex default crew + toggles)
            item(key = "rooms") {
                SettingsGroup(title = "ROOMS", sheet = sheet, line = line) {
                    StackedSettingRow(
                        label = "Default crew",
                        sub = "Toggle who joins new rooms and pick who leads.",
                        ink = ink,
                        dim = dim,
                    ) {
                        if (usableAgents.isEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text(
                                    text = "No agents connected yet. Sign in from Cookies to configure room defaults.",
                                    fontSize = 12.5.sp,
                                    lineHeight = 17.sp,
                                    color = dim,
                                )
                                MonoPillButton(
                                    text = "Open Cookies",
                                    compact = true,
                                    onClick = {
                                        haptics.play(H.LIGHT)
                                        vm.setTab("cookies")
                                    },
                                )
                            }
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                usableAgents.forEach { agent ->
                                    val inCrew = agent.id in settings.defaultCrew
                                    val isLead = leadId == agent.id
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(9.dp))
                                            .background(well)
                                            .border(1.dp, if (isLead) ink.copy(alpha = 0.4f) else line, RoundedCornerShape(9.dp))
                                            .padding(horizontal = 11.dp, vertical = 9.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        BrandMark(
                                            mark = agent.mark,
                                            size = 18.dp,
                                            monochromeTint = brandMonochromeTint(agent.mark, ink),
                                        )
                                        Column(
                                            modifier = Modifier.weight(1f),
                                            verticalArrangement = Arrangement.spacedBy(1.dp),
                                        ) {
                                            Text(
                                                text = agent.name.ifBlank { agent.short },
                                                fontSize = 13.5.sp,
                                                fontWeight = FontWeight.Medium,
                                                color = ink,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            if (agent.good.isNotBlank()) {
                                                Text(
                                                    text = agent.good,
                                                    fontSize = 11.5.sp,
                                                    color = dim,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                        }
                                        MonoPillButton(
                                            text = if (isLead) "Lead" else "Make lead",
                                            filled = isLead,
                                            compact = true,
                                            onClick = {
                                                haptics.play(H.SELECTION)
                                                val base = settings.defaultCrew.ifEmpty { usableAgents.map { it.id } }
                                                val nextCrew = listOf(agent.id) + base.filter { it != agent.id }
                                                vm.updateSettings { it.copy(defaultCrew = nextCrew, routeMode = "order") }
                                            },
                                        )
                                        MonoSwitch(checked = inCrew) { on ->
                                            haptics.play(H.SELECTION)
                                            val next = if (on) {
                                                settings.defaultCrew.filter { it != agent.id } + agent.id
                                            } else {
                                                SettingsLogic.toggleDefaultCrew(
                                                    current = settings.defaultCrew,
                                                    agentId = agent.id,
                                                    minOneIn = usableIdSet,
                                                )
                                            }
                                            vm.updateSettings { it.copy(defaultCrew = next) }
                                        }
                                    }
                                }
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
                            "Alert when a room finishes in the background."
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
                        label = "Auto-updates",
                        sub = "Download new releases in the background.",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.autoUpdate) { on ->
                            haptics.play(H.SELECTION)
                            vm.updateSettings { it.copy(autoUpdate = on) }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Checkpoints",
                        sub = "Snapshot the folder before each message so changes can rewind.",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.snapshots) { on ->
                            haptics.play(H.SELECTION)
                            vm.updateSettings { it.copy(snapshots = on) }
                        }
                    }

                    HorizontalDivider(thickness = 1.dp, color = line)

                    InlineSettingRow(
                        label = "Interactive panels",
                        sub = "Allow agents to render forms, pills, and cards in chat.",
                        ink = ink,
                        dim = dim,
                    ) {
                        MonoSwitch(checked = settings.a2ui) { on ->
                            haptics.play(H.SELECTION)
                            vm.updateSettings { it.copy(a2ui = on) }
                        }
                    }
                }
            }

            // 4. PHONE (strictly working mobile hardware controls)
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

            // 5. DATA & ABOUT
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
                        sub = if (keystoreActive) "Account sessions encrypted in Android Keystore" else "Private app storage",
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
                        label = "Welcome",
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

                    // App Version + GitHub Releases APK updater + Maker footer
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
                                SunlessLogo(size = 22.dp, tint = ink)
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
