package app.sunless.mobile.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.CodexPoolEntry
import app.sunless.mobile.data.OAuthPools
import app.sunless.mobile.data.QuotaWindow
import app.sunless.mobile.data.StackedCookieRecord
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.CodexAuthUiState
import app.sunless.mobile.ui.components.AsciiWavesCanvas
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.delay
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private data class GuideStepSpec(
    val num: Int,
    val title: String,
    val note: String,
    val detail: String,
)

private val KIMI_GUIDE_STEPS = listOf(
    GuideStepSpec(
        num = 1,
        title = "Tap \"Sign in with Kimi\" (or \"Add another account\")",
        note = "No DevTools, no copying tokens, no manual setup",
        detail = "Press the button in Kimi accounts to open the built-in kimi.ai login sheet.",
    ),
    GuideStepSpec(
        num = 2,
        title = "Log in with your Google (Gmail) account",
        note = "Uses kimi.ai — no phone number needed",
        detail = "Sign in with Gmail just like any normal site. Adding 2–3 free accounts helps you avoid rate limits.",
    ),
    GuideStepSpec(
        num = 3,
        title = "Let Sunless handle the rest automatically",
        note = "The sign-in sheet closes itself once finished",
        detail = "Sunless automatically captures and verifies your Kimi session tokens and marks the account Ready.",
    ),
    GuideStepSpec(
        num = 4,
        title = "100% local & private on your device",
        note = "Nothing is ever sent to anyone else",
        detail = "Your account tokens stay encrypted strictly on your own phone — nothing goes to the developer or any third party. Sunless is open source so anyone can verify how it works.",
    ),
)

