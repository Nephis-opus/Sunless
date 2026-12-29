package app.sunless.mobile.web

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Message
import android.util.Base64
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.Net
import app.sunless.mobile.orbit.JANITOR_WEB_URL
import app.sunless.mobile.orbit.ORBIT_INPAGE_SESSION_PROBE
import app.sunless.mobile.orbit.orbitJson
import app.sunless.mobile.orbit.parseJanitorSessionInput
import app.sunless.mobile.ui.MainViewModel
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.Sym
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.serializer
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

private const val LOCAL_ORIGIN = "https://singularity.local"
private const val ORBIT_CHROME_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

private val JANITOR_HOST_RE = Regex("(?:^|\\.)(?:janitorai\\.com|jani\\.com)$", RegexOption.IGNORE_CASE)
private val JANITOR_COOKIE_ORIGINS = listOf(
    "https://janitorai.com",
    "https://www.janitorai.com",
    "https://jani.com",
    "https://www.jani.com",
)

/**
 * Injected synchronously into <head> of index.html BEFORE Vite's module script runs,
 * so `desktop/src/lib/desk.ts` sees `window.hs` immediately at import time.
 */
private const val HS_BRIDGE_HEAD_SCRIPT = """
<script>
(function() {
  document.documentElement.setAttribute('data-platform', 'android');
  document.documentElement.setAttribute('data-layout', 'phone');
  if (window.__hsInitialTheme) {
    document.documentElement.setAttribute('data-theme', window.__hsInitialTheme);
  }
  var pending = Object.create(null);
  var listeners = Object.create(null);
  var seq = 0;

  window.__hsResolveId = function(id, ok) {
    var entry = pending[id];
    if (!entry) return;
    delete pending[id];
    var val = null;
    try {
      var raw = window.__androidHs.takeResult(id);
      val = raw ? JSON.parse(raw) : null;
    } catch (e) {
      entry.reject(e);
      return;
    }
    if (ok) entry.resolve(val);
    else entry.reject(new Error(typeof val === 'string' ? val : 'Bridge call failed'));
  };

  window.__hsResolve = function(id, ok, val) {
    var entry = pending[id];
    if (!entry) return;
    delete pending[id];
    if (ok) entry.resolve(val);
    else entry.reject(new Error(typeof val === 'string' ? val : 'Bridge call failed'));
  };

  window.__hsEmit = function(channel, val) {
    var set = listeners[channel];
    if (!set) return;
    set.forEach(function(fn) { try { fn(val); } catch (e) { console.error(e); } });
  };

  window.hs = {
    platform: 'android',
    call: function(channel) {
      var args = Array.prototype.slice.call(arguments, 1);
      var id = 'req_' + (++seq);
      return new Promise(function(resolve, reject) {
        pending[id] = { resolve: resolve, reject: reject };
        try {
          window.__androidHs.invoke(id, String(channel), JSON.stringify(args));
        } catch (e) {
          delete pending[id];
          reject(e);
        }
      });
    },
    on: function(channel, fn) {
      if (!listeners[channel]) listeners[channel] = new Set();
      listeners[channel].add(fn);
      return function() { listeners[channel] && listeners[channel].delete(fn); };
    },
    pathOf: function() { return ''; }
  };
  window.addEventListener('error', function(e) {
    console.error('[HS_ERR]', e.message, e.filename, e.lineno);
  });
  window.addEventListener('unhandledrejection', function(e) {
    console.error('[HS_REJ]', e.reason && (e.reason.stack || e.reason.message || String(e.reason)));
  });
})();
</script>
"""

