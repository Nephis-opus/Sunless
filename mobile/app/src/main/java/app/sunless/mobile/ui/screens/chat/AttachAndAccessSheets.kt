package app.sunless.mobile.ui.screens.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.AgentThinkingState
import app.sunless.mobile.data.AntigravityPool
import app.sunless.mobile.data.CodexPool
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.ModelFamily
import app.sunless.mobile.engine.DeviceStorage
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.OrionSheet
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import kotlin.math.roundToInt

@Composable
fun ModeIcon(
    access: Access,
    size: Dp = 16.dp,
    normalTint: Color = MaterialTheme.colorScheme.onSurface,
    badTint: Color = MaterialTheme.colorScheme.error,
) {
    val icon = when (access) {
        Access.PLAN -> Sym.Eye
        Access.ASK -> Sym.AskBubble
        Access.WORKSPACE -> Sym.FolderCheck
        Access.FULL -> Sym.LockOpen
    }
    val tint = if (access == Access.FULL) badTint else normalTint
    Icon(
        imageVector = icon,
        contentDescription = access.label,
        tint = tint,
        modifier = Modifier.size(size),
    )
}

@Composable
fun AttachToolsSheet(
    arenaMode: Boolean,
    canArena: Boolean,
    workspaceLabel: String?,
    onCamera: () -> Unit,
    onPhotos: () -> Unit,
    onFiles: () -> Unit,
    onToggleArena: () -> Unit,
    onPickFolder: () -> Unit,
    onDetachFolder: () -> Unit,
    onDismiss: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ink = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val ground = MaterialTheme.colorScheme.background
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline

    OrionSheet(onDismiss = onDismiss) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Add to chat",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                modifier = Modifier.padding(bottom = 8.dp),
            )

            SheetActionRow(
                icon = Sym.Camera,
                title = "Camera",
                subtitle = "Take a photo with camera",
                ink = ink,
                dim = dim,
                onClick = {
                    haptics.play(H.SELECTION)
                    onDismiss()
                    onCamera()
                },
            )
            HorizontalDivider(thickness = 1.dp, color = line)

            SheetActionRow(
                icon = Sym.Photo,
                title = "Photos",
                subtitle = "Choose images from gallery",
                ink = ink,
                dim = dim,
                onClick = {
                    haptics.play(H.SELECTION)
                    onDismiss()
                    onPhotos()
                },
            )
            HorizontalDivider(thickness = 1.dp, color = line)

            SheetActionRow(
                icon = Sym.FileDoc,
                title = "Files",
                subtitle = "Code, PDF, Markdown, CSV, or docs",
                ink = ink,
                dim = dim,
                onClick = {
                    haptics.play(H.SELECTION)
                    onDismiss()
                    onFiles()
                },
            )
            HorizontalDivider(thickness = 1.dp, color = line2)

            // Side-by-side Arena mode toggle
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .alpha(if (canArena) 1f else 0.45f)
                    .clickable(enabled = canArena) {
                        haptics.play(H.SELECTION)
                        onToggleArena()
                        onDismiss()
                    }
                    .padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Sym.Split,
                    contentDescription = null,
                    tint = ink,
                    modifier = Modifier.size(18.dp),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Side by side",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                    Text(
                        text = if (canArena) {
                            "Everyone answers on their own, you keep the best"
                        } else {
                            "Select 2+ agents in Crew to compare side by side"
                        },
                        fontSize = 12.sp,
                        color = if (canArena) dim else faint,
                        maxLines = 2,
                    )
                }
                Text(
                    text = if (arenaMode) "On" else "Off",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (arenaMode) ground else dim,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (arenaMode) ink else Color.Transparent)
                        .border(1.dp, if (arenaMode) ink else line2, RoundedCornerShape(6.dp))
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            HorizontalDivider(thickness = 1.dp, color = line)

            // Workspace folder selector
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        haptics.play(H.SELECTION)
                        onDismiss()
                        onPickFolder()
                    }
                    .padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Sym.Folder,
                    contentDescription = null,
                    tint = ink,
                    modifier = Modifier.size(18.dp),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Workspace folder",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                    Text(
                        text = workspaceLabel ?: "None attached · App sandbox",
                        fontFamily = if (workspaceLabel != null) FontFamily.Monospace else FontFamily.SansSerif,
                        fontSize = 11.5.sp,
                        color = dim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (workspaceLabel != null) {
                    Text(
                        text = "Detach",
                        fontSize = 11.5.sp,
                        color = dim,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .border(1.dp, line, RoundedCornerShape(6.dp))
                            .clickable {
                                haptics.play(H.SELECTION)
                                onDetachFolder()
                                onDismiss()
                            }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
                Text(
                    text = if (workspaceLabel != null) "Change" else "Attach",
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = ink,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(ink.copy(alpha = 0.06f))
                        .border(1.dp, line2, RoundedCornerShape(6.dp))
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun SheetActionRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    ink: Color,
    dim: Color,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = ink,
            modifier = Modifier.size(18.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
            )
            Text(
                text = subtitle,
                fontSize = 12.sp,
                color = dim,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(
            imageVector = Sym.ChevronRight,
            contentDescription = null,
            tint = dim,
            modifier = Modifier.size(14.dp),
        )
    }
}

@Composable
fun AccessModeSheet(
    current: Access,
    onSelect: (Access) -> Unit,
    onDismiss: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ctx = LocalContext.current
    val hasAllFiles = DeviceStorage.hasAllFilesAccess(ctx)
    val ink = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val bad = MaterialTheme.colorScheme.error
    val line = MaterialTheme.colorScheme.outlineVariant

    OrionSheet(onDismiss = onDismiss) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Permission mode",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                modifier = Modifier.padding(bottom = 8.dp),
            )
            Access.entries.forEachIndexed { idx, acc ->
                val selected = acc == current
                val isFull = acc == Access.FULL
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            haptics.play(H.SELECTION)
                            if (isFull && !DeviceStorage.hasAllFilesAccess(ctx)) {
                                DeviceStorage.openAllFilesAccessSettings(ctx)
                            }
                            onSelect(acc)
                            onDismiss()
                        }
                        .padding(vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    ModeIcon(access = acc, size = 18.dp, normalTint = ink, badTint = bad)
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            text = acc.label,
                            fontSize = 14.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (isFull && selected) bad else ink,
                        )
                        Text(
                            text = if (isFull && !hasAllFiles) {
                                "${acc.desc} Tap to grant All files access in Settings."
                            } else {
                                acc.desc
                            },
                            fontSize = 12.sp,
                            lineHeight = 16.5.sp,
                            color = dim,
                        )
                    }
                    if (selected) {
                        Icon(
                            imageVector = Sym.Check,
                            contentDescription = "Selected",
                            tint = ink,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                if (idx < Access.entries.lastIndex) {
                    HorizontalDivider(thickness = 1.dp, color = line)
                }
            }
        }
    }
}

