package app.sunless.mobile.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings as AndroidSettings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.engine.LocalGatewayServer
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

internal data class GlobeNode(
    val lat: Float,
    val lon: Float,
    val land: Boolean,
    val letter: Char?,
)

internal object AccessGlobeData {
    private const val GLOBE_LAND_B64 =
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPcBAOD/HwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACA//+P//f/LwgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD4/v/4/////wcAAAAEAPABAAAAfAAAAAAAAAAAAAAAAAAAAADg9w/4/////wEAAP4AAAAAAAAA+AAAAAAAAAAAAAAAAAAAAIAG+Of//////wAAAHwGAAAAAAAAAAMAAAAAAAAAAAAAAACABwAc/4P//////wAAADAAAAAAQAAAAD4AAAAAAAAAAAAAAAAAfMbDcQAA/v///wAAAAAAAADABwAA//8HAMAPAAAAAAAAAABgAAAAAAAA/P///wAAAAAAAABwAADg//8AAAAAAAAAAAAAAADwG457dwcA8P//HwAAAAAAAAAYAAD///9/eAAAAAAAAAAAAAD4/g0H/w8A8P//PwAAAAAAAAAOgOv/////fwD/AAAAAAA/AAAA/B84/v8A8P//LwAAAAD4AAAA4PP//////////wAAAOD///H/+D/3cPgDoP//DwAAAID/BwAAx/v/////////P4AA/P///////////////////////w8AAOcBAAgAAAAAAAAAAAAAgP///////////////////////wcAACYAAAQAAAAAAAAAAAAAgf///////////////////////wMM8AAAAAAAAAAAAAAAAAAAIID/////////e+wPwH8AgA8AAP/5z/////////////////8/ANH///////9/AIALgD8AAAAAwH/+//////////////////9/APj///////8fADwAAD8AAAAA8D/+//////////////////sPAPC/+f////8fAPwAADgAAAAA8D/+////////////////D/wBAMCfAP////8PAPwYAAAAAAAA8H/4//////////////9/DgcAAAAcAOD///8/APw/AAAAAAAQAB7w//////////////8BgAMAAAACAMD/////Afh/AAAAAAA4gBz+/////////////38A4AMAAMAAAMD/////B/z/AAAAAABwwAb+/////////////x8A8AEAAAAAAAD/////P///AwAAAADmgOH//////////////z8A4AAAAAAAAAD+////P/7/BwAAAAD28P////////////////8D4AAAAAAAAAD8////f/7/BwAAAADz+f////////////////8HIAAAAAAAAAD6////////BAAAAABw/v////////////////8EAAAAAAAAAADo//////8jHgAAAACA//////////////////8MAAAAAAAAAADQ//////8OPgAAAADw//////////////////8AAAAAAAAAAADg//////+PIAAAAADA////v////////////38EAAAAAAAAAADg////////AAAAAACA//v/zD/8/////////z8AAAAAAAAAAADg//////8bAAAAAACA//N/gD///////////x8GAAAAAAAAAADw//////8AAAAAAAD+B8c/AD/+/////////wcPAAAAAAAAAADg//////8AAAAAAAD+gx4/DH74/////////wABAAAAAAAAAADg/////x8AAAAAAAD+gbCn///8////////fQABAAAAAAAAAADg/////w8AAAAAAAD/gCDn///4//////9/MgADAAAAAAAAAADA/////w8AAAAAAAD+AADm/3/4//////8/cIABAAAAAAAAAADA/////wcAAAAAAAA44AHC///5////////4+ABAAAAAAAAAACA/////wcAAAAAAACI/wEA4P//////////4OgAAAAAAAAAAAAA/////wMAAAAAAAD4/wAA4P//////////ADYAAAAAAAAAAAAA/P///wEAAAAAAAD+/wEA8P//////////AQcAAAAAAAAAAAAA+P//fwAAAAAAAAD//w8P8P//////////AQEAAAAAAAAAAAAAyP//fwAAAAAAAAD//3//////////////AQAAAAAAAAAAAAAA0P+PYQAAAAAAAAD//////z//////////AwAAAAAAAAAAAAAAoP8HwAAAAAAAAMD/////83/+////////AQAAAAAAAAAAAAAAIP8DwAAAAAAAAOD/////5//I////////AAAAAAAAAAAAAAAAQP4DgAAAAAAAAPD/////z/+A////////AAAAAAAAAAAAAAAAAPwDAAIAAAAAAPD/////z/8ZwP////9/AQAAAAAAAAAAAAAAAPgDQAAAAAAAAPj/////j/9/gP////8fAQAAAAAAAAAAAAAAAPADEAMAAAAAAPz/////v///AP9//P8DAAAAAAAAAAAAAAAAAPADAwwAAAAAAPj/////P/9/APw//B8AAAAAAAAAAAAIAAAAAPCHA8AAAAAAAPj/////P/4/APwP+J8BAAAAAAAAAAAAAAAAAMD/A0YEAAAAAPj/////f/4fAPwH+B8AAwAAAAAAAAAAAAAAAAD/AQAAAAAAAPj/////f/wHAPgD8D8AAwAAAAAAAAAAAAAAAADgHwAAAAAAAPj///////wDAPgAwH8AAQAAAAAAAAAAAAAAAADAHwAAAAAAAPz//////30AAPAAwH8AAAAAAAAAAAAAAAAAAAAAHAAAAAAAAPj//////wsAAPAAgH4AAQAAAAAAAAAAAAAAAAAAGEAAAAAAAPj//////wMBAPAAgHwAAAAAAAAAAAAAAAAAAAAAGPAhAAAAAPD///////cBAOAAgDiABAAAAAAAAAAAAAAAAAAAIPl/AAAAAOD///////8AAGABABBAFAAAAAAAAAAAAAAAAAAAgP7/AQAAAMD///////8AAAABgAAAHAAAAAAAAAAAAAAAAAAAAPz/AQAAAID///////8AAAABAAEgCAAAAAAAAAAAAAAAAAAAAPz/HwAAAAD/8P///38AAAAAAANgAAAAAAAAAAAAAAAAAAAAAPz/fwAAAAAAoP///z8AAAAAYAd4AAAAAAAAAAAAAAAAAAAAAPz/fwAAAAAAAP///x8AAAAAwAY8AAAAAAAAAAAAAAAAAAAAAP7//wAAAAAAAP///w8AAAAAgAc+AAAAAAAAAAAAAAAAAAAAAP///wAAAAAAAP///wcAAAAAgIM/TwAAAAAAAAAAAAAAAAAAAP///wEAAAAAgP///wMAAAAAAIc/QAQAAAAAAAAAAAAAAAAAgP///w8AAAAAgP///wEAAAAAAA6fAUQAAAAAAAAAAAAAAAAAAP////8AAAAAAP///wAAAAAAAB6ewuwDAgAAAAAAAAAAAAAAgP////8DAAAAAP7//wAAAAAAABwAAvAPAgAAAAAAAAAAAAAAgP////8PAAAAAPz/fwAAAAAAABAAAMCfAQAAAAAAAAAAAAAAAP////8PAAAAAPz//wAAAAAAAOADAIA/MAAAAAAAAAAAAAAAAP7///8PAAAAAPz/fwAAAAAAAAAPAMBngAAAAAAAAAAAAAAAAP7///8PAAAAAPz//wAAAAAAAAAACABAAAAAAAAAAAAAAAAAAPz///8HAAAAAPj//wAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAPz///8DAAAAAPj//wAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAPj///8BAAAAAPz//4AAAAAAAAAAAB8GAAAAAAAAAAAAAAAAAPj///8BAAAAAPz//8EAAAAAAAAAIB8OAAAAAAAAAAAAAAAAAPD///8BAAAAAP7//+AAAAAAAAAA+B8OACAAAAAAAAAAAAAAAMD///8BAAAAAP7/f/gAAAAAAAAA/H8eAAAAAAAAAAAAAAAAAID///8AAAAAAP7/H/gAAAAAAAAA/P8fAABAAAAAAAAAAAAAAAD///8AAAAAAPz/D3AAAAAAAAAA/v8/AAAAAAAAAAAAAAAAAAD///8AAAAAAPj/D3gAAAAAAADA//9/AAgAAAAAAAAAAAAAAAD//38AAAAAAPj/DzgAAAAAAADw////AAAAAAAAAAAAAAAAAAD//x8AAAAAAPD/DzgAAAAAAAD4////AQAAAAAAAAAAAAAAAAD//wMAAAAAAPD/DzgAAAAAAAD4////AwAAAAAAAAAAAAAAAID//wEAAAAAAPD/AwAAAAAAAAD4////AwAAAAAAAAAAAAAAAID//wEAAAAAAPD/AwAAAAAAAAD4////BwAAAAAAAAAAAAAAAID//wEAAAAAAOD/AwAAAAAAAAD4////BwAAAAAAAAAAAAAAAID//wAAAAAAAOD/AQAAAAAAAADw////BwAAAAAAAAAAAAAAAID//wAAAAAAAMD/AAAAAAAAAADw////AwAAAAAAAAAAAAAAAID/fwAAAAAAAIB/AAAAAAAAAADgf/z/AwAAAAAAAAAAAAAAAID/PwAAAAAAAIA/AAAAAAAAAADgB/D/AQAAAAAAAAAAAAAAAMD/HQAAAAAAAIABAAAAAAAAAADwAND/AQAAAAAAAAAAAAAAAMD/AwAAAAAAAAAAAAAAAAAAAAAAAID/AAAIAAAAAAAAAAAAAMD/BwAAAAAAAAAAAAAAAAAAAAAAAAD/AAAQAAAAAAAAAAAAAOD/AwAAAAAAAAAAAAAAAAAAAAAAAAA+AABwAAAAAAAAAAAAAOA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AAAAAAAAAAAAAOA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAOAPAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAGAAAAAAAAAAAAAMAPAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAADAAAAAAAAAAAAAPAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMABAAAAAAAAAAAAAPADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOABAAAAAAAAAAAAAPAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPADAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAPABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPCBAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAcAAAAAAAAAAAAAAA+AABAAJ8//j8PAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAPD/fwD///////8/AAAAAAAAAAAAAAAAAIA+AAAAAAAAAAAAPP///8D/////////HwAAAAAAAAAAAAAAAIA9AAAAAAAA8Pz/////P/j//////////wMAAAAAAAAAAMAAAPB9AAAAAID/////////P/7///////////8BAAAAAAAAAOABAwB/AAAAAPD///////////////////////8AAAAAAFACPoD///9/AAAAAPD//////////////////////x8AAAAA+P////////8HAAAAAP///////////////////////wcAAAAA/v///////wMAAAAA/v///////////////////////wcAAAD8/////////w8AAA7w/////////////////////////w8AAMAB/////////wMAgB84/////////////////////////wEAAAAA/P///////3/w4AcA/////////////////////////wAAAADg//////////8/gM///////////////////////////wMAAADg/////////////f///////////////////////////z8A7wMA/v////////////////////////////////////////8/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

