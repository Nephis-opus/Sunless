package app.sunless.mobile.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.CookieParser
import app.sunless.mobile.data.CookieProviderId
import app.sunless.mobile.data.OAuthPools
import app.sunless.mobile.data.QuotaWindow
import app.sunless.mobile.data.StackedCookieRecord
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.AntigravityAuthUiState
import app.sunless.mobile.engine.AntigravityOAuth
import app.sunless.mobile.engine.CodexAuthUiState
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private data class OAuthTabMeta(
    val sourceLabel: String,
    val connectTitle: String,
    val emptyHint: String,
    val stackedHint: String,
    val emptyText: String,
)

private val OAUTH_TAB_META = mapOf(
    "antigravity" to OAuthTabMeta(
        sourceLabel = "Google OAuth",
        connectTitle = "Google subscription",
        emptyHint = "Uses your Google Antigravity / AI subscription with Gemini and Claude models.",
        stackedHint = "Stays pinned on the active account; autoswitches only when its quota for the active model drains.",
        emptyText = "No active Antigravity accounts yet. Sign in above to add one.",
    ),
    "codex" to OAuthTabMeta(
        sourceLabel = "ChatGPT OAuth",
        connectTitle = "ChatGPT subscription",
        emptyHint = "Uses your ChatGPT Plus or Pro subscription without an API key.",
        stackedHint = "Stays pinned on the active account; autoswitches only when its limit drains.",
        emptyText = "No active Codex accounts yet. Sign in above to add one.",
    ),
)

