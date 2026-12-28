package app.sunless.mobile.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.Store
import app.sunless.mobile.ui.components.AsciiBand
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalReveal
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.SingularityLogo
import app.sunless.mobile.ui.components.reveal
import app.sunless.mobile.ui.components.springClick
import app.sunless.mobile.ui.components.trackCenter
import java.io.ByteArrayOutputStream

private const val TOTAL_STEPS = 4

@Composable
fun OnboardingScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    val reveal = LocalReveal.current
    val ctx = LocalContext.current

    var step by rememberSaveable { mutableIntStateOf(0) }
    var profileName by rememberSaveable { mutableStateOf(settings.profileName) }
    var profileAvatarB64 by rememberSaveable { mutableStateOf(settings.profileAvatarB64) }
    var pickedMode by rememberSaveable { mutableStateOf(if (settings.themeMode == "light") "light" else "dark") }
    var customApiKey by rememberSaveable { mutableStateOf("") }

    BackHandler(enabled = step > 0) {
        haptics.play(H.SELECTION)
        step = (step - 1).coerceAtLeast(0)
    }

    val avatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                ctx.contentResolver.openInputStream(uri)?.use { stream ->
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

    fun finishAll(saveKey: Boolean) {
        val clean = customApiKey.trim()
        if (saveKey && clean.isNotEmpty()) {
            Store.vault.set("custom", clean)
        }
        vm.finishOnboarding(
            demoMode = false,
            paletteId = "singularity",
            themeMode = pickedMode,
            workspaceUri = settings.defaultWorkspaceUri,
            workspaceLabel = settings.defaultWorkspaceLabel,
            profileName = profileName,
            profileAvatarB64 = profileAvatarB64,
            look = "singularity",
        )
    }

    val bandLabel = when (step) {
        0 -> ""
        1 -> if (profileName.isNotBlank()) "hello, ${profileName.trim()}" else "profile"
        2 -> if (pickedMode == "light") "ink on paper" else "ink on obsidian"
        else -> if (customApiKey.isNotBlank()) "key ready" else "optional api key"
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow

    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 18.dp),
    ) {
        Spacer(Modifier.height(6.dp))

        AsciiBand(
            rows = 11,
            word = if (step == 0) "SINGULARITY" else null,
            label = bandLabel,
            busy = false,
            inkColor = ink,
        )

        // 4-step progress strip
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 18.dp, bottom = 24.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            repeat(TOTAL_STEPS) { i ->
                val isCurrent = i == step
                val isLit = i <= step
                val barW by animateDpAsState(
                    targetValue = if (isCurrent) 36.dp else 20.dp,
                    animationSpec = MaterialTheme.motionScheme.defaultSpatialSpec(),
                    label = "obStepW",
                )
                val fillFrac by animateFloatAsState(
                    targetValue = if (isLit) 1f else 0f,
                    animationSpec = MaterialTheme.motionScheme.slowSpatialSpec(),
                    label = "obStepFill",
                )
                Box(
                    modifier = Modifier
                        .width(barW)
                        .height(3.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(ink.copy(alpha = 0.13f))
                        .clipToBounds(),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(fillFrac)
                            .background(ink),
                    )
                }
            }

            AnimatedVisibility(
                visible = step > 0,
                enter = fadeIn(tween(220)) + expandHorizontally(),
                exit = fadeOut(tween(140)) + shrinkHorizontally(),
            ) {
                Text(
                    text = "Back",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    color = faint,
                    modifier = Modifier
                        .padding(start = 10.dp)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Button,
                        ) {
                            haptics.play(H.SELECTION)
                            step = (step - 1).coerceAtLeast(0)
                        }
                        .padding(vertical = 4.dp, horizontal = 4.dp),
                )
            }

            Spacer(Modifier.weight(1f))

            if (step < TOTAL_STEPS - 1) {
                Text(
                    text = "Skip",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    color = faint,
                    modifier = Modifier
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Button,
                        ) {
                            haptics.play(H.SELECTION)
                            finishAll(saveKey = false)
                        }
                        .padding(vertical = 4.dp, horizontal = 4.dp),
                )
            }
        }

        AnimatedContent(
            targetState = step,
            transitionSpec = {
                val forward = targetState > initialState
                val spatial = spring<androidx.compose.ui.unit.IntOffset>(dampingRatio = 0.88f, stiffness = 420f)
                val slideIn = slideInHorizontally(spatial) { full -> if (forward) full / 6 else -full / 6 } +
                    fadeIn(tween(240))
                val slideOut = slideOutHorizontally(spatial) { full -> if (forward) -full / 8 else full / 8 } +
                    fadeOut(tween(150))
                slideIn togetherWith slideOut
            },
            label = "obStepContent",
        ) { currentStep ->
            when (currentStep) {
                0 -> WelcomeStep(
                    ink = ink,
                    dim = dim,
                    line = line,
                    sheet = sheet,
                    onNext = { step = 1 },
                )

                1 -> ProfileStep(
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    line = line,
                    line2 = line2,
                    profileName = profileName,
                    profileAvatarB64 = profileAvatarB64,
                    onNameChange = { name -> profileName = name },
                    onPickAvatar = { avatarPicker.launch("image/*") },
                    onClearAvatar = { profileAvatarB64 = "" },
                    onNext = { step = 2 },
                )

                2 -> LookStep(
                    ink = ink,
                    dim = dim,
                    line = line,
                    sheet = sheet,
                    pickedMode = pickedMode,
                    onPickMode = { mode, center ->
                        pickedMode = mode
                        reveal.reveal(center) {
                            vm.updateSettings {
                                it.copy(
                                    themeMode = mode,
                                    paletteId = "singularity",
                                    look = "singularity",
                                    customPaletteEnabled = false,
                                    materialYou = false,
                                )
                            }
                        }
                    },
                    onNext = { step = 3 },
                )

                else -> ApiKeyStep(
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    line2 = line2,
                    apiKey = customApiKey,
                    onApiKeyChange = { v -> customApiKey = v },
                    onDone = { saveKey -> finishAll(saveKey = saveKey) },
                )
            }
        }

        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun WelcomeStep(
    ink: Color,
    dim: Color,
    line: Color,
    sheet: Color,
    onNext: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SingularityLogo(
            size = 36.dp,
            tint = ink,
            modifier = Modifier
                .padding(bottom = 8.dp)
                .reveal(0, "ob_w"),
        )

        Text(
            text = "Fast AI inference, tuned for RP and code.",
            fontSize = 28.sp,
            lineHeight = 33.sp,
            letterSpacing = (-0.5).sp,
            fontWeight = FontWeight.Medium,
            color = ink,
            modifier = Modifier.reveal(1, "ob_w"),
        )

        Text(
            text = "Singularity is your workspace for AI inference — built primarily for long-form RP on JanitorAI, and ready whenever you need to write or debug code.",
            fontSize = 14.sp,
            lineHeight = 21.sp,
            color = dim,
            modifier = Modifier
                .padding(bottom = 8.dp)
                .reveal(2, "ob_w"),
        )

        BoxWithConstraints(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(sheet)
                .border(1.dp, line, RoundedCornerShape(12.dp))
                .reveal(3, "ob_w"),
        ) {
            val wideFacts = maxWidth >= 560.dp
            if (wideFacts) {
                Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    FactCell(
                        title = "AI Inference",
                        desc = "Fast, multi-provider routing with live limits and zero clutter",
                        ink = ink,
                        dim = dim,
                        modifier = Modifier.weight(1f),
                    )
                    VerticalDivider(thickness = 1.dp, color = line)
                    FactCell(
                        title = "JanitorAI RP",
                        desc = "Long context, clean streaming, and character-first sessions",
                        ink = ink,
                        dim = dim,
                        modifier = Modifier.weight(1f),
                    )
                    VerticalDivider(thickness = 1.dp, color = line)
                    FactCell(
                        title = "Coding",
                        desc = "Switch straight into code, diffs, and technical problem solving",
                        ink = ink,
                        dim = dim,
                        modifier = Modifier.weight(1f),
                    )
                }
            } else {
                Column(modifier = Modifier.fillMaxWidth()) {
                    FactCell(
                        title = "AI Inference",
                        desc = "Fast, multi-provider routing with live limits and zero clutter",
                        ink = ink,
                        dim = dim,
                    )
                    HorizontalDivider(thickness = 1.dp, color = line)
                    FactCell(
                        title = "JanitorAI RP",
                        desc = "Long context, clean streaming, and character-first sessions",
                        ink = ink,
                        dim = dim,
                    )
                    HorizontalDivider(thickness = 1.dp, color = line)
                    FactCell(
                        title = "Coding",
                        desc = "Switch straight into code, diffs, and technical problem solving",
                        ink = ink,
                        dim = dim,
                    )
                }
            }
        }

        Spacer(Modifier.height(6.dp))

        HyPrimaryButton(
            text = "Get started",
            kbd = "↵",
            haptic = H.LIGHT,
            modifier = Modifier.reveal(4, "ob_w"),
            onClick = onNext,
        )
    }
}