    private const val MAP_W = 288
    private const val MAP_H = 144
    private const val PHRASE = "everypointonthisballisapathbacktoanotherone"

    private fun decodeBase64Pure(b64: String): ByteArray {
        val table = IntArray(128) { -1 }
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        alphabet.forEachIndexed { idx, ch -> table[ch.code] = idx }
        val clean = b64.filter { it == '=' || (it.code < 128 && table[it.code] >= 0) }
        val out = ByteArray((clean.length * 3) / 4)
        var outIdx = 0
        var i = 0
        while (i + 3 < clean.length) {
            val c0 = table[clean[i].code]
            val c1 = table[clean[i + 1].code]
            val c2 = if (clean[i + 2] == '=') 0 else table[clean[i + 2].code]
            val c3 = if (clean[i + 3] == '=') 0 else table[clean[i + 3].code]
            val triple = (c0 shl 18) or (c1 shl 12) or (c2 shl 6) or c3
            out[outIdx++] = ((triple shr 16) and 0xFF).toByte()
            if (clean[i + 2] != '=') out[outIdx++] = ((triple shr 8) and 0xFF).toByte()
            if (clean[i + 3] != '=') out[outIdx++] = (triple and 0xFF).toByte()
            i += 4
        }
        return out.copyOf(outIdx)
    }