@Composable
fun CookieStackerScreen(
    onOpenBrowserUrl: ((String) -> Unit)? = null,
) {
    val vm = LocalVm.current
    val haptics = LocalHaptics.current
    val ctx = LocalContext.current

    val cookieVer by vm.cookieVersion.collectAsStateWithLifecycle()
    val agyPool by vm.agyPool.collectAsStateWithLifecycle()
    val codexPool by vm.codexPool.collectAsStateWithLifecycle()
    val agyAuthState by vm.antigravityAuthState.collectAsStateWithLifecycle()
    val codexAuthState by vm.codexAuthState.collectAsStateWithLifecycle()
    val checkingCookies by vm.checkingCookies.collectAsStateWithLifecycle()
    val testingOAuth by vm.testingOAuthProvider.collectAsStateWithLifecycle()

    var selectedProviderId by rememberSaveable { mutableStateOf("kimi") }
    var pasteInput by rememberSaveable { mutableStateOf("") }
    var guideOpen by rememberSaveable { mutableStateOf(false) }
    var copiedScript by remember { mutableStateOf(false) }

    val activeProvider = remember(selectedProviderId) { CookieProviderId.fromId(selectedProviderId) }
    val oauthMeta = OAUTH_TAB_META[selectedProviderId]
    val stackedAccounts = remember(cookieVer, selectedProviderId) { Store.cookies.list(selectedProviderId) }
    val allStackedCounts = remember(cookieVer) { Store.cookies.countsByProvider() }

    val counts = remember(allStackedCounts, agyPool, codexPool) {
        mapOf(
            "aistudio" to (allStackedCounts["aistudio"] ?: 0),
            "gemini" to (allStackedCounts["gemini"] ?: 0),
            "kimi" to (allStackedCounts["kimi"] ?: 0),
            "antigravity" to agyPool.accounts.size,
            "codex" to codexPool.accounts.size,
        )
    }
    val totalStackedExportable = remember(allStackedCounts) {
        (allStackedCounts["aistudio"] ?: 0) + (allStackedCounts["gemini"] ?: 0) + (allStackedCounts["kimi"] ?: 0)
    }
    val activeCount = when (selectedProviderId) {
        "antigravity" -> agyPool.accounts.size
        "codex" -> codexPool.accounts.size
        else -> stackedAccounts.size
    }
    val detectedCount = remember(pasteInput) { CookieParser.splitCredentialBatch(pasteInput).size }
    val geminiMissingPsidts = selectedProviderId == "gemini" &&
        pasteInput.contains("__Secure-1PSID") &&
        !pasteInput.contains("__Secure-1PSIDTS")

    val guide = remember(selectedProviderId) { CookieParser.guides[selectedProviderId] }

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                ctx.contentResolver.openInputStream(uri)?.use { stream ->
                    stream.readBytes().toString(StandardCharsets.UTF_8)
                }.orEmpty()
            }.onSuccess { text ->
                if (text.isNotBlank()) vm.importCookiesBackupJson(text)
            }.onFailure { err ->
                vm.toast("Failed to read file: ${err.message}")
            }
        }
    }

    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                val payload = vm.exportCookiesBackupJson()
                ctx.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                    out.write(payload.toByteArray(StandardCharsets.UTF_8))
                } ?: error("Cannot open destination")
            }.onSuccess {
                vm.toast("Exported credentials JSON")
            }.onFailure { err ->
                vm.toast("Export failed: ${err.message}")
            }
        }
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.42f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer
    val warnColor = MaterialTheme.colorScheme.secondary
    val errColor = MaterialTheme.colorScheme.error

    fun openExternal(url: String) {
        runCatching {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }.onFailure {
            if (onOpenBrowserUrl != null) onOpenBrowserUrl(url) else vm.toast("No browser found")
        }
    }

    fun copyToClipboard(label: String, text: String) {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText(label, text))
        vm.toast("Copied $label")
    }

    val oauthBusy = agyAuthState is AntigravityAuthUiState.Starting ||
        agyAuthState is AntigravityAuthUiState.WaitingForBrowser ||
        agyAuthState is AntigravityAuthUiState.Exchanging ||
        codexAuthState is CodexAuthUiState.RequestingCode ||
        codexAuthState is CodexAuthUiState.WaitingForBrowser

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Header with Import / Export matching PC CookieStacker.tsx
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top,
        ) {
            Column(
                modifier = Modifier.weight(1f).padding(end = 10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = "Cookie stacker",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                Text(
                    text = "Encrypted local storage for provider cookies, JWTs, and OAuth sessions.",
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = dim,
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                SmallQuietButton(
                    text = "Import",
                    ink = ink,
                    well = well,
                    line = line,
                    enabled = true,
                    onClick = { importLauncher.launch(arrayOf("application/json", "text/*")) },
                )
                SmallQuietButton(
                    text = "Export",
                    ink = ink,
                    well = well,
                    line = line,
                    enabled = totalStackedExportable > 0,
                    onClick = { exportLauncher.launch("singularity-credentials.json") },
                )
            }
        }

        // 4 Provider Tabs (Gemini, Kimi, Antigravity, Codex) with live counts
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CookieProviderId.entries.filter { it.id == "kimi" || it.id == "codex" }.forEach { p ->
                val active = p.id == selectedProviderId
                val cnt = counts[p.id] ?: 0
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(9.dp))
                        .background(if (active) ink else well)
                        .border(1.dp, if (active) ink else line, RoundedCornerShape(9.dp))
                        .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(9.dp)) {
                            selectedProviderId = p.id
                            copiedScript = false
                        }
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    BrandMark(
                        mark = p.mark,
                        size = 14.dp,
                        monochromeTint = if (active) ground else brandMonochromeTint(p.mark, ink),
                    )
                    Text(
                        text = p.label,
                        fontSize = 12.5.sp,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (active) ground else ink,
                    )
                    Text(
                        text = "$cnt",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = if (active) ground.copy(alpha = 0.7f) else faint,
                    )
                }
            }
        }

        // === Case A: Gemini & Kimi (Guide + Save & Stack batch importer) ===
        if (oauthMeta == null && guide != null) {
            // Guide collapsible section
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(12.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        BrandMark(
                            mark = activeProvider.mark,
                            size = 16.dp,
                            monochromeTint = brandMonochromeTint(activeProvider.mark, ink),
                        )
                        Text(
                            text = guide.title,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = ink,
                        )
                    }
                    SmallQuietButton(
                        text = if (guideOpen) "Hide guide" else "Show guide",
                        ink = ink,
                        well = well,
                        line = line,
                        enabled = true,
                        onClick = { guideOpen = !guideOpen },
                    )
                }

                AnimatedVisibility(visible = guideOpen) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        HorizontalDivider(thickness = 1.dp, color = line)
                        guide.steps.forEachIndexed { idx, step ->
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.Top,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(20.dp)
                                        .clip(CircleShape)
                                        .background(well)
                                        .border(1.dp, line, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = "${idx + 1}",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.5.sp,
                                        color = ink,
                                    )
                                }
                                Text(
                                    text = step,
                                    fontSize = 12.sp,
                                    lineHeight = 17.sp,
                                    color = dim,
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SmallQuietButton(
                                text = "Open ${activeProvider.label}",
                                ink = ink,
                                well = well,
                                line = line,
                                enabled = true,
                                onClick = {
                                    if (onOpenBrowserUrl != null) onOpenBrowserUrl(guide.url) else openExternal(guide.url)
                                },
                            )
                            guide.script?.let { script ->
                                SmallQuietButton(
                                    text = if (copiedScript) "Copied script" else "Copy script",
                                    ink = ink,
                                    well = well,
                                    line = line,
                                    enabled = true,
                                    onClick = {
                                        copyToClipboard("extraction script", script)
                                        copiedScript = true
                                    },
                                )
                            }
                        }
                    }
                }
            }

            // Stack credentials card
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(12.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Stack ${activeProvider.label} credentials",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(7.dp))
                            .background(if (pasteInput.isNotBlank()) ink else ink.copy(alpha = 0.25f))
                            .springClick(
                                enabled = pasteInput.isNotBlank(),
                                haptic = H.CONFIRM,
                                shape = RoundedCornerShape(7.dp),
                            ) {
                                val res = vm.addCookieBatch(selectedProviderId, pasteInput)
                                if (res.added > 0 || res.updated > 0) pasteInput = ""
                            }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(
                            text = "Save & stack",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = ground,
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 96.dp, max = 180.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(ground)
                        .border(1.dp, line2, RoundedCornerShape(8.dp))
                        .padding(10.dp),
                ) {
                    if (pasteInput.isEmpty()) {
                        Text(
                            text = activeProvider.hint,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.5.sp,
                            color = faint,
                        )
                    }
                    BasicTextField(
                        value = pasteInput,
                        onValueChange = { pasteInput = it },
                        textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, color = ink),
                        cursorBrush = SolidColor(ink),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = when {
                            geminiMissingPsidts -> "Missing __Secure-1PSIDTS. Copy the full cURL request for full access."
                            pasteInput.isNotBlank() -> "Detected $detectedCount credential${if (detectedCount == 1) "" else "s"} ready to parse and stack"
                            else -> "Accepts raw tokens, cURL dumps, JSON, and bulk line-by-line drops."
                        },
                        fontSize = 11.5.sp,
                        color = if (geminiMissingPsidts) warnColor else faint,
                        modifier = Modifier.weight(1f).padding(end = 8.dp),
                    )
                    SmallQuietButton(
                        text = "Paste",
                        ink = ink,
                        well = well,
                        line = line,
                        enabled = true,
                        onClick = {
                            val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(ctx)?.toString().orEmpty()
                            if (clip.isNotBlank()) pasteInput = clip else vm.toast("Clipboard is empty")
                        },
                    )
                }
            }
        }

        // === Case B: Antigravity & Codex (1-click OAuth ONLY — NO manual credentials!) ===
        if (oauthMeta != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(12.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    BrandMark(
                        mark = activeProvider.mark,
                        size = 18.dp,
                        monochromeTint = brandMonochromeTint(activeProvider.mark, ink),
                    )
                    Text(
                        text = oauthMeta.connectTitle,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                    )
                }

                Text(
                    text = if (activeCount > 0) oauthMeta.stackedHint else oauthMeta.emptyHint,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = dim,
                )

                // Primary OAuth buttons (Add another account + Refresh/Test Limits + Sign out all)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (selectedProviderId == "antigravity") {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (oauthBusy) ink.copy(alpha = 0.35f) else ink)
                                .springClick(
                                    enabled = !oauthBusy,
                                    haptic = H.CONFIRM,
                                    shape = RoundedCornerShape(7.dp),
                                ) {
                                    vm.startAntigravitySignIn { url -> openExternal(url) }
                                }
                                .padding(horizontal = 13.dp, vertical = 7.dp),
                        ) {
                            Text(
                                text = when {
                                    oauthBusy -> "Signing in…"
                                    activeCount > 0 -> "Add Google account"
                                    else -> "Sign in with Google"
                                },
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = ground,
                            )
                        }
                    } else if (codexAuthState !is CodexAuthUiState.WaitingForBrowser) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (oauthBusy) ink.copy(alpha = 0.35f) else ink)
                                .springClick(
                                    enabled = !oauthBusy,
                                    haptic = H.CONFIRM,
                                    shape = RoundedCornerShape(7.dp),
                                ) {
                                    vm.startCodexSignIn { verifyUrl, userCode ->
                                        copyToClipboard("device code", userCode)
                                        openExternal(verifyUrl)
                                    }
                                }
                                .padding(horizontal = 13.dp, vertical = 7.dp),
                        ) {
                            Text(
                                text = when {
                                    oauthBusy -> "Starting…"
                                    activeCount > 0 -> "Add ChatGPT account"
                                    else -> "Sign in with ChatGPT"
                                },
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = ground,
                            )
                        }
                    }

                    if (activeCount > 0) {
                        val isTestingThis = testingOAuth == selectedProviderId
                        SmallQuietButton(
                            text = if (isTestingThis) "Testing…" else "Test",
                            ink = ink,
                            well = well,
                            line = line,
                            enabled = !isTestingThis && !oauthBusy,
                            onClick = { vm.refreshOAuthPool(selectedProviderId) },
                        )
                    }

                    if (activeCount > 1) {
                        SureButton(
                            label = "Sign out all",
                            confirmLabel = "Confirm sign out",
                            ink = errColor,
                            well = well,
                            line = line,
                            onConfirm = { vm.signOutAllOAuth(selectedProviderId) },
                        )
                    }
                }

                // Live Antigravity OAuth progress feedback
                when (val agState = if (selectedProviderId == "antigravity") agyAuthState else AntigravityAuthUiState.Idle) {
                    is AntigravityAuthUiState.WaitingForBrowser -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(well)
                                .border(1.dp, line, RoundedCornerShape(8.dp))
                                .padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = agState.detail,
                                fontSize = 11.5.sp,
                                color = dim,
                                modifier = Modifier.weight(1f).padding(end = 8.dp),
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                SmallQuietButton("Reopen", ink, ground, line, true) { openExternal(agState.authUrl) }
                                SmallQuietButton("Cancel", ink, ground, line, true) { vm.cancelAntigravitySignIn() }
                            }
                        }
                    }
                    is AntigravityAuthUiState.Failed -> {
                        Text(text = agState.message, fontSize = 11.5.sp, color = errColor)
                    }
                    else -> {}
                }

                // Live Codex Device Auth card with userCode + Copy + Check now
                when (val cxState = if (selectedProviderId == "codex") codexAuthState else CodexAuthUiState.Idle) {
                    is CodexAuthUiState.WaitingForBrowser -> {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(well)
                                .border(1.dp, line, RoundedCornerShape(8.dp))
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = cxState.userCode,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 18.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = ink,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    SmallQuietButton("Copy code", ink, ground, line, true) {
                                        copyToClipboard("ChatGPT code", cxState.userCode)
                                    }
                                    SmallQuietButton("Open", ink, ground, line, true) {
                                        openExternal(cxState.verifyUrl)
                                    }
                                    SmallQuietButton("Cancel", ink, ground, line, true) {
                                        vm.cancelCodexSignIn()
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = cxState.detail,
                                    fontSize = 11.sp,
                                    color = dim,
                                    modifier = Modifier.weight(1f).padding(end = 8.dp),
                                )
                                SmallQuietButton("Check now", ink, ground, line, true) { vm.pollCodexNow() }
                            }
                        }
                    }
                    is CodexAuthUiState.Failed -> {
                        Text(text = cxState.message, fontSize = 11.5.sp, color = errColor)
                    }
                    else -> {}
                }
            }
        }

        // === Active Accounts Section Header ===
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Active accounts",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(well)
                        .border(1.dp, line, RoundedCornerShape(6.dp))
                        .padding(horizontal = 7.dp, vertical = 2.dp),
                ) {
                    Text(
                        text = "$activeCount ${activeProvider.label.lowercase()}",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.5.sp,
                        color = dim,
                    )
                }
            }

            if ((selectedProviderId == "kimi" || selectedProviderId == "aistudio") && stackedAccounts.isNotEmpty()) {
                SmallQuietButton(
                    text = if (checkingCookies) "Checking…" else "Check",
                    ink = ink,
                    well = well,
                    line = line,
                    enabled = !checkingCookies,
                    onClick = {
                        if (selectedProviderId == "aistudio") vm.checkAiStudioCookies()
                        else vm.checkKimiCookies()
                    },
                )
            }
        }

        // === Account List (OAuth Pool vs Stacked Cookie Pool) ===
        if (activeCount == 0) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(12.dp))
                    .padding(22.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = oauthMeta?.emptyText
                        ?: "No stacked ${activeProvider.label} accounts yet. Credentials you save above appear here.",
                    fontSize = 12.5.sp,
                    color = dim,
                )
            }
        } else if (selectedProviderId == "antigravity") {
            val nowMs = System.currentTimeMillis()
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                agyPool.accounts.forEach { acc ->
                    val isActive = acc.id == agyPool.activeId
                    val emailLabel = acc.bundle.email.ifBlank { acc.bundle.projectId.ifBlank { "Google account" } }
                    val cooldownNotice = when {
                        (acc.cooldownUntil ?: 0L) > nowMs ->
                            "Rate-limit cooldown · ${OAuthPools.formatWaitDuration(acc.cooldownUntil!! - nowMs)}"
                        acc.unsupportedModels.any { it.value > nowMs } -> {
                            val blockedCount = acc.unsupportedModels.count { it.value > nowMs }
                            "$blockedCount model${if (blockedCount == 1) "" else "s"} temporarily skipped on this account"
                        }
                        else -> null
                    }
                    OAuthAccountCard(
                        mark = "antigravity",
                        accountLabel = emailLabel,
                        tier = acc.tierLabel.ifBlank { AntigravityOAuth.planDisplayLabel(acc.plan) },
                        planOverride = acc.planOverride,
                        cooldownNotice = cooldownNotice,
                        modelCount = acc.modelCount.coerceAtLeast(acc.models.size),
                        models = acc.models,
                        sourceLabel = "Google OAuth",
                        windows = acc.windows,
                        active = isActive,
                        ready = acc.ready,
                        note = acc.note,
                        ink = ink,
                        ground = ground,
                        dim = dim,
                        faint = faint,
                        line = line,
                        sheet = sheet,
                        well = well,
                        warnColor = warnColor,
                        errColor = errColor,
                        onSelectPlan = { overridePlan ->
                            vm.setAntigravityPlanOverride(acc.id, overridePlan)
                        },
                        onUse = { vm.useOAuthAccount("antigravity", acc.id, emailLabel) },
                        onSignOut = { vm.removeOAuthAccount("antigravity", acc.id, emailLabel) },
                    )
                }
            }
        } else if (selectedProviderId == "codex") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                codexPool.accounts.forEach { acc ->
                    val isActive = acc.id == codexPool.activeId
                    val emailLabel = acc.bundle.email.ifBlank { acc.bundle.accountId.ifBlank { "ChatGPT account" } }
                    OAuthAccountCard(
                        mark = "codex",
                        accountLabel = emailLabel,
                        tier = acc.planType.replaceFirstChar { it.uppercase() }.ifBlank { "OAuth" },
                        modelCount = acc.modelCount.coerceAtLeast(acc.models.size),
                        models = acc.models,
                        sourceLabel = "ChatGPT OAuth",
                        windows = acc.windows,
                        active = isActive,
                        ready = acc.ready,
                        note = acc.note,
                        ink = ink,
                        ground = ground,
                        dim = dim,
                        faint = faint,
                        line = line,
                        sheet = sheet,
                        well = well,
                        warnColor = warnColor,
                        errColor = errColor,
                        onUse = { vm.useOAuthAccount("codex", acc.id, emailLabel) },
                        onSignOut = { vm.removeOAuthAccount("codex", acc.id, emailLabel) },
                    )
                }
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(12.dp)),
            ) {
                stackedAccounts.forEachIndexed { idx, acc ->
                    if (idx > 0) HorizontalDivider(thickness = 1.dp, color = line)
                    StackedCookieRow(
                        acc = acc,
                        ink = ink,
                        dim = dim,
                        faint = faint,
                        well = well,
                        line = line,
                        warnColor = warnColor,
                        errColor = errColor,
                        onUse = {
                            haptics.play(H.SELECTION)
                            vm.setCookieAccountActive(acc.id, acc.name)
                        },
                        onRemove = {
                            haptics.play(H.SELECTION)
                            vm.removeCookie(acc.id)
                        },
                    )
                }
            }
        }

        Spacer(Modifier.height(24.dp))
    }
}