@Composable
private fun FactCell(
    title: String,
    desc: String,
    ink: Color,
    dim: Color,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(text = title, fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = ink)
        Text(text = desc, fontSize = 12.sp, lineHeight = 17.sp, color = dim)
    }
}

@Composable
private fun ProfileStep(
    ink: Color,
    dim: Color,
    faint: Color,
    line: Color,
    line2: Color,
    profileName: String,
    profileAvatarB64: String,
    onNameChange: (String) -> Unit,
    onPickAvatar: () -> Unit,
    onClearAvatar: () -> Unit,
    onNext: () -> Unit,
) {
    val avatarBitmap = remember(profileAvatarB64) {
        val raw = profileAvatarB64.substringAfter("base64,", "")
        if (raw.isBlank()) null else runCatching {
            val bytes = Base64.decode(raw, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
        }.getOrNull()
    }

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(
            text = "Set up your profile",
            fontSize = 28.sp,
            lineHeight = 33.sp,
            letterSpacing = (-0.5).sp,
            fontWeight = FontWeight.Medium,
            color = ink,
        )

        Text(
            text = "Add a username and profile picture for your sessions, or skip and set it later.",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = dim,
        )

        // Large avatar circle on its own line (no outer container box)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(116.dp)
                    .clip(CircleShape)
                    .background(ink.copy(alpha = 0.06f))
                    .border(1.dp, line2, CircleShape)
                    .springClick(haptic = H.LIGHT, shape = CircleShape) { onPickAvatar() },
                contentAlignment = Alignment.Center,
            ) {
                if (avatarBitmap != null) {
                    Image(
                        bitmap = avatarBitmap,
                        contentDescription = "Profile preview",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Text(
                        text = profileName.trim().take(2).uppercase().ifEmpty { "PFP" },
                        fontFamily = FontFamily.Monospace,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Medium,
                        color = dim,
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HySmallButton(
                    text = if (avatarBitmap != null) "Change picture" else "Upload picture",
                    filled = true,
                    enabled = true,
                    onClick = onPickAvatar,
                )
                if (avatarBitmap != null) {
                    HySmallButton(
                        text = "Remove",
                        filled = false,
                        enabled = true,
                        onClick = onClearAvatar,
                    )
                }
            }

            Text(
                text = "Optional PNG, JPG, or WebP.",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = faint,
            )
        }

        // Username field directly below on its own clean row
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "Username",
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .border(1.dp, line2, RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (profileName.isEmpty()) {
                    Text(
                        text = "Optional display name",
                        fontSize = 13.5.sp,
                        color = faint,
                    )
                }
                BasicTextField(
                    value = profileName,
                    onValueChange = onNameChange,
                    singleLine = true,
                    textStyle = TextStyle(fontSize = 14.sp, color = ink),
                    cursorBrush = SolidColor(ink),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        Spacer(Modifier.height(4.dp))

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            HyPrimaryButton(
                text = "Continue",
                kbd = "↵",
                haptic = H.LIGHT,
                onClick = onNext,
            )
            Text(
                text = "Skip",
                fontSize = 13.5.sp,
                color = dim,
                modifier = Modifier
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        role = Role.Button,
                    ) { onNext() }
                    .padding(vertical = 8.dp, horizontal = 8.dp),
            )
        }
    }
}

@Composable
private fun LookStep(
    ink: Color,
    dim: Color,
    line: Color,
    sheet: Color,
    pickedMode: String,
    onPickMode: (String, Offset) -> Unit,
    onNext: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = "Dark or light?",
            fontSize = 28.sp,
            lineHeight = 33.sp,
            letterSpacing = (-0.5).sp,
            fontWeight = FontWeight.Medium,
            color = ink,
        )

        Text(
            text = "Change it any time in Settings.",
            fontSize = 14.sp,
            color = dim,
            modifier = Modifier.padding(bottom = 8.dp),
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            listOf("dark" to "Dark", "light" to "Light").forEach { (id, label) ->
                val selected = pickedMode == id
                var center by remember { mutableStateOf(Offset.Zero) }
                val miniGround = if (id == "dark") Color(0xFF080807) else Color(0xFFE9E8E3)
                val miniSheet = if (id == "dark") Color(0xFF0E0E0D) else Color(0xFFFBFBF9)
                val miniInk = if (id == "dark") Color(0xFFF2F0EA) else Color(0xFF141412)

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .trackCenter { center = it }
                        .clip(RoundedCornerShape(14.dp))
                        .background(sheet)
                        .border(
                            width = if (selected) 1.5.dp else 1.dp,
                            color = if (selected) ink else line,
                            shape = RoundedCornerShape(14.dp),
                        )
                        .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(14.dp)) {
                            onPickMode(id, center)
                        }
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(104.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .background(miniGround)
                            .padding(6.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Column(
                            modifier = Modifier
                                .width(30.dp)
                                .fillMaxHeight()
                                .padding(horizontal = 4.dp, vertical = 6.dp),
                            verticalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .height(4.dp)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(miniInk.copy(alpha = 0.6f)),
                            )
                            repeat(2) {
                                Box(
                                    Modifier
                                        .fillMaxWidth()
                                        .height(4.dp)
                                        .clip(RoundedCornerShape(2.dp))
                                        .background(miniInk.copy(alpha = 0.25f)),
                                )
                            }
                        }

                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(6.dp))
                                .background(miniSheet)
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            verticalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Box(Modifier.fillMaxWidth(0.70f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(miniInk.copy(alpha = 0.55f)))
                            Box(Modifier.fillMaxWidth(0.90f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(miniInk.copy(alpha = 0.20f)))
                            Box(Modifier.fillMaxWidth(0.50f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(miniInk.copy(alpha = 0.20f)))
                            Spacer(Modifier.weight(1f))
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .height(16.dp)
                                    .border(1.dp, miniInk.copy(alpha = 0.18f), RoundedCornerShape(4.dp)),
                            )
                        }
                    }

                    Text(
                        text = label,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        modifier = Modifier.padding(start = 2.dp, bottom = 2.dp),
                    )
                }
            }
        }

        Spacer(Modifier.height(10.dp))

        HyPrimaryButton(
            text = "Continue",
            kbd = "↵",
            haptic = H.LIGHT,
            onClick = onNext,
        )
    }
}