@Composable
fun ThinkSheet(
    crewAgents: List<AgentConfig>,
    modelsMap: Map<String, String>,
    agentModelsMap: Map<String, List<String>>,
    agyPool: AntigravityPool = AntigravityPool(),
    codexPool: CodexPool = CodexPool(),
    onFetchModels: (AgentConfig) -> Unit,
    onSelectModel: (agentId: String, model: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ink = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val ground = MaterialTheme.colorScheme.background
    val well = MaterialTheme.colorScheme.surfaceContainer
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline

    val activeAgy = remember(agyPool) { ModelCatalog.activeAntigravityAccount(agyPool) }
    val agyPlan = activeAgy?.let { it.planOverride?.takeIf { p -> p.isNotBlank() } ?: it.plan }

    LaunchedEffect(crewAgents, activeAgy?.id, agyPlan, codexPool.activeId) {
        crewAgents.forEach { onFetchModels(it) }
    }

    val states: List<Pair<AgentConfig, AgentThinkingState>> = remember(
        crewAgents,
        modelsMap,
        agentModelsMap,
        agyPool,
        codexPool,
        agyPlan,
    ) {
        crewAgents.map { agent ->
            val liveIds = ModelCatalog.resolveAgentAvailableModels(agent, agentModelsMap, agyPool, codexPool)
            val state = ModelCatalog.getAgentThinkingState(
                agentId = agent.id,
                selectedModelId = modelsMap[agent.id],
                fallbackAgentModel = agent.model,
                liveModelIds = liveIds,
                customAgentModels = agent.models,
                agyPlan = if (agent.id == "antigravity-oauth") agyPlan else null,
            )
            agent to state
        }
    }

    OrionSheet(onDismiss = onDismiss) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Thinking depth",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                modifier = Modifier.padding(bottom = 8.dp),
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                states.forEachIndexed { idx, (agent, st) ->
                    val family = st.family
                    if (family != null && family.options.size > 1 && st.activeIndex >= 0) {
                        ThinkAgentSliderRow(
                            agent = agent,
                            family = family,
                            activeIndex = st.activeIndex,
                            activeModelId = st.activeModelId,
                            ink = ink,
                            dim = dim,
                            faint = faint,
                            ground = ground,
                            well = well,
                            line = line2,
                            onSelect = { targetModel ->
                                haptics.play(H.SELECTION)
                                onSelectModel(agent.id, targetModel)
                            },
                        )
                    } else {
                        val fallbackTitle = family?.title
                            ?: ModelCatalog.formatBaseModelName(st.activeModelId.ifBlank { agent.model }, agent.id)
                                .ifBlank { "Default" }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            BrandMark(
                                mark = agent.mark,
                                size = 14.dp,
                                monochromeTint = brandMonochromeTint(agent.mark, ink),
                            )
                            Text(
                                text = agent.short,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = ink,
                            )
                            Text(
                                text = fallbackTitle,
                                fontSize = 12.sp,
                                color = dim,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = "Fixed",
                                fontFamily = FontFamily.Monospace,
                                fontSize = 10.5.sp,
                                color = faint,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(5.dp))
                                    .border(1.dp, line, RoundedCornerShape(5.dp))
                                    .padding(horizontal = 7.dp, vertical = 2.dp),
                            )
                        }
                    }
                    if (idx < states.lastIndex) {
                        HorizontalDivider(thickness = 1.dp, color = line)
                    }
                }
            }
        }
    }
}

