package app.sunless.mobile.web

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color as AndroidColor
import android.net.Uri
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
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import app.sunless.mobile.data.Net
import app.sunless.mobile.orbit.JANITOR_WEB_URL
import app.sunless.mobile.orbit.ORBIT_INPAGE_SESSION_PROBE
import app.sunless.mobile.orbit.orbitJson
import app.sunless.mobile.ui.MainViewModel
import app.sunless.mobile.ui.components.Sym
import kotlinx.coroutines.delay
import kotlinx.serialization.builtins.serializer
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.nio.charset.StandardCharsets

private const val LOCAL_ORIGIN = "https://singularity.local"

/**
 * Injected synchronously into <head> of index.html BEFORE Vite's module script runs,
 * so `desktop/src/lib/desk.ts` sees `window.hs` immediately at import time.
 */
private const val HS_BRIDGE_HEAD_SCRIPT = """
<script>
(function() {
  document.documentElement.setAttribute('data-platform', 'android');
  document.documentElement.setAttribute('data-layout', 'phone');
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

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SingularityWebShell(
    vm: MainViewModel,
    activeTab: String = "orbit:discover",
) {
    val ctx = LocalContext.current
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var loginRequest by remember { mutableStateOf<Pair<Boolean, (String?) -> Unit>?>(null) }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val initialTab = remember { activeTab }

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
            onRequestOrbitLogin = { fresh, cb -> loginRequest = fresh to cb },
        )
    }

    LaunchedEffect(activeTab, webViewRef) {
        val wv = webViewRef ?: return@LaunchedEffect
        val tabJs = orbitJson.encodeToString(String.serializer(), activeTab)
        wv.evaluateJavascript("window.__hsNavigate && window.__hsNavigate($tabJs);", null)
    }

    DisposableEffect(bridge) {
        onDispose { bridge.dispose() }
    }

    BackHandler(enabled = loginRequest == null) {
        webViewRef?.evaluateJavascript("window.__hsBack ? window.__hsBack() : false;") { res ->
            if (res != "true" && webViewRef?.canGoBack() == true) {
                webViewRef?.goBack()
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF080807))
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
                    setBackgroundColor(AndroidColor.parseColor("#080807"))
                    WebView.setWebContentsDebuggingEnabled(true)
                    CookieManager.getInstance().setAcceptCookie(true)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        mediaPlaybackRequiresUserGesture = false
                        allowFileAccess = false
                        allowContentAccess = true
                        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                        textZoom = 100
                    }
                    addJavascriptInterface(bridge, "__androidHs")
                    webChromeClient = object : WebChromeClient() {
                        override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                            Log.i("SingularityWeb", "${cm.messageLevel()}: ${cm.message()} (${cm.sourceId()}:${cm.lineNumber()})")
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
                    webViewClient = SingularityAssetWebViewClient(context.applicationContext, initialTab)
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
) : WebViewClient() {

    override fun onPageFinished(view: WebView, url: String?) {
        super.onPageFinished(view, url)
        view.evaluateJavascript(
            "(function(){var r=document.getElementById('root');return 'rootLen='+(r?r.innerHTML.length:-1)+' w='+window.innerWidth+' h='+window.innerHeight+' hs='+(!!window.hs);})()",
        ) { info ->
            Log.i("SingularityWeb", "onPageFinished url=$url $info")
        }
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.e("SingularityWeb", "onRenderProcessGone didCrash=${detail.didCrash()}")
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url ?: return null
        val host = uri.host?.lowercase().orEmpty()

        // 1) Serve local built desktop/dist bundle + LoreGate Anime proxy + Bio assets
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
        Log.e("SingularityWeb", "WebResourceError ${error.errorCode} ${error.description} url=${request.url}")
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
                val tabInitScript = "<script>window.__hsInitialTab=${orbitJson.encodeToString(String.serializer(), initialTab)};</script>"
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
            Log.w("SingularityWeb", "Asset miss: $assetPath (${t.message})")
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
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36")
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
@Composable
private fun OrbitWebLoginOverlay(
    freshAccount: Boolean,
    onCaptured: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var wvRef by remember { mutableStateOf<WebView?>(null) }
    var done by remember { mutableStateOf(false) }

    LaunchedEffect(wvRef) {
        val wv = wvRef ?: return@LaunchedEffect
        if (freshAccount) delay(1500)
        while (!done) {
            delay(1600)
            wv.evaluateJavascript(ORBIT_INPAGE_SESSION_PROBE) { raw ->
                if (!done && raw != null && raw != "null" && raw.length > 40) {
                    val unquoted = runCatching {
                        orbitJson.decodeFromString(String.serializer(), raw)
                    }.getOrDefault(raw)
                    if (unquoted.contains("access_token")) {
                        done = true
                        onCaptured(unquoted)
                    }
                }
            }
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF080807))
                .statusBarsPadding()
                .navigationBarsPadding(),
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
                    Text("Sign in to JanitorAI", color = Color(0xFFF2F0EA), style = MaterialTheme.typography.titleMedium)
                }
            }
            HorizontalDivider(thickness = 0.5.dp, color = Color(0xFF222220))
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    WebView(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        val cm = CookieManager.getInstance()
                        cm.setAcceptCookie(true)
                        cm.setAcceptThirdPartyCookies(this, true)
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                        webViewClient = WebViewClient()
                        wvRef = this
                        loadUrl(JANITOR_WEB_URL)
                    }
                },
            )
        }
    }
}