    val nodes: List<GlobeNode> by lazy {
        val land = decodeBase64Pure(GLOBE_LAND_B64)
        fun isLand(lonDeg: Double, latDeg: Double): Boolean {
            val gx = ((lonDeg + 180.0) / 360.0 * MAP_W).toInt()
            val gy = ((90.0 - latDeg) / 180.0 * MAP_H).toInt()
            if (gx !in 0 until MAP_W || gy !in 0 until MAP_H) return false
            val bitIndex = gy * MAP_W + gx
            val byteIdx = bitIndex shr 3
            if (byteIdx !in land.indices) return false
            return ((land[byteIdx].toInt() ushr (bitIndex and 7)) and 1) == 1
        }

        val out = ArrayList<GlobeNode>(2200)
        var k = 0
        var run = 0
        var sea3 = 0
        var lat = -86.0
        while (lat <= 86.0) {
            val rl = cos(lat * PI / 180.0)
            val n = (98.0 * rl).roundToInt().coerceAtLeast(1)
            for (i in 0 until n) {
                val lon = -180.0 + (360.0 * i) / n
                val l = isLand(lon, lat)
                if (!l && sea3++ % 2 != 0) continue
                val letter = if (l && run++ % 2 == 0) PHRASE[k++ % PHRASE.length] else null
                out.add(
                    GlobeNode(
                        lat = (lat * PI / 180.0).toFloat(),
                        lon = (lon * PI / 180.0).toFloat(),
                        land = l,
                        letter = letter,
                    ),
                )
            }
            lat += 3.05
        }
        out
    }
}