@Composable
private fun ThinkAgentSliderRow(
    agent: AgentConfig,
    family: ModelFamily,
    activeIndex: Int,
    activeModelId: String,
    ink: Color,
    dim: Color,
    faint: Color,
    ground: Color,
    well: Color,
    line: Color,
    onSelect: (String) -> Unit,
) {
    val opts = family.options
    var draftIdx by remember(family.baseId, activeIndex, activeModelId) {
        mutableIntStateOf(activeIndex.coerceIn(0, (opts.size - 1).coerceAtLeast(0)))
    }
    val clamped = draftIdx.coerceIn(0, (opts.size - 1).coerceAtLeast(0))
    val current = opts[clamped]

    fun commit(nextIdx: Int) {
        val safe = nextIdx.coerceIn(0, opts.lastIndex)
        draftIdx = safe
        val target = opts[safe]
        if (target.modelId != activeModelId) {
            onSelect(target.modelId)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            BrandMark(
                mark = agent.mark,
                size = 14.dp,
                monochromeTint = brandMonochromeTint(agent.mark, ink),
            )
            Text(
                text = agent.short,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
            )
            Text(
                text = family.title,
                fontSize = 12.sp,
                color = dim,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = current.label,
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(6.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }

        Slider(
            value = clamped.toFloat(),
            onValueChange = { draftIdx = it.roundToInt().coerceIn(0, opts.lastIndex) },
            onValueChangeFinished = { commit(draftIdx) },
            valueRange = 0f..opts.lastIndex.toFloat().coerceAtLeast(1f),
            steps = (opts.size - 2).coerceAtLeast(0),
            colors = SliderDefaults.colors(
                thumbColor = ink,
                activeTrackColor = ink,
                inactiveTrackColor = ink.copy(alpha = 0.16f),
                activeTickColor = ground,
                inactiveTickColor = faint,
            ),
            modifier = Modifier.fillMaxWidth(),
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            opts.forEachIndexed { idx, opt ->
                val selected = idx == clamped
                Text(
                    text = opt.shortLabel,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (selected) ink else dim,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (selected) ink.copy(alpha = 0.10f) else Color.Transparent)
                        .clickable { commit(idx) }
                        .padding(horizontal = 7.dp, vertical = 4.dp),
                )
            }
        }
    }
}
