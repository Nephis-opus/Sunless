package app.sunless.mobile.ui.screens

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.annotation.Keep
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.sunless.mobile.data.CookieParser
import app.sunless.mobile.engine.KimiEngine
import app.sunless.mobile.ui.components.BrandMark
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.brandMonochromeTint
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.net.URLDecoder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

private const val KIMI_SIGNIN_URL = "https://www.kimi.ai/"
private const val KIMI_CHROME_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

private val KIMI_ORIGINS = listOf(
    "https://www.kimi.ai",
    "https://kimi.ai",
    "https://www.kimi.com",
    "https://kimi.com",
    "https://auth.kimi.com",
)

private val KNOWN_KIMI_COOKIE_NAMES = listOf(
    "kimi_refresh_token",
    "refresh_token",
    "kimi-auth",
    "access_token",
    "kimi_access_token",
    "session_id",
    "sid",
)

private val JWT_RE = Regex("^eyJ[A-Za-z0-9_-]+\\.eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$")
private val VISITOR_SCOPE_RE = Regex("visitor|guest|anon", RegexOption.IGNORE_CASE)
private val REFRESH_COOKIE_NAME_RE = Regex("^(?:kimi[-_]?refresh[-_]?token|refresh[-_]?token|refreshToken)$", RegexOption.IGNORE_CASE)

/**
 * Clears ONLY Kimi cookies so stacking multiple Kimi accounts always starts logged out of Kimi
 * while preserving Orbit / JanitorAI and Google account chooser cookies.
 */