/** Surgically clears ONLY JanitorAI / jani.com cookies (preserving Kimi & Google account chooser). */
private fun clearJanitorCookiesOnly() {
    runCatching {
        val cm = CookieManager.getInstance()
        val domainMap = listOf(
            "https://janitorai.com" to listOf(null, ".janitorai.com", "janitorai.com", "www.janitorai.com"),
            "https://www.janitorai.com" to listOf(null, ".janitorai.com", "www.janitorai.com"),
            "https://jani.com" to listOf(null, ".jani.com", "jani.com", "www.jani.com"),
            "https://www.jani.com" to listOf(null, ".jani.com", "www.jani.com"),
        )
        for ((origin, domains) in domainMap) {
            val raw = cm.getCookie(origin).orEmpty()
            for (part in raw.split(';')) {
                val eq = part.indexOf('=')
                if (eq <= 0) continue
                val name = part.substring(0, eq).trim()
                if (name.isEmpty()) continue
                // Keep Cloudflare cf_clearance so Turnstile doesn't force extra challenges
                if (name.equals("cf_clearance", ignoreCase = true)) continue
                for (dom in domains) {
                    val domPart = if (dom != null) "; Domain=$dom" else ""
                    cm.setCookie(origin, "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/$domPart; Secure")
                    cm.setCookie(origin, "$name=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/$domPart")
                }
            }
        }
        cm.flush()
    }
}

/**
 * Extracts Supabase chunked auth-token cookies from CookieManager as a fallback alongside localStorage,
 * matching PC desktop/electron/main.ts `extractFromAuthWindow`.
 */
private fun extractSupabaseCookieSession(url: String): String? {
    val cm = CookieManager.getInstance()
    val rawHeader = runCatching { cm.getCookie(url) }.getOrNull().orEmpty()
    if (rawHeader.isBlank()) return null
    val chunks = rawHeader.split(';')
        .mapNotNull { part ->
            val eq = part.indexOf('=')
            if (eq <= 0) return@mapNotNull null
            val name = part.substring(0, eq).trim()
            val value = part.substring(eq + 1).trim()
            if (name.contains("auth-token", ignoreCase = true) &&
                !name.contains("verifier", ignoreCase = true) &&
                !name.contains("flow", ignoreCase = true) &&
                value.isNotEmpty()
            ) {
                name to value
            } else {
                null
            }
        }
        .sortedBy { it.first }
    if (chunks.isEmpty()) return null
    var joined = runCatching { URLDecoder.decode(chunks.joinToString("") { it.second }, "UTF-8") }
        .getOrDefault(chunks.joinToString("") { it.second })
    if (joined.startsWith("base64-")) {
        val b64 = joined.removePrefix("base64-").replace('-', '+').replace('_', '/')
        joined = runCatching {
            String(Base64.decode(b64, Base64.DEFAULT), StandardCharsets.UTF_8)
        }.getOrDefault(joined)
    }
    return joined.takeIf { it.isNotBlank() }
}