private val CODEX_GUIDE_STEPS = listOf(
    GuideStepSpec(
        num = 1,
        title = "Tap \"Sign in with ChatGPT\" (or \"Add account\")",
        note = "Works with ChatGPT Plus & Pro subscriptions",
        detail = "Sunless requests a one-time device code and opens auth.openai.com in your browser.",
    ),
    GuideStepSpec(
        num = 2,
        title = "Enter the code shown in Sunless",
        note = "No API key required",
        detail = "Paste the copied code and approve the sign-in in your browser.",
    ),
    GuideStepSpec(
        num = 3,
        title = "Return to Sunless once approved",
        note = "Automatic authorization detection",
        detail = "Sunless detects authorization automatically, adds the account, and syncs live quota windows.",
    ),
    GuideStepSpec(
        num = 4,
        title = "100% local & private on your device",
        note = "Encrypted via Android Keystore",
        detail = "Your OAuth tokens stay strictly on your own phone and rotate automatically when quotas run low.",
    ),
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CookieStackerScreen(
    onOpenBrowserUrl: ((String) -> Unit)? = null,
) {
    val vm = LocalVm.current
    val ctx = LocalContext.current

    val cookieVer by vm.cookieVersion.collectAsStateWithLifecycle()
    val codexPool by vm.codexPool.collectAsStateWithLifecycle()
    val codexAuthState by vm.codexAuthState.collectAsStateWithLifecycle()
    val checkingCookies by vm.checkingCookies.collectAsStateWithLifecycle()
    val testingOAuth by vm.testingOAuthProvider.collectAsStateWithLifecycle()

    var provider by rememberSaveable { mutableStateOf("kimi") }
    var guideOpen by rememberSaveable { mutableStateOf(false) }
    var moreOpen by remember { mutableStateOf(false) }
    var confirmSignOutAll by remember { mutableStateOf(false) }
    var kimiSignInOpen by remember { mutableStateOf(false) }
    var copiedCode by remember { mutableStateOf(false) }

    val kimiAccounts = remember(cookieVer) { Store.cookies.list("kimi") }
    val codexAccounts = codexPool.accounts

    LaunchedEffect(moreOpen) {
        if (!moreOpen) confirmSignOutAll = false
    }
    LaunchedEffect(confirmSignOutAll) {
        if (confirmSignOutAll) {
            delay(3500L)
            confirmSignOutAll = false
        }
    }
    LaunchedEffect(copiedCode) {
        if (copiedCode) {
            delay(1800L)
            copiedCode = false
        }
    }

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
                val n = kimiAccounts.size
                vm.toast("Exported $n account${if (n == 1) "" else "s"}")
            }.onFailure { err ->
                vm.toast("Export failed: ${err.message}")
            }
        }
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.45f)
    val line = MaterialTheme.colorScheme.outlineVariant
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

    val codexBusy = codexAuthState is CodexAuthUiState.RequestingCode ||
        codexAuthState is CodexAuthUiState.WaitingForBrowser
    val codexChecking = testingOAuth == "codex"
    val guideSteps = if (provider == "codex") CODEX_GUIDE_STEPS else KIMI_GUIDE_STEPS

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val wideLayout = maxWidth >= 640.dp

        Row(modifier = Modifier.fillMaxSize()) {
            // Left main canvas (ASCII waves + corner guide button + Cookies content)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight(),
            ) {
                // Ambient ASCII ocean waves background matching desktop AsciiWaves.tsx
                AsciiWavesCanvas(modifier = Modifier.fillMaxSize())

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    // Top-right corner guide hint + curved arrow + toggle button (.cookiecorner)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (!guideOpen) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier
                                    .padding(end = 8.dp)
                                    .clickable(
                                        interactionSource = remember { MutableInteractionSource() },
                                        indication = null,
                                        role = Role.Button,
                                    ) { guideOpen = true },
                            ) {
                                Text(
                                    text = "Press here for guide",
                                    fontSize = 11.5.sp,
                                    fontStyle = FontStyle.Italic,
                                    color = dim,
                                )
                                GuideCurvedArrow(
                                    color = dim.copy(alpha = 0.85f),
                                    modifier = Modifier.size(width = 46.dp, height = 22.dp),
                                )
                            }
                        }

                        val toggleShape = RoundedCornerShape(8.dp)
                        Box(
                            modifier = Modifier
                                .size(32.dp)
                                .clip(toggleShape)
                                .background(if (guideOpen) ink else sheet.copy(alpha = 0.92f))
                                .border(1.dp, if (guideOpen) ink else line, toggleShape)
                                .springClick(haptic = H.LIGHT, shape = toggleShape) {
                                    guideOpen = !guideOpen
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Sym.Panel,
                                contentDescription = if (guideOpen) "Hide guide" else "Show guide",
                                tint = if (guideOpen) ground else ink,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }

                    // Page header: Cookies + segmented Kimi | Codex pill switcher
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Cookies",
                            fontSize = 22.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = ink,
                        )

                        // Segmented Kimi / Codex switcher (.seg.cookietabs)
                        val segShape = RoundedCornerShape(10.dp)
                        Row(
                            modifier = Modifier
                                .clip(segShape)
                                .background(sheet.copy(alpha = 0.92f))
                                .border(1.dp, line, segShape)
                                .padding(3.dp),
                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            ProviderSegButton(
                                mark = "kimi",
                                label = "Kimi",
                                count = kimiAccounts.size,
                                active = provider == "kimi",
                                ink = ink,
                                ground = ground,
                                dim = dim,
                                onClick = {
                                    provider = "kimi"
                                    moreOpen = false
                                },
                            )
                            ProviderSegButton(
                                mark = "codex",
                                label = "Codex",
                                count = codexAccounts.size,
                                active = provider == "codex",
                                ink = ink,
                                ground = ground,
                                dim = dim,
                                onClick = {
                                    provider = "codex"
                                    moreOpen = false
                                },
                            )
                        }
                    }

                    // Active provider section
                    if (provider == "kimi") {
                        // Kimi section header
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    BrandMark(
                                        mark = "kimi",
                                        size = 18.dp,
                                        monochromeTint = brandMonochromeTint("kimi", ink),
                                    )
                                    Text(
                                        text = "Kimi accounts",
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = ink,
                                    )
                                    TagPill("${kimiAccounts.size}", dim, well, line)
                                }

                                GearIconButton(
                                    active = moreOpen,
                                    ink = ink,
                                    ground = ground,
                                    well = well,
                                    line = line,
                                    onClick = { moreOpen = true },
                                )
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                PrimaryPillButton(
                                    text = if (kimiAccounts.isNotEmpty()) "Add another account" else "Sign in with Kimi",
                                    busy = kimiSignInOpen,
                                    enabled = !kimiSignInOpen,
                                    ink = ink,
                                    ground = ground,
                                    onClick = { kimiSignInOpen = true },
                                )
                                if (kimiAccounts.isNotEmpty()) {
                                    QuietPillButton(
                                        text = if (checkingCookies) "Checking" else "Check accounts",
                                        busy = checkingCookies,
                                        enabled = !checkingCookies,
                                        ink = ink,
                                        well = well,
                                        line = line,
                                        onClick = { vm.checkKimiCookies() },
                                    )
                                }
                            }
                        }

                        // Kimi account list or empty state
                        if (kimiAccounts.isEmpty()) {
                            EmptySectionCard(
                                text = "No Kimi accounts yet. Tap Sign in with Kimi (tip: adding 2–3 accounts helps avoid limits).",
                                dim = dim,
                                sheet = sheet,
                                line = line,
                            )
                        } else {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(sheet.copy(alpha = 0.94f))
                                    .border(1.dp, line, RoundedCornerShape(12.dp)),
                            ) {
                                kimiAccounts.forEachIndexed { idx, acc ->
                                    if (idx > 0) HorizontalDivider(thickness = 1.dp, color = line)
                                    KimiAccountRow(
                                        acc = acc,
                                        busy = kimiSignInOpen,
                                        ink = ink,
                                        ground = ground,
                                        dim = dim,
                                        faint = faint,
                                        well = well,
                                        line = line,
                                        warnColor = warnColor,
                                        errColor = errColor,
                                        onSignInAgain = { kimiSignInOpen = true },
                                        onRemove = { vm.removeCookie(acc.id) },
                                    )
                                }
                            }
                        }
                    } else {
                        // Codex section header
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    BrandMark(
                                        mark = "codex",
                                        size = 18.dp,
                                        monochromeTint = brandMonochromeTint("codex", ink),
                                    )
                                    Text(
                                        text = "Codex accounts",
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = ink,
                                    )
                                    TagPill("${codexAccounts.size}", dim, well, line)
                                }

                                GearIconButton(
                                    active = moreOpen,
                                    ink = ink,
                                    ground = ground,
                                    well = well,
                                    line = line,
                                    onClick = { moreOpen = true },
                                )
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                PrimaryPillButton(
                                    text = if (codexAccounts.isNotEmpty()) "Add account" else "Sign in with ChatGPT",
                                    busy = codexAuthState is CodexAuthUiState.RequestingCode,
                                    enabled = !codexBusy,
                                    ink = ink,
                                    ground = ground,
                                    onClick = {
                                        vm.startCodexSignIn { verifyUrl, userCode ->
                                            copyToClipboard("device code", userCode)
                                            openExternal(verifyUrl)
                                        }
                                    },
                                )
                                if (codexAccounts.isNotEmpty()) {
                                    QuietPillButton(
                                        text = if (codexChecking) "Checking" else "Check accounts",
                                        busy = codexChecking,
                                        enabled = !codexChecking && !codexBusy,
                                        ink = ink,
                                        well = well,
                                        line = line,
                                        onClick = { vm.refreshOAuthPool("codex") },
                                    )
                                }
                            }
                        }

                        // Inline Codex device-code approval banner (.codexdevice)
                        when (val cx = codexAuthState) {
                            is CodexAuthUiState.WaitingForBrowser -> {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(sheet.copy(alpha = 0.95f))
                                        .border(1.dp, line, RoundedCornerShape(12.dp))
                                        .padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Text(
                                        text = "Waiting for approval in your browser",
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = ink,
                                    )
                                    Text(
                                        text = "Open ${cx.verifyUrl} and enter code:",
                                        fontSize = 12.sp,
                                        color = dim,
                                    )
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        val codeShape = RoundedCornerShape(7.dp)
                                        Row(
                                            modifier = Modifier
                                                .clip(codeShape)
                                                .background(well)
                                                .border(1.dp, line, codeShape)
                                                .springClick(haptic = H.LIGHT, shape = codeShape) {
                                                    copyToClipboard("code ${cx.userCode}", cx.userCode)
                                                    copiedCode = true
                                                }
                                                .padding(horizontal = 10.dp, vertical = 6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            Icon(
                                                imageVector = if (copiedCode) Sym.Check else Sym.Copy,
                                                contentDescription = "Copy device code",
                                                tint = ink,
                                                modifier = Modifier.size(13.dp),
                                            )
                                            Text(
                                                text = cx.userCode,
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 13.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = ink,
                                            )
                                        }
                                        QuietPillButton("Open", false, true, ink, well, line) {
                                            openExternal(cx.verifyUrl)
                                        }
                                        QuietPillButton("Check now", false, true, ink, well, line) {
                                            vm.pollCodexNow()
                                        }
                                        QuietPillButton("Cancel", false, true, ink, well, line) {
                                            vm.cancelCodexSignIn()
                                        }
                                    }
                                }
                            }
                            is CodexAuthUiState.Failed -> {
                                Text(
                                    text = cx.message,
                                    fontSize = 12.sp,
                                    color = errColor,
                                )
                            }
                            else -> {}
                        }

                        // Codex account list or empty state
                        if (codexAccounts.isEmpty()) {
                            EmptySectionCard(
                                text = "No Codex accounts yet. Tap Sign in with ChatGPT to connect your ChatGPT Plus or Pro subscription.",
                                dim = dim,
                                sheet = sheet,
                                line = line,
                            )
                        } else {
                            val nowMs = System.currentTimeMillis()
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(sheet.copy(alpha = 0.94f))
                                    .border(1.dp, line, RoundedCornerShape(12.dp)),
                            ) {
                                codexAccounts.forEachIndexed { idx, acc ->
                                    if (idx > 0) HorizontalDivider(thickness = 1.dp, color = line)
                                    CodexAccountRow(
                                        acc = acc,
                                        isActive = acc.id == codexPool.activeId,
                                        nowMs = nowMs,
                                        ink = ink,
                                        dim = dim,
                                        faint = faint,
                                        well = well,
                                        line = line,
                                        warnColor = warnColor,
                                        errColor = errColor,
                                        onUse = {
                                            val label = acc.bundle.email.ifBlank { "ChatGPT account" }
                                            vm.useOAuthAccount("codex", acc.id, label)
                                        },
                                        onRemove = {
                                            val label = acc.bundle.email.ifBlank { "ChatGPT account" }
                                            vm.removeOAuthAccount("codex", acc.id, label)
                                        },
                                    )
                                }
                            }
                        }
                    }

                    Spacer(Modifier.height(96.dp))
                }
            }

            // Wide-screen side-by-side right guide panel (tablets / landscape >= 640.dp)
            if (wideLayout && guideOpen) {
                Box(
                    modifier = Modifier
                        .width(1.dp)
                        .fillMaxHeight()
                        .background(line),
                )
                CookieGuidePanel(
                    provider = provider,
                    steps = guideSteps,
                    ink = ink,
                    dim = dim,
                    line = line,
                    sheet = sheet,
                    well = well,
                    onClose = { guideOpen = false },
                    modifier = Modifier
                        .width(304.dp)
                        .fillMaxHeight(),
                )
            }
        }

        // Phone right-edge sliding Guide drawer with click-to-dismiss scrim
        if (!wideLayout) {
            AnimatedVisibility(
                visible = guideOpen,
                enter = fadeIn(),
                exit = fadeOut(),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.45f))
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                        ) { guideOpen = false },
                )
            }

            AnimatedVisibility(
                visible = guideOpen,
                enter = slideInHorizontally(initialOffsetX = { it }),
                exit = slideOutHorizontally(targetOffsetX = { it }),
                modifier = Modifier.align(Alignment.CenterEnd),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxHeight()
                        .widthIn(min = 280.dp, max = 336.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(line),
                    )
                    CookieGuidePanel(
                        provider = provider,
                        steps = guideSteps,
                        ink = ink,
                        dim = dim,
                        line = line,
                        sheet = sheet,
                        well = well,
                        onClose = { guideOpen = false },
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight(),
                    )
                }
            }
        }
    }

    // More options modal (.cookiemodal)
    if (moreOpen) {
        Dialog(onDismissRequest = { moreOpen = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(sheet)
                    .border(1.dp, line, RoundedCornerShape(14.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "More options",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                    )
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(7.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(7.dp))
                            .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(7.dp)) {
                                moreOpen = false
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Sym.Close,
                            contentDescription = "Close",
                            tint = ink,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }

                if (provider == "kimi") {
                    MoreOptionRow(
                        icon = Sym.Download,
                        title = "Import",
                        subtitle = "Load saved Kimi accounts from a JSON backup file",
                        enabled = true,
                        ink = ink,
                        dim = dim,
                        well = well,
                        line = line,
                        onClick = {
                            moreOpen = false
                            importLauncher.launch(arrayOf("application/json", "text/*"))
                        },
                    )
                    MoreOptionRow(
                        icon = Sym.Upload,
                        title = "Export",
                        subtitle = if (kimiAccounts.isEmpty()) "Add an account first to export" else "Save your Kimi accounts to a JSON backup file",
                        enabled = kimiAccounts.isNotEmpty(),
                        ink = ink,
                        dim = dim,
                        well = well,
                        line = line,
                        onClick = {
                            moreOpen = false
                            exportLauncher.launch("sunless-kimi-accounts.json")
                        },
                    )
                } else {
                    MoreOptionRow(
                        icon = Sym.Close,
                        title = if (confirmSignOutAll) "Confirm sign out all?" else "Sign out all",
                        subtitle = if (codexAccounts.isEmpty()) {
                            "No Codex accounts signed in"
                        } else if (confirmSignOutAll) {
                            "Tap again to remove all Codex accounts"
                        } else {
                            "Remove all Codex accounts from Sunless"
                        },
                        enabled = codexAccounts.isNotEmpty() && !codexBusy,
                        ink = if (confirmSignOutAll) errColor else ink,
                        dim = dim,
                        well = well,
                        line = if (confirmSignOutAll) errColor else line,
                        onClick = {
                            if (!confirmSignOutAll) {
                                confirmSignOutAll = true
                            } else {
                                confirmSignOutAll = false
                                moreOpen = false
                                vm.signOutAllOAuth("codex")
                            }
                        },
                    )
                }
            }
        }
    }

    // Built-in 1-click kimi.ai Google Sign-In WebView dialog
    if (kimiSignInOpen) {
        KimiSignInDialog(
            onDismiss = { kimiSignInOpen = false },
        )
    }
}