private fun clearKimiCookiesOnly() {
    runCatching {
        val cm = CookieManager.getInstance()
        val seenNames = linkedSetOf<String>()
        seenNames.addAll(KNOWN_KIMI_COOKIE_NAMES)
        for (origin in KIMI_ORIGINS) {
            val raw = cm.getCookie(origin).orEmpty()
            for (part in raw.split(';')) {
                val eq = part.indexOf('=')
                if (eq > 0) {
                    val name = part.substring(0, eq).trim()
                    if (name.isNotEmpty()) seenNames.add(name)
                }
            }
        }
        val expireDomains = listOf(
            "https://www.kimi.ai" to listOf(null, ".kimi.ai", "www.kimi.ai", "kimi.ai"),
            "https://kimi.ai" to listOf(null, ".kimi.ai", "kimi.ai"),
            "https://www.kimi.com" to listOf(null, ".kimi.com", "www.kimi.com", "kimi.com"),
            "https://kimi.com" to listOf(null, ".kimi.com", "kimi.com"),
            "https://auth.kimi.com" to listOf(null, ".kimi.com", "auth.kimi.com"),
        )
        for ((origin, domains) in expireDomains) {
            for (name in seenNames) {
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

private fun isUsableKimiRefreshJwt(
    raw: String,
    fromAuthRpc: Boolean,
    explicitKey: Boolean,
    rejectedTokens: Set<String>,
): String? {
    val tok = KimiEngine.cleanKimiToken(raw)
    if (!JWT_RE.matches(tok)) return null
    if (tok in rejectedTokens) return null
    val jwt = CookieParser.decodeJwtPayload(tok) ?: return null
    val typ = jwt["typ"]?.jsonPrimitive?.contentOrNull?.lowercase()
    if (typ == "access") return null
    val exp = jwt["exp"]?.jsonPrimitive?.longOrNull ?: 0L
    if (exp > 0L && exp * 1000L < System.currentTimeMillis()) return null
    if (jwt["is_visitor"]?.jsonPrimitive?.booleanOrNull == true ||
        jwt["visitor"]?.jsonPrimitive?.booleanOrNull == true ||
        jwt["anonymous"]?.jsonPrimitive?.booleanOrNull == true ||
        jwt["is_anonymous"]?.jsonPrimitive?.booleanOrNull == true ||
        jwt["guest"]?.jsonPrimitive?.booleanOrNull == true
    ) {
        return null
    }
    val scope = jwt["scope"]?.jsonPrimitive?.contentOrNull.orEmpty()
    if (scope.isNotBlank() && VISITOR_SCOPE_RE.containsMatchIn(scope)) return null
    if (!fromAuthRpc) {
        val sub = jwt["sub"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        val absId = jwt["abstract_user_id"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (sub.isEmpty() && absId.isEmpty()) return null
        if (typ != "refresh" && !explicitKey) return null
    }
    return tok
}

private fun scanKimiCookies(rejectedTokens: Set<String>): String? {
    val cm = CookieManager.getInstance()
    var fallback: String? = null
    for (origin in KIMI_ORIGINS) {
        val cookieHeader = runCatching { cm.getCookie(origin) }.getOrNull().orEmpty()
        if (cookieHeader.isBlank()) continue
        for (part in cookieHeader.split(';')) {
            val eq = part.indexOf('=')
            if (eq <= 0) continue
            val name = part.substring(0, eq).trim()
            val rawVal = part.substring(eq + 1).trim()
            if (rawVal.isEmpty()) continue
            val decoded = runCatching { URLDecoder.decode(rawVal, "UTF-8") }.getOrDefault(rawVal)
            if (REFRESH_COOKIE_NAME_RE.matches(name)) {
                val ok = isUsableKimiRefreshJwt(decoded, fromAuthRpc = false, explicitKey = true, rejectedTokens = rejectedTokens)
                if (ok != null) return ok
            } else if (decoded.startsWith("eyJ") && fallback == null) {
                fallback = isUsableKimiRefreshJwt(decoded, fromAuthRpc = false, explicitKey = false, rejectedTokens = rejectedTokens)
            }
        }
    }
    return fallback
}

private const val KIMI_HOOK_JS = """
(function() {
  if (window.__slKimiHooked) return;
  window.__slKimiHooked = true;
  var KEY_RE = /^(?:refresh_token|refreshToken|kimi[-_]?refresh[-_]?token)$/i;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function scanObj(val, depth) {
    if (!val || typeof val !== 'object' || depth > 4) return;
    if (Array.isArray(val)) {
      for (var i = 0; i < val.length; i++) scanObj(val[i], depth + 1);
      return;
    }
    var keys = Object.keys(val);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var v = val[key];
      if (typeof v === 'string') {
        if (KEY_RE.test(key) && v.indexOf('eyJ') >= 0) {
          try { window.KimiAuthBridge && window.KimiAuthBridge.onToken(v, true); } catch(e) {}
        } else if (/^email$/i.test(key) && EMAIL_RE.test(v.trim())) {
          try { window.KimiAuthBridge && window.KimiAuthBridge.onEmail(v.trim()); } catch(e) {}
        }
      } else if (v && typeof v === 'object') {
        scanObj(v, depth + 1);
      }
    }
  }
  function inspectText(text) {
    if (!text || text.indexOf('eyJ') < 0) return;
    try { scanObj(JSON.parse(text), 0); } catch(e) {}
  }
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function() {
      return origFetch.apply(this, arguments).then(function(resp) {
        try {
          var ct = (resp.headers && resp.headers.get('content-type')) || '';
          if (ct.indexOf('json') >= 0 || ct.indexOf('text') >= 0) {
            resp.clone().text().then(inspectText).catch(function(){});
          }
        } catch(e) {}
        return resp;
      });
    };
  }
  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m, u) {
    this.__slUrl = u;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', function() {
      try {
        if (typeof this.responseText === 'string') inspectText(this.responseText);
      } catch(e) {}
    });
    return origSend.apply(this, arguments);
  };
})();
"""

private const val KIMI_STORAGE_SCAN_JS = """
(function() {
  var KEY_RE = /^(?:refresh_token|refreshToken|kimi[-_]?refresh[-_]?token)$/i;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function scanVal(v, explicit) {
    if (!v || typeof v !== 'string') return;
    var trimmed = v.trim();
    if (trimmed.indexOf('eyJ') === 0 && trimmed.split('.').length === 3) {
      try { window.KimiAuthBridge && window.KimiAuthBridge.onToken(trimmed, !!explicit); } catch(e) {}
      return;
    }
    if ((trimmed[0] === '{' || trimmed[0] === '[') && trimmed.indexOf('eyJ') >= 0) {
      try {
        var parsed = JSON.parse(trimmed);
        (function walk(obj, d) {
          if (!obj || typeof obj !== 'object' || d > 4) return;
          if (Array.isArray(obj)) { for (var i = 0; i < obj.length; i++) walk(obj[i], d + 1); return; }
          Object.keys(obj).forEach(function(k) {
            var x = obj[k];
            if (typeof x === 'string') {
              if (KEY_RE.test(k) && x.indexOf('eyJ') >= 0) {
                try { window.KimiAuthBridge && window.KimiAuthBridge.onToken(x, true); } catch(e) {}
              } else if (/^email$/i.test(k) && EMAIL_RE.test(x.trim())) {
                try { window.KimiAuthBridge && window.KimiAuthBridge.onEmail(x.trim()); } catch(e) {}
              }
            } else if (x && typeof x === 'object') {
              walk(x, d + 1);
            }
          });
        })(parsed, 0);
      } catch(e) {}
    }
  }
  [window.localStorage, window.sessionStorage].forEach(function(st) {
    if (!st) return;
    try {
      for (var i = 0; i < st.length; i++) {
        var k = st.key(i);
        if (!k) continue;
        var val = st.getItem(k);
        scanVal(val, KEY_RE.test(k));
      }
    } catch(e) {}
  });
})();
"""

@SuppressLint("SetJavaScriptEnabled")
private fun configureKimiWebView(wv: WebView) {
    wv.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        useWideViewPort = true
        loadWithOverviewMode = true
        builtInZoomControls = false
        displayZoomControls = false
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        javaScriptCanOpenWindowsAutomatically = true
        setSupportMultipleWindows(true)
        userAgentString = KIMI_CHROME_UA
    }
    CookieManager.getInstance().apply {
        setAcceptCookie(true)
        setAcceptThirdPartyCookies(wv, true)
    }
}

@Composable
fun KimiSignInDialog(
    onDismiss: () -> Unit,
) {
    val vm = LocalVm.current
    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val line = MaterialTheme.colorScheme.outlineVariant
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer

    var loadProgress by remember { mutableIntStateOf(0) }
    var statusText by remember { mutableStateOf("Sign in with Google on kimi.ai") }
    var verifying by remember { mutableStateOf(false) }

    val mainWebViewRef = remember { AtomicReference<WebView?>(null) }
    val popupWebViewRef = remember { AtomicReference<WebView?>(null) }
    val containerRef = remember { AtomicReference<FrameLayout?>(null) }
    val settledRef = remember { AtomicBoolean(false) }
    val clearedInitialStorageRef = remember { AtomicBoolean(false) }
    val capturedEmailRef = remember { AtomicReference<String?>(null) }
    val rejectedTokens = remember { linkedSetOf<String>() }
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    fun handleCandidateToken(rawToken: String, fromAuthRpc: Boolean, explicitKey: Boolean) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { handleCandidateToken(rawToken, fromAuthRpc, explicitKey) }
            return
        }
        if (settledRef.get()) return
        val usable = isUsableKimiRefreshJwt(rawToken, fromAuthRpc, explicitKey, rejectedTokens) ?: return
        if (!settledRef.compareAndSet(false, true)) return
        verifying = true
        statusText = "Verifying Kimi session…"
        vm.completeKimiWebSignIn(usable, capturedEmailRef.get()) { ok, msg ->
            if (ok) {
                onDismiss()
            } else {
                rejectedTokens.add(usable)
                settledRef.set(false)
                verifying = false
                statusText = msg
            }
        }
    }

    val jsBridge = remember {
        object {
            @Keep
            @JavascriptInterface
            fun onToken(raw: String, fromRpc: Boolean) {
                handleCandidateToken(raw, fromAuthRpc = fromRpc, explicitKey = true)
            }

            @Keep
            @JavascriptInterface
            fun onEmail(email: String) {
                val clean = email.trim()
                if (clean.contains('@') && capturedEmailRef.get().isNullOrBlank()) {
                    capturedEmailRef.set(clean)
                }
            }
        }
    }

    // Clear only Kimi cookies once before opening kimi.ai, then poll CookieManager + storage every 900ms
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) {
            clearKimiCookiesOnly()
        }
        mainWebViewRef.get()?.loadUrl(KIMI_SIGNIN_URL)

        while (isActive && !settledRef.get()) {
            delay(900L)
            if (settledRef.get()) break
            val fromCookie = withContext(Dispatchers.IO) { scanKimiCookies(rejectedTokens) }
            if (fromCookie != null) {
                handleCandidateToken(fromCookie, fromAuthRpc = false, explicitKey = true)
                break
            }
            val wv = mainWebViewRef.get()
            val curUrl = wv?.url.orEmpty()
            if (curUrl.contains("kimi.ai", ignoreCase = true) || curUrl.contains("kimi.com", ignoreCase = true)) {
                wv?.evaluateJavascript(KIMI_STORAGE_SCAN_JS, null)
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            runCatching {
                popupWebViewRef.getAndSet(null)?.apply {
                    stopLoading()
                    destroy()
                }
            }
            runCatching {
                mainWebViewRef.getAndSet(null)?.apply {
                    stopLoading()
                    removeJavascriptInterface("KimiAuthBridge")
                    destroy()
                }
            }
        }
    }

    Dialog(
        onDismissRequest = { if (!verifying) onDismiss() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = !verifying,
            dismissOnClickOutside = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(ground)
                .systemBarsPadding()
                .imePadding(),
        ) {
            // Top bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(sheet)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BrandMark(
                    mark = "kimi",
                    size = 18.dp,
                    monochromeTint = brandMonochromeTint("kimi", ink),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Sign in with Kimi",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = statusText,
                        fontSize = 11.5.sp,
                        color = dim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                if (verifying) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = ink,
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(8.dp))
                            .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(8.dp)) {
                                mainWebViewRef.get()?.reload()
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Sym.Refresh,
                            contentDescription = "Reload",
                            tint = ink,
                            modifier = Modifier.size(15.dp),
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(well)
                            .border(1.dp, line, RoundedCornerShape(8.dp))
                            .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(8.dp)) {
                                onDismiss()
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Sym.Close,
                            contentDescription = "Close",
                            tint = ink,
                            modifier = Modifier.size(15.dp),
                        )
                    }
                }
            }

            if (loadProgress in 1..99) {
                LinearProgressIndicator(
                    progress = { loadProgress / 100f },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(2.dp),
                    color = ink,
                    trackColor = line,
                )
            } else {
                HorizontalDivider(thickness = 1.dp, color = line)
            }

            // WebView container (supports layered Google OAuth popup WebViews natively)
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        val frame = FrameLayout(context).apply {
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT,
                            )
                        }
                        containerRef.set(frame)

                        val mainWv = WebView(context).apply {
                            layoutParams = FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT,
                            )
                            configureKimiWebView(this)
                            addJavascriptInterface(jsBridge, "KimiAuthBridge")

                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                ): Boolean {
                                    val u = request?.url ?: return false
                                    val scheme = u.scheme?.lowercase().orEmpty()
                                    if (scheme != "https" && scheme != "http" && scheme != "about") {
                                        return true
                                    }
                                    return false
                                }

                                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                                    super.onPageStarted(view, url, favicon)
                                    val u = url.orEmpty()
                                    val isKimiHost = u.contains("kimi.ai", ignoreCase = true) ||
                                        u.contains("kimi.com", ignoreCase = true)
                                    if (isKimiHost) {
                                        if (clearedInitialStorageRef.compareAndSet(false, true)) {
                                            view?.evaluateJavascript(
                                                "try{localStorage.clear();sessionStorage.clear();}catch(e){}",
                                                null,
                                            )
                                        }
                                        view?.evaluateJavascript(KIMI_HOOK_JS, null)
                                    }
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    super.onPageFinished(view, url)
                                    val u = url.orEmpty()
                                    val isKimiHost = u.contains("kimi.ai", ignoreCase = true) ||
                                        u.contains("kimi.com", ignoreCase = true)
                                    if (isKimiHost) {
                                        view?.evaluateJavascript(KIMI_HOOK_JS, null)
                                        view?.evaluateJavascript(KIMI_STORAGE_SCAN_JS, null)
                                    }
                                    val fromCookie = scanKimiCookies(rejectedTokens)
                                    if (fromCookie != null) {
                                        handleCandidateToken(fromCookie, fromAuthRpc = false, explicitKey = true)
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
                                    // Clean up any prior popup
                                    popupWebViewRef.getAndSet(null)?.let { old ->
                                        frame.removeView(old)
                                        old.destroy()
                                    }
                                    val childWv = WebView(context).apply {
                                        layoutParams = FrameLayout.LayoutParams(
                                            ViewGroup.LayoutParams.MATCH_PARENT,
                                            ViewGroup.LayoutParams.MATCH_PARENT,
                                        )
                                        configureKimiWebView(this)
                                        addJavascriptInterface(jsBridge, "KimiAuthBridge")
                                        webViewClient = object : WebViewClient() {
                                            override fun shouldOverrideUrlLoading(
                                                v: WebView?,
                                                req: WebResourceRequest?,
                                            ): Boolean {
                                                val s = req?.url?.scheme?.lowercase().orEmpty()
                                                return s != "https" && s != "http" && s != "about"
                                            }

                                            override fun onPageFinished(v: WebView?, u: String?) {
                                                super.onPageFinished(v, u)
                                                val host = runCatching { Uri.parse(u).host.orEmpty() }.getOrDefault("")
                                                if (host.contains("kimi.ai", ignoreCase = true) ||
                                                    host.contains("kimi.com", ignoreCase = true)
                                                ) {
                                                    v?.evaluateJavascript(KIMI_HOOK_JS, null)
                                                    v?.evaluateJavascript(KIMI_STORAGE_SCAN_JS, null)
                                                }
                                            }
                                        }
                                        webChromeClient = object : WebChromeClient() {
                                            override fun onProgressChanged(v: WebView?, p: Int) {
                                                loadProgress = p
                                            }

                                            override fun onCloseWindow(window: WebView?) {
                                                val w = window ?: return
                                                frame.removeView(w)
                                                if (popupWebViewRef.get() === w) popupWebViewRef.set(null)
                                                w.destroy()
                                            }
                                        }
                                    }
                                    popupWebViewRef.set(childWv)
                                    frame.addView(childWv)
                                    transport.webView = childWv
                                    resultMsg.sendToTarget()
                                    return true
                                }

                                override fun onCloseWindow(window: WebView?) {
                                    val w = window ?: return
                                    if (w !== mainWebViewRef.get()) {
                                        frame.removeView(w)
                                        if (popupWebViewRef.get() === w) popupWebViewRef.set(null)
                                        w.destroy()
                                    }
                                }
                            }
                        }

                        mainWebViewRef.set(mainWv)
                        frame.addView(mainWv)
                        frame
                    },
                )
            }
        }
    }
}
