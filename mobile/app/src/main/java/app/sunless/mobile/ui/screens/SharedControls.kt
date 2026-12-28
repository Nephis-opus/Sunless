package app.sunless.mobile.ui.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.sunless.mobile.data.AgentConfig
import app.sunless.mobile.data.Connector
import app.sunless.mobile.data.ConnectorKind
import app.sunless.mobile.data.Store
import app.sunless.mobile.engine.RouterAndPrices
import app.sunless.mobile.ui.components.BrandData
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LoaderSpin
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.OrionSheet
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.roundToInt

@Composable
internal fun MonoPillButton(
    text: String,
    filled: Boolean = false,
    danger: Boolean = false,
    enabled: Boolean = true,
    loading: Boolean = false,
    compact: Boolean = false,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val line2 = MaterialTheme.colorScheme.outline
    val bad = MaterialTheme.colorScheme.error

    val active = enabled && !loading
    val bg = when {
        danger -> bad.copy(alpha = 0.12f)
        !filled -> Color.Transparent
        active -> ink
        else -> ink.copy(alpha = 0.25f)
    }
    val fg = when {
        danger -> bad
        filled -> ground.copy(alpha = if (active) 1f else 0.65f)
        active -> ink
        else -> ink.copy(alpha = 0.36f)
    }
    val borderColor = when {
        danger -> bad.copy(alpha = 0.45f)
        !filled -> if (active) line2 else line2.copy(alpha = 0.45f)
        else -> Color.Transparent
    }
    val haptics = LocalHaptics.current

    Row(
        modifier = modifier
            .heightIn(min = if (compact) 30.dp else 34.dp)
            .clip(RoundedCornerShape(7.dp))
            .background(bg)
            .then(
                if (borderColor != Color.Transparent) {
                    Modifier.border(1.dp, borderColor, RoundedCornerShape(7.dp))
                } else {
                    Modifier
                },
            )
            .springClick(enabled = active, haptic = if (danger) H.WARNING else H.LIGHT, shape = RoundedCornerShape(7.dp)) {
                if (danger) haptics.play(H.WARNING)
                onClick()
            }
            .padding(horizontal = if (compact) 10.dp else 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (loading) {
            LoaderSpin(size = 11.dp, color = fg)
        }
        Text(
            text = text,
            fontSize = if (compact) 12.sp else 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = fg,
            maxLines = 1,
        )
    }
}

@Composable
internal fun MonoSwitch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val haptics = LocalHaptics.current
    val calm = LocalCalm.current
    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val faint = ink.copy(alpha = 0.36f)
    val line2 = MaterialTheme.colorScheme.outline

    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()

    val trackBg by animateColorAsState(
        targetValue = if (checked) ink else Color.Transparent,
        label = "agentSwTrack",
    )
    val borderCol = if (checked) ink else line2
    val thumbX by animateDpAsState(
        targetValue = if (checked) 16.dp else 0.dp,
        animationSpec = if (calm) tween(0) else spring(dampingRatio = 0.68f, stiffness = 700f),
        label = "agentSwThumbX",
    )
    val thumbW by animateDpAsState(
        targetValue = if (pressed && !calm) 16.dp else 14.dp,
        animationSpec = spring(dampingRatio = 0.7f, stiffness = 800f),
        label = "agentSwThumbW",
    )
    val adjustX = if (checked && thumbW > 14.dp) -(thumbW - 14.dp) else 0.dp

    Box(
        modifier = Modifier
            .width(38.dp)
            .height(22.dp)
            .clip(CircleShape)
            .background(trackBg)
            .border(1.dp, borderCol, CircleShape)
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Switch,
            ) {
                val next = !checked
                haptics.play(if (next) H.TOGGLE_ON else H.TOGGLE_OFF)
                onCheckedChange(next)
            }
            .padding(3.dp),
    ) {
        Box(
            modifier = Modifier
                .offset(x = thumbX + adjustX)
                .width(thumbW)
                .height(14.dp)
                .clip(CircleShape)
                .background(if (checked) ground else faint),
        )
    }
}