@Composable
private fun ApiKeyStep(
    ink: Color,
    dim: Color,
    faint: Color,
    line2: Color,
    apiKey: String,
    onApiKeyChange: (String) -> Unit,
    onDone: (saveKey: Boolean) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = "Add a custom API key",
            fontSize = 28.sp,
            lineHeight = 33.sp,
            letterSpacing = (-0.5).sp,
            fontWeight = FontWeight.Medium,
            color = ink,
        )

        Text(
            text = "Paste an API key if you already have one ready. Fully optional — you can skip this and configure keys anytime.",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = dim,
            modifier = Modifier.padding(bottom = 6.dp),
        )

        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "API key",
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .border(1.dp, line2, RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (apiKey.isEmpty()) {
                    Text(
                        text = "sk-...",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 13.sp,
                        color = faint,
                    )
                }
                BasicTextField(
                    value = apiKey,
                    onValueChange = onApiKeyChange,
                    singleLine = true,
                    textStyle = TextStyle(
                        fontFamily = FontFamily.Monospace,
                        fontSize = 13.sp,
                        color = ink,
                    ),
                    cursorBrush = SolidColor(ink),
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Text(
                text = "Stored locally in your encrypted Android Keystore.",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = faint,
            )
        }

        Spacer(Modifier.height(8.dp))

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            HyPrimaryButton(
                text = "Open Singularity",
                kbd = "↵",
                haptic = H.CONFIRM,
                onClick = { onDone(true) },
            )
            Text(
                text = "Skip",
                fontSize = 13.5.sp,
                color = dim,
                modifier = Modifier
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        role = Role.Button,
                    ) { onDone(false) }
                    .padding(vertical = 8.dp, horizontal = 8.dp),
            )
        }
    }
}

