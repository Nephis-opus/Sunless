package app.sunless.mobile.data

import android.app.ActivityManager
import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.util.AtomicFile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.dnsoverhttps.DnsOverHttps
import java.io.File
import java.net.InetAddress
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

val JsonCodec: Json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    isLenient = true
    explicitNulls = false
}

/**
 * Race-free AtomicFile + StateFlow persistence with 250ms write debouncing and exact-string diff skip,
 * matching Orion Store's Persisted<T> pattern to prevent flash wear during rapid UI edits.
 */
@OptIn(FlowPreview::class)
class Persisted<T>(
    private val file: File,
    private val serializer: KSerializer<T>,
    defaultValue: () -> T,
    scope: CoroutineScope,
) {
    private val atomic = AtomicFile(file)
    private val writeLock = Any()
    private var writtenText: String? = null

    private val initial: T = runCatching {
        if (!file.exists()) defaultValue()
        else {
            val raw = atomic.readFully().toString(StandardCharsets.UTF_8)
            writtenText = raw
            JsonCodec.decodeFromString(serializer, raw)
        }
    }.getOrElse { defaultValue() }

    private val _flow = MutableStateFlow(initial)
    val flow: StateFlow<T> = _flow.asStateFlow()
    var value: T
        get() = _flow.value
        set(v) {
            _flow.value = v
        }

    init {
        scope.launch(Dispatchers.IO) {
            _flow.drop(1).debounce(250).collect { save(it) }
        }
    }

    fun update(transform: (T) -> T) {
        while (true) {
            val cur = _flow.value
            val next = transform(cur)
            if (cur == next) return
            if (_flow.compareAndSet(cur, next)) return
        }
    }

    fun save(snapshot: T = _flow.value) {
        val text = JsonCodec.encodeToString(serializer, snapshot)
        synchronized(writeLock) {
            if (text == writtenText) return
            file.parentFile?.mkdirs()
            val stream = atomic.startWrite()
            try {
                stream.write(text.toByteArray(StandardCharsets.UTF_8))
                atomic.finishWrite(stream)
                writtenText = text
            } catch (t: Throwable) {
                atomic.failWrite(stream)
            }
        }
    }
}

object DeviceCaps {
    @Volatile var lowEnd: Boolean = false
        private set
    @Volatile var isTv: Boolean = false
        private set

    fun detect(context: Context) {
        val uiMode = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        isTv = uiMode?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)
        val under4Gb = memInfo.totalMem > 0 && memInfo.totalMem < 4L * 1024L * 1024L * 1024L
        lowEnd = (am?.isLowRamDevice == true) || under4Gb
    }
}

/**
 * OkHttp 5 client with sinkhole-filtering FallbackDns over Cloudflare & Google DoH.
 * Local loopback / private RFC1918 addresses resolve directly so LAN Ollama continues working.
 */
object Net {
    lateinit var client: OkHttpClient
        private set
    lateinit var probeClient: OkHttpClient
        private set
    lateinit var streamClient: OkHttpClient
        private set

    fun isLocalOrPrivateHost(hostname: String): Boolean {
        val h = hostname.trim().lowercase()
        if (h.isEmpty()) return false
        if (h == "localhost" || h == "::1" || h == "[::1]" || h.endsWith(".local")) return true
        if (h.startsWith("127.") || h.startsWith("192.168.") || h.startsWith("10.")) return true
        if (h.startsWith("172.")) {
            val second = h.removePrefix("172.").substringBefore('.').toIntOrNull()
            if (second != null && second in 16..31) return true
        }
        if (h.startsWith("100.")) {
            val second = h.removePrefix("100.").substringBefore('.').toIntOrNull()
            if (second != null && second in 64..127) return true
        }
        return false
    }

    fun clientFor(url: String): OkHttpClient {
        val host = url.toHttpUrlOrNull()?.host.orEmpty()
        return if (isLocalOrPrivateHost(host)) probeClient else client
    }

