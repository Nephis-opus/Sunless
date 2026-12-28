package app.sunless.mobile.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedListItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.Category
import app.sunless.mobile.engine.RouterAndPrices
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.tonal
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PoolScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current

    val ledger by vm.ledger.collectAsStateWithLifecycle()
    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()
    val agents = remember(settings, vaultVer) { vm.allAgents() }
    val agentById = remember(agents) { agents.associateBy { it.id } }

    var activeCategory by remember { mutableStateOf(Category.CODE) }

    val spentTotal = remember(ledger) { ledger.today.values.sumOf { it.cost } }
    val savedTotal = remember(ledger) { ledger.today.values.sumOf { it.saved.coerceAtLeast(0.0) } }
    val keptTokens = remember(ledger) { ledger.today.values.sumOf { it.kept } }
    val cachedTok = remember(ledger) { ledger.today.values.sumOf { it.cached } }
    val inputTok = remember(ledger) { ledger.today.values.sumOf { it.input + it.cached } }
    val hitPct = if (inputTok > 0) ((cachedTok * 100.0) / inputTok).toInt() else 0

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 120.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(key = "pool_hdr") {
            Column(modifier = Modifier.padding(horizontal = 4.dp)) {
                Text("Pool & Elo", style = MaterialTheme.typography.headlineMediumEmphasized)
                Text(
                    "Prefix-cache savings, token throughput, and category Elo routing.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        item(key = "hero_counters") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PoolStatCard(
                    label = "Spent Today",
                    value = "${'$'}${String.format(Locale.US, "%.4f", spentTotal)}",
                    sub = "${formatTok(inputTok)} prompt tok",
                    accent = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.weight(1f),
                )
                PoolStatCard(
                    label = "Cache Saved",
                    value = "${'$'}${String.format(Locale.US, "%.4f", savedTotal)}",
                    sub = "$hitPct% prefix hit",
                    accent = MaterialTheme.colorScheme.tertiary,
                    modifier = Modifier.weight(1f),
                )
                PoolStatCard(
                    label = "Memory Kept",
                    value = formatTok(keptTokens),
                    sub = "Step-12 brief",
                    accent = MaterialTheme.colorScheme.secondary,
                    modifier = Modifier.weight(1f),
                )
            }
        }

        item(key = "chart_7d") {
            val days = remember(ledger) { ledger.days.takeLast(7) }
            val primary = MaterialTheme.colorScheme.primary
            val tertiary = MaterialTheme.colorScheme.tertiary
            val track = MaterialTheme.colorScheme.surfaceContainerHighest

            Surface(
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                shape = RoundedCornerShape(24.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("7-Day Token Volume", style = MaterialTheme.typography.titleMediumEmphasized)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            LegendDot("Fresh", primary)
                            LegendDot("Cached", tertiary)
                        }
                    }

                    if (days.isEmpty()) {
                        Text(
                            "Send a prompt in any room (or Demo Crew) to watch token cache telemetry build up here.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        val maxTok = remember(days) {
                            days.maxOf { (it.input + it.cached).coerceAtLeast(1L) }.toFloat()
                        }
                        Canvas(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(130.dp),
                        ) {
                            val barCount = days.size
                            val slotW = size.width / barCount
                            val barW = (slotW * 0.56f).coerceAtMost(36.dp.toPx())
                            days.forEachIndexed { idx, d ->
                                val x = slotW * idx + (slotW - barW) * 0.5f
                                drawRoundRect(
                                    color = track,
                                    topLeft = Offset(x, 0f),
                                    size = Size(barW, size.height),
                                    cornerRadius = CornerRadius(12f, 12f),
                                )
                                val freshH = (d.input / maxTok) * size.height
                                val cachedH = (d.cached / maxTok) * size.height
                                if (cachedH > 2f) {
                                    drawRoundRect(
                                        color = tertiary,
                                        topLeft = Offset(x, size.height - cachedH - freshH),
                                        size = Size(barW, cachedH + freshH),
                                        cornerRadius = CornerRadius(12f, 12f),
                                    )
                                }
                                if (freshH > 2f) {
                                    drawRoundRect(
                                        color = primary,
                                        topLeft = Offset(x, size.height - freshH),
                                        size = Size(barW, freshH),
                                        cornerRadius = CornerRadius(12f, 12f),
                                    )
                                }
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceAround,
                        ) {
                            days.forEach { d ->
                                Text(d.day.takeLast(5), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }

        if (ledger.today.isNotEmpty()) {
            item(key = "today_hdr") {
                Text(
                    "Today by Agent",
                    style = MaterialTheme.typography.labelLargeEmphasized,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 4.dp),
                )
            }
            item(key = "today_agents") {
                val rows = ledger.today.entries.sortedByDescending { it.value.input + it.value.cached + it.value.output }
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    rows.forEachIndexed { idx, (id, u) ->
                        val ag = agentById[id]
                        SegmentedListItem(
                            onClick = {},
                            shapes = ListItemDefaults.segmentedShapes(index = idx, count = rows.size),
                            colors = ListItemDefaults.segmentedColors(),
                            leadingContent = { BrandMark(ag?.mark ?: "server", size = 24.dp) },
                            supportingContent = {
                                Text("in ${formatTok(u.input)} · cached ${formatTok(u.cached)} · out ${formatTok(u.output)}")
                            },
                            trailingContent = {
                                Column(horizontalAlignment = Alignment.End) {
                                    Text("${'$'}${String.format(Locale.US, "%.4f", u.cost)}", style = MaterialTheme.typography.labelLargeEmphasized)
                                    if (u.saved > 0.00001) {
                                        Text(
                                            "saved ${'$'}${String.format(Locale.US, "%.4f", u.saved)}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.tertiary,
                                        )
                                    }
                                }
                            },
                        ) {
                            Text(ag?.short ?: id, style = MaterialTheme.typography.titleSmall)
                        }
                    }
                }
            }
        }

        item(key = "elo_hdr") {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("Smart Elo Router", style = MaterialTheme.typography.titleMediumEmphasized)
                    Text(
                        "Pick Arena winners in Room to evolve model routing",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                FilterChip(
                    selected = settings.routeMode == "best",
                    onClick = {
                        haptics.play(H.SELECTION)
                        val next = if (settings.routeMode == "best") "order" else "best"
                        vm.updateSettings { it.copy(routeMode = next) }
                    },
                    label = { Text(if (settings.routeMode == "best") "Best Elo" else "Crew Order") },
                )
            }
        }

        item(key = "elo_cats") {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Category.entries.forEach { cat ->
                    FilterChip(
                        selected = activeCategory == cat,
                        onClick = {
                            haptics.play(H.SELECTION)
                            activeCategory = cat
                        },
                        label = { Text(cat.label) },
                    )
                }
            }
        }

        item(key = "elo_board") {
            val ranked = remember(agents, ledger, activeCategory) {
                agents.map { ag ->
                    ag to RouterAndPrices.rating(ledger.ratings, activeCategory, ag.id)
                }.sortedByDescending { it.second.r }
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                ranked.forEachIndexed { idx, (ag, rat) ->
                    SegmentedListItem(
                        onClick = {},
                        shapes = ListItemDefaults.segmentedShapes(index = idx, count = ranked.size),
                        colors = ListItemDefaults.segmentedColors(),
                        leadingContent = { BrandMark(ag.mark, size = 22.dp) },
                        supportingContent = { Text(if (rat.n > 0) "${rat.n} Arena votes" else "Prior baseline") },
                        trailingContent = {
                            Surface(
                                color = if (idx == 0) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHighest,
                                shape = CircleShape,
                            ) {
                                Text(
                                    "${rat.r}",
                                    style = MaterialTheme.typography.labelLargeEmphasized,
                                    color = if (idx == 0) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                )
                            }
                        },
                    ) {
                        Text("${idx + 1}. ${ag.name}", style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun PoolStatCard(
    label: String,
    value: String,
    sub: String,
    accent: Color,
    modifier: Modifier = Modifier,
) {
    val t = tonal(accent)
    Surface(
        color = t.container,
        shape = RoundedCornerShape(22.dp),
        modifier = modifier,
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value, style = MaterialTheme.typography.titleMediumEmphasized, color = MaterialTheme.colorScheme.onSurface)
            Text(sub, style = MaterialTheme.typography.labelSmall, color = accent)
        }
    }
}

@Composable
private fun LegendDot(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Surface(color = color, shape = CircleShape, modifier = Modifier.size(9.dp)) {}
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun formatTok(n: Long): String = when {
    n >= 1_000_000L -> String.format(Locale.US, "%.1fM", n / 1_000_000.0)
    n >= 1_000L -> String.format(Locale.US, "%.1fk", n / 1_000.0)
    else -> "$n"
}