private fun isFreshValidJanitorSession(raw: String): Boolean {
    val parsed = parseJanitorSessionInput(raw) ?: return false
    if (parsed.accessToken.isBlank()) return false
    val nowSec = System.currentTimeMillis() / 1000L
    // Reject already-expired or <60s remaining leftover tokens (matches PC main.ts guardrail)
    if (parsed.expiresAtSec > 0L && parsed.expiresAtSec <= nowSec + 60L) return false
    return true
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SingularityWebShell(
    vm: MainViewModel,
    activeTab: String = "orbit:discover",
) {
    val ctx = LocalContext.current
    val appSettings = LocalS.current
    val themeName = if (appSettings.isDark) "dark" else "light"
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var loginRequest by remember { mutableStateOf<Pair<Boolean, (String?) -> Unit>?>(null) }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val initialTab = remember { activeTab }
    val initialTheme = remember { themeName }
    val orbitAction by vm.orbitActionEvent.collectAsStateWithLifecycle()

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent(),
    ) { uri ->
        val cb = filePathCallback
        filePathCallback = null
        cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    }

    val bridge = remember(vm) {
        AndroidHsBridge(
            context = ctx.applicationContext,
            vm = vm,
            webViewProvider = { webViewRef },
            onRequestOrbitLogin = { fresh, cb ->
                if (loginRequest != null) {
                    cb(null)
                } else {
                    loginRequest = fresh to cb
                }
            },
        )
    }

    LaunchedEffect(activeTab, webViewRef) {
        val wv = webViewRef ?: return@LaunchedEffect
        val tabJs = orbitJson.encodeToString(String.serializer(), activeTab)
        wv.evaluateJavascript("window.__hsNavigate && window.__hsNavigate($tabJs);", null)
    }

    LaunchedEffect(themeName, webViewRef) {
        val wv = webViewRef ?: return@LaunchedEffect
        val tJs = orbitJson.encodeToString(String.serializer(), themeName)
        wv.evaluateJavascript("window.__hsSetTheme && window.__hsSetTheme($tJs);", null)
    }

    LaunchedEffect(orbitAction, webViewRef) {
        val evt = orbitAction ?: return@LaunchedEffect
        val wv = webViewRef ?: return@LaunchedEffect
        vm.consumeOrbitAction(evt.first)
        val actJs = orbitJson.encodeToString(String.serializer(), evt.second)
        wv.evaluateJavascript("window.__hsOrbitAction && window.__hsOrbitAction($actJs);", null)
    }

    DisposableEffect(bridge) {
        onDispose { bridge.dispose() }
    }

    BackHandler(enabled = loginRequest == null) {
        val wv = webViewRef
        if (wv == null) {
            vm.setTab("room")
            return@BackHandler
        }
        wv.evaluateJavascript("window.__hsBack ? window.__hsBack() : false;") { res ->
            if (res == "true") return@evaluateJavascript
            if (activeTab != "orbit:discover" && activeTab.startsWith("orbit:")) {
                vm.setTab("orbit:discover")
            } else {
                vm.setTab("room")
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .navigationBarsPadding()
            .imePadding(),
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                WebView(context).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    setBackgroundColor(if (appSettings.isDark) AndroidColor.parseColor("#080807") else AndroidColor.parseColor("#F5F4F0"))
                    isVerticalScrollBarEnabled = false
                    isHorizontalScrollBarEnabled = false
                    overScrollMode = WebView.OVER_SCROLL_NEVER
                    WebView.setWebContentsDebuggingEnabled(true)
                    CookieManager.getInstance().setAcceptCookie(true)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                    this.settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        mediaPlaybackRequiresUserGesture = false
                        allowFileAccess = false
                        allowContentAccess = true
                        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                        textZoom = 100
                        userAgentString = ORBIT_CHROME_UA
                    }
                    addJavascriptInterface(bridge, "__androidHs")
                    webChromeClient = object : WebChromeClient() {
                        override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                            Log.i("SunlessWeb", "${cm.messageLevel()}: ${cm.message()} (${cm.sourceId()}:${cm.lineNumber()})")
                            return true
                        }

                        override fun onShowFileChooser(
                            webView: WebView?,
                            callback: ValueCallback<Array<Uri>>?,
                            params: FileChooserParams?,
                        ): Boolean {
                            filePathCallback?.onReceiveValue(null)
                            filePathCallback = callback
                            val mime = params?.acceptTypes?.firstOrNull { it.isNotBlank() } ?: "*/*"
                            return runCatching {
                                filePickerLauncher.launch(if (mime.contains("/")) mime else "image/*")
                                true
                            }.getOrElse {
                                filePathCallback = null
                                false
                            }
                        }
                    }
                    webViewClient = SingularityAssetWebViewClient(
                        appCtx = context.applicationContext,
                        initialTab = initialTab,
                        initialTheme = initialTheme,
                        onPageReady = { bridge.emitCurrentAccessStatus() },
                    )
                    webViewRef = this
                    loadUrl("$LOCAL_ORIGIN/index.html")
                }
            },
        )
    }

    loginRequest?.let { (fresh, cb) ->
        OrbitWebLoginOverlay(
            freshAccount = fresh,
            onCaptured = { raw ->
                loginRequest = null
                cb(raw)
            },
            onDismiss = {
                loginRequest = null
                cb(null)
            },
        )
    }
}

