package app.sunless.mobile.ui.screens

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.http.SslError
import android.os.Build
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import app.sunless.mobile.engine.AiStudioWebViewRuntime
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.springClick
import kotlinx.coroutines.delay

private const val TAG = "SgBrowser"
private const val DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"

private fun mobileCleanUa(raw: String): String =
    raw.replace(Regex(";\\s*wv", RegexOption.IGNORE_CASE), "")
        .replace(Regex("\\s*Version/\\S+", RegexOption.IGNORE_CASE), "")
        .trim()

private fun hasGoogleAuthCookies(): Boolean {
    val merged = AiStudioWebViewRuntime.exportMergedCookieString("")
    if (merged.isBlank()) return false
    val hasPsid = Regex("(?:^|[;\\s])(?:__Secure-1PSID|__Secure-3PSID|SID)=[^;\\s]+").containsMatchIn(merged)
    val hasSapisid = Regex("(?:^|[;\\s])(?:SAPISID|__Secure-1PAPISID|__Secure-3PAPISID)=[^;\\s]+").containsMatchIn(merged)
    return hasPsid && hasSapisid
}

private data class QuickBookmark(val label: String, val url: String)

private val QUICK_BOOKMARKS = listOf(
    QuickBookmark("Gemini", "https://gemini.google.com/app"),
    QuickBookmark("Kimi", "https://www.kimi.com"),
    QuickBookmark("ChatGPT", "https://chatgpt.com"),
    QuickBookmark("AI Studio", "https://aistudio.google.com"),
    QuickBookmark("Claude", "https://claude.ai"),
    QuickBookmark("Gateway", "http://127.0.0.1:6969/v1/models"),
)

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun BrowserScreen(
    initialUrl: String? = null,
) {
    val vm = LocalVm.current
    val ctx = LocalContext.current

    var currentUrl by rememberSaveable { mutableStateOf(initialUrl ?: "https://gemini.google.com/app") }
    var urlDraft by rememberSaveable { mutableStateOf(currentUrl) }
    var desktopMode by rememberSaveable { mutableStateOf(false) }
    var progress by remember { mutableIntStateOf(100) }
    var canGoBack by remember { mutableStateOf(false) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var baseMobileUa by remember { mutableStateOf("") }
    var hasAuthCookies by remember { mutableStateOf(false) }

    val onGoogleAuthOrStudio = currentUrl.contains("aistudio.google.com") || currentUrl.contains("accounts.google.com")

    LaunchedEffect(initialUrl) {
        if (!initialUrl.isNullOrBlank() && initialUrl != currentUrl) {
            currentUrl = initialUrl
            urlDraft = initialUrl
            webViewRef?.loadUrl(initialUrl)
        }
    }

    LaunchedEffect(onGoogleAuthOrStudio, currentUrl) {
        if (!onGoogleAuthOrStudio) {
            hasAuthCookies = false
            return@LaunchedEffect
        }
        while (true) {
            hasAuthCookies = hasGoogleAuthCookies()
            delay(1500)
        }
    }

    fun triggerGrabAiStudio() {
        val wv = webViewRef
        val grabWithEmail = { email: String? ->
            val sessionJson = AiStudioWebViewRuntime.grabSharedSessionJson(currentUrl, email)
            if (sessionJson != null) {
                val res = vm.addCookieBatch("aistudio", sessionJson)
                if (res.added > 0 || res.updated > 0) {
                    vm.checkAiStudioCookies()
                }
            } else {
                vm.toast("Sign in to AI Studio first (missing Google cookies)")
            }
        }
        if (wv != null && currentUrl.contains("google.com")) {
            wv.evaluateJavascript(
                """(() => {
                  const el = document.querySelector('[aria-label*="@gmail.com"], [data-email], a[aria-label*="@"]');
                  const raw = el ? (el.getAttribute('data-email') || el.getAttribute('aria-label') || '') : '';
                  const m = (raw + ' ' + (document.body?.innerText?.slice(0, 4000) || '')).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
                  return m ? m[0] : '';
                })()""",
            ) { raw ->
                val cleanEmail = raw?.trim()?.trim('"')?.takeIf { it.contains('@') && it != "null" }
                grabWithEmail(cleanEmail)
            }
        } else {
            grabWithEmail(null)
        }
    }

    val ink = MaterialTheme.colorScheme.onBackground
    val ground = MaterialTheme.colorScheme.background
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = ink.copy(alpha = 0.42f)
    val line = MaterialTheme.colorScheme.outlineVariant
    val sheet = MaterialTheme.colorScheme.surfaceContainerLow
    val well = MaterialTheme.colorScheme.surfaceContainer

    fun normalizeAndLoad(raw: String) {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return
        val resolved = when {
            trimmed.startsWith("http://") || trimmed.startsWith("https://") -> trimmed
            trimmed.contains('.') && !trimmed.contains(' ') -> "https://$trimmed"
            else -> "https://duckduckgo.com/?q=${java.net.URLEncoder.encode(trimmed, "UTF-8")}"
        }
        currentUrl = resolved
        urlDraft = resolved
        webViewRef?.loadUrl(resolved)
    }

    Column(modifier = Modifier.fillMaxSize().background(ground)) {
        // URL & navigation bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(sheet)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(34.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(8.dp))
                    .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(8.dp)) {
                        if (canGoBack) webViewRef?.goBack()
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Sym.Back,
                    contentDescription = "Back",
                    tint = if (canGoBack) ink else faint,
                    modifier = Modifier.size(16.dp),
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(ground)
                    .border(1.dp, line, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                BasicTextField(
                    value = urlDraft,
                    onValueChange = { urlDraft = it },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { normalizeAndLoad(urlDraft) }),
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, color = ink),
                    cursorBrush = SolidColor(ink),
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            Box(
                modifier = Modifier
                    .size(34.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(8.dp))
                    .springClick(haptic = H.LIGHT, shape = RoundedCornerShape(8.dp)) {
                        webViewRef?.reload()
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(imageVector = Sym.Refresh, contentDescription = "Reload", tint = ink, modifier = Modifier.size(15.dp))
            }

            Box(
                modifier = Modifier
                    .height(34.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (desktopMode) ink else well)
                    .border(1.dp, if (desktopMode) ink else line, RoundedCornerShape(8.dp))
                    .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(8.dp)) {
                        desktopMode = !desktopMode
                        webViewRef?.let { wv ->
                            wv.settings.userAgentString = if (desktopMode) {
                                DESKTOP_UA
                            } else {
                                baseMobileUa.ifBlank { null }
                            }
                            wv.settings.useWideViewPort = desktopMode
                            wv.reload()
                        }
                    }
                    .padding(horizontal = 9.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = if (desktopMode) "PC" else "Mob",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    color = if (desktopMode) ground else ink,
                )
            }
        }

        // Quick bookmarks + Grab cookies shortcut
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(sheet)
                .horizontalScroll(rememberScrollState())
                .padding(start = 10.dp, end = 10.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            QUICK_BOOKMARKS.forEach { bm ->
                val active = currentUrl.startsWith(bm.url)
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (active) ink else well)
                        .border(1.dp, if (active) ink else line, RoundedCornerShape(6.dp))
                        .springClick(haptic = H.SELECTION, shape = RoundedCornerShape(6.dp)) {
                            normalizeAndLoad(bm.url)
                        }
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = bm.label,
                        fontSize = 11.5.sp,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (active) ground else dim,
                    )
                }
            }

            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .background(well)
                    .border(1.dp, line, RoundedCornerShape(6.dp))
                    .springClick(haptic = H.CONFIRM, shape = RoundedCornerShape(6.dp)) {
                        val cookies = CookieManager.getInstance().getCookie(currentUrl).orEmpty()
                        if (cookies.isNotBlank()) {
                            val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            cm?.setPrimaryClip(ClipData.newPlainText("cookies", cookies))
                            vm.toast("Copied cookies for current site")
                        } else {
                            vm.toast("No cookies stored yet on this URL")
                        }
                    }
                    .padding(horizontal = 9.dp, vertical = 4.dp),
            ) {
                Text("Copy cookies", fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, color = ink)
            }
        }

        if (progress in 1..99) {
            LinearProgressIndicator(
                progress = { progress / 100f },
                modifier = Modifier.fillMaxWidth().height(2.dp),
                color = ink,
                trackColor = line,
            )
        } else {
            HorizontalDivider(thickness = 1.dp, color = line)
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            val bgColor = ground.toArgb()
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { context ->
                    WebView(context).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        setBackgroundColor(bgColor)
                        settings.apply {
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            @Suppress("DEPRECATION")
                            databaseEnabled = true
                            loadWithOverviewMode = true
                            useWideViewPort = desktopMode
                            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                            mediaPlaybackRequiresUserGesture = false
                            javaScriptCanOpenWindowsAutomatically = true
                            setSupportZoom(true)
                            builtInZoomControls = true
                            displayZoomControls = false
                            textZoom = 100
                            val cleaned = mobileCleanUa(userAgentString.orEmpty())
                            baseMobileUa = cleaned
                            userAgentString = if (desktopMode) DESKTOP_UA else cleaned.ifBlank { null }
                        }
                        CookieManager.getInstance().setAcceptCookie(true)
                        CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                                val u = request?.url?.toString().orEmpty()
                                return !(u.startsWith("http://") || u.startsWith("https://") || u.startsWith("about:") || u.startsWith("data:") || u.startsWith("blob:"))
                            }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                canGoBack = view?.canGoBack() == true
                                if (!url.isNullOrBlank()) {
                                    currentUrl = url
                                    urlDraft = url
                                    Log.i(TAG, "onPageFinished: $url")
                                }
                            }

                            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                                if (request?.isForMainFrame == true) {
                                    Log.e(TAG, "onReceivedError: ${request.url} code=${error?.errorCode} desc=${error?.description}")
                                }
                            }

                            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                                if (request?.isForMainFrame == true) {
                                    Log.w(TAG, "onReceivedHttpError: ${request.url} status=${errorResponse?.statusCode}")
                                }
                            }

                            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                                Log.e(TAG, "onReceivedSslError: ${error?.url} err=${error?.primaryError}")
                                handler?.cancel()
                            }

                            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                                Log.e(TAG, "onRenderProcessGone didCrash=${if (Build.VERSION.SDK_INT >= 26) detail?.didCrash() else "n/a"}")
                                return false
                            }
                        }
                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                progress = newProgress
                            }

                            override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                                val lvl = cm.messageLevel()
                                if (lvl == ConsoleMessage.MessageLevel.ERROR || lvl == ConsoleMessage.MessageLevel.WARNING) {
                                    Log.i(TAG, "JS[$lvl] ${cm.message()} (${cm.sourceId()}:${cm.lineNumber()})")
                                }
                                return true
                            }
                        }
                        loadUrl(currentUrl)
                        webViewRef = this
                    }
                },
                update = { wv ->
                    webViewRef = wv
                },
            )
        }

        if (onGoogleAuthOrStudio) {
            HorizontalDivider(thickness = 1.dp, color = line)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(sheet)
                    .navigationBarsPadding()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(if (hasAuthCookies) Color(0xFF4ADE80) else faint),
                )
                Text(
                    text = if (hasAuthCookies) "Google session ready" else "Sign in to Google",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.5.sp,
                    color = if (hasAuthCookies) ink else dim,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                )
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (hasAuthCookies) ink else well)
                        .border(1.dp, if (hasAuthCookies) ink else line, RoundedCornerShape(8.dp))
                        .springClick(haptic = H.CONFIRM, shape = RoundedCornerShape(8.dp)) {
                            triggerGrabAiStudio()
                        }
                        .padding(horizontal = 13.dp, vertical = 8.dp),
                ) {
                    Text(
                        text = "Grab AI Studio",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (hasAuthCookies) ground else dim,
                    )
                }
            }
        } else {
            Box(modifier = Modifier.fillMaxWidth().background(ground).navigationBarsPadding())
        }
    }
}