private val AMBER_ONLINE = Color(0xFFDB7D25)
private val BLUE_NEEDS_LOGIN = Color(0xFF3B82F6)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AccessScreen() {
    val vm = LocalVm.current
    val settings = LocalS.current
    val haptics = LocalHaptics.current
    val calm = LocalCalm.current
    val ctx = LocalContext.current
    val gw by vm.gatewayState.collectAsStateWithLifecycle()
    val funnel by vm.funnelState.collectAsStateWithLifecycle()

    var provider by rememberSaveable { mutableStateOf("tailscale") }
    var tokenDraft by rememberSaveable(settings.gatewayToken) { mutableStateOf(settings.gatewayToken) }
    var copied by remember { mutableStateOf(false) }

    val notifPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
        onResult = {},
    )

    val pm = remember(ctx) { ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager }
    var ignoringBatteryOpt by remember {
        mutableStateOf(pm?.isIgnoringBatteryOptimizations(ctx.packageName) ?: true)
    }

    fun ensureBackgroundNotificationPerm() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) {
                runCatching { notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
        }
    }

    @SuppressLint("BatteryLife")
    fun requestUnrestrictedBattery() {
        runCatching {
            val intent = Intent(
                AndroidSettings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:${ctx.packageName}"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
        }.onFailure {
            runCatching {
                val fallback = Intent(AndroidSettings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(fallback)
            }
        }
    }

    LaunchedEffect(Unit) {
        vm.refreshGatewayAddresses()
        ignoringBatteryOpt = pm?.isIgnoringBatteryOptimizations(ctx.packageName) ?: true
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2000L)
            copied = false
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
    val neyra = settings.look == "neyra"
    val btnShape = RoundedCornerShape(if (neyra) 2.dp else 8.dp)

    val portNum = settings.gatewayPort.coerceIn(1024, 65535)
    val isTailscale = provider == "tailscale"

    val funnelOnline = funnel.state == "online" && funnel.endpointUrl.isNotEmpty()
    val funnelNeedsLogin = funnel.state == "needs_login" && funnel.authUrl.isNotEmpty()
    val funnelBusy = funnel.state == "starting" || funnelNeedsLogin
    val lanOnline = gw.running && gw.bindHost == "0.0.0.0"

    val activePort = when {
        isTailscale && (funnelOnline || funnelBusy) -> funnel.port
        !isTailscale && lanOnline -> gw.port
        gw.running -> gw.port
        else -> portNum
    }

    val endpointUrl = if (isTailscale) {
        if (funnelOnline) funnel.endpointUrl else ""
    } else if (lanOnline) {
        LocalGatewayServer.endpointUrlFor("lan", gw, activePort)
    } else {
        ""
    }

    val online = if (isTailscale) funnelOnline else lanOnline
    val activeStartedAt = if (isTailscale) funnel.startedAtMs else if (lanOnline) gw.startedAtMs else null

    fun copyText(label: String, text: String) {
        if (text.isBlank()) return
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText(label, text))
        copied = true
        haptics.play(H.LIGHT)
        vm.toast("$label copied")
    }

    fun openExternalUrl(url: String) {
        if (url.isBlank()) return
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
        }.onFailure {
            vm.toast("Could not open browser")
        }
    }

    val idleHint = if (isTailscale) {
        "Tap Start tunnel to expose https://<node>.<tailnet>.ts.net"
    } else {
        "Tap Start gateway to expose port $portNum over Wi-Fi LAN"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        // 1. Action Buttons Row (no duplicate Access title or subtitle)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
                if (isTailscale) {
                    when {
                        funnelOnline -> {
                            Row(
                                modifier = Modifier
                                    .clip(btnShape)
                                    .background(well)
                                    .border(1.dp, line2, btnShape)
                                    .springClick(haptic = H.CONFIRM, shape = btnShape) {
                                        vm.stopTailscaleFunnel()
                                    }
                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(imageVector = Sym.Stop, contentDescription = null, tint = ink, modifier = Modifier.size(13.dp))
                                Text(text = "Stop tunnel", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ink)
                            }
                        }
                        funnelNeedsLogin -> {
                            Row(
                                modifier = Modifier
                                    .clip(btnShape)
                                    .background(ink)
                                    .springClick(haptic = H.CONFIRM, shape = btnShape) {
                                        openExternalUrl(funnel.authUrl)
                                    }
                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(text = "Open browser ↗", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ground)
                            }
                            Row(
                                modifier = Modifier
                                    .clip(btnShape)
                                    .background(well)
                                    .border(1.dp, line2, btnShape)
                                    .springClick(haptic = H.LIGHT, shape = btnShape) {
                                        vm.stopTailscaleFunnel()
                                    }
                                    .padding(horizontal = 11.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                Icon(imageVector = Sym.Stop, contentDescription = null, tint = ink, modifier = Modifier.size(13.dp))
                                Text(text = "Cancel", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ink)
                            }
                        }
                        else -> {
                            val isStarting = funnel.state == "starting"
                            Row(
                                modifier = Modifier
                                    .clip(btnShape)
                                    .background(if (isStarting) well else ink)
                                    .border(1.dp, if (isStarting) line2 else ink, btnShape)
                                    .springClick(haptic = H.CONFIRM, shape = btnShape) {
                                        if (isStarting) {
                                            vm.stopTailscaleFunnel()
                                        } else {
                                            ensureBackgroundNotificationPerm()
                                            vm.setGatewayToken(tokenDraft)
                                            vm.startTailscaleFunnel(portNum)
                                        }
                                    }
                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = if (isStarting) Sym.Stop else Sym.Radio,
                                    contentDescription = null,
                                    tint = if (isStarting) ink else ground,
                                    modifier = Modifier.size(13.dp),
                                )
                                Text(
                                    text = if (isStarting) "Cancel" else "Start tunnel",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = if (isStarting) ink else ground,
                                )
                            }
                        }
                    }
                } else {
                    Row(
                        modifier = Modifier
                            .clip(btnShape)
                            .background(if (lanOnline) well else ink)
                            .border(1.dp, if (lanOnline) line2 else ink, btnShape)
                            .springClick(haptic = H.CONFIRM, shape = btnShape) {
                                if (lanOnline) {
                                    vm.stopGateway()
                                } else {
                                    ensureBackgroundNotificationPerm()
                                    vm.setGatewayToken(tokenDraft)
                                    vm.startGateway(portNum)
                                }
                            }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = if (lanOnline) Sym.Stop else Sym.Radio,
                            contentDescription = null,
                            tint = if (lanOnline) ink else ground,
                            modifier = Modifier.size(13.dp),
                        )
                        Text(
                            text = if (lanOnline) "Stop gateway" else "Start gateway",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (lanOnline) ink else ground,
                        )
                    }
                }

                Row(
                    modifier = Modifier
                        .clip(btnShape)
                        .background(well)
                        .border(1.dp, line, btnShape)
                        .springClick(haptic = H.LIGHT, shape = btnShape) {
                            vm.refreshGatewayAddresses()
                            ignoringBatteryOpt = pm?.isIgnoringBatteryOptimizations(ctx.packageName) ?: true
                            vm.toast("Access status refreshed")
                        }
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(imageVector = Sym.Refresh, contentDescription = null, tint = ink, modifier = Modifier.size(13.dp))
                    Text(text = "Refresh", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ink)
                }

                val canCopy = endpointUrl.isNotEmpty()
                Row(
                    modifier = Modifier
                        .clip(btnShape)
                        .background(well)
                        .border(1.dp, line, btnShape)
                        .springClick(enabled = canCopy, haptic = H.LIGHT, shape = btnShape) {
                            copyText("Endpoint URL", endpointUrl)
                        }
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(
                        imageVector = if (copied) Sym.Check else Sym.Copy,
                        contentDescription = null,
                        tint = if (canCopy) ink else faint,
                        modifier = Modifier.size(13.dp),
                    )
                    Text(
                        text = if (copied) "Copied" else "Copy endpoint",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = if (canCopy) ink else faint,
                    )
                }
        }

        // 2. Endpoint & Controls Section ON TOP (borderless, no outer card box)
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Provider tabs + inline status text (no dot, no "Same URL every time", no Port box)
            val statusText = if (isTailscale) {
                when {
                    funnelOnline -> "Online"
                    funnelNeedsLogin -> "Sign-in"
                    funnel.state == "starting" -> "Starting..."
                    funnel.error.isNotBlank() -> "Error"
                    else -> "Offline"
                }
            } else {
                when {
                    !gw.lastError.isNullOrBlank() -> "Error"
                    lanOnline -> "Online"
                    else -> "Offline"
                }
            }
            val activeError = if (isTailscale) funnel.error else gw.lastError.orEmpty()
            val statusColor = when {
                online -> AMBER_ONLINE
                isTailscale && (funnelNeedsLogin || funnel.state == "starting") -> BLUE_NEEDS_LOGIN
                activeError.isNotBlank() -> MaterialTheme.colorScheme.error
                else -> dim
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .background(well)
                        .border(1.dp, line2, RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    listOf("tailscale" to "Tailscale Funnel", "lan" to "LAN / Local").forEach { (id, label) ->
                        val selected = provider == id
                        val tabShape = RoundedCornerShape(if (neyra) 2.dp else 6.dp)
                        Box(
                            modifier = Modifier
                                .clip(tabShape)
                                .background(if (selected) sheet else Color.Transparent)
                                .springClick(haptic = H.SELECTION, shape = tabShape) {
                                    provider = id
                                }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                        ) {
                            Text(
                                text = label,
                                fontSize = 12.sp,
                                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                                color = if (selected) ink else dim,
                            )
                        }
                    }
                }

                Text(
                    text = statusText,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = statusColor,
                    maxLines = 1,
                )
            }

            val errToShow = if (isTailscale) funnel.error else gw.lastError.orEmpty()
            if (errToShow.isNotBlank()) {
                Text(
                    text = errToShow,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    color = MaterialTheme.colorScheme.error,
                )
            }

            if (isTailscale && funnelNeedsLogin) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .background(AMBER_ONLINE.copy(alpha = 0.12f))
                        .border(1.dp, AMBER_ONLINE.copy(alpha = 0.45f), RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(if (neyra) 2.dp else 8.dp)) {
                            openExternalUrl(funnel.authUrl)
                        }
                        .padding(horizontal = 12.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Complete Tailscale verification in your browser to go online",
                        fontSize = 12.sp,
                        color = ink,
                        modifier = Modifier.weight(1f).padding(end = 8.dp),
                    )
                    Text(
                        text = "Open link ↗",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = AMBER_ONLINE,
                    )
                }
            }

            // ENDPOINT label OUTSIDE on top + single-line ellipsized endpoint box
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(
                    text = "ENDPOINT",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.sp,
                    color = faint,
                    letterSpacing = 0.8.sp,
                )
                val epShape = RoundedCornerShape(if (neyra) 2.dp else 8.dp)
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(epShape)
                        .background(well)
                        .border(1.dp, line2, epShape)
                        .springClick(enabled = endpointUrl.isNotEmpty(), haptic = H.LIGHT, shape = epShape) {
                            copyText("Endpoint URL", endpointUrl)
                        }
                        .padding(horizontal = 11.dp, vertical = 10.dp),
                ) {
                    Text(
                        text = endpointUrl.ifEmpty { idleHint },
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.5.sp,
                        color = if (endpointUrl.isNotEmpty()) ink else faint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }

            // Additional LAN / Loopback endpoints when running
            if (!isTailscale && lanOnline) {
                val extras = buildList {
                    gw.lanAddresses.filterNot { it.startsWith("100.") }.forEach {
                        add("Wi-Fi LAN" to "http://$it:$activePort/v1/chat/completions")
                    }
                    add("Loopback" to "http://127.0.0.1:$activePort/v1/chat/completions")
                }.filter { it.second != endpointUrl }

                if (extras.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        extras.forEach { (tag, url) ->
                            val chipShape = RoundedCornerShape(if (neyra) 2.dp else 6.dp)
                            Row(
                                modifier = Modifier
                                    .clip(chipShape)
                                    .background(ground)
                                    .border(1.dp, line, chipShape)
                                    .springClick(haptic = H.SELECTION, shape = chipShape) {
                                        copyText(tag, url)
                                    }
                                    .padding(horizontal = 8.dp, vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                Text(text = tag, fontSize = 10.5.sp, color = dim)
                                Text(
                                    text = url.removePrefix("http://").substringBefore("/v1"),
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 10.5.sp,
                                    color = ink,
                                )
                                Icon(imageVector = Sym.Copy, contentDescription = null, tint = dim, modifier = Modifier.size(11.dp))
                            }
                        }
                    }
                }
            }

            // Compact optional Bearer key row (.accesstokenrow)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(34.dp)
                        .clip(RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .background(well)
                        .border(1.dp, line2, RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .padding(horizontal = 10.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (tokenDraft.isEmpty()) {
                        Text(
                            text = "Optional API bearer key",
                            fontSize = 12.sp,
                            color = faint,
                        )
                    }
                    BasicTextField(
                        value = tokenDraft,
                        onValueChange = { tokenDraft = it },
                        singleLine = true,
                        textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = ink),
                        cursorBrush = SolidColor(ink),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Box(
                    modifier = Modifier
                        .height(34.dp)
                        .clip(btnShape)
                        .background(well)
                        .border(1.dp, line, btnShape)
                        .springClick(haptic = H.SELECTION, shape = btnShape) {
                            vm.setGatewayToken(tokenDraft)
                            if (gw.running && portNum != gw.port) {
                                vm.startGateway(portNum)
                            }
                        }
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = "Save", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = ink)
                }
            }

            if (!ignoringBatteryOpt) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .background(well)
                        .border(1.dp, line, RoundedCornerShape(if (neyra) 2.dp else 8.dp))
                        .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(if (neyra) 2.dp else 8.dp)) {
                            requestUnrestrictedBattery()
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Allow unrestricted background battery to stay live",
                        fontSize = 11.5.sp,
                        color = dim,
                        modifier = Modifier.weight(1f).padding(end = 8.dp),
                    )
                    Text(
                        text = "Allow ↗",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = ink,
                    )
                }
            }

            if (isTailscale && funnel.hasSavedIdentity) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Switch account",
                        fontSize = 11.5.sp,
                        color = dim,
                        modifier = Modifier.springClick(haptic = H.SELECTION, shape = RoundedCornerShape(4.dp)) {
                            vm.resetTailscaleIdentity()
                        },
                    )
                }
            }
        }

        HorizontalDivider(thickness = 1.dp, color = line)

        // 3. Rotating 3D ASCII Earth Globe BELOW endpoints
        AsciiGlobe(
            online = online,
            calm = calm,
            inkColor = ink,
            modifier = Modifier
                .fillMaxWidth()
                .height(236.dp),
        )

        // 4. SERVER UPTIME rolling timer & metadata BELOW globe (borderless, no outer card box)
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            UptimeTimer(
                startedAtMs = activeStartedAt,
                online = online,
                ink = ink,
                dim = dim,
                faint = faint,
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(text = "Gateway target", fontSize = 11.sp, color = faint)
                    Text(
                        text = "localhost:$activePort",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(text = "Protocol", fontSize = 11.sp, color = faint)
                    Text(
                        text = when {
                            !online -> "Standby"
                            isTailscale -> "HTTPS TLS 1.3"
                            gw.requestCount > 0L -> "HTTP/1.1 · ${gw.requestCount} req"
                            else -> "HTTP/1.1 (/v1)"
                        },
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = ink,
                    )
                }
            }
        }

        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun AsciiGlobe(
    online: Boolean,
    calm: Boolean,
    inkColor: Color,
    modifier: Modifier = Modifier,
) {
    val nodes = remember { AccessGlobeData.nodes }
    var spin by remember { mutableLongStateOf(0L) }

    LaunchedEffect(calm) {
        var lastNs = 0L
        while (true) {
            withFrameNanos { frameNs ->
                if (lastNs != 0L && !calm) {
                    val dtNs = (frameNs - lastNs).coerceIn(0L, 64_000_000L)
                    spin += dtNs
                }
                lastNs = frameNs
            }
            if (calm) break
        }
    }

    val textPaint = remember {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.CENTER
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        }
    }

    val baseColor = if (online) AMBER_ONLINE else inkColor
    val baseArgb = baseColor.toArgb()
    val rCol = android.graphics.Color.red(baseArgb)
    val gCol = android.graphics.Color.green(baseArgb)
    val bCol = android.graphics.Color.blue(baseArgb)

    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        if (w <= 0f || h <= 0f) return@Canvas

        val rad = min(w / 2f - 8f, h / 2f - 8f).coerceAtLeast(64f)
        val cx = w / 2f
        val cy = h / 2f
        val angle = 2.1 + (spin / 1_000_000_000.0) * 0.2
        val cs = cos(angle).toFloat()
        val sn = sin(angle).toFloat()
        val tilt = -0.26f
        val ct = cos(tilt)
        val st = sin(tilt)
        val fontSize = rad * 0.082f
        val dotMin = (rad * 0.008f).coerceAtLeast(1.1f)

        for (nd in nodes) {
            val cl = cos(nd.lat)
            val x0 = cl * cos(nd.lon)
            val y0 = sin(nd.lat)
            val z0 = cl * sin(nd.lon)

            val x1 = x0 * cs - z0 * sn
            val z1 = x0 * sn + z0 * cs
            val y2 = y0 * ct - z1 * st
            val z2 = y0 * st + z1 * ct
            if (z2 <= 0.02f) continue

            val px = cx + x1 * rad
            val py = cy - y2 * rad
            val depth = z2.coerceIn(0f, 0.999f)

            if (!nd.land) {
                val a = (0.10f + 0.22f * depth).coerceIn(0f, 1f)
                val sz = dotMin * (0.55f + 0.75f * depth)
                drawRect(
                    color = baseColor.copy(alpha = a),
                    topLeft = Offset(px - sz / 2f, py - sz / 2f),
                    size = Size(sz, sz),
                )
            } else if (nd.letter == null) {
                val a = (0.34f + 0.46f * depth).coerceIn(0f, 1f)
                val sz = dotMin * 1.7f * (0.55f + 0.75f * depth)
                drawRect(
                    color = baseColor.copy(alpha = a),
                    topLeft = Offset(px - sz / 2f, py - sz / 2f),
                    size = Size(sz, sz),
                )
            } else {
                val tx0 = -sin(nd.lon)
                val tz0 = cos(nd.lon)
                val tx1 = tx0 * cs - tz0 * sn
                val tz1 = tx0 * sn + tz0 * cs
                val deg = Math.toDegrees(atan2(tz1 * st, tx1).toDouble()).toFloat()
                val alphaByte = ((0.28f + 0.72f * depth.pow(0.6f)).coerceIn(0f, 1f) * 255f).toInt()
                drawIntoCanvas { canvas ->
                    val nc = canvas.nativeCanvas
                    textPaint.textSize = fontSize * (0.45f + 0.55f * depth)
                    textPaint.color = android.graphics.Color.argb(alphaByte, rCol, gCol, bCol)
                    nc.save()
                    nc.translate(px, py)
                    nc.rotate(deg)
                    nc.drawText(nd.letter.toString(), 0f, textPaint.textSize * 0.35f, textPaint)
                    nc.restore()
                }
            }
        }
    }
}