@Composable
private fun CookieGuidePanel(
    provider: String,
    steps: List<GuideStepSpec>,
    ink: Color,
    dim: Color,
    line: Color,
    sheet: Color,
    well: Color,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.background(sheet),
    ) {
        // Panel header (.panelhead.cookieguidehead)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BrandMark(
                mark = provider,
                size = 16.dp,
                monochromeTint = brandMonochromeTint(provider, ink),
            )
            Text(
                text = if (provider == "codex") "Connect Codex" else "How to connect",
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                modifier = Modifier.weight(1f),
            )
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(7.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(7.dp))
                    .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(7.dp)) { onClose() },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Close,
                    contentDescription = "Close guide",
                    tint = ink,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
        HorizontalDivider(thickness = 1.dp, color = line)

        // Vertical stepper body (.cstepper)
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 16.dp),
        ) {
            steps.forEachIndexed { idx, step ->
                val isLast = idx == steps.lastIndex
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // Numbered circle + connecting track line
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.fillMaxHeight(),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(22.dp)
                                .clip(CircleShape)
                                .background(well)
                                .border(1.dp, line, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "${step.num}",
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = ink,
                            )
                        }
                        if (!isLast) {
                            Box(
                                modifier = Modifier
                                    .width(1.dp)
                                    .weight(1f)
                                    .padding(vertical = 4.dp)
                                    .background(line),
                            )
                        }
                    }

                    // Step text content
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .padding(bottom = if (isLast) 8.dp else 18.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        Text(
                            text = step.title,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            lineHeight = 17.sp,
                            color = ink,
                        )
                        Text(
                            text = step.note,
                            fontSize = 11.5.sp,
                            fontStyle = FontStyle.Italic,
                            lineHeight = 15.sp,
                            color = dim,
                        )
                        Text(
                            text = step.detail,
                            fontSize = 11.5.sp,
                            lineHeight = 16.5.sp,
                            color = dim.copy(alpha = 0.85f),
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GuideCurvedArrow(
    color: Color,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier) {
        val sx = size.width / 64f
        val sy = size.height / 30f
        val stroke = Stroke(
            width = 1.65.dp.toPx(),
            cap = StrokeCap.Round,
            join = StrokeJoin.Round,
        )
        val body = Path().apply {
            moveTo(4f * sx, 18f * sy)
            cubicTo(14f * sx, 26f * sy, 28f * sx, 24f * sy, 30f * sx, 12f * sy)
            cubicTo(31f * sx, 5f * sy, 21f * sx, 5f * sy, 21f * sx, 13f * sy)
            cubicTo(21f * sx, 22f * sy, 42f * sx, 22f * sy, 57f * sx, 15f * sy)
        }
        val head = Path().apply {
            moveTo(50f * sx, 9f * sy)
            lineTo(58f * sx, 15f * sy)
            lineTo(51f * sx, 22f * sy)
        }
        drawPath(body, color = color, style = stroke)
        drawPath(head, color = color, style = stroke)
    }
}

@Composable
private fun ProviderSegButton(
    mark: String,
    label: String,
    count: Int,
    active: Boolean,
    ink: Color,
    ground: Color,
    dim: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(7.dp)
    Row(
        modifier = Modifier
            .clip(shape)
            .background(if (active) ink else Color.Transparent)
            .springClick(haptic = H.SELECTION, shape = shape, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        BrandMark(
            mark = mark,
            size = 12.dp,
            monochromeTint = if (active) ground else brandMonochromeTint(mark, ink),
        )
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
            color = if (active) ground else dim,
        )
        Text(
            text = "$count",
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            color = if (active) ground.copy(alpha = 0.72f) else dim.copy(alpha = 0.7f),
        )
    }
}

@Composable
private fun KimiAccountRow(
    acc: StackedCookieRecord,
    busy: Boolean,
    ink: Color,
    ground: Color,
    dim: Color,
    faint: Color,
    well: Color,
    line: Color,
    warnColor: Color,
    errColor: Color,
    onSignInAgain: () -> Unit,
    onRemove: () -> Unit,
) {
    val needsRelogin = acc.status == "warning"
    val badgeText = if (needsRelogin) "Sign in again" else "Ready"
    val badgeColor = if (needsRelogin) warnColor else ink
    val detail = remember(acc) { formatKimiMeta(acc) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandMark(
                mark = "kimi",
                size = 20.dp,
                monochromeTint = brandMonochromeTint("kimi", ink),
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = acc.name,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    TagPill(acc.plan, dim, well, line)
                    TagPill(badgeText, badgeColor, well, line)
                }
                Text(
                    text = listOfNotNull(
                        acc.masked,
                        detail.takeIf { it.isNotBlank() },
                        formatCompactAgo(acc.updatedAt),
                    ).joinToString(" · "),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    color = faint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!acc.warning.isNullOrBlank()) {
                    Text(
                        text = acc.warning,
                        fontSize = 11.5.sp,
                        color = warnColor,
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (needsRelogin) {
                PrimaryPillButton(
                    text = "Sign in again",
                    busy = false,
                    enabled = !busy,
                    ink = ink,
                    ground = ground,
                    onClick = onSignInAgain,
                )
            }
            SureButton(
                label = "Remove",
                confirmLabel = "Tap to remove",
                ink = errColor,
                well = well,
                line = line,
                onConfirm = onRemove,
            )
        }
    }
}

@Composable
private fun CodexAccountRow(
    acc: CodexPoolEntry,
    isActive: Boolean,
    nowMs: Long,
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
    val cooling = (acc.cooldownUntil ?: 0L) > nowMs
    val badgeText = when {
        !acc.ready -> "Issue"
        cooling -> "Cooldown"
        isActive -> "Active"
        else -> "Ready"
    }
    val badgeColor = when {
        !acc.ready -> warnColor
        cooling -> warnColor
        else -> ink
    }
    val emailLabel = acc.bundle.email.ifBlank { acc.bundle.accountId.ifBlank { "ChatGPT account" } }
    val cooldownNote = if (cooling) {
        "Cooldown · ${OAuthPools.formatWaitDuration((acc.cooldownUntil ?: nowMs) - nowMs)}"
    } else {
        null
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandMark(
                mark = "codex",
                size = 20.dp,
                monochromeTint = brandMonochromeTint("codex", ink),
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = emailLabel,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    acc.tier?.takeIf { it.isNotBlank() }?.let { tier ->
                        TagPill(tier, dim, well, line)
                    }
                    TagPill(badgeText, badgeColor, well, line)
                }

                if (acc.windows.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        acc.windows.forEach { w ->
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
                } else if (!acc.quotaDetail.isNullOrBlank()) {
                    Text(
                        text = acc.quotaDetail,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = dim,
                    )
                }

                if (cooldownNote != null) {
                    Text(text = cooldownNote, fontSize = 11.5.sp, color = warnColor)
                }
                if (!acc.note.isNullOrBlank()) {
                    Text(
                        text = acc.note,
                        fontSize = 11.5.sp,
                        color = if (!acc.ready) warnColor else dim,
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!isActive) {
                QuietPillButton(
                    text = "Use",
                    busy = false,
                    enabled = true,
                    ink = ink,
                    well = well,
                    line = line,
                    onClick = onUse,
                )
            }
            SureButton(
                label = "Remove",
                confirmLabel = "Tap to remove",
                ink = errColor,
                well = well,
                line = line,
                onConfirm = onRemove,
            )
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
            modifier = Modifier.width(66.dp),
            maxLines = 1,
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            repeat(14) { i ->
                Box(
                    modifier = Modifier
                        .size(width = 6.dp, height = 10.dp)
                        .clip(RoundedCornerShape(1.5.dp))
                        .background(if (i < litCells) toneColor else ink.copy(alpha = 0.14f)),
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
private fun EmptySectionCard(
    text: String,
    dim: Color,
    sheet: Color,
    line: Color,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(sheet.copy(alpha = 0.88f))
            .border(1.dp, line, RoundedCornerShape(12.dp))
            .padding(20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            fontSize = 12.5.sp,
            lineHeight = 18.sp,
            color = dim,
        )
    }
}

@Composable
private fun GearIconButton(
    active: Boolean,
    ink: Color,
    ground: Color,
    well: Color,
    line: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .size(30.dp)
            .clip(shape)
            .background(if (active) ink else well)
            .border(1.dp, if (active) ink else line, shape)
            .springClick(haptic = H.LIGHT, shape = shape, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Sym.Gear,
            contentDescription = "More options",
            tint = if (active) ground else ink,
            modifier = Modifier.size(15.dp),
        )
    }
}

@Composable
private fun MoreOptionRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    enabled: Boolean,
    ink: Color,
    dim: Color,
    well: Color,
    line: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(10.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(well)
            .border(1.dp, line, shape)
            .springClick(enabled = enabled, haptic = H.LIGHT, shape = shape, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (enabled) ink else ink.copy(alpha = 0.35f),
            modifier = Modifier.size(16.dp),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (enabled) ink else ink.copy(alpha = 0.35f),
            )
            Text(
                text = subtitle,
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                color = if (enabled) dim else dim.copy(alpha = 0.45f),
            )
        }
    }
}

@Composable
private fun PrimaryPillButton(
    text: String,
    busy: Boolean,
    enabled: Boolean,
    ink: Color,
    ground: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    Row(
        modifier = Modifier
            .clip(shape)
            .background(if (enabled) ink else ink.copy(alpha = 0.35f))
            .springClick(enabled = enabled, haptic = H.CONFIRM, shape = shape, onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (busy) {
            CircularProgressIndicator(
                modifier = Modifier.size(12.dp),
                strokeWidth = 1.6.dp,
                color = ground,
            )
        }
        Text(
            text = text,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = ground,
        )
    }
}

@Composable
private fun QuietPillButton(
    text: String,
    busy: Boolean,
    enabled: Boolean,
    ink: Color,
    well: Color,
    line: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    Row(
        modifier = Modifier
            .clip(shape)
            .background(well)
            .border(1.dp, line, shape)
            .springClick(enabled = enabled, haptic = H.SELECTION, shape = shape, onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (busy) {
            CircularProgressIndicator(
                modifier = Modifier.size(11.dp),
                strokeWidth = 1.5.dp,
                color = ink,
            )
        }
        Text(
            text = text,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            color = if (enabled) ink else ink.copy(alpha = 0.38f),
        )
    }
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
private fun SureButton(
    label: String,
    confirmLabel: String,
    ink: Color,
    well: Color,
    line: Color,
    onConfirm: () -> Unit,
) {
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(armed) {
        if (armed) {
            delay(3200L)
            armed = false
        }
    }
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .clip(shape)
            .background(if (armed) ink.copy(alpha = 0.14f) else well)
            .border(1.dp, if (armed) ink else line, shape)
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
            .padding(horizontal = 11.dp, vertical = 7.dp),
    ) {
        Text(
            text = if (armed) confirmLabel else label,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            color = ink,
        )
    }
}

private fun formatKimiMeta(acc: StackedCookieRecord): String {
    val m = acc.meta
    val parts = mutableListOf<String>()
    val modelCount = m["model_count"]?.toIntOrNull() ?: 0
    if (modelCount > 0) parts.add("$modelCount models")
    m["email"]?.takeIf { it.isNotBlank() }?.let { parts.add(it) }
    val exp = m["exp"]?.toLongOrNull() ?: 0L
    if (exp > 0L) {
        val dateStr = runCatching {
            SimpleDateFormat("MMM d", Locale.US).format(Date(exp * 1000L))
        }.getOrNull()
        if (!dateStr.isNullOrBlank()) parts.add("exp $dateStr")
    }
    return parts.joinToString(" · ")
}
