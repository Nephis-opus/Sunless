package app.sunless.mobile.engine

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors

data class FunnelState(
    val installed: Boolean = false,
    val state: String = "offline", // offline | starting | needs_login | online | error
    val port: Int = 6969,
    val authUrl: String = "",
    val publicUrl: String = "",
    val endpointUrl: String = "",
    val nodeName: String = "",
    val startedAtMs: Long? = null,
    val hasSavedIdentity: Boolean = false,
    val error: String = "",
)

/**
 * Local Android HTTP CONNECT bridge allowing the pure-Go static `libtsfunnel.so` binary
 * to tunnel HTTPS / DERP connections through JVM `java.net.Socket` (which automatically
 * inherits Android `netd` DNS and `fwmark` routing even when a system VPN `tun0` is active).
 */
private class LoopbackConnectProxy {
    private val pool = Executors.newCachedThreadPool()
    private var server: ServerSocket? = null
    @Volatile
    private var running = false

    fun start(): Int {
        stop()
        val ss = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        server = ss
        running = true
        pool.execute {
            while (running && !ss.isClosed) {
                val client = runCatching { ss.accept() }.getOrNull() ?: break
                pool.execute { handle(client) }
            }
        }
        return ss.localPort
    }

    fun stop() {
        running = false
        runCatching { server?.close() }
        server = null
    }