private val ANTIGRAVITY_PLAN_OPTIONS: List<Pair<String?, String>> = listOf(
    null to "Auto detect",
    "free" to "Free",
    "plus" to "AI Plus",
    "jio-pro" to "Jio Pro",
    "ai-pro" to "AI Pro",
    "ultra" to "AI Ultra",
)

@Composable
private fun OAuthAccountCard(
    mark: String,
    accountLabel: String,
    tier: String,
    planOverride: String? = null,
    cooldownNotice: String? = null,
    modelCount: Int,
    models: List<String>,
    sourceLabel: String,
    windows: List<QuotaWindow>,
    active: Boolean,
    ready: Boolean,
    note: String?,
    ink: Color,
    ground: Color,
    dim: Color,
    faint: Color,
    line: Color,
    sheet: Color,
    well: Color,
    warnColor: Color,
    errColor: Color,
    onSelectPlan: ((String?) -> Unit)? = null,
    onUse: () -> Unit,
    onSignOut: () -> Unit,
) {
    var modelsExpanded by remember { mutableStateOf(false) }
    var planMenuOpen by remember { mutableStateOf(false) }
    val borderColor = when {
        !ready -> errColor.copy(alpha = 0.65f)
        active -> ink
        else -> line
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(sheet)
            .border(if (active) 1.5.dp else 1.dp, borderColor, RoundedCornerShape(12.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandMark(mark = mark, size = 20.dp, monochromeTint = brandMonochromeTint(mark, ink))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = accountLabel,
                        modifier = Modifier.weight(1f, fill = false),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (onSelectPlan != null) {
                        Box {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(5.dp))
                                    .background(well)
                                    .border(1.dp, if (!planOverride.isNullOrBlank()) ink.copy(alpha = 0.45f) else line, RoundedCornerShape(5.dp))
                                    .clickable(
                                        interactionSource = remember { MutableInteractionSource() },
                                        indication = null,
                                        role = Role.Button,
                                    ) { planMenuOpen = true }
                                    .padding(horizontal = 6.dp, vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                Text(
                                    text = if (!planOverride.isNullOrBlank()) "$tier · Pin" else tier,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 10.sp,
                                    color = ink,
                                    maxLines = 1,
                                )
                                Icon(
                                    imageVector = Sym.ChevronDown,
                                    contentDescription = "Change plan tier",
                                    tint = dim,
                                    modifier = Modifier.size(9.dp),
                                )
                            }
                            DropdownMenu(
                                expanded = planMenuOpen,
                                onDismissRequest = { planMenuOpen = false },
                                containerColor = sheet,
                            ) {
                                ANTIGRAVITY_PLAN_OPTIONS.forEach { (value, label) ->
                                    val selected = planOverride == value
                                    DropdownMenuItem(
                                        text = {
                                            Row(
                                                modifier = Modifier.widthIn(min = 132.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                            ) {
                                                Text(
                                                    text = label,
                                                    fontSize = 12.5.sp,
                                                    fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                                                    color = if (selected) ink else dim,
                                                )
                                                if (selected) {
                                                    Icon(
                                                        imageVector = Sym.Check,
                                                        contentDescription = null,
                                                        tint = ink,
                                                        modifier = Modifier.size(13.dp),
                                                    )
                                                }
                                            }
                                        },
                                        onClick = {
                                            planMenuOpen = false
                                            onSelectPlan(value)
                                        },
                                    )
                                }
                            }
                        }
                    } else {
                        TagPill(tier, ink, well, line)
                    }
                    if (active) {
                        TagPill("Active", ground, ink, ink)
                    } else {
                        TagPill("Standby", dim, well, line)
                    }
                }
                Text(
                    text = listOfNotNull(
                        modelCount.takeIf { it > 0 }?.let { "$it models available" },
                        sourceLabel,
                    ).joinToString(" · "),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = dim,
                )
            }
        }

        if (!cooldownNotice.isNullOrBlank()) {
            Text(
                text = cooldownNotice,
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = warnColor,
            )
        }

        if (windows.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                windows.forEach { w ->
                    QuotaWindowRow(
                        window = w,
                        ink = ink,
                        dim = dim,
                        faint = faint,
                        warnColor = warnColor,
                        errColor = errColor,
                    )
                }
            }
        }

        // Model availability chip strip + toggle
        if (models.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = if (modelsExpanded) "Hide available models (${models.size})" else "Available models (${models.size})",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    color = dim,
                    modifier = Modifier.clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        role = Role.Button,
                    ) { modelsExpanded = !modelsExpanded },
                )
                if (modelsExpanded) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        models.forEach { mid ->
                            TagPill(mid, dim, well, line)
                        }
                    }
                }
            }
        }

        if (!ready && !note.isNullOrBlank()) {
            Text(text = note, fontSize = 11.5.sp, color = warnColor)
        } else if (windows.isEmpty() && !note.isNullOrBlank()) {
            Text(text = note, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = dim)
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!active) {
                    SmallQuietButton("Use", ink, well, line, true, onClick = onUse)
                }
                SureButton(
                    label = "Sign out",
                    confirmLabel = "Confirm sign out",
                    ink = errColor,
                    well = well,
                    line = line,
                    onConfirm = onSignOut,
                )
            }
        }
    }
}