    fun init() {
        if (::client.isInitialized) return
        val bootstrap = OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .build()

        val doh = runCatching {
            DnsOverHttps.Builder()
                .client(bootstrap)
                .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
                .bootstrapDnsHosts(
                    InetAddress.getByName("1.1.1.1"),
                    InetAddress.getByName("1.0.0.1"),
                )
                .build()
        }.getOrNull()

        val fallbackDns = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                if (isLocalOrPrivateHost(hostname)) return Dns.SYSTEM.lookup(hostname)

                val sys = runCatching { Dns.SYSTEM.lookup(hostname) }.getOrNull()
                    ?.filterNot { it.isAnyLocalAddress || it.isLoopbackAddress }
                if (!sys.isNullOrEmpty()) return sys

                val dohResolved = runCatching { doh?.lookup(hostname) }.getOrNull()
                    ?.filterNot { it.isAnyLocalAddress || it.isLoopbackAddress }
                if (!dohResolved.isNullOrEmpty()) return dohResolved

                return Dns.SYSTEM.lookup(hostname)
            }
        }

        client = OkHttpClient.Builder()
            .dns(fallbackDns)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()

        probeClient = client.newBuilder()
            .connectTimeout(2, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .writeTimeout(2, TimeUnit.SECONDS)
            .build()

        streamClient = client.newBuilder()
            .readTimeout(0, TimeUnit.SECONDS)
            .callTimeout(0, TimeUnit.SECONDS)
            .build()
    }
}

object Store {
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var vault: KeyVault
        private set
    lateinit var cookies: CookieVault
        private set
    lateinit var settings: Persisted<Settings>
        private set
    lateinit var rooms: Persisted<List<RoomMeta>>
        private set
    lateinit var ledger: Persisted<Ledger>
        private set

    lateinit var dataDir: File
        private set
    private lateinit var roomsDir: File
    private val eventCache = HashMap<String, List<RoomEvent>>()
    private val eventLock = Any()

    fun init(context: Context) {
        if (::settings.isInitialized) return
        DeviceCaps.detect(context)
        val root = File(context.filesDir, "hysails")
        root.mkdirs()
        dataDir = root
        roomsDir = File(root, "rooms").apply { mkdirs() }

        vault = KeyVault(context)
        cookies = CookieVault(
            metaFile = File(root, "cookies.json"),
            secretRead = { k -> vault.get(k) },
            secretWrite = { k, v -> vault.set(k, v) },
        )
        settings = Persisted(
            file = File(root, "settings.json"),
            serializer = Settings.serializer(),
            defaultValue = {
                Settings(
                    perf = if (DeviceCaps.lowEnd) "lite" else "balanced",
                )
            },
            scope = ioScope,
        )
        rooms = Persisted(
            file = File(root, "rooms.json"),
            serializer = kotlinx.serialization.builtins.ListSerializer(RoomMeta.serializer()),
            defaultValue = { emptyList() },
            scope = ioScope,
        )
        ledger = Persisted(
            file = File(root, "ledger.json"),
            serializer = Ledger.serializer(),
            defaultValue = { Ledger() },
            scope = ioScope,
        )
    }

    fun events(roomId: String): List<RoomEvent> = synchronized(eventLock) {
        eventCache[roomId]?.let { return it }
        val f = File(roomsDir, "$roomId.jsonl")
        if (!f.exists()) return emptyList<RoomEvent>().also { eventCache[roomId] = it }
        val loaded = f.readLines(StandardCharsets.UTF_8)
            .asSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .mapNotNull { line -> runCatching { JsonCodec.decodeFromString(RoomEvent.serializer(), line) }.getOrNull() }
            .toList()
        eventCache[roomId] = loaded
        loaded
    }

