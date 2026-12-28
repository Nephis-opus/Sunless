package app.sunless.mobile.ui.screens.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.AntigravityPool
import app.sunless.mobile.data.CodexPool
import app.sunless.mobile.data.EffortKey
import app.sunless.mobile.data.Ledger
import app.sunless.mobile.data.ModelCatalog
import app.sunless.mobile.data.ModelFamily
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.OrionSheet
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint

@Composable
fun CrewSheet(
    agents: List<AgentConfig>,
    crew: List<String>,
    readyIds: Set<String>,
    modelsMap: Map<String, String>,
    agentModelsMap: Map<String, List<String>>,
    agyPool: AntigravityPool = AntigravityPool(),
    codexPool: CodexPool = CodexPool(),
    ledger: Ledger = Ledger(),
    budgets: Map<String, Double> = emptyMap(),
    onToggleCrew: (String) -> Unit,
    onPromoteLead: (String) -> Unit,
    onFetchModels: (AgentConfig) -> Unit,
    onSelectModel: (agentId: String, model: String) -> Unit,
    onSeeAllAgents: () -> Unit,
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
    val activeCodex = remember(codexPool) { ModelCatalog.activeCodexAccount(codexPool) }

    var pickingModelForId by remember { mutableStateOf<String?>(null) }
    val sortedAgents = remember(agents, readyIds, crew, ledger, budgets) {
        agents.sortedWith(
            compareBy<AgentConfig> { unavailableReason(it, readyIds, ledger, budgets) != null }
                .thenByDescending { it.id in crew }
                .thenBy { agents.indexOf(it) },
        )
    }

    OrionSheet(onDismiss = onDismiss) {
        AnimatedContent(
            targetState = pickingModelForId,
            transitionSpec = {
                val forward = targetState != null
                val slideSpec = spring<IntOffset>(dampingRatio = 0.88f, stiffness = 460f)
                val inTrans = slideInHorizontally(slideSpec) { w -> if (forward) w / 2 else -w / 2 } + fadeIn(tween(180))
                val outTrans = slideOutHorizontally(slideSpec) { w -> if (forward) -w / 3 else w / 3 } + fadeOut(tween(140))
                inTrans togetherWith outTrans
            },
            label = "crewSheetSlide",
        ) { targetId ->
            val pickingAgent = targetId?.let { id -> agents.firstOrNull { it.id == id } }
            if (pickingAgent != null) {
                val accountSig = when (pickingAgent.id) {
                    "antigravity-oauth" -> "${activeAgy?.id}:${agyPlan}:${activeAgy?.models?.size ?: 0}"
                    "codex-oauth" -> "${activeCodex?.id}:${activeCodex?.planType}:${activeCodex?.models?.size ?: 0}"
                    else -> pickingAgent.id
                }
                LaunchedEffect(pickingAgent.id, accountSig) {
                    onFetchModels(pickingAgent)
                }
                val resolvedLive = remember(pickingAgent, agentModelsMap, agyPool, codexPool) {
                    ModelCatalog.resolveAgentAvailableModels(pickingAgent, agentModelsMap, agyPool, codexPool)
                }
                val families = remember(pickingAgent.id, resolvedLive, pickingAgent.models, agyPlan) {
                    ModelCatalog.buildAgentModelFamilies(
                        agentId = pickingAgent.id,
                        liveModelIds = resolvedLive,
                        customAgentModels = pickingAgent.models,
                        agyPlan = if (pickingAgent.id == "antigravity-oauth") agyPlan else null,
                    )
                }
                val accountNote = when (pickingAgent.id) {
                    "antigravity-oauth" -> activeAgy?.let {
                        val label = it.bundle.email.takeIf { e -> e.isNotBlank() } ?: "Google"
                        if (!agyPlan.isNullOrBlank()) "$label · $agyPlan" else label
                    }
                    "codex-oauth" -> activeCodex?.let {
                        val label = it.bundle.email.takeIf { e -> e.isNotBlank() } ?: "ChatGPT"
                        if (it.planType.isNotBlank()) "$label · ${it.planType}" else label
                    }
                    else -> null
                }
                ChoicesView(
                    agent = pickingAgent,
                    activeModel = modelsMap[pickingAgent.id].orEmpty(),
                    availableModels = resolvedLive,
                    families = families,
                    accountNote = accountNote,
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    ground = ground,
                    well = well,
                    line = line,
                    line2 = line2,
                    onBack = {
                        haptics.play(H.SELECTION)
                        pickingModelForId = null
                    },
                    onPick = { chosen ->
                        haptics.play(H.CONFIRM)
                        onSelectModel(pickingAgent.id, chosen)
                        pickingModelForId = null
                    },
                )
            } else {
                CrewListView(
                    listed = sortedAgents,
                    crew = crew,
                    readyIds = readyIds,
                    modelsMap = modelsMap,
                    agentModelsMap = agentModelsMap,
                    agyPool = agyPool,
                    codexPool = codexPool,
                    agyPlan = agyPlan,
                    ledger = ledger,
                    budgets = budgets,
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    ground = ground,
                    well = well,
                    line = line,
                    line2 = line2,
                    onToggle = { id ->
                        haptics.play(H.SELECTION)
                        onToggleCrew(id)
                    },
                    onPromote = { id ->
                        haptics.play(H.CONFIRM)
                        onPromoteLead(id)
                    },
                    onOpenModels = { ag ->
                        haptics.play(H.SELECTION)
                        onFetchModels(ag)
                        pickingModelForId = ag.id
                    },
                    onSeeAllAgents = {
                        haptics.play(H.SELECTION)
                        onDismiss()
                        onSeeAllAgents()
                    },
                )
            }
        }
    }
}

