package app.sunless.mobile.orbit

import app.sunless.mobile.data.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayInputStream
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/**
 * Pure Kotlin/OkHttp port of LoreGate's Anime section (NO Wiki, NO Spotify):
 *  - AniList GraphQL discover + anime detail
 *  - AniZip episode metadata
 *  - HiAnime & HStream search, episode lists, stream resolver (XOR otaku-embed-v1)
 *  - AniSkip OP/ED markers
 *  - Reanime episode comments
 *  - Same-origin HLS/segment/MP4/VTT proxy helper for SingularityWebShell
 */
object LoregateAnimeClient {
    private const val HIANIME_BASE = "https://hianime.fm"
    private const val HSTREAM_BASE = "https://hstream.moe"
    private const val ANILIST_ENDPOINT = "https://graphql.anilist.co"
    private const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    private val OTAKU_KEY = "otaku-embed-v1".toByteArray(StandardCharsets.UTF_8)
    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    private const val CACHE_TTL_MS = 15 * 60_000L

    private val discoverCache = ConcurrentHashMap<String, Pair<JsonObject, Long>>()
    private val detailCache = ConcurrentHashMap<Int, Pair<JsonObject, Long>>()
    private val epMetaCache = ConcurrentHashMap<Int, Pair<JsonObject, Long>>()
    private val reanimeSlugCache = ConcurrentHashMap<String, String>()

    @Volatile
    private var watchState: JsonObject = JsonObject(emptyMap())

    fun syncWatchState(patch: JsonObject): JsonObject {
        val merged = buildJsonObject {
            watchState.forEach { (k, v) -> put(k, v) }
            patch.forEach { (k, v) -> put(k, v) }
        }
        watchState = merged
        return merged
    }

    private fun enc(s: String): String = URLEncoder.encode(s, StandardCharsets.UTF_8.name())

    private fun decodeEntities(s: String): String = s
        .replace("&#039;", "'")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")

    private fun stripHtml(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        return decodeEntities(
            raw.replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
                .replace(Regex("</?[^>]+>"), "")
                .replace(Regex("\\s+"), " ")
                .trim(),
        )
    }

    internal fun deobfuscateOtakuBlob(b64: String): JsonObject? = runCatching {
        val raw = Base64.getDecoder().decode(b64.trim())
        val out = ByteArray(raw.size) { i -> (raw[i].toInt() xor OTAKU_KEY[i % OTAKU_KEY.size].toInt()).toByte() }
        orbitJson.parseToJsonElement(String(out, StandardCharsets.UTF_8)) as? JsonObject
    }.getOrNull()

    private suspend fun fetchText(url: String, referer: String? = null): String = withContext(Dispatchers.IO) {
        val rb = Request.Builder()
            .url(url)
            .header("User-Agent", USER_AGENT)
            .header("Accept", "text/html,application/json,*/*")
        if (!referer.isNullOrBlank()) rb.header("Referer", referer)
        Net.client.newCall(rb.get().build()).execute().use { res ->
            val text = res.body.string()
            if (!res.isSuccessful) error("HTTP ${res.code} fetching $url")
            text
        }
    }

    // ── Search & Episodes ────────────────────────────────────────────────────