@Composable
private fun HyPrimaryButton(
    text: String,
    kbd: String,
    haptic: H = H.LIGHT,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background

    Row(
        modifier = modifier
            .heightIn(min = 42.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(ink)
            .springClick(haptic = haptic, shape = RoundedCornerShape(8.dp), onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            text = text,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            color = ground,
        )
        Text(
            text = kbd,
            fontFamily = FontFamily.Monospace,
            fontSize = 12.sp,
            color = ground.copy(alpha = 0.5f),
        )
    }
}

@Composable
private fun HySmallButton(
    text: String,
    filled: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val line2 = MaterialTheme.colorScheme.outline

    val bg = when {
        !filled -> Color.Transparent
        enabled -> ink
        else -> ink.copy(alpha = 0.25f)
    }
    val fg = when {
        filled -> ground.copy(alpha = if (enabled) 1f else 0.7f)
        enabled -> ink
        else -> ink.copy(alpha = 0.35f)
    }

    Box(
        modifier = Modifier
            .heightIn(min = 34.dp)
            .clip(RoundedCornerShape(7.dp))
            .background(bg)
            .then(
                if (!filled) Modifier.border(1.dp, line2, RoundedCornerShape(7.dp)) else Modifier,
            )
            .springClick(
                enabled = enabled,
                haptic = H.LIGHT,
                shape = RoundedCornerShape(7.dp),
                onClick = onClick,
            )
            .padding(horizontal = 14.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = fg)
    }
}