@Composable
private fun QuotaWindowRow(
    window: QuotaWindow,
    ink: Color,
    dim: Color,
    faint: Color,
    warnColor: Color,
    errColor: Color,
) {
    val pct = window.pct.coerceIn(0, 100)
    val toneColor = when {
        pct == 0 -> errColor
        pct < 25 -> warnColor
        else -> ink
    }
    val litCells = ((pct / 100.0) * 14).toInt().coerceIn(0, 14)
    val resetIn = OAuthPools.formatResetCountdown(window.resetAtMs)

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = window.label,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            color = dim,
            modifier = Modifier.width(74.dp),
            maxLines = 1,
        )
        // 14-cell segmented quota meter matching Desktop QuotaMeters
        Row(
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            repeat(14) { i ->
                Box(
                    modifier = Modifier
                        .size(width = 6.dp, height = 10.dp)
                        .clip(RoundedCornerShape(1.5.dp))
                        .background(
                            if (i < litCells) toneColor else ink.copy(alpha = 0.14f),
                        ),
                )
            }
        }
        Text(
            text = "$pct%" + (if (resetIn != null) " · $resetIn" else ""),
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            color = if (pct < 25) toneColor else faint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun StackedCookieRow(
    acc: StackedCookieRecord,
    ink: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    warnColor: Color,
    errColor: Color,
    onUse: () -> Unit,
    onRemove: () -> Unit,
) {
    val detail = remember(acc) { formatCookieMeta(acc) }
    val statusText = when {
        acc.status == "warning" -> "Check"
        acc.active && acc.provider == "aistudio" -> "Active"
        else -> "Stacked"
    }
    val statusColor = if (acc.status == "warning") warnColor else ink
    val tierBadge = acc.meta["tier_label"]?.takeIf { it.isNotBlank() } ?: acc.plan
    val cooldown = remember(acc.id, acc.updatedAt) {
        if (acc.provider == "aistudio") app.sunless.mobile.engine.AiStudioEngine.getAccountCooldown(acc.id) else null
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        BrandMark(
            mark = acc.provider,
            size = 18.dp,
            monochromeTint = brandMonochromeTint(acc.provider, ink),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = acc.name,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                TagPill(tierBadge, dim, well, line)
                TagPill(statusText, statusColor, well, line)
            }
            Text(
                text = listOfNotNull(
                    if (acc.provider == "aistudio") null else acc.masked,
                    detail.takeIf { it.isNotBlank() },
                    formatCompactAgo(acc.updatedAt),
                ).joinToString(" · "),
                fontFamily = FontFamily.Monospace,
                fontSize = 10.5.sp,
                color = faint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (cooldown != null) {
                val minsLeft = ((cooldown.untilMs - System.currentTimeMillis()) / 60_000L).coerceAtLeast(1L)
                Text(text = "Cooldown · ${minsLeft}m left (${cooldown.reason})", fontSize = 11.sp, color = warnColor)
            } else if (!acc.warning.isNullOrBlank()) {
                Text(text = acc.warning, fontSize = 11.sp, color = warnColor)
            }
        }
        if (acc.provider == "aistudio" && !acc.active) {
            SmallQuietButton(
                text = "Use",
                ink = ink,
                well = well,
                line = line,
                enabled = true,
                onClick = onUse,
            )
        }
        SureButton(
            label = "Remove",
            confirmLabel = "Confirm",
            ink = errColor,
            well = well,
            line = line,
            onConfirm = onRemove,
        )
    }
}

private fun formatCookieMeta(acc: StackedCookieRecord): String {
    val m = acc.meta
    val parts = mutableListOf<String>()
    val exp = m["exp"]?.toLongOrNull() ?: 0L
    if (exp > 0L) {
        val dateStr = runCatching {
            SimpleDateFormat("MMM d", Locale.US).format(Date(exp * 1000L))
        }.getOrNull()
        if (!dateStr.isNullOrBlank()) parts.add("exp $dateStr")
    }
    if (acc.provider == "aistudio") {
        m["authuser"]?.let { parts.add("u/$it") }
        m["model_count"]?.let { parts.add("$it models") }
        if (m["has_psidts"] != null) parts.add(if (m["has_psidts"] == "true") "1PSIDTS ok" else "1PSIDTS optional")
    }
    if (acc.provider == "gemini" && m["kind"] != "api_key" && m["has_psidts"] != null) {
        parts.add(if (m["has_psidts"] == "true") "1PSIDTS ok" else "1PSIDTS missing")
    }
    return parts.joinToString(" · ")
}

@Composable
private fun TagPill(
    text: String,
    fg: Color,
    bg: Color,
    border: Color,
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(5.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(5.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    ) {
        Text(
            text = text,
            fontFamily = FontFamily.Monospace,
            fontSize = 10.sp,
            color = fg,
            maxLines = 1,
        )
    }
}

@Composable
private fun SmallQuietButton(
    text: String,
    ink: Color,
    well: Color,
    line: Color,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(well)
            .border(1.dp, line, RoundedCornerShape(7.dp))
            .springClick(enabled = enabled, haptic = H.SELECTION, shape = RoundedCornerShape(7.dp), onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Text(
            text = text,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = if (enabled) ink else ink.copy(alpha = 0.35f),
        )
    }
}

@Composable
private fun SureButton(
    label: String,
    confirmLabel: String,
    ink: Color,
    well: Color,
    line: Color,
    onConfirm: () -> Unit,
) {
    var armed by remember { mutableStateOf(false) }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(if (armed) ink.copy(alpha = 0.14f) else well)
            .border(1.dp, if (armed) ink else line, RoundedCornerShape(7.dp))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
            ) {
                if (!armed) {
                    armed = true
                } else {
                    armed = false
                    onConfirm()
                }
            }
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Text(
            text = if (armed) confirmLabel else label,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = ink,
        )
    }
}