@Composable
internal fun BudgetMeter(
    spent: Double,
    budget: Double,
    modifier: Modifier = Modifier,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val warn = MaterialTheme.colorScheme.secondary
    val unlit = ink.copy(alpha = 0.13f)
    val total = 14
    val frac = if (budget > 0.0) (spent / budget).coerceIn(0.0, 1.0) else 0.0
    val lit = when {
        frac <= 0.0 -> 0
        else -> (frac * total).roundToInt().coerceIn(1, total)
    }
    val litColor = if (spent > budget * 0.75) warn else ink

    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (i in 0 until total) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(10.dp)
                    .clip(RoundedCornerShape(1.dp))
                    .background(if (i < lit) litColor else unlit),
            )
        }
    }
}

@Composable
internal fun MonoFieldBox(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    monospace: Boolean = true,
    secret: Boolean = false,
    keyboardType: KeyboardType = KeyboardType.Text,
    leadingText: String? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.36f)
    val well = MaterialTheme.colorScheme.surfaceContainer
    val line2 = MaterialTheme.colorScheme.outline

    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val borderColor = if (focused) ink else line2

    Row(
        modifier = modifier
            .heightIn(min = 38.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(well)
            .border(1.dp, borderColor, RoundedCornerShape(8.dp))
            .padding(horizontal = 11.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (leadingText != null) {
            Text(
                text = leadingText,
                fontFamily = if (monospace) FontFamily.Monospace else FontFamily.SansSerif,
                fontSize = 12.5.sp,
                color = dim,
            )
        }
        Box(
            modifier = Modifier.weight(1f),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    fontFamily = if (monospace) FontFamily.Monospace else FontFamily.SansSerif,
                    fontSize = 12.sp,
                    color = faint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                interactionSource = interaction,
                keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
                visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
                textStyle = TextStyle(
                    fontFamily = if (monospace) FontFamily.Monospace else FontFamily.SansSerif,
                    fontSize = 12.5.sp,
                    color = ink,
                ),
                cursorBrush = SolidColor(ink),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (trailing != null) {
            trailing()
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LogoPickerSheet(
    currentMark: String,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val haptics = LocalHaptics.current
    val ink = MaterialTheme.colorScheme.onBackground
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val well = MaterialTheme.colorScheme.surfaceContainer
    val line = MaterialTheme.colorScheme.outlineVariant
    val line2 = MaterialTheme.colorScheme.outline

    OrionSheet(onDismiss = onDismiss) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Connector icon",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                )
                Text(
                    text = "${BrandData.connectorLogos.size} marks",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = dim,
                )
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (currentMark.isBlank()) ink.copy(alpha = 0.08f) else well)
                    .border(
                        width = 1.dp,
                        color = if (currentMark.isBlank()) ink else line,
                        shape = RoundedCornerShape(8.dp),
                    )
                    .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(8.dp)) {
                        haptics.play(H.CONFIRM)
                        onSelect("")
                        onDismiss()
                    }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = "Auto (detect from address)",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                    Text(
                        text = "Matches OpenRouter, Groq, DeepSeek, Mistral, etc.",
                        fontSize = 11.5.sp,
                        color = dim,
                    )
                }
                if (currentMark.isBlank()) {
                    Icon(
                        imageVector = Sym.Check,
                        contentDescription = "Selected",
                        tint = ink,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp)
                    .verticalScroll(rememberScrollState()),
            ) {
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    BrandData.connectorLogos.forEach { spec ->
                        val picked = currentMark.equals(spec.id, ignoreCase = true)
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (picked) ink.copy(alpha = 0.09f) else well)
                                .border(
                                    width = 1.dp,
                                    color = if (picked) ink else line,
                                    shape = RoundedCornerShape(8.dp),
                                )
                                .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(8.dp)) {
                                    haptics.play(H.CONFIRM)
                                    onSelect(spec.id)
                                    onDismiss()
                                }
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp),
                        ) {
                            BrandMark(
                                mark = spec.id,
                                size = 16.dp,
                                monochromeTint = brandMonochromeTint(spec.id, ink),
                            )
                            Text(
                                text = spec.label,
                                fontSize = 12.sp,
                                fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (picked) ink else dim,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}