    private fun readHeaderBlock(input: BufferedInputStream): List<String> {
        val lines = mutableListOf<String>()
        val cur = StringBuilder()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b < 0) break
            if (b == '\n'.code) {
                val line = if (prev == '\r'.code && cur.isNotEmpty()) {
                    cur.substring(0, cur.length - 1)
                } else {
                    cur.toString()
                }
                cur.setLength(0)
                if (line.isEmpty()) break
                lines += line
            } else {
                cur.append(b.toChar())
            }
            prev = b
        }
        return lines
    }

    private fun handle(client: Socket) {
        var upstream: Socket? = null
        try {
            client.soTimeout = 120_000
            val cIn = BufferedInputStream(client.getInputStream())
            val cOut = client.getOutputStream()
            val lines = readHeaderBlock(cIn)
            if (lines.isEmpty()) {
                client.close()
                return
            }
            val reqParts = lines.first().split(' ')
            if (reqParts.size < 2) {
                client.close()
                return
            }
            val method = reqParts[0].uppercase()
            val target = reqParts[1]
            if (method != "CONNECT") {
                cOut.write("HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                cOut.flush()
                client.close()
                return
            }
            val lastColon = target.lastIndexOf(':')
            if (lastColon <= 0) {
                cOut.write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                cOut.flush()
                client.close()
                return
            }
            val host = target.substring(0, lastColon).trim('[', ']')
            val port = target.substring(lastColon + 1).toIntOrNull() ?: 443

            val addrs = InetAddress.getAllByName(host)
                .sortedBy { if (it is Inet4Address) 0 else 1 }
            var connected: Socket? = null
            var lastErr: Exception? = null
            for (addr in addrs) {
                val s = Socket()
                try {
                    s.connect(InetSocketAddress(addr, port), 6_000)
                    connected = s
                    break
                } catch (e: Exception) {
                    lastErr = e
                    runCatching { s.close() }
                }
            }
            if (connected == null) {
                val msg = lastErr?.message ?: "Connection failed"
                cOut.write("HTTP/1.1 502 Bad Gateway\r\nX-Error: $msg\r\nContent-Length: 0\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                cOut.flush()
                client.close()
                return
            }
            upstream = connected
            upstream.soTimeout = 0
            client.soTimeout = 0

            cOut.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
            cOut.flush()

            val t1 = pool.submit { pump(cIn, upstream.getOutputStream()) }
            pump(upstream.getInputStream(), cOut)
            runCatching { t1.get() }
        } catch (_: Exception) {
        } finally {
            runCatching { upstream?.close() }
            runCatching { client.close() }
        }
    }

    private fun pump(src: java.io.InputStream, dst: OutputStream) {
        val buf = ByteArray(16_384)
        try {
            while (true) {
                val n = src.read(buf)
                if (n <= 0) break
                dst.write(buf, 0, n)
                dst.flush()
            }
        } catch (_: Exception) {
        } finally {
            runCatching { dst.flush() }
        }
    }
}

/**
 * Runs the bundled pure-Go userspace Tailscale Funnel binary (`libtsfunnel.so`)
 * from `nativeLibraryDir`, reverse-proxying public `https://<node>.<tailnet>.ts.net`
 * traffic straight into [LocalGatewayServer] with no root or Android VPN conflicts.
 */
object TailscaleFunnelManager {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private val _state = MutableStateFlow(FunnelState())
    val state: StateFlow<FunnelState> = _state.asStateFlow()

    @Volatile
    private var proc: Process? = null
    private var watchJob: Job? = null
    private val proxy = LoopbackConnectProxy()

    private fun binaryFile(context: Context): File =
        File(context.applicationInfo.nativeLibraryDir, "libtsfunnel.so")

    private fun stateDir(context: Context): File =
        File(context.filesDir, "tsfunnel").apply { mkdirs() }

    private fun hasSavedState(context: Context): Boolean {
        val dir = File(context.filesDir, "tsfunnel")
        return dir.isDirectory && (dir.list()?.isNotEmpty() == true)
    }

    fun refreshStatus(context: Context) {
        val bin = binaryFile(context)
        val alive = proc?.let { p ->
            runCatching { p.isAlive }.getOrDefault(false)
        } ?: false
        val saved = hasSavedState(context)
        _state.value = if (alive) {
            _state.value.copy(installed = bin.exists(), hasSavedIdentity = saved)
        } else {
            val cur = _state.value
            cur.copy(
                installed = bin.exists(),
                state = if (cur.state == "error") "error" else "offline",
                authUrl = "",
                publicUrl = "",
                endpointUrl = "",
                startedAtMs = null,
                hasSavedIdentity = saved,
            )
        }
    }

    private fun collectAndroidInterfacesJson(): String = runCatching {
        val ifaces = NetworkInterface.getNetworkInterfaces() ?: return "[]"
        buildJsonArray {
            while (ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                val name = nif.name.orEmpty()
                if (name.isBlank() || name.startsWith("tun") || name.startsWith("ppp")) continue
                val v4Addrs = nif.interfaceAddresses.mapNotNull { ia ->
                    val addr = ia.address as? Inet4Address ?: return@mapNotNull null
                    val prefix = ia.networkPrefixLength.toInt().coerceIn(1, 32)
                    "${addr.hostAddress}/$prefix"
                }
                if (v4Addrs.isEmpty() && !runCatching { nif.isLoopback }.getOrDefault(false)) continue
                add(
                    buildJsonObject {
                        put("name", name)
                        put("index", nif.index)
                        put("mtu", runCatching { nif.mtu }.getOrDefault(1500))
                        put("up", runCatching { nif.isUp }.getOrDefault(false))
                        put("loopback", runCatching { nif.isLoopback }.getOrDefault(false))
                        put("multicast", runCatching { nif.supportsMulticast() }.getOrDefault(true))
                        putJsonArray("addrs") {
                            v4Addrs.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) }
                        }
                    },
                )
            }
        }.toString()
    }.getOrDefault("[]")

    private fun resolveSeedHostsJson(): String = runCatching {
        val hosts = listOf(
            "controlplane.tailscale.com",
            "login.tailscale.com",
            "log.tailscale.com",
            "acme-v02.api.letsencrypt.org",
        )
        buildJsonObject {
            hosts.forEach { host ->
                val ips = runCatching {
                    InetAddress.getAllByName(host)
                        .filterIsInstance<Inet4Address>()
                        .mapNotNull { it.hostAddress }
                        .distinct()
                }.getOrDefault(emptyList())
                if (ips.isNotEmpty()) {
                    putJsonArray(host) {
                        ips.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) }
                    }
                }
            }
        }.toString()
    }.getOrDefault("{}")

    fun start(context: Context, port: Int, hostname: String = "singularity-phone") {
        val cleanPort = port.coerceIn(1024, 65535)
        val bin = binaryFile(context)
        if (!bin.exists()) {
            _state.value = _state.value.copy(
                installed = false,
                state = "error",
                port = cleanPort,
                error = "Userspace Tailscale binary not packaged for this CPU ABI (${android.os.Build.SUPPORTED_ABIS.firstOrNull().orEmpty()})",
            )
            return
        }

        stop(keepError = false)
        // Only bind loopback when started for Tailscale Funnel (unless LAN gateway was intentionally started)
        if (!LocalGatewayServer.state.value.running) {
            LocalGatewayServer.start(cleanPort, exposeLan = false)
        }

        val dir = stateDir(context)
        _state.value = FunnelState(
            installed = true,
            state = "starting",
            port = cleanPort,
            hasSavedIdentity = hasSavedState(context),
        )

        watchJob = scope.launch {
            var process: Process? = null
            try {
                val proxyPort = proxy.start()
                val ifacesJson = collectAndroidInterfacesJson()
                val hostsJson = resolveSeedHostsJson()
                val pb = ProcessBuilder(
                    bin.absolutePath,
                    "--state-dir",
                    dir.absolutePath,
                    "--target",
                    "http://127.0.0.1:$cleanPort",
                    "--hostname",
                    hostname,
                    "--ifaces-json",
                    ifacesJson,
                    "--hosts-json",
                    hostsJson,
                )
                pb.environment().apply {
                    put("HTTP_PROXY", "http://127.0.0.1:$proxyPort")
                    put("HTTPS_PROXY", "http://127.0.0.1:$proxyPort")
                    put("http_proxy", "http://127.0.0.1:$proxyPort")
                    put("https_proxy", "http://127.0.0.1:$proxyPort")
                    put("NO_PROXY", "127.0.0.1,localhost,::1")
                    put("no_proxy", "127.0.0.1,localhost,::1")
                }
                pb.redirectErrorStream(false)
                process = pb.start()
                proc = process

                val stderrBuf = StringBuilder()
                val errReaderJob = launch {
                    BufferedReader(InputStreamReader(process.errorStream)).use { er ->
                        while (isActive) {
                            val line = er.readLine() ?: break
                            if (stderrBuf.length < 4096) {
                                stderrBuf.append(line).append('\n')
                            }
                        }
                    }
                }

                BufferedReader(InputStreamReader(process.inputStream)).use { out ->
                    while (isActive) {
                        val line = out.readLine() ?: break
                        val trimmed = line.trim()
                        if (!trimmed.startsWith("{")) continue
                        applyEventJson(trimmed, cleanPort, hasSavedState(context))
                    }
                }

                val code = process.waitFor()
                errReaderJob.cancel()
                if (proc === process) {
                    proc = null
                    proxy.stop()
                    val cur = _state.value
                    if (cur.state != "error" && cur.state != "needs_login") {
                        val errText = stderrBuf.toString().trim().ifBlank {
                            if (code != 0) "Tailscale Funnel exited ($code)" else ""
                        }
                        _state.value = cur.copy(
                            state = if (errText.isNotBlank()) "error" else "offline",
                            authUrl = "",
                            publicUrl = "",
                            endpointUrl = "",
                            startedAtMs = null,
                            hasSavedIdentity = hasSavedState(context),
                            error = errText,
                        )
                    }
                }
            } catch (e: Exception) {
                proxy.stop()
                if (proc === process || proc == null) {
                    proc = null
                    _state.value = _state.value.copy(
                        state = "error",
                        authUrl = "",
                        publicUrl = "",
                        endpointUrl = "",
                        startedAtMs = null,
                        error = e.message ?: "Could not start Tailscale Funnel",
                    )
                }
            }
        }
    }

    internal fun applyEventJson(rawLine: String, port: Int, hasIdentity: Boolean) {
        val obj = runCatching { json.parseToJsonElement(rawLine).jsonObject }.getOrNull() ?: return
        val nextState = obj["state"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val authUrl = obj["authUrl"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val publicUrl = obj["publicUrl"]?.jsonPrimitive?.contentOrNull?.trim()?.trimEnd('/').orEmpty()
        val nodeName = obj["nodeName"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val error = obj["error"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()

        val cur = _state.value
        val online = nextState == "online" && publicUrl.isNotEmpty()
        _state.value = cur.copy(
            installed = true,
            state = when {
                nextState.isNotEmpty() -> nextState
                authUrl.isNotEmpty() -> "needs_login"
                else -> cur.state
            },
            port = port,
            authUrl = if (online) "" else authUrl.ifBlank { cur.authUrl },
            publicUrl = if (online) publicUrl else "",
            endpointUrl = if (online) "$publicUrl/v1/chat/completions" else "",
            nodeName = nodeName.ifBlank { cur.nodeName },
            startedAtMs = if (online) (cur.startedAtMs ?: System.currentTimeMillis()) else null,
            hasSavedIdentity = hasIdentity || online,
            error = if (online) "" else error,
        )
    }

    fun stop(keepError: Boolean = false) {
        watchJob?.cancel()
        watchJob = null
        proxy.stop()
        val p = proc
        proc = null
        if (p != null) {
            runCatching { p.destroy() }
            runCatching { if (p.isAlive) p.destroyForcibly() }
        }
        // If LocalGatewayServer was started exclusively on 127.0.0.1 for Funnel, shut it down cleanly on stop
        val gw = LocalGatewayServer.state.value
        if (gw.running && gw.bindHost == "127.0.0.1") {
            LocalGatewayServer.stop()
        }
        val cur = _state.value
        _state.value = cur.copy(
            state = if (keepError && cur.state == "error") "error" else "offline",
            authUrl = "",
            publicUrl = "",
            endpointUrl = "",
            startedAtMs = null,
            error = if (keepError) cur.error else "",
        )
    }

    fun resetIdentity(context: Context) {
        stop(keepError = false)
        runCatching { File(context.filesDir, "tsfunnel").deleteRecursively() }
        refreshStatus(context)
    }
}