@Composable
private fun CrewListView(
    listed: List<AgentConfig>,
    crew: List<String>,
    readyIds: Set<String>,
    modelsMap: Map<String, String>,
    agentModelsMap: Map<String, List<String>>,
    agyPool: AntigravityPool,
    codexPool: CodexPool,
    agyPlan: String?,
    ledger: Ledger,
    budgets: Map<String, Double>,
    ink: Color,
    dim: Color,
    faint: Color,
    ground: Color,
    well: Color,
    line: Color,
    line2: Color,
    onToggle: (String) -> Unit,
    onPromote: (String) -> Unit,
    onOpenModels: (AgentConfig) -> Unit,
    onSeeAllAgents: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "Crew in this room",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
            )
            Text(
                text = "${crew.size} selected",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.5.sp,
                color = dim,
            )
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 360.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            listed.forEachIndexed { idx, ag ->
                val checked = ag.id in crew
                val why = unavailableReason(ag, readyIds, ledger, budgets)
                val isMain = checked && crew.size > 1 && crew.firstOrNull() == ag.id
                val canMakeMain = checked && crew.size > 1 && crew.firstOrNull() != ag.id && why == null
                val rawModel = modelsMap[ag.id]?.takeIf { it.isNotBlank() } ?: ag.model

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .alpha(if (why != null && !checked) 0.45f else 1f)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Checkbox,
                        ) {
                            onToggle(ag.id)
                        }
                        .padding(vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        BrandMark(
                            mark = ag.mark,
                            size = 16.dp,
                            monochromeTint = brandMonochromeTint(ag.mark, ink),
                        )

                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = ag.name,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = ink,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f, fill = false),
                                )
                                if (isMain) {
                                    Text(
                                        text = "Main",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.sp,
                                        color = ink,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(4.dp))
                                            .background(ink.copy(alpha = 0.08f))
                                            .border(1.dp, line2, RoundedCornerShape(4.dp))
                                            .padding(horizontal = 5.dp, vertical = 1.dp),
                                    )
                                } else if (canMakeMain) {
                                    Text(
                                        text = "Make main",
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.sp,
                                        color = dim,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(4.dp))
                                            .border(1.dp, line, RoundedCornerShape(4.dp))
                                            .clickable { onPromote(ag.id) }
                                            .padding(horizontal = 5.dp, vertical = 1.dp),
                                    )
                                }
                            }
                            Text(
                                text = why ?: ag.good,
                                fontSize = 11.5.sp,
                                color = if (why != null) faint else dim,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }

                        // Square-rounded desktop-style checkbox
                        Box(
                            modifier = Modifier
                                .size(17.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(if (checked) ink else Color.Transparent)
                                .border(
                                    width = 1.dp,
                                    color = if (checked) ink else line2,
                                    shape = RoundedCornerShape(4.dp),
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (checked) {
                                Icon(
                                    imageVector = Sym.Check,
                                    contentDescription = "Selected",
                                    tint = ground,
                                    modifier = Modifier.size(11.dp),
                                )
                            }
                        }
                    }

                    if (checked && why == null) {
                        val liveForRow = ModelCatalog.resolveAgentAvailableModels(ag, agentModelsMap, agyPool, codexPool)
                        val thinkState = ModelCatalog.getAgentThinkingState(
                            agentId = ag.id,
                            selectedModelId = modelsMap[ag.id],
                            fallbackAgentModel = ag.model,
                            liveModelIds = liveForRow,
                            customAgentModels = ag.models,
                            agyPlan = if (ag.id == "antigravity-oauth") agyPlan else null,
                        )
                        val displayModel = thinkState.family?.title
                            ?: if (rawModel.isNotBlank()) ModelCatalog.formatBaseModelName(rawModel, ag.id) else "Default model"
                        Row(
                            modifier = Modifier.padding(start = 26.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(well)
                                    .border(1.dp, line, RoundedCornerShape(6.dp))
                                    .clickable { onOpenModels(ag) }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(
                                    text = displayModel,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Icon(
                                    imageVector = Sym.ChevronRight,
                                    contentDescription = "Choose model for ${ag.short}",
                                    tint = dim,
                                    modifier = Modifier.size(12.dp),
                                )
                            }
                        }
                    }
                }
                if (idx < listed.lastIndex) {
                    HorizontalDivider(thickness = 1.dp, color = line)
                }
            }
        }

        HorizontalDivider(thickness = 1.dp, color = line, modifier = Modifier.padding(top = 4.dp))

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onSeeAllAgents)
                .padding(top = 12.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Manage accounts",
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = ink,
                )
                Text(
                    text = "Sign in to Kimi & ChatGPT / Codex in Cookies",
                    fontSize = 11.5.sp,
                    color = dim,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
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

@Composable
private fun ChoicesView(
    agent: AgentConfig,
    activeModel: String,
    availableModels: List<String>,
    families: List<ModelFamily>,
    accountNote: String?,
    ink: Color,
    dim: Color,
    faint: Color,
    ground: Color,
    well: Color,
    line: Color,
    line2: Color,
    onBack: () -> Unit,
    onPick: (String) -> Unit,
) {
    var find by remember(agent.id) { mutableStateOf("") }

    val effectiveActiveValue = remember(agent.id, activeModel, availableModels) {
        if (agent.id == "antigravity-oauth" && availableModels.isNotEmpty()) {
            if (activeModel.isNotBlank()) {
                ModelCatalog.pickAntigravityFallbackModel(activeModel, availableModels).orEmpty()
            } else ""
        } else {
            activeModel
        }
    }

    val currentEffort: EffortKey? = remember(effectiveActiveValue, agent.model, agent.id) {
        ModelCatalog.extractEffortKey(effectiveActiveValue.ifBlank { agent.model }, agent.id).second
    }
    val selectedBaseId = remember(effectiveActiveValue, agent.id) {
        if (effectiveActiveValue.isBlank()) ""
        else ModelCatalog.extractEffortKey(effectiveActiveValue, agent.id).first.lowercase()
    }

    val filteredFamilies = remember(families, find) {
        val q = find.trim().lowercase()
        if (q.isEmpty()) families
        else families.filter { f ->
            f.title.lowercase().contains(q) || f.baseId.lowercase().contains(q)
        }
    }
    val fallbackNote = if (agent.model.isNotBlank()) {
        "now ${ModelCatalog.formatBaseModelName(agent.model, agent.id)}"
    } else {
        "picked for you"
    }
    val customActive = effectiveActiveValue.isNotBlank() &&
        families.none { it.baseId.equals(selectedBaseId, ignoreCase = true) }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Back header matching Desktop ModelPicker.tsx modelhead
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .clickable(onClick = onBack)
                .padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = Sym.Back,
                contentDescription = "Back to crew",
                tint = dim,
                modifier = Modifier.size(16.dp),
            )
            BrandMark(
                mark = agent.mark,
                size = 14.dp,
                monochromeTint = brandMonochromeTint(agent.mark, ink),
            )
            Text(
                text = agent.short,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            Text(
                text = "model",
                fontSize = 13.sp,
                color = dim,
            )
        }

        if (families.size > 8) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(well)
                    .border(1.dp, line2, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            ) {
                if (find.isEmpty()) {
                    Text(
                        text = "Find among ${families.size} models",
                        fontSize = 12.5.sp,
                        color = faint,
                    )
                }
                BasicTextField(
                    value = find,
                    onValueChange = { find = it },
                    singleLine = true,
                    textStyle = TextStyle(fontSize = 12.5.sp, color = ink),
                    cursorBrush = SolidColor(ink),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 300.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            ModelChoiceRow(
                label = "Default",
                code = fallbackNote,
                selected = effectiveActiveValue.isBlank(),
                ink = ink,
                dim = dim,
                faint = faint,
                line = line,
                onClick = { onPick("") },
            )

            if (families.isEmpty() && availableModels.isEmpty()) {
                Text(
                    text = "Looking up models\u2026",
                    fontSize = 12.sp,
                    color = faint,
                    modifier = Modifier.padding(vertical = 10.dp),
                )
            }

            filteredFamilies.take(80).forEach { family ->
                val isSelected = selectedBaseId.isNotBlank() && selectedBaseId == family.baseId.lowercase()
                val effortMeta = if (family.options.size > 1) {
                    val activeOpt = family.options.firstOrNull { it.modelId == effectiveActiveValue }
                    if (isSelected && activeOpt != null) {
                        "${activeOpt.shortLabel} · ${family.options.size} thinking levels"
                    } else {
                        "${family.options.first().shortLabel}–${family.options.last().shortLabel}"
                    }
                } else null
                val sub = listOfNotNull(
                    family.baseId.takeIf { it != family.title },
                    effortMeta,
                ).joinToString(" · ").takeIf { it.isNotEmpty() }

                ModelChoiceRow(
                    label = family.title,
                    code = sub,
                    selected = isSelected,
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    line = line,
                    onClick = {
                        val fallbackEffort = if (agent.id == "codex-oauth") EffortKey.MEDIUM else EffortKey.HIGH
                        val pickedId = ModelCatalog.pickThinkingOption(family, currentEffort, fallbackEffort)
                        onPick(pickedId)
                    },
                )
            }

            if (customActive) {
                val customTitle = ModelCatalog.formatBaseModelName(effectiveActiveValue, agent.id)
                ModelChoiceRow(
                    label = customTitle.ifBlank { effectiveActiveValue },
                    code = effectiveActiveValue.takeIf { it != customTitle },
                    selected = true,
                    ink = ink,
                    dim = dim,
                    faint = faint,
                    line = line,
                    onClick = { onPick(effectiveActiveValue) },
                )
            }
        }

        if (!accountNote.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 4.dp, bottom = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                BrandMark(
                    mark = agent.mark,
                    size = 12.dp,
                    monochromeTint = brandMonochromeTint(agent.mark, dim),
                )
                Text(
                    text = accountNote,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    color = dim,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun ModelChoiceRow(
    label: String,
    code: String?,
    selected: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
    line: Color,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = label,
                fontSize = 13.5.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!code.isNullOrBlank()) {
                Text(
                    text = code,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = faint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (selected) {
            Icon(
                imageVector = Sym.Check,
                contentDescription = "Active",
                tint = ink,
                modifier = Modifier.size(16.dp),
            )
        }
    }
    HorizontalDivider(thickness = 1.dp, color = line)
}