private class SingularityAssetWebViewClient(
    private val appCtx: Context,
    private val initialTab: String,
    private val initialTheme: String,
    private val onPageReady: () -> Unit = {},
) : WebViewClient() {

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val uri = request?.url ?: return false
        val host = uri.host?.lowercase().orEmpty()
        if (host == "singularity.local") return false
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme == "http" || scheme == "https") {
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                appCtx.startActivity(intent)
            }
            return true
        }
        return true
    }

    override fun onPageFinished(view: WebView, url: String?) {
        super.onPageFinished(view, url)
        onPageReady()
        view.evaluateJavascript(
            "(function(){var r=document.getElementById('root');return 'rootLen='+(r?r.innerHTML.length:-1)+' w='+window.innerWidth+' h='+window.innerHeight+' hs='+(!!window.hs)+' plat='+document.documentElement.dataset.platform;})()",
        ) { info ->
            Log.i("SunlessWeb", "onPageFinished url=$url $info")
        }
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.e("SunlessWeb", "onRenderProcessGone didCrash=${detail.didCrash()}")
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url ?: return null
        val host = uri.host?.lowercase().orEmpty()

        // 1) Serve local built desktop/out/renderer bundle + LoreGate Anime proxy
        if (host == "singularity.local") {
            val path = uri.path.orEmpty()
            if (path.startsWith("/__loregate/")) {
                val route = path.removePrefix("/__loregate/").substringBefore('/')
                val targetUrl = uri.getQueryParameter("url").orEmpty()
                val ref = uri.getQueryParameter("ref").orEmpty()
                val range = request.requestHeaders?.get("Range") ?: request.requestHeaders?.get("range")
                val proxied = app.sunless.mobile.orbit.LoregateAnimeClient.proxyRequest(route, targetUrl, ref, range)
                if (proxied != null) {
                    return WebResourceResponse(
                        proxied.mime,
                        if (route == "hls" || route == "sub") "utf-8" else null,
                        proxied.status,
                        if (proxied.status == 206) "Partial Content" else "OK",
                        proxied.headers,
                        proxied.stream,
                    )
                }
                return WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            if (path.startsWith("/__bio_asset/")) {
                return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            return serveLocalAsset(uri)
        }

        // 2) Proxy Janitor/Ella CDN media via Net.client (Cloudflare DoH + no Referer)
        if (host.endsWith("janitorai.com") || host.endsWith("jani.com")) {
            val path = uri.path?.lowercase().orEmpty()
            val isMedia = path.endsWith(".webp") || path.endsWith(".jpg") || path.endsWith(".jpeg") ||
                path.endsWith(".png") || path.endsWith(".gif") || host.startsWith("ella.") || host.startsWith("pics.")
            if (isMedia) {
                return proxyMediaViaDoh(uri.toString())
            }
        }
        return null
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        Log.e("SunlessWeb", "WebResourceError ${error.errorCode} ${error.description} url=${request.url}")
    }

    private fun serveLocalAsset(uri: Uri): WebResourceResponse {
        val rawPath = uri.path.orEmpty().trimStart('/').ifBlank { "index.html" }
        val assetPath = "web/$rawPath"
        return try {
            if (rawPath == "index.html") {
                val rawHtml = appCtx.assets.open(assetPath).bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
                val html = rawHtml
                    .replace(
                        Regex("<meta[^>]*http-equiv\\s*=\\s*[\"']Content-Security-Policy[\"'][^>]*>", RegexOption.IGNORE_CASE),
                        "",
                    )
                    .replace(" crossorigin ", " ")
                    .replace(" crossorigin>", ">")
                val tabInitScript =
                    "<script>window.__hsInitialTab=${orbitJson.encodeToString(String.serializer(), initialTab)};window.__hsInitialTheme=${orbitJson.encodeToString(String.serializer(), initialTheme)};</script>"
                val injected = if (html.contains("<head>")) {
                    html.replaceFirst("<head>", "<head>\n$tabInitScript\n$HS_BRIDGE_HEAD_SCRIPT")
                } else {
                    tabInitScript + HS_BRIDGE_HEAD_SCRIPT + html
                }
                WebResourceResponse(
                    "text/html",
                    "utf-8",
                    200,
                    "OK",
                    mapOf(
                        "Cache-Control" to "no-cache",
                        "Access-Control-Allow-Origin" to "*",
                    ),
                    ByteArrayInputStream(injected.toByteArray(StandardCharsets.UTF_8)),
                )
            } else {
                val stream = appCtx.assets.open(assetPath)
                WebResourceResponse(
                    mimeFor(rawPath),
                    if (isTextMime(rawPath)) "utf-8" else null,
                    200,
                    "OK",
                    mapOf(
                        "Cache-Control" to "public, max-age=31536000",
                        "Access-Control-Allow-Origin" to "*",
                        "Cross-Origin-Resource-Policy" to "cross-origin",
                    ),
                    stream,
                )
            }
        } catch (t: Throwable) {
            Log.w("SunlessWeb", "Asset miss: $assetPath (${t.message})")
            if (!rawPath.contains(".")) {
                return serveLocalAsset(Uri.parse("$LOCAL_ORIGIN/index.html"))
            }
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }
    }

    private fun proxyMediaViaDoh(url: String): WebResourceResponse? {
        return runCatching {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", ORBIT_CHROME_UA)
                .build()
            val resp = Net.client.newCall(req).execute()
            if (!resp.isSuccessful) {
                resp.close()
                return null
            }
            val bytes = resp.body.bytes()
            val ct = resp.header("Content-Type")?.substringBefore(';')?.trim() ?: mimeFor(url)
            resp.close()
            WebResourceResponse(
                ct,
                null,
                200,
                "OK",
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Cross-Origin-Resource-Policy" to "cross-origin",
                ),
                ByteArrayInputStream(bytes),
            )
        }.getOrNull()
    }

    private fun mimeFor(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "application/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "woff2" -> "font/woff2"
        "woff" -> "font/woff"
        "ttf" -> "font/ttf"
        "otf" -> "font/otf"
        "m3u8" -> "application/vnd.apple.mpegurl"
        "mp4" -> "video/mp4"
        "vtt" -> "text/vtt"
        "wasm" -> "application/wasm"
        else -> "application/octet-stream"
    }

    private fun isTextMime(path: String): Boolean =
        path.substringAfterLast('.', "").lowercase() in setOf("html", "htm", "js", "mjs", "css", "json", "svg")
}

