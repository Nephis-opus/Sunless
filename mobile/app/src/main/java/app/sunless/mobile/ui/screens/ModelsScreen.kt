package app.sunless.mobile.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.ModelGroup
import app.sunless.mobile.data.Store
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.delay

@Composable
fun ModelsScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    @Suppress("DEPRECATION")
    val clipboard = LocalClipboardManager.current

    val agentModels by vm.agentModels.collectAsStateWithLifecycle()
    val agyPool by vm.agyPool.collectAsStateWithLifecycle()
    val codexPool by vm.codexPool.collectAsStateWithLifecycle()
    val kimiLiveModels by vm.kimiLiveModels.collectAsStateWithLifecycle()
    val kimiLiveError by vm.kimiLiveError.collectAsStateWithLifecycle()
    val loadingLive by vm.loadingLiveModels.collectAsStateWithLifecycle()
    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()
    val cookieVer by vm.cookieVersion.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) {
        vm.refreshModelsCatalog(silent = true)
    }

    var copiedId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(copiedId) {
        if (copiedId != null) {
            delay(1600L)
            copiedId = null
        }
    }

    val agents = remember(settings, vaultVer) { vm.allAgents() }
    val agentById = remember(agents) { agents.associateBy { it.id } }
    val readyIds = remember(settings, vaultVer, cookieVer, ledger, agyPool, codexPool) { vm.readyAgentIds() }

    val kimiSubtitle = remember(cookieVer) {
        val list = Store.cookies.list("kimi")
        val first = list.firstOrNull()
        when {
            first == null -> null
            list.size > 1 -> "${first.name} · ${list.size} stacked"
            else -> first.name
        }
    }

    val visibleSections = remember(settings, agents, agentModels, readyIds, agyPool, codexPool, kimiLiveModels, kimiSubtitle) {
        ModelCatalog.buildVisibleSections(
            settings = settings,
            agents = agents,
            agentModels = agentModels,
            readyAgentIds = readyIds,
            agyPool = agyPool,
            codexPool = codexPool,
            kimiLiveSpecs = kimiLiveModels,
            kimiSubtitle = kimiSubtitle,
        )
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val line = MaterialTheme.colorScheme.outlineVariant
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer
    val neyra = settings.look == "neyra"

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val twoColumns = maxWidth >= 600.dp

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // Header matching desktop Models.tsx: Title + Refresh button
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Models",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                val refreshShape = RoundedCornerShape(if (neyra) 2.dp else 8.dp)
                Row(
                    modifier = Modifier
                        .clip(refreshShape)
                        .background(well)
                        .border(1.dp, line, refreshShape)
                        .springClick(enabled = !loadingLive, haptic = H.LIGHT, shape = refreshShape) {
                            vm.refreshModelsCatalog(silent = false)
                        }
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (loadingLive) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(12.dp),
                            strokeWidth = 1.6.dp,
                            color = ink,
                        )
                    } else {
                        Icon(
                            imageVector = Sym.Refresh,
                            contentDescription = "Refresh",
                            tint = ink,
                            modifier = Modifier.size(13.dp),
                        )
                    }
                    Text(
                        text = "Refresh",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                }
            }

            visibleSections.forEachIndexed { sectionIndex, section ->
                if (sectionIndex > 0) {
                    HorizontalDivider(thickness = 1.dp, color = line)
                }

                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    // Section header (.modelsecthead)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(11.dp),
                    ) {
                        BrandMark(
                            mark = section.meta.mark,
                            size = 18.dp,
                            monochromeTint = brandMonochromeTint(section.meta.mark, ink),
                        )
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = section.meta.label,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Medium,
                                color = ink,
                            )
                            Text(
                                text = section.meta.subtitle,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                color = dim,
                            )
                        }
                        Text(
                            text = "${section.groups.size} ${if (section.groups.size == 1) "model" else "models"}",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.5.sp,
                            color = dim,
                        )
                    }

                    // Cards grid (.modelcards) or loading / empty state matching desktop Models.tsx
                    if (section.groups.isEmpty()) {
                        val emptyShape = RoundedCornerShape(if (neyra) 2.dp else 12.dp)
                        if (section.meta.id == "kimi" && loadingLive) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(emptyShape)
                                    .background(sheet)
                                    .border(1.dp, line, emptyShape)
                                    .padding(22.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(16.dp),
                                    strokeWidth = 1.8.dp,
                                    color = ink,
                                )
                            }
                        } else {
                            val errText = if (section.meta.id == "kimi") kimiLiveError else null
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(emptyShape)
                                    .background(sheet)
                                    .border(1.dp, line, emptyShape)
                                    .padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text(
                                    text = errText ?: if (section.meta.id == "kimi") {
                                        "No live Kimi models found yet. Sign in to Kimi in Cookies or tap Refresh."
                                    } else {
                                        "Sign in to ChatGPT / Codex in Cookies to load your live models."
                                    },
                                    fontSize = 12.sp,
                                    lineHeight = 17.sp,
                                    color = dim,
                                    modifier = Modifier.weight(1f),
                                )
                                val btnShape = RoundedCornerShape(if (neyra) 2.dp else 7.dp)
                                Box(
                                    modifier = Modifier
                                        .clip(btnShape)
                                        .background(well)
                                        .border(1.dp, line, btnShape)
                                        .springClick(haptic = H.LIGHT, shape = btnShape) {
                                            if (errText != null) vm.refreshModelsCatalog(silent = false)
                                            else vm.setTab("cookies")
                                        }
                                        .padding(horizontal = 10.dp, vertical = 6.dp),
                                ) {
                                    Text(
                                        text = if (errText != null) "Retry" else "Cookies",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = ink,
                                    )
                                }
                            }
                        }
                    } else if (twoColumns) {
                        section.groups.chunked(2).forEach { pair ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                pair.forEach { group ->
                                    Box(modifier = Modifier.weight(1f)) {
                                        ModelGroupCard(
                                            group = group,
                                            agentById = agentById,
                                            readyIds = readyIds,
                                            activeModels = settings.models,
                                            copiedId = copiedId,
                                            neyra = neyra,
                                            ink = ink,
                                            ground = ground,
                                            dim = dim,
                                            line = line,
                                            sheet = sheet,
                                            well = well,
                                            onCopy = { id ->
                                                clipboard.setText(AnnotatedString(id))
                                                copiedId = id
                                                haptics.play(H.LIGHT)
                                                vm.toast("Copied $id")
                                            },
                                            onSelectModel = { agentId, modelId, openRoom ->
                                                haptics.play(H.CONFIRM)
                                                vm.setAgentDefaultModel(agentId, modelId, openNewRoom = openRoom)
                                            },
                                            onOpenCookies = {
                                                haptics.play(H.LIGHT)
                                                vm.setTab("cookies")
                                            },
                                        )
                                    }
                                }
                                if (pair.size == 1) {
                                    Spacer(modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    } else {
                        section.groups.forEach { group ->
                            ModelGroupCard(
                                group = group,
                                agentById = agentById,
                                readyIds = readyIds,
                                activeModels = settings.models,
                                copiedId = copiedId,
                                neyra = neyra,
                                ink = ink,
                                ground = ground,
                                dim = dim,
                                line = line,
                                sheet = sheet,
                                well = well,
                                onCopy = { id ->
                                    clipboard.setText(AnnotatedString(id))
                                    copiedId = id
                                    haptics.play(H.LIGHT)
                                    vm.toast("Copied $id")
                                },
                                onSelectModel = { agentId, modelId, openRoom ->
                                    haptics.play(H.CONFIRM)
                                    vm.setAgentDefaultModel(agentId, modelId, openNewRoom = openRoom)
                                },
                                onOpenCookies = {
                                    haptics.play(H.LIGHT)
                                    vm.setTab("cookies")
                                },
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun ModelGroupCard(
    group: ModelGroup,
    agentById: Map<String, AgentConfig>,
    readyIds: Set<String>,
    activeModels: Map<String, String>,
    copiedId: String?,
    neyra: Boolean,
    ink: Color,
    ground: Color,
    dim: Color,
    line: Color,
    sheet: Color,
    well: Color,
    onCopy: (String) -> Unit,
    onSelectModel: (agentId: String, modelId: String, openRoom: Boolean) -> Unit,
    onOpenCookies: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val cardKey = "${group.provider}::${group.baseId}"
    val variants = group.variants
    val hasVariants = variants.size > 1

    var pickedVariantId by remember(cardKey) { mutableStateOf<String?>(null) }
    var userPicked by remember(cardKey) { mutableStateOf(false) }
    var menuOpen by remember(cardKey) { mutableStateOf(false) }

    val fallbackAgentId = when (group.provider) {
        "codex" -> "codex-oauth"
        "kimi" -> "kimi-oauth"
        else -> null
    }

    val activeVariant = remember(variants, pickedVariantId, userPicked, activeModels, fallbackAgentId) {
        if (userPicked && pickedVariantId != null) {
            variants.firstOrNull { it.model.id == pickedVariantId }?.let { return@remember it }
        }
        val configured = variants.firstOrNull { v ->
            val aid = v.model.agentId ?: fallbackAgentId
            aid != null && activeModels[aid] == v.model.id
        }
        if (configured != null) return@remember configured
        variants.firstOrNull { it.label == "High" } ?: variants.first()
    }

    val active = activeVariant.model
    val explicitAgent = active.agentId?.let { agentById[it] }
    val explicitReady = explicitAgent?.takeIf { it.id in readyIds }
    val fallbackAgent = fallbackAgentId?.let { agentById[it] }?.takeIf { it.id in readyIds }
    val targetAgent = explicitReady ?: fallbackAgent
    val isDefault = targetAgent != null && activeModels[targetAgent.id] == active.id

    val cardRadius = if (neyra) 2.dp else 12.dp
    val btnRadius = if (neyra) 2.dp else 7.dp
    val pillRadius = if (neyra) 2.dp else 6.dp
    val cardShape = RoundedCornerShape(cardRadius)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(cardShape)
            .background(sheet)
            .border(1.dp, if (isDefault) ink.copy(alpha = 0.45f) else line, cardShape)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Card header (.modelcardhead)
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                ) {
                    active.mark?.let { markId ->
                        BrandMark(
                            mark = markId,
                            size = 13.dp,
                            monochromeTint = brandMonochromeTint(markId, ink),
                        )
                    }
                    Text(
                        text = group.title,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                val isCopiedSlug = copiedId == active.id
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Text(
                        text = active.id,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.5.sp,
                        color = dim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Icon(
                        imageVector = if (isCopiedSlug) Sym.Check else Sym.Copy,
                        contentDescription = "Copy model ID",
                        tint = if (isCopiedSlug) ink else dim,
                        modifier = Modifier
                            .size(13.dp)
                            .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(4.dp)) {
                                onCopy(active.id)
                            },
                    )
                }
            }

            if (hasVariants) {
                Box {
                    val vShape = RoundedCornerShape(pillRadius)
                    Row(
                        modifier = Modifier
                            .height(26.dp)
                            .clip(vShape)
                            .background(well)
                            .border(1.dp, if (menuOpen) ink else line, vShape)
                            .springClick(haptic = H.SELECTION, shape = vShape) {
                                menuOpen = !menuOpen
                            }
                            .padding(horizontal = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Text(
                            text = activeVariant.label,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = ink,
                        )
                        Icon(
                            imageVector = Sym.ChevronDown,
                            contentDescription = "Choose variant",
                            tint = if (menuOpen) ink else dim,
                            modifier = Modifier.size(11.dp),
                        )
                    }

                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false },
                        containerColor = sheet,
                    ) {
                        variants.forEach { variant ->
                            val selected = variant.model.id == active.id
                            DropdownMenuItem(
                                text = {
                                    Row(
                                        modifier = Modifier.widthIn(min = 128.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            text = variant.label,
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
                                    haptics.play(H.SELECTION)
                                    userPicked = true
                                    pickedVariantId = variant.model.id
                                    menuOpen = false
                                },
                            )
                        }
                    }
                }
            }
        }

        // Description (.modeldesc)
        Text(
            text = active.description,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = dim,
        )

        // Footer (.modelcardfoot)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val btnShape = RoundedCornerShape(btnRadius)
            if (targetAgent != null) {
                Row(
                    modifier = Modifier
                        .clip(btnShape)
                        .background(if (isDefault) well else Color.Transparent)
                        .border(1.dp, line, btnShape)
                        .springClick(haptic = H.LIGHT, shape = btnShape) {
                            onSelectModel(targetAgent.id, active.id, false)
                        }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    if (isDefault) {
                        Icon(
                            imageVector = Sym.Check,
                            contentDescription = null,
                            tint = ink,
                            modifier = Modifier.size(12.dp),
                        )
                    }
                    Text(
                        text = if (isDefault) "Default" else "Set for ${targetAgent.short}",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                }

                Row(
                    modifier = Modifier
                        .clip(btnShape)
                        .background(ink)
                        .springClick(haptic = H.CONFIRM, shape = btnShape) {
                            onSelectModel(targetAgent.id, active.id, true)
                        }
                        .padding(horizontal = 11.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Text(
                        text = "Use in room",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = ground,
                    )
                    Icon(
                        imageVector = Sym.ChevronRight,
                        contentDescription = null,
                        tint = ground,
                        modifier = Modifier.size(12.dp),
                    )
                }
            } else {
                val isCopied = copiedId == active.id
                Row(
                    modifier = Modifier
                        .clip(btnShape)
                        .border(1.dp, line, btnShape)
                        .springClick(haptic = H.LIGHT, shape = btnShape) {
                            onCopy(active.id)
                        }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(
                        imageVector = if (isCopied) Sym.Check else Sym.Copy,
                        contentDescription = null,
                        tint = dim,
                        modifier = Modifier.size(12.dp),
                    )
                    Text(
                        text = if (isCopied) "Copied ID" else "Copy ID",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                }

                if (active.provider in setOf("kimi", "codex")) {
                    Row(
                        modifier = Modifier
                            .clip(btnShape)
                            .border(1.dp, line, btnShape)
                            .springClick(haptic = H.LIGHT, shape = btnShape) {
                                onOpenCookies()
                            }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Text(
                            text = "Stack account",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = ink,
                        )
                        Icon(
                            imageVector = Sym.ChevronRight,
                            contentDescription = null,
                            tint = dim,
                            modifier = Modifier.size(12.dp),
                        )
                    }
                }
            }
        }
    }
}