    fun appendEvent(roomId: String, event: RoomEvent): List<RoomEvent> = synchronized(eventLock) {
        val existing = events(roomId)
        val updated = existing + event
        eventCache[roomId] = updated
        val f = File(roomsDir, "$roomId.jsonl")
        val line = JsonCodec.encodeToString(RoomEvent.serializer(), event) + "\n"
        f.appendText(line, StandardCharsets.UTF_8)
        updated
    }

    fun deleteRoom(roomId: String) {
        synchronized(eventLock) {
            eventCache.remove(roomId)
            File(roomsDir, "$roomId.jsonl").delete()
        }
        rooms.update { list -> list.filterNot { it.id == roomId } }
    }

    fun todayKey(nowMs: Long = System.currentTimeMillis()): String =
        SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(nowMs))

    fun isWithinRollingDays(dayKey: String, todayKey: String, windowDays: Int = 7): Boolean {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { isLenient = false }
        val d = runCatching { fmt.parse(dayKey) }.getOrNull() ?: return false
        val t = runCatching { fmt.parse(todayKey) }.getOrNull() ?: return false
        val diffDays = ((t.time - d.time) / 86_400_000L)
        return diffDays in 0 until windowDays.toLong()
    }
}

fun Usage.mergeWith(other: Usage): Usage = Usage(
    input = input + other.input,
    output = output + other.output,
    cached = cached + other.cached,
    written = written + other.written,
    cost = cost + other.cost,
    saved = saved + other.saved,
    gross = gross + other.gross,
    kept = kept + other.kept,
)

fun Ledger.effectiveToday(dayKey: String = Store.todayKey()): Map<String, Usage> =
    if (todayDate.isNotBlank() && todayDate != dayKey) emptyMap() else today

fun Ledger.rolloverAndMergeUsage(
    dayKey: String,
    agentId: String,
    u: Usage,
    roomId: String? = null,
    windowDays: Int = 7,
): Ledger {
    val rolled = effectiveToday(dayKey)
    val todayNext = rolled.toMutableMap().apply {
        this[agentId] = (this[agentId] ?: Usage()).mergeWith(u)
    }
    val roomsNext = if (roomId != null) {
        rooms.toMutableMap().apply {
            this[roomId] = (this[roomId] ?: Usage()).mergeWith(u)
        }
    } else {
        rooms
    }
    val nextAgentDays = agentDays.toMutableMap()
    val perDay = (nextAgentDays[agentId] ?: emptyMap()).toMutableMap()
    perDay[dayKey] = (perDay[dayKey] ?: Usage()).mergeWith(u)
    val prunedPerDay = perDay.filterKeys { k -> Store.isWithinRollingDays(k, dayKey, windowDays) }
    nextAgentDays[agentId] = prunedPerDay
    val cleanedAgentDays = nextAgentDays.mapValues { (_, dayMap) ->
        dayMap.filterKeys { k -> Store.isWithinRollingDays(k, dayKey, windowDays) }
    }.filterValues { it.isNotEmpty() }

    val nextWeek = cleanedAgentDays.mapValues { (_, dayMap) ->
        dayMap.values.fold(Usage()) { acc, item -> acc.mergeWith(item) }
    }

    val daysNext = days.toMutableList()
    val idx = daysNext.indexOfFirst { it.day == dayKey }
    val tok = u.input + u.output + u.cached
    val updatedDay = if (idx >= 0) {
        val d = daysNext[idx]
        d.copy(
            cost = d.cost + u.cost,
            tokens = d.tokens + tok,
            input = d.input + u.input,
            cached = d.cached + u.cached,
            saved = d.saved + u.saved,
            kept = d.kept + u.kept,
        )
    } else {
        DayStat(dayKey, u.cost, tok, u.input, u.cached, u.saved, u.kept)
    }
    if (idx >= 0) daysNext[idx] = updatedDay else daysNext.add(updatedDay)

    return copy(
        today = todayNext,
        todayDate = dayKey,
        week = nextWeek,
        agentDays = cleanedAgentDays,
        rooms = roomsNext,
        days = daysNext.takeLast(30),
    )
}