@Composable
private fun UptimeTimer(
    startedAtMs: Long?,
    online: Boolean,
    ink: Color,
    dim: Color,
    faint: Color,
) {
    var elapsedSeconds by remember { mutableLongStateOf(0L) }

    LaunchedEffect(online, startedAtMs) {
        if (!online || startedAtMs == null) {
            elapsedSeconds = 0L
            return@LaunchedEffect
        }
        while (true) {
            elapsedSeconds = ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L)
            delay(1000L)
        }
    }

    val digits = remember(elapsedSeconds) { LocalGatewayServer.formatUptimeParts(elapsedSeconds) }
    val numColor = if (online) ink else dim

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "SERVER UPTIME",
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            letterSpacing = 0.8.sp,
            color = dim,
        )

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            RollingDigit(value = digits[0], color = numColor)
            RollingDigit(value = digits[1], color = numColor)
            Text("h", fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = faint)
            Text(":", fontFamily = FontFamily.Monospace, fontSize = 22.sp, color = faint, modifier = Modifier.padding(horizontal = 2.dp))
            RollingDigit(value = digits[2], color = numColor)
            RollingDigit(value = digits[3], color = numColor)
            Text("m", fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = faint)
            Text(":", fontFamily = FontFamily.Monospace, fontSize = 22.sp, color = faint, modifier = Modifier.padding(horizontal = 2.dp))
            RollingDigit(value = digits[4], color = numColor)
            RollingDigit(value = digits[5], color = numColor)
            Text("s", fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = faint)
        }
    }
}

@Composable
private fun RollingDigit(value: Int, color: Color) {
    AnimatedContent(
        targetState = value,
        transitionSpec = {
            ContentTransform(
                targetContentEnter = slideInVertically(animationSpec = tween(280)) { -it } + fadeIn(tween(220)),
                initialContentExit = slideOutVertically(animationSpec = tween(280)) { it } + fadeOut(tween(180)),
            )
        },
        label = "rollingDigit",
    ) { digit ->
        Text(
            text = digit.toString(),
            fontFamily = FontFamily.Monospace,
            fontSize = 28.sp,
            fontWeight = FontWeight.Medium,
            color = color,
        )
    }
}