    suspend fun searchAnime(query: String, provider: String = "hianime"): JsonArray = withContext(Dispatchers.IO) {
        val q = query.trim()
        if (q.isEmpty()) return@withContext JsonArray(emptyList())
        if (provider.equals("hstream", ignoreCase = true)) {
            return@withContext searchHStream(q)
        }
        val html = runCatching { fetchText("$HIANIME_BASE/search?keyword=${enc(q)}") }.getOrDefault("")
        if (html.isBlank()) return@withContext JsonArray(emptyList())
        val mainOnly = html.substringBefore("id=\"main-sidebar\"").replace(Regex("\\r?\\n"), " ")
        val blocks = mainOnly.split("<div class=\"flw-item").drop(1)
        val seen = mutableSetOf<String>()
        val items = mutableListOf<JsonObject>()
        for (block in blocks) {
            val link = Regex("""<h3 class="film-name">\s*<a href="[^"]*/([^"/]+)"\s+title="([^"]*)"""").find(block) ?: continue
            val id = link.groupValues[1].trim()
            val title = decodeEntities(link.groupValues[2].trim())
            if (id.isBlank() || title.isBlank() || !seen.add(id)) continue
            val poster = Regex("""<img[^>]+class="[^"]*film-poster-img[^"]*"[^>]+(?:data-src|src)="([^"]+)"""", RegexOption.IGNORE_CASE).find(block)?.groupValues?.get(1)
                ?: Regex("""<img[^>]+(?:data-src|src)="([^"]+)"[^>]+class="[^"]*film-poster-img[^"]*"""", RegexOption.IGNORE_CASE).find(block)?.groupValues?.get(1)
            val subCount = Regex("""tick-sub[^>]*>[\s\S]*?(\d+)\s*</div>""", RegexOption.IGNORE_CASE).find(block)?.groupValues?.get(1)
            val dubCount = Regex("""tick-dub[^>]*>[\s\S]*?(\d+)\s*</div>""", RegexOption.IGNORE_CASE).find(block)?.groupValues?.get(1)
            val mediaType = Regex("""class="fdi-item"[^>]*>([^<]+)<""", RegexOption.IGNORE_CASE).find(block)?.groupValues?.get(1)?.trim()
            items += buildJsonObject {
                put("id", id)
                put("title", title)
                if (!poster.isNullOrBlank()) put("poster", poster)
                if (!subCount.isNullOrBlank()) put("subCount", subCount)
                if (!dubCount.isNullOrBlank()) put("dubCount", dubCount)
                if (!mediaType.isNullOrBlank()) put("mediaType", mediaType)
            }
        }
        JsonArray(items)
    }

    private suspend fun searchHStream(query: String): JsonArray {
        val html = runCatching { fetchText("$HSTREAM_BASE/search?search=${enc(query)}", "$HSTREAM_BASE/") }.getOrDefault("")
        if (html.isBlank()) return JsonArray(emptyList())
        val linkRe = Regex("""<a[^>]+href="(https://hstream\.moe/hentai/([^"?#]+))"[^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val bySeries = linkedMapOf<String, Triple<String, String?, MutableSet<String>>>()
        for (m in linkRe.findAll(html)) {
            val epSlug = m.groupValues[2].trim()
            val body = m.groupValues[3]
            val img = Regex("""<img[^>]+src="([^"]+)"""", RegexOption.IGNORE_CASE).find(body)?.groupValues?.get(1)
            val rawAlt = Regex("""alt="([^"]+)"""", RegexOption.IGNORE_CASE).find(body)?.groupValues?.get(1).orEmpty()
            if (img.isNullOrBlank() && rawAlt.isBlank()) continue
            val epMatch = Regex("""^(.*?)-(\d+)$""").find(epSlug)
            val slug = (epMatch?.groupValues?.get(1) ?: epSlug).trim()
            val epNo = epMatch?.groupValues?.get(2) ?: "1"
            if (slug.isBlank()) continue
            val title = decodeEntities(rawAlt.replace(Regex("""\s*-\s*\d+\s*$"""), "").trim())
                .ifBlank { slug.replace('-', ' ').replaceFirstChar { it.uppercaseChar() } }
            val poster = img?.let { if (it.startsWith("http")) it else "$HSTREAM_BASE${if (it.startsWith("/")) "" else "/"}$it" }
            val prev = bySeries[slug]
            if (prev != null) {
                prev.third.add(epNo)
                if (prev.second.isNullOrBlank() && !poster.isNullOrBlank()) {
                    bySeries[slug] = Triple(prev.first, poster, prev.third)
                }
            } else {
                bySeries[slug] = Triple(title, poster, mutableSetOf(epNo))
            }
        }
        return buildJsonArray {
            bySeries.forEach { (slug, triple) ->
                add(buildJsonObject {
                    put("id", "hstream:$slug")
                    put("title", triple.first)
                    if (!triple.second.isNullOrBlank()) put("poster", triple.second)
                    put("subCount", triple.third.size.toString())
                })
            }
        }
    }

    suspend fun fetchEpisodes(animeId: String): JsonArray = withContext(Dispatchers.IO) {
        val cleanId = animeId.trim()
        if (cleanId.isEmpty()) return@withContext JsonArray(emptyList())
        if (cleanId.startsWith("hstream:")) return@withContext fetchHStreamEpisodes(cleanId)
        val numPart = if (cleanId.contains('-')) cleanId.substringAfterLast('-') else cleanId
        val raw = runCatching { fetchText("$HIANIME_BASE/api/theme/episode/list/${enc(numPart)}") }.getOrDefault("")
        val unescaped = raw.replace("\\/", "/").replace("\\\"", "\"")
        val seen = mutableSetOf<String>()
        val items = mutableListOf<JsonObject>()
        for (m in Regex("""ep-item[\s\S]*?(?=ep-item|$)""").findAll(unescaped)) {
            val chunk = m.value
            val epNo = Regex("""data-number="([^"]+)"""").find(chunk)?.groupValues?.get(1) ?: continue
            val epId = Regex("""data-id="([0-9]+)"""").find(chunk)?.groupValues?.get(1) ?: continue
            if (!chunk.contains("/watch/$cleanId?ep=") || !seen.add(epNo)) continue
            val title = Regex("""title="([^"]+)"""").find(chunk)?.groupValues?.get(1)?.let { decodeEntities(it.trim()) }
            val isFiller = Regex("ssl-item-filler", RegexOption.IGNORE_CASE).containsMatchIn(chunk)
            items += buildJsonObject {
                put("epId", epId)
                put("epNo", epNo)
                if (!title.isNullOrBlank()) put("title", title)
                if (isFiller) put("isFiller", true)
            }
        }
        JsonArray(items)
    }

    private suspend fun fetchHStreamEpisodes(animeId: String): JsonArray {
        val slug = animeId.removePrefix("hstream:").trim()
        if (slug.isBlank()) return JsonArray(emptyList())
        val html = runCatching { fetchText("$HSTREAM_BASE/search?search=${enc(slug.replace('-', ' '))}", "$HSTREAM_BASE/") }.getOrDefault("")
        val map = linkedMapOf<String, JsonObject>()
        val linkRe = Regex("""<a[^>]+href="(https://hstream\.moe/hentai/([^"?#]+))"[^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        for (m in linkRe.findAll(html)) {
            val epSlug = m.groupValues[2].trim()
            val epMatch = Regex("""^(.*?)-(\d+)$""").find(epSlug)
            val base = epMatch?.groupValues?.get(1) ?: epSlug
            if (base != slug) continue
            val epNo = epMatch?.groupValues?.get(2) ?: "1"
            if (map.containsKey(epNo)) continue
            val rawAlt = Regex("""alt="([^"]+)"""", RegexOption.IGNORE_CASE).find(m.groupValues[3])?.groupValues?.get(1)
            map[epNo] = buildJsonObject {
                put("epId", epSlug)
                put("epNo", epNo)
                put("title", rawAlt?.let { decodeEntities(it.trim()) } ?: "Episode $epNo")
            }
        }
        if (map.isEmpty()) {
            map["1"] = buildJsonObject {
                put("epId", "$slug-1")
                put("epNo", "1")
                put("title", "Episode 1")
            }
        }
        return JsonArray(map.values.sortedBy { it["epNo"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0 })
    }

    // ── Stream resolver ──────────────────────────────────────────────────────

    suspend fun resolveStream(
        animeId: String,
        epNo: String,
        epId: String? = null,
        mode: String = "sub",
        quality: String = "best",
    ): JsonObject = withContext(Dispatchers.IO) {
        val cleanMode = if (mode.equals("dub", ignoreCase = true)) "dub" else "sub"
        val reqQ = quality.trim().lowercase().ifBlank { "best" }
        if (animeId.trim().startsWith("hstream:")) {
            return@withContext resolveHStream(animeId, epNo, epId)
        }
        val targetEpId = if (!epId.isNullOrBlank()) {
            epId
        } else {
            val eps = fetchEpisodes(animeId)
            eps.mapNotNull { it as? JsonObject }
                .firstOrNull { it["epNo"]?.jsonPrimitive?.contentOrNull == epNo.trim() }
                ?.get("epId")?.jsonPrimitive?.contentOrNull.orEmpty()
        }
        if (targetEpId.isBlank()) {
            return@withContext streamErr(animeId, epNo, cleanMode, reqQ, "Episode $epNo not found.")
        }

        val serversRaw = runCatching {
            fetchText("$HIANIME_BASE/api/theme/episode/servers?episodeId=${enc(targetEpId)}")
        }.getOrElse {
            return@withContext streamErr(animeId, epNo, cleanMode, reqQ, it.message ?: "Failed to fetch servers")
        }
        val serversClean = serversRaw.replace("\\\"", "\"").replace("\\/", "/")
        var embedUrl = ""
        for (m in Regex("""server-item[\s\S]*?(?=server-item|$)""").findAll(serversClean)) {
            val b = m.value
            if (b.contains("data-type=\"$cleanMode\"") && b.contains("data-server-name=\"ZokoAnime\"")) {
                val hash = Regex("""data-hash="([^"]+)"""").find(b)?.groupValues?.get(1) ?: continue
                embedUrl = runCatching { String(Base64.getDecoder().decode(hash), StandardCharsets.UTF_8).trim() }.getOrDefault("")
                if (embedUrl.isNotBlank()) break
            }
        }
        if (embedUrl.isBlank()) {
            return@withContext streamErr(animeId, epNo, cleanMode, reqQ, "No ZokoAnime $cleanMode source found for episode $epNo.")
        }

        val refr = Regex("""^(https?://[^/]+)""").find(embedUrl)?.groupValues?.get(1)?.plus("/") ?: "$HIANIME_BASE/"
        val malId = Regex("""/mal/([0-9]+)/""").find(embedUrl)?.groupValues?.get(1)
        val embedHtml = runCatching { fetchText(embedUrl, "$HIANIME_BASE/") }.getOrElse {
            return@withContext streamErr(animeId, epNo, cleanMode, reqQ, it.message ?: "Failed to load embed", refr)
        }
        val blob = Regex("""window\.__P="([^"]+)"""").find(embedHtml)?.groupValues?.get(1)
            ?: return@withContext streamErr(animeId, epNo, cleanMode, reqQ, "Could not extract embed config.", refr)
        val config = deobfuscateOtakuBlob(blob)
            ?: return@withContext streamErr(animeId, epNo, cleanMode, reqQ, "Failed to decode embed config.", refr)
        val masterUrl = config["src"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (masterUrl.isBlank()) {
            return@withContext streamErr(animeId, epNo, cleanMode, reqQ, "No HLS master playlist found.", refr)
        }

        val subs = (config["subtitles"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        val defaultSub = subs.firstOrNull { it["default"]?.jsonPrimitive?.booleanOrNull == true }?.get("src")?.jsonPrimitive?.contentOrNull
            ?: subs.firstOrNull { !it["src"]?.jsonPrimitive?.contentOrNull.isNullOrBlank() }?.get("src")?.jsonPrimitive?.contentOrNull
            ?: ""

        val playlist = runCatching { fetchText(masterUrl, refr) }.getOrDefault("")
        val masterBase = masterUrl.substringBeforeLast('/') + "/"
        val lines = playlist.split(Regex("\\r?\\n"))
        val variants = mutableListOf<Pair<String, String>>()
        for (i in lines.indices) {
            val ln = lines[i]
            if (ln.startsWith("#EXT-X-STREAM-INF")) {
                val resM = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(ln)
                val q = resM?.groupValues?.get(1)?.let { "${it}p" } ?: "auto"
                val next = lines.getOrNull(i + 1)?.trim().orEmpty()
                if (next.isNotBlank() && !next.startsWith("#")) {
                    val abs = if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(next)) next else "$masterBase$next"
                    variants += q to abs
                }
            }
        }
        variants.sortByDescending { Regex("\\d+").find(it.first)?.value?.toIntOrNull() ?: 0 }

        val chosen = when {
            variants.isEmpty() -> "auto" to masterUrl
            reqQ == "worst" -> variants.last()
            reqQ != "best" && reqQ != "auto" -> variants.firstOrNull { it.first.lowercase().contains(reqQ) } ?: variants.first()
            else -> variants.first()
        }

        val hlsProxyUrl = "https://singularity.local/__loregate/hls?url=${enc(chosen.second)}&ref=${enc(refr)}"
        val subtitleProxyUrl = defaultSub.takeIf { it.isNotBlank() }?.let {
            "https://singularity.local/__loregate/sub?url=${enc(it)}&ref=${enc(refr)}"
        }

        // Best-effort AniSkip OP/ED markers
        val skipArr = buildJsonArray {
            if (!malId.isNullOrBlank() && epNo.all { it.isDigit() }) {
                runCatching {
                    val req = Request.Builder()
                        .url("https://api.aniskip.com/v2/skip-times/$malId/$epNo?types=op&types=ed&episodeLength=0")
                        .get()
                        .build()
                    Net.client.newCall(req).execute().use { res ->
                        if (res.isSuccessful) {
                            val obj = orbitJson.parseToJsonElement(res.body.string()) as? JsonObject
                            if (obj?.get("found")?.jsonPrimitive?.booleanOrNull == true) {
                                (obj["results"] as? JsonArray)?.mapNotNull { it as? JsonObject }?.forEach { r ->
                                    val st = r["skipType"]?.jsonPrimitive?.contentOrNull
                                    val iv = r["interval"] as? JsonObject
                                    val s = iv?.get("startTime")?.jsonPrimitive?.contentOrNull?.toDoubleOrNull()
                                    val e = iv?.get("endTime")?.jsonPrimitive?.contentOrNull?.toDoubleOrNull()
                                    if ((st == "op" || st == "ed") && s != null && e != null) {
                                        add(buildJsonObject {
                                            put("type", st)
                                            put("start", s)
                                            put("end", e)
                                        })
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        buildJsonObject {
            put("ok", true)
            put("animeId", animeId)
            put("epNo", epNo)
            put("mode", cleanMode)
            put("quality", chosen.first)
            put("variants", buildJsonArray {
                variants.forEach { (q, u) -> add(buildJsonObject { put("quality", q); put("url", u) }) }
            })
            put("hlsProxyUrl", hlsProxyUrl)
            put("streamProxyUrl", hlsProxyUrl)
            if (subtitleProxyUrl != null) put("subtitleProxyUrl", subtitleProxyUrl)
            put("skipTimes", skipArr)
            put("referer", refr)
            if (!malId.isNullOrBlank()) put("malId", malId)
        }
    }

    private suspend fun resolveHStream(animeId: String, epNo: String, epId: String?): JsonObject {
        val slug = animeId.removePrefix("hstream:").trim()
        val epSlug = (epId?.takeIf { it.isNotBlank() } ?: "$slug-$epNo").trim()
        val pageUrl = "$HSTREAM_BASE/hentai/${enc(epSlug)}"
        return runCatching {
            val epReq = Request.Builder().url(pageUrl).header("User-Agent", USER_AGENT).header("Accept", "text/html,*/*").get().build()
            val (cookies, html) = Net.client.newCall(epReq).execute().use { res ->
                if (!res.isSuccessful) return@runCatching streamErr(animeId, epNo, "sub", "720p", "HStream page HTTP ${res.code}", pageUrl)
                res.headers("Set-Cookie").map { it.substringBefore(';') } to res.body.string()
            }
            val xsrf = cookies.firstOrNull { it.startsWith("XSRF-TOKEN=") }?.removePrefix("XSRF-TOKEN=")
            val eId = Regex("""id="e_id"[^>]*value="([^"]+)"""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)
            if (xsrf.isNullOrBlank() || eId.isNullOrBlank()) {
                return@runCatching streamErr(animeId, epNo, "sub", "720p", "Could not locate HStream episode token.", pageUrl)
            }
            val apiBody = buildJsonObject { put("episode_id", eId) }.toString().toRequestBody(JSON_MEDIA)
            val apiReq = Request.Builder()
                .url("$HSTREAM_BASE/player/api")
                .header("User-Agent", USER_AGENT)
                .header("Content-Type", "application/json")
                .header("X-XSRF-TOKEN", java.net.URLDecoder.decode(xsrf, StandardCharsets.UTF_8.name()))
                .header("Cookie", cookies.joinToString("; "))
                .header("Referer", pageUrl)
                .header("Origin", HSTREAM_BASE)
                .post(apiBody)
                .build()
            val data = Net.client.newCall(apiReq).execute().use { res ->
                if (!res.isSuccessful) return@runCatching streamErr(animeId, epNo, "sub", "720p", "HStream API HTTP ${res.code}", pageUrl)
                orbitJson.parseToJsonElement(res.body.string()) as? JsonObject
            } ?: return@runCatching streamErr(animeId, epNo, "sub", "720p", "Empty HStream response.", pageUrl)
            val domain = (data["stream_domains"] as? JsonArray)?.firstOrNull()?.jsonPrimitive?.contentOrNull
                ?: (data["asia_stream_domains"] as? JsonArray)?.firstOrNull()?.jsonPrimitive?.contentOrNull
            val path = data["stream_url"]?.jsonPrimitive?.contentOrNull?.trimStart('/')
            if (domain.isNullOrBlank() || path.isNullOrBlank()) {
                return@runCatching streamErr(animeId, epNo, "sub", "720p", "No stream mirror returned by HStream.", pageUrl)
            }
            val base = "${domain.trimEnd('/')}/$path"
            val mp4 = "$base/x264.720p.mp4"
            val vtt = "$base/eng.vtt"
            val streamProxy = "https://singularity.local/__loregate/mp4?url=${enc(mp4)}&ref=${enc("$HSTREAM_BASE/")}"
            val subProxy = "https://singularity.local/__loregate/sub?url=${enc(vtt)}&ref=${enc("$HSTREAM_BASE/")}"
            buildJsonObject {
                put("ok", true)
                put("animeId", animeId)
                put("epNo", epNo)
                put("mode", "sub")
                put("quality", "720p")
                put("variants", buildJsonArray { add(buildJsonObject { put("quality", "720p"); put("url", mp4) }) })
                put("streamProxyUrl", streamProxy)
                put("subtitleProxyUrl", subProxy)
                put("skipTimes", JsonArray(emptyList()))
                put("referer", "$HSTREAM_BASE/")
            }
        }.getOrElse {
            streamErr(animeId, epNo, "sub", "720p", it.message ?: "HStream error", pageUrl)
        }
    }

    private fun streamErr(animeId: String, epNo: String, mode: String, quality: String, error: String, refr: String = ""): JsonObject = buildJsonObject {
        put("ok", false)
        put("animeId", animeId)
        put("epNo", epNo)
        put("mode", mode)
        put("quality", quality)
        put("variants", JsonArray(emptyList()))
        put("streamProxyUrl", "")
        put("referer", refr)
        put("error", error)
    }

    // ── AniList discover / detail / AniZip episode meta ──────────────────────

    private val MEDIA_CARD_FIELDS = """
        id
        idMal
        title { english romaji native }
        description(asHtml: false)
        bannerImage
        coverImage { extraLarge large color }
        averageScore
        meanScore
        popularity
        format
        status
        seasonYear
        startDate { year }
        episodes
        duration
        genres
        studios(isMain: true) { nodes { name } }
        nextAiringEpisode { episode airingAt timeUntilAiring }
    """.trimIndent()

    private suspend fun queryAniList(query: String, variables: JsonObject = JsonObject(emptyMap())): JsonObject = withContext(Dispatchers.IO) {
        val body = buildJsonObject {
            put("query", query)
            put("variables", variables)
        }.toString().toRequestBody(JSON_MEDIA)
        val req = Request.Builder()
            .url(ANILIST_ENDPOINT)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("User-Agent", USER_AGENT)
            .post(body)
            .build()
        Net.client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error("AniList HTTP ${res.code}")
            val root = orbitJson.parseToJsonElement(res.body.string()) as? JsonObject ?: error("Invalid AniList JSON")
            (root["data"] as? JsonObject) ?: error(
                ((root["errors"] as? JsonArray)?.firstOrNull() as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull
                    ?: "AniList query failed",
            )
        }
    }

    private fun mapAniListMedia(m: JsonObject): JsonObject {
        val titleObj = m["title"] as? JsonObject
        val eng = titleObj?.get("english")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val rom = titleObj?.get("romaji")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val nat = titleObj?.get("native")?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val title = eng.ifBlank { rom.ifBlank { nat.ifBlank { "Untitled" } } }
        val rawScore = m["averageScore"]?.jsonPrimitive?.intOrNull ?: m["meanScore"]?.jsonPrimitive?.intOrNull
        val score = rawScore?.takeIf { it > 0 }?.let { kotlin.math.round((it / 10.0) * 10.0) / 10.0 }
        val coverObj = m["coverImage"] as? JsonObject
        val studioName = ((m["studios"] as? JsonObject)?.get("nodes") as? JsonArray)?.firstOrNull()
            ?.let { (it as? JsonObject)?.get("name")?.jsonPrimitive?.contentOrNull }
        val isAdult = m["isAdult"]?.jsonPrimitive?.booleanOrNull == true
        val nextAir = m["nextAiringEpisode"] as? JsonObject

        return buildJsonObject {
            put("anilistId", m["id"]?.jsonPrimitive?.intOrNull ?: 0)
            m["idMal"]?.jsonPrimitive?.intOrNull?.let { put("malId", it) }
            put("title", title)
            if (rom.isNotBlank() && rom != title) put("romajiTitle", rom)
            put("synopsis", stripHtml(m["description"]?.jsonPrimitive?.contentOrNull))
            m["bannerImage"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { put("bannerImage", it) }
            (coverObj?.get("extraLarge")?.jsonPrimitive?.contentOrNull ?: coverObj?.get("large")?.jsonPrimitive?.contentOrNull)
                ?.takeIf { it.isNotBlank() }?.let { put("coverImage", it) }
            coverObj?.get("color")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { put("coverColor", it) }
            if (score != null) put("score", score)
            m["popularity"]?.jsonPrimitive?.intOrNull?.let { put("popularity", it) }
            m["format"]?.jsonPrimitive?.contentOrNull?.let { put("format", it.replace('_', ' ')) }
            m["status"]?.jsonPrimitive?.contentOrNull?.let { put("status", it.replace('_', ' ')) }
            (m["seasonYear"]?.jsonPrimitive?.intOrNull ?: (m["startDate"] as? JsonObject)?.get("year")?.jsonPrimitive?.intOrNull)
                ?.let { put("seasonYear", it) }
            m["episodes"]?.jsonPrimitive?.intOrNull?.let { put("episodes", it) }
            m["duration"]?.jsonPrimitive?.intOrNull?.let { put("duration", it) }
            put("genres", buildJsonArray {
                (m["genres"] as? JsonArray)?.take(6)?.forEach { g ->
                    g.jsonPrimitive.contentOrNull?.let { add(JsonPrimitive(it)) }
                }
            })
            if (!studioName.isNullOrBlank()) put("studio", studioName)
            if (nextAir != null && nextAir["episode"]?.jsonPrimitive?.intOrNull != null) {
                put("nextAiring", buildJsonObject {
                    put("episode", nextAir["episode"]!!.jsonPrimitive.intOrNull!!)
                    put("airingAt", nextAir["airingAt"]?.jsonPrimitive?.longOrNull ?: 0L)
                    put("timeUntilAiring", nextAir["timeUntilAiring"]?.jsonPrimitive?.longOrNull ?: 0L)
                })
            } else {
                put("nextAiring", JsonNull)
            }
            val charEdges = ((m["characters"] as? JsonObject)?.get("edges") as? JsonArray)
            if (charEdges != null) {
                put("characters", buildJsonArray {
                    charEdges.mapNotNull { it as? JsonObject }.forEach { e ->
                        val node = e["node"] as? JsonObject ?: return@forEach
                        val nameObj = node["name"] as? JsonObject
                        val full = nameObj?.get("full")?.jsonPrimitive?.contentOrNull ?: return@forEach
                        val imgObj = node["image"] as? JsonObject
                        add(buildJsonObject {
                            put("id", node["id"]?.jsonPrimitive?.intOrNull ?: 0)
                            put("name", full)
                            nameObj["native"]?.jsonPrimitive?.contentOrNull?.let { put("nativeName", it) }
                            put("role", e["role"]?.jsonPrimitive?.contentOrNull ?: "MAIN")
                            (imgObj?.get("large")?.jsonPrimitive?.contentOrNull ?: imgObj?.get("medium")?.jsonPrimitive?.contentOrNull)
                                ?.let { put("image", it) }
                        })
                    }
                })
            }
            val recNodes = ((m["recommendations"] as? JsonObject)?.get("nodes") as? JsonArray)
            if (recNodes != null) {
                put("similar", buildJsonArray {
                    recNodes.mapNotNull { (it as? JsonObject)?.get("mediaRecommendation") as? JsonObject }
                        .filter { (it["id"]?.jsonPrimitive?.intOrNull ?: 0) > 0 && (isAdult || it["isAdult"]?.jsonPrimitive?.booleanOrNull != true) }
                        .forEach { add(mapAniListMedia(it)) }
                })
            }
        }
    }

    suspend fun fetchDiscover(force: Boolean = false, adult: Boolean = false): JsonObject {
        val key = if (adult) "adult" else "sfw"
        val now = System.currentTimeMillis()
        if (!force) {
            discoverCache[key]?.let { (data, at) ->
                if (now - at < CACHE_TTL_MS) return data
            }
        }
        val adultFlag = if (adult) "true" else "false"
        val query = """
            query LoregateDiscover {
              trending: Page(page: 1, perPage: 16) { media(type: ANIME, sort: TRENDING_DESC, isAdult: $adultFlag) { $MEDIA_CARD_FIELDS } }
              airing: Page(page: 1, perPage: 20) { media(type: ANIME, status: RELEASING, sort: [TRENDING_DESC, POPULARITY_DESC], isAdult: $adultFlag) { $MEDIA_CARD_FIELDS } }
              popular: Page(page: 1, perPage: 16) { media(type: ANIME, sort: POPULARITY_DESC, isAdult: $adultFlag) { $MEDIA_CARD_FIELDS } }
              topRated: Page(page: 1, perPage: 16) { media(type: ANIME, sort: SCORE_DESC, isAdult: $adultFlag) { $MEDIA_CARD_FIELDS } }
              upcoming: Page(page: 1, perPage: 12) { media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: $adultFlag) { $MEDIA_CARD_FIELDS } }
            }
        """.trimIndent()
        return runCatching {
            val data = queryAniList(query)
            fun listOf(field: String): List<JsonObject> =
                ((data[field] as? JsonObject)?.get("media") as? JsonArray)
                    ?.mapNotNull { (it as? JsonObject)?.let(::mapAniListMedia) }
                    ?: emptyList()
            val trending = listOf("trending")
            val airing = listOf("airing")
            val popular = listOf("popular")
            val topRated = listOf("topRated")
            val upcoming = listOf("upcoming")
            val withBanners = trending.filter { !it["bannerImage"]?.jsonPrimitive?.contentOrNull.isNullOrBlank() }
            val hero = (if (withBanners.size >= 4) withBanners else trending.ifEmpty { popular }).take(8)
            val payload = buildJsonObject {
                put("ok", true)
                put("hero", JsonArray(hero))
                put("trendingDay", JsonArray(trending.ifEmpty { popular }.take(10)))
                put("trendingWeek", JsonArray(airing.ifEmpty { trending }.take(10)))
                put("trendingMonth", JsonArray(popular.take(10)))
                put("airingNow", JsonArray(airing.ifEmpty { trending }))
                put("popular", JsonArray(popular))
                put("topRated", JsonArray(topRated))
                put("upcoming", JsonArray(upcoming))
                put("fetchedAt", now)
            }
            discoverCache[key] = payload to now
            payload
        }.getOrElse { e ->
            discoverCache[key]?.first ?: buildJsonObject {
                put("ok", false)
                put("hero", JsonArray(emptyList()))
                put("trendingDay", JsonArray(emptyList()))
                put("trendingWeek", JsonArray(emptyList()))
                put("trendingMonth", JsonArray(emptyList()))
                put("airingNow", JsonArray(emptyList()))
                put("popular", JsonArray(emptyList()))
                put("topRated", JsonArray(emptyList()))
                put("upcoming", JsonArray(emptyList()))
                put("fetchedAt", now)
                put("error", e.message ?: "Discover failed")
            }
        }
    }

    suspend fun fetchAnimeDetail(anilistId: Int): JsonObject {
        if (anilistId <= 0) return buildJsonObject { put("ok", false); put("error", "Invalid AniList ID") }
        val now = System.currentTimeMillis()
        detailCache[anilistId]?.let { (d, at) -> if (now - at < CACHE_TTL_MS) return buildJsonObject { put("ok", true); put("anime", d) } }
        val query = """
            query LoregateDetail(${'$'}id: Int) {
              Media(id: ${'$'}id, type: ANIME) {
                isAdult
                $MEDIA_CARD_FIELDS
                characters(sort: [ROLE, RELEVANCE], perPage: 12) {
                  edges { role node { id name { full native } image { large medium } } }
                }
                recommendations(sort: RATING_DESC, perPage: 10) {
                  nodes { mediaRecommendation { $MEDIA_CARD_FIELDS isAdult } }
                }
              }
            }
        """.trimIndent()
        return runCatching {
            val data = queryAniList(query, buildJsonObject { put("id", anilistId) })
            val media = data["Media"] as? JsonObject ?: return@runCatching buildJsonObject { put("ok", false); put("error", "Anime not found") }
            val mapped = mapAniListMedia(media)
            detailCache[anilistId] = mapped to now
            buildJsonObject { put("ok", true); put("anime", mapped) }
        }.getOrElse { e ->
            buildJsonObject { put("ok", false); put("error", e.message ?: "Detail failed") }
        }
    }

    suspend fun fetchEpisodeMeta(anilistId: Int): JsonObject = withContext(Dispatchers.IO) {
        if (anilistId <= 0) return@withContext buildJsonObject { put("ok", false); put("episodes", JsonObject(emptyMap())) }
        val now = System.currentTimeMillis()
        epMetaCache[anilistId]?.let { (m, at) -> if (now - at < 30 * 60_000L) return@withContext buildJsonObject { put("ok", true); put("episodes", m) } }
        runCatching {
            val req = Request.Builder()
                .url("https://api.ani.zip/mappings?anilist_id=$anilistId")
                .header("User-Agent", USER_AGENT)
                .header("Accept", "application/json")
                .get()
                .build()
            Net.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use buildJsonObject { put("ok", false); put("episodes", JsonObject(emptyMap())) }
                val root = orbitJson.parseToJsonElement(res.body.string()) as? JsonObject
                val epsObj = root?.get("episodes") as? JsonObject
                val out = buildJsonObject {
                    epsObj?.forEach { (k, v) ->
                        val raw = v as? JsonObject ?: return@forEach
                        val epNo = if (k.all { it.isDigit() } && k.isNotEmpty()) k else raw["episode"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                        if (epNo.isEmpty() || !epNo.all { it.isDigit() }) return@forEach
                        val titleObj = raw["title"] as? JsonObject
                        val title = titleObj?.get("en")?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
                            ?: titleObj?.get("x-jat")?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
                        val overview = raw["overview"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
                        val image = raw["image"]?.jsonPrimitive?.contentOrNull?.takeIf { it.startsWith("http") }
                        val airdate = raw["airdate"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
                        put(epNo, buildJsonObject {
                            put("epNo", epNo)
                            if (title != null) put("title", title)
                            if (overview != null) put("overview", overview)
                            if (image != null) put("image", image)
                            if (airdate != null) put("airdate", airdate)
                        })
                    }
                }
                epMetaCache[anilistId] = out to now
                buildJsonObject { put("ok", true); put("episodes", out) }
            }
        }.getOrElse {
            buildJsonObject { put("ok", false); put("episodes", JsonObject(emptyMap())) }
        }
    }

    // ── Reanime comments ─────────────────────────────────────────────────────

    private fun decodeSvelte(arr: JsonArray, idx: Int, depth: Int = 0): JsonElement {
        if (depth > 8 || idx < 0 || idx >= arr.size) return JsonNull
        val v = arr[idx]
        return when (v) {
            is JsonArray -> JsonArray(v.map { item ->
                val i = (item as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
                if (i != null) decodeSvelte(arr, i, depth + 1) else item
            })
            is JsonObject -> buildJsonObject {
                v.forEach { (k, item) ->
                    val i = (item as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
                    put(k, if (i != null) decodeSvelte(arr, i, depth + 1) else item)
                }
            }
            else -> v
        }
    }

    private fun normTitle(s: String): String = s.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()

    suspend fun fetchComments(
        animeTitle: String,
        epNo: String,
        page: Int = 1,
        sort: String = "top",
        slugOverride: String? = null,
    ): JsonObject = withContext(Dispatchers.IO) {
        val cleanPage = page.coerceAtLeast(1)
        val cleanSort = if (sort == "newest" || sort == "oldest") sort else "top"
        val ep = epNo.trim().ifBlank { "1" }
        runCatching {
            val slug = slugOverride?.takeIf { it.isNotBlank() } ?: resolveReanimeSlug(animeTitle)
                ?: return@runCatching buildJsonObject {
                    put("ok", true); put("total", 0); put("hasMore", false); put("page", cleanPage)
                    put("comments", JsonArray(emptyList()))
                    put("error", "No matching anime found on reanime.cz")
                }
            val url = "https://reanime.cz/api/v1/anime/comments/${enc(slug)}/${enc(ep)}?page=$cleanPage&sort=$cleanSort"
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", USER_AGENT)
                .header("Referer", "https://reanime.cz/watch/$slug?ep=$ep")
                .get()
                .build()
            Net.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@use buildJsonObject {
                        put("ok", false); put("slug", slug); put("total", 0); put("hasMore", false)
                        put("page", cleanPage); put("comments", JsonArray(emptyList())); put("error", "HTTP ${res.code}")
                    }
                }
                val root = orbitJson.parseToJsonElement(res.body.string()) as? JsonObject ?: JsonObject(emptyMap())
                val rawComments = (root["comments"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
                val comments = buildJsonArray {
                    rawComments.forEach { c ->
                        add(buildJsonObject {
                            put("id", c["id"]?.jsonPrimitive?.contentOrNull ?: "")
                            put("author", c["author_display_name"]?.jsonPrimitive?.contentOrNull ?: c["author"]?.jsonPrimitive?.contentOrNull ?: "Anonymous")
                            c["authorPfp"]?.jsonPrimitive?.contentOrNull?.let { put("avatar", it) }
                            c["author_level"]?.jsonPrimitive?.intOrNull?.let { put("level", it) }
                            c["author_role"]?.jsonPrimitive?.contentOrNull?.let { put("role", it) }
                            put("time", c["time"]?.jsonPrimitive?.contentOrNull.orEmpty())
                            put("content", c["content"]?.jsonPrimitive?.contentOrNull.orEmpty())
                            put("likes", c["likes"]?.jsonPrimitive?.intOrNull ?: c["upvotes"]?.jsonPrimitive?.intOrNull ?: 0)
                            put("dislikes", c["dislikes"]?.jsonPrimitive?.intOrNull ?: c["downvotes"]?.jsonPrimitive?.intOrNull ?: 0)
                            put("replyCount", c["reply_count"]?.jsonPrimitive?.intOrNull ?: (c["replies"] as? JsonArray)?.size ?: 0)
                            put("isSpoiler", c["is_spoiler"]?.jsonPrimitive?.booleanOrNull == true || c["spoiler"]?.jsonPrimitive?.booleanOrNull == true)
                        })
                    }
                }
                buildJsonObject {
                    put("ok", true)
                    put("slug", slug)
                    put("total", root["total_comments"]?.jsonPrimitive?.intOrNull ?: root["total_root_comments"]?.jsonPrimitive?.intOrNull ?: rawComments.size)
                    put("hasMore", root["has_more"]?.jsonPrimitive?.booleanOrNull == true)
                    put("page", cleanPage)
                    put("comments", comments)
                }
            }
        }.getOrElse { e ->
            buildJsonObject {
                put("ok", false); put("total", 0); put("hasMore", false); put("page", cleanPage)
                put("comments", JsonArray(emptyList())); put("error", e.message ?: "Comments failed")
            }
        }
    }

    private suspend fun resolveReanimeSlug(animeTitle: String): String? {
        val key = normTitle(animeTitle)
        if (key.isEmpty()) return null
        reanimeSlugCache[key]?.let { return it }
        val raw = runCatching { fetchText("https://reanime.cz/search/__data.json?q=${enc(animeTitle.trim())}") }.getOrNull() ?: return null
        val json = runCatching { orbitJson.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return null
        val dataArr = ((json["nodes"] as? JsonArray)?.getOrNull(1) as? JsonObject)?.get("data") as? JsonArray ?: return null
        val root = decodeSvelte(dataArr, 0) as? JsonObject ?: return null
        val items = ((root["initial"] as? JsonObject)?.get("results") as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        if (items.isEmpty()) return null
        val targetWords = key.split(' ').filter { it.isNotBlank() }.toSet()
        var bestSlug = ""
        var bestScore = -1
        for (it in items) {
            val slug = it["anime_id"]?.jsonPrimitive?.contentOrNull ?: continue
            val tObj = it["title"] as? JsonObject
            val titles = listOfNotNull(
                tObj?.get("english")?.jsonPrimitive?.contentOrNull,
                tObj?.get("romaji")?.jsonPrimitive?.contentOrNull,
                tObj?.get("native")?.jsonPrimitive?.contentOrNull,
            ).map(::normTitle).filter { it.isNotBlank() }
            var score = 0
            for (t in titles) {
                score = when {
                    t == key -> maxOf(score, 1000)
                    t.contains(key) || key.contains(t) -> maxOf(score, 500 - kotlin.math.abs(t.length - key.length))
                    else -> {
                        val words = t.split(' ').filter { it.isNotBlank() }
                        val overlap = words.count { it in targetWords }
                        maxOf(score, overlap * 40 - kotlin.math.abs(words.size - targetWords.size) * 5)
                    }
                }
            }
            if (score > bestScore) {
                bestScore = score
                bestSlug = slug
            }
        }
        val picked = bestSlug.ifBlank { items.first()["anime_id"]?.jsonPrimitive?.contentOrNull.orEmpty() }
        if (picked.isNotBlank()) reanimeSlugCache[key] = picked
        return picked.takeIf { it.isNotBlank() }
    }

    // ── Same-origin WebView media proxy for HLS/TS/MP4/VTT ───────────────────

    data class ProxyResult(val mime: String, val status: Int, val headers: Map<String, String>, val stream: java.io.InputStream)

    fun proxyRequest(route: String, targetUrl: String, referer: String, rangeHeader: String? = null): ProxyResult? {
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) return null
        val ref = referer.ifBlank { "$HIANIME_BASE/" }
        val cors = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cross-Origin-Resource-Policy" to "cross-origin",
        )
        return runCatching {
            if (route == "hls") {
                val req = Request.Builder().url(targetUrl).header("User-Agent", USER_AGENT).header("Referer", ref).get().build()
                val playlist = Net.client.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use null
                    res.body.string()
                } ?: return null
                val baseUrl = URL(targetUrl)
                fun resolve(raw: String): String = runCatching {
                    val c = raw.trim()
                    if (c.startsWith("http://") || c.startsWith("https://")) c else URL(baseUrl, c).toString()
                }.getOrDefault(raw)
                fun proxyUrl(abs: String): String {
                    val r = if (Regex("\\.m3u8(\\?|$)", RegexOption.IGNORE_CASE).containsMatchIn(abs)) "hls" else "seg"
                    return "https://singularity.local/__loregate/$r?url=${enc(abs)}&ref=${enc(ref)}"
                }
                val rewritten = playlist.split(Regex("\\r?\\n")).joinToString("\n") { ln ->
                    val t = ln.trim()
                    when {
                        t.isEmpty() -> ln
                        t.startsWith("#") -> Regex("""URI="([^"]+)"""").replace(ln) { m -> "URI=\"${proxyUrl(resolve(m.groupValues[1]))}\"" }
                        else -> proxyUrl(resolve(t))
                    }
                }
                ProxyResult(
                    "application/vnd.apple.mpegurl",
                    200,
                    cors + ("Cache-Control" to "no-store"),
                    ByteArrayInputStream(rewritten.toByteArray(StandardCharsets.UTF_8)),
                )
            } else {
                val rb = Request.Builder().url(targetUrl).header("User-Agent", USER_AGENT).header("Referer", ref)
                if (!rangeHeader.isNullOrBlank()) rb.header("Range", rangeHeader)
                val resp = Net.client.newCall(rb.get().build()).execute()
                if (!resp.isSuccessful && resp.code != 206) {
                    resp.close()
                    return null
                }
                val ct = resp.header("Content-Type")?.substringBefore(';')?.trim().orEmpty()
                val mime = when (route) {
                    "seg" -> "video/mp2t"
                    "sub" -> "text/vtt"
                    "mp4" -> ct.ifBlank { "video/mp4" }
                    else -> ct.ifBlank { "application/octet-stream" }
                }
                val hdrs = cors.toMutableMap()
                resp.header("Content-Length")?.let { hdrs["Content-Length"] = it }
                resp.header("Content-Range")?.let { hdrs["Content-Range"] = it }
                resp.header("Accept-Ranges")?.let { hdrs["Accept-Ranges"] = it }
                ProxyResult(mime, resp.code, hdrs, resp.body.byteStream())
            }
        }.getOrNull()
    }
}