@SuppressLint("SetJavaScriptEnabled")
private fun configureOrbitLoginWebView(wv: WebView) {
    wv.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        useWideViewPort = true
        loadWithOverviewMode = true
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        javaScriptCanOpenWindowsAutomatically = true
        setSupportMultipleWindows(true)
        userAgentString = ORBIT_CHROME_UA
    }
    CookieManager.getInstance().apply {
        setAcceptCookie(true)
        setAcceptThirdPartyCookies(wv, true)
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun OrbitWebLoginOverlay(
    freshAccount: Boolean,
    onCaptured: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val mainWvRef = remember { AtomicReference<WebView?>(null) }
    val popupWvRef = remember { AtomicReference<WebView?>(null) }
    val capturedRef = remember { AtomicBoolean(false) }
    val clearedStorageRef = remember { AtomicBoolean(!freshAccount) }
    var loadProgress by remember { mutableIntStateOf(0) }

    fun tryAcceptSession(raw: String) {
        if (capturedRef.get()) return
        if (!isFreshValidJanitorSession(raw)) return
        if (capturedRef.compareAndSet(false, true)) {
            onCaptured(raw)
        }
    }

    LaunchedEffect(Unit) {
        if (freshAccount) {
            withContext(Dispatchers.IO) { clearJanitorCookiesOnly() }
        }
        mainWvRef.get()?.loadUrl("$JANITOR_WEB_URL/login")

        while (isActive && !capturedRef.get()) {
            delay(900L)
            if (capturedRef.get()) break
            val wv = mainWvRef.get() ?: continue
            val curUrl = wv.url.orEmpty()
            val host = runCatching { Uri.parse(curUrl).host.orEmpty() }.getOrDefault("")
            if (!JANITOR_HOST_RE.containsMatchIn(host)) continue

            // 1. Probe localStorage (ORBIT_INPAGE_SESSION_PROBE)
            wv.evaluateJavascript(ORBIT_INPAGE_SESSION_PROBE) { raw ->
                if (!capturedRef.get() && raw != null && raw != "null" && raw.length > 40) {
                    val unquoted = runCatching {
                        orbitJson.decodeFromString(String.serializer(), raw)
                    }.getOrDefault(raw)
                    tryAcceptSession(unquoted)
                }
            }

            // 2. Fallback: chunked Supabase auth-token cookies from CookieManager
            if (!capturedRef.get()) {
                val fromCookie = withContext(Dispatchers.IO) { extractSupabaseCookieSession(curUrl) }
                if (fromCookie != null) {
                    tryAcceptSession(fromCookie)
                }
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            runCatching { popupWvRef.getAndSet(null)?.apply { stopLoading(); destroy() } }
            runCatching { mainWvRef.getAndSet(null)?.apply { stopLoading(); destroy() } }
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF080807))
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    IconButton(onClick = onDismiss) {
                        Icon(Sym.Close, contentDescription = "Close", tint = Color(0xFFF2F0EA))
                    }
                    Text("Sign in with JanitorAI", color = Color(0xFFF2F0EA), style = MaterialTheme.typography.titleMedium)
                }
                IconButton(onClick = { mainWvRef.get()?.reload() }) {
                    Icon(Sym.Refresh, contentDescription = "Reload", tint = Color(0xFFF2F0EA))
                }
            }
            if (loadProgress in 1..99) {
                LinearProgressIndicator(
                    progress = { loadProgress / 100f },
                    modifier = Modifier.fillMaxWidth().height(2.dp),
                    color = Color(0xFFF2F0EA),
                    trackColor = Color(0xFF222220),
                )
            } else {
                HorizontalDivider(thickness = 0.5.dp, color = Color(0xFF222220))
            }
            AndroidView(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                factory = { ctx ->
                    val frame = FrameLayout(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                    }
                    val mainWv = WebView(ctx).apply {
                        layoutParams = FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        configureOrbitLoginWebView(this)
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                                val s = request?.url?.scheme?.lowercase().orEmpty()
                                return s != "https" && s != "http" && s != "about"
                            }

                            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                                super.onPageStarted(view, url, favicon)
                                val host = runCatching { Uri.parse(url).host.orEmpty() }.getOrDefault("")
                                if (JANITOR_HOST_RE.containsMatchIn(host) && clearedStorageRef.compareAndSet(false, true)) {
                                    view?.evaluateJavascript("try{localStorage.clear();sessionStorage.clear();}catch(e){}", null)
                                }
                            }
                        }
                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                loadProgress = newProgress
                            }

                            override fun onCreateWindow(
                                view: WebView?,
                                isDialog: Boolean,
                                isUserGesture: Boolean,
                                resultMsg: Message?,
                            ): Boolean {
                                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                                popupWvRef.getAndSet(null)?.let { old ->
                                    frame.removeView(old)
                                    old.destroy()
                                }
                                val child = WebView(ctx).apply {
                                    layoutParams = FrameLayout.LayoutParams(
                                        ViewGroup.LayoutParams.MATCH_PARENT,
                                        ViewGroup.LayoutParams.MATCH_PARENT,
                                    )
                                    configureOrbitLoginWebView(this)
                                    webViewClient = object : WebViewClient() {
                                        override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                                            val s = req?.url?.scheme?.lowercase().orEmpty()
                                            return s != "https" && s != "http" && s != "about"
                                        }
                                    }
                                    webChromeClient = object : WebChromeClient() {
                                        override fun onProgressChanged(v: WebView?, p: Int) {
                                            loadProgress = p
                                        }
                                        override fun onCloseWindow(window: WebView?) {
                                            val w = window ?: return
                                            frame.removeView(w)
                                            if (popupWvRef.get() === w) popupWvRef.set(null)
                                            w.destroy()
                                        }
                                    }
                                }
                                popupWvRef.set(child)
                                frame.addView(child)
                                transport.webView = child
                                resultMsg.sendToTarget()
                                return true
                            }

                            override fun onCloseWindow(window: WebView?) {
                                val w = window ?: return
                                if (w !== mainWvRef.get()) {
                                    frame.removeView(w)
                                    if (popupWvRef.get() === w) popupWvRef.set(null)
                                    w.destroy()
                                }
                            }
                        }
                    }
                    mainWvRef.set(mainWv)
                    frame.addView(mainWv)
                    frame
                },
            )
        }
    }
}
