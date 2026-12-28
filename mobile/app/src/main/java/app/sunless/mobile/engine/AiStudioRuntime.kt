package app.sunless.mobile.engine

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/**
 * Android System WebView WAA runtime for Google AI Studio.
 * Uses `WebViewCompat.addDocumentStartJavaScript` to:
 *  1) Hook `default_MakerSuite`'s WAA snapshot function so `window.__sgPendingDigest` overrides the binding digest.
 *  2) Intercept `MakerSuiteService/GenerateContent` over XHR (and fetch fallback), splice `uiArr[4]` proof
 *     into `window.__sgPendingPayload`, and stream response deltas back to Kotlin via `@JavascriptInterface`.
 * Shares Android's `CookieManager` jar with `BrowserScreen` so multi-login Gmail accounts work with 1 tap.
 */
object AiStudioWebViewRuntime : AiStudioExecutor {
    private const val AISTUDIO_ORIGIN = "https://aistudio.google.com"
    private const val RPC_ORIGIN = "https://alkalimakersuite-pa.clients6.google.com"
    private const val ACCOUNTS_ORIGIN = "https://accounts.google.com"
    private const val BOOT_TIMEOUT_MS = 35_000L
    private const val TURN_TIMEOUT_MS = 180_000L

    private const val DOC_START_SCRIPT = """(() => {
      if (window !== window.top || location.origin !== 'https://aistudio.google.com') return;
      if (window.__sgInstalled) return;
      window.__sgInstalled = true;
      window.__sgWaaReady = false;
      window.__sgPendingDigest = null;
      window.__sgPendingPayload = null;
      window.__sgPendingJobId = null;
      const sgLog = (msg) => {};

      const decodeBody = (body) => {
        if (typeof body === 'string') return body;
        try {
          if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
          if (ArrayBuffer.isView(body)) return new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
        } catch {}
        return '';
      };

      // 1) Hook MakerSuite WAA snapshot() so proof binds to our full multi-turn payload digest.
      let captured = false;
      const tryHook = (namespace) => {
        if (!namespace || captured) return;
        for (const key of Object.keys(namespace)) {
          let proto, orig;
          try {
            proto = typeof namespace[key] === 'function' ? namespace[key].prototype : null;
            orig = proto && Object.getOwnPropertyDescriptor(proto, 'getMetadata')?.value;
            if (typeof orig !== 'function' || typeof proto.initialize !== 'function' || !String(orig).includes('X-Goog-Api-Key')) continue;
          } catch { continue; }
          proto.getMetadata = function() {
            proto.getMetadata = orig;
            if (!captured) {
              captured = true;
              let snapKey = null;
              for (const mk of Object.keys(namespace)) {
                try {
                  const fn = namespace[mk];
                  if (typeof fn !== 'function') continue;
                  const src = fn.toString();
                  if (src.includes('.snapshot({') && src.includes('content') && src.includes('yield')) {
                    snapKey = mk;
                    namespace[mk] = function(service, digest) {
                      const overrideDigest = window.__sgPendingDigest || digest;
                      return fn.call(this, service, overrideDigest);
                    };
                    break;
                  }
                } catch {}
              }
              window.__sgWaaReady = Boolean(snapKey);
              sgLog('waaHooked ready=' + window.__sgWaaReady + ' snapKey=' + String(snapKey));
            }
            return orig.apply(this, arguments);
          };
          return;
        }
      };
      if (window.default_MakerSuite) tryHook(window.default_MakerSuite);
      else {
        try {
          Object.defineProperty(window, 'default_MakerSuite', {
            configurable: true,
            enumerable: false,
            get: () => undefined,
            set: (ns) => {
              delete window.default_MakerSuite;
              window.default_MakerSuite = ns;
              queueMicrotask(() => tryHook(ns));
            },
          });
        } catch {}
      }

      const splicePayload = (rawBody) => {
        const jobId = window.__sgPendingJobId;
        const target = window.__sgPendingPayload;
        if (!jobId || !target || typeof rawBody !== 'string' || !rawBody.length) {
          sgLog('splicePayload skipped job=' + jobId + ' hasTarget=' + Boolean(target) + ' bodyLen=' + (rawBody ? rawBody.length : 0));
          return null;
        }
        try {
          const uiArr = JSON.parse(rawBody);
          const nextArr = JSON.parse(target);
          nextArr[4] = uiArr[4];
          window.__sgPendingPayload = null;
          window.__sgPendingDigest = null;
          window.__sgPendingJobId = null;
          sgLog('splicePayload OK job=' + jobId + ' proofLen=' + (uiArr[4] ? JSON.stringify(uiArr[4]).length : 0));
          return { jobId, body: JSON.stringify(nextArr) };
        } catch (e) {
          sgLog('splicePayload ERR ' + String(e) + ' head=' + rawBody.slice(0, 120));
          try { window.SgBridge?.onError(String(jobId), 'Payload splice failed: ' + String(e)); } catch {}
          return null;
        }
      };

      // 2) Intercept XMLHttpRequest GenerateContent calls and replay them via an isolated fetch()
      //    stream so Google Closure's pooled XhrIo cannot reset (readyState=0) or truncate the stream.
      const origOpen = XMLHttpRequest.prototype.open;
      const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(method, url) {
        this.__sgUrl = String(url || '');
        this.__sgMethod = String(method || 'GET').toUpperCase();
        this.__sgHeaders = {};
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
        if (this.__sgHeaders && name) {
          this.__sgHeaders[String(name)] = String(value);
        }
        return origSetHeader.apply(this, arguments);
      };
      const runIsolatedFetch = (url, method, headers, body, jobId) => {
        const reqHeaders = Object.assign({}, headers || {});
        // Drop forbidden/browser-managed headers so fetch() never throws.
        for (const k of Object.keys(reqHeaders)) {
          const lk = k.toLowerCase();
          if (lk === 'content-length' || lk === 'host' || lk === 'cookie' || lk === 'origin' || lk === 'referer' || lk === 'user-agent') {
            delete reqHeaders[k];
          }
        }
        (async () => {
          try {
            const resp = await origFetch.call(window, url, {
              method: method || 'POST',
              headers: reqHeaders,
              body,
              credentials: 'include',
            });
            sgLog('ISO_FETCH status=' + resp.status + ' job=' + jobId);
            try { window.SgBridge?.onStatus(String(jobId), resp.status); } catch {}
            if (resp.status >= 400) {
              const errText = await resp.text();
              sgLog('ISO_FETCH errLen=' + errText.length + ' job=' + jobId);
              try { window.SgBridge?.onDone(String(jobId), resp.status, errText); } catch {}
              return;
            }
            if (resp.body && typeof resp.body.getReader === 'function') {
              const reader = resp.body.getReader();
              const decoder = new TextDecoder();
              let first = true;
              let total = 0;
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                if (chunk) {
                  total += chunk.length;
                  if (first) {
                    first = false;
                    sgLog('ISO_FETCH firstChunk len=' + chunk.length + ' job=' + jobId + ' head=' + chunk.slice(0, 120).replace(/\s+/g, ' '));
                  }
                  window.SgBridge?.onChunk(String(jobId), chunk);
                }
              }
              const tail = decoder.decode();
              if (tail) { total += tail.length; window.SgBridge?.onChunk(String(jobId), tail); }
              sgLog('ISO_FETCH done total=' + total + ' job=' + jobId);
              window.SgBridge?.onDone(String(jobId), resp.status, '');
            } else {
              const txt = await resp.text();
              if (txt) window.SgBridge?.onChunk(String(jobId), txt);
              sgLog('ISO_FETCH done(noReader) total=' + txt.length + ' job=' + jobId);
              window.SgBridge?.onDone(String(jobId), resp.status, '');
            }
          } catch (e) {
            sgLog('ISO_FETCH ERR ' + String(e) + ' job=' + jobId);
            try { window.SgBridge?.onError(String(jobId), String(e)); } catch {}
          }
        })();
      };
      XMLHttpRequest.prototype.send = function(body) {
        if (this.__sgUrl && this.__sgUrl.includes('MakerSuiteService')) {
          sgLog('XHR ' + this.__sgMethod + ' ' + this.__sgUrl.slice(0, 140) + ' job=' + window.__sgPendingJobId + ' bodyType=' + (body ? (body.constructor?.name || typeof body) : 'null'));
        }
        if (this.__sgMethod === 'POST' && this.__sgUrl && this.__sgUrl.includes('MakerSuiteService/GenerateContent') && window.__sgPendingJobId && window.__sgPendingPayload) {
          const rawStr = decodeBody(body);
          const spliced = splicePayload(rawStr);
          if (spliced) {
            runIsolatedFetch(this.__sgUrl, this.__sgMethod, this.__sgHeaders, spliced.body, spliced.jobId);
            // Complete the UI XHR locally with zero extra network call (matches desktop Fetch.failRequest).
            const uiXhr = this;
            setTimeout(() => {
              try { uiXhr.dispatchEvent(new Event('abort')); } catch {}
              try { uiXhr.dispatchEvent(new Event('loadend')); } catch {}
            }, 0);
            return;
          }
        }
        return origSend.apply(this, arguments);
      };

      // 3) Intercept window.fetch GenerateContent fallback in case Google switches transport.
      const origFetch = window.fetch;
      if (typeof origFetch === 'function') {
        window.fetch = async function(input, init) {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          if (url.includes('MakerSuiteService')) {
            sgLog('FETCH ' + method + ' ' + url.slice(0, 140) + ' job=' + window.__sgPendingJobId + ' bodyType=' + (init && init.body ? (init.body.constructor?.name || typeof init.body) : 'none/req'));
          }
          if (method === 'POST' && url.includes('MakerSuiteService/GenerateContent') && window.__sgPendingJobId && window.__sgPendingPayload) {
            let rawStr = decodeBody(init && init.body);
            if (!rawStr && input && typeof input.clone === 'function') {
              try { rawStr = await input.clone().text(); } catch {}
            }
            const spliced = splicePayload(rawStr);
            if (spliced) {
              const jobId = spliced.jobId;
              const nextInit = Object.assign({}, init || {}, { body: spliced.body });
              const nextInput = (typeof input === 'string' || !url) ? input : new Request(url, Object.assign({
                method,
                headers: input.headers,
                credentials: input.credentials,
                mode: input.mode,
                cache: input.cache,
                redirect: input.redirect,
                referrer: input.referrer,
                signal: input.signal,
              }, nextInit));
              try {
                const resp = await origFetch.call(this, nextInput, typeof input === 'string' ? nextInit : undefined);
                sgLog('FETCH status=' + resp.status + ' job=' + jobId);
                try { window.SgBridge?.onStatus(String(jobId), resp.status); } catch {}
                const cloned = resp.clone();
                (async () => {
                  try {
                    if (cloned.status >= 400) {
                      const errText = await cloned.text();
                      sgLog('FETCH errBody len=' + errText.length);
                      window.SgBridge?.onDone(String(jobId), cloned.status, errText);
                      return;
                    }
                    if (cloned.body && typeof cloned.body.getReader === 'function') {
                      const reader = cloned.body.getReader();
                      const decoder = new TextDecoder();
                      let first = true;
                      for (;;) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        const chunk = decoder.decode(value, { stream: true });
                        if (chunk) {
                          if (first) { first = false; sgLog('FETCH firstChunk len=' + chunk.length + ' job=' + jobId); }
                          window.SgBridge?.onChunk(String(jobId), chunk);
                        }
                      }
                      const tail = decoder.decode();
                      if (tail) window.SgBridge?.onChunk(String(jobId), tail);
                      sgLog('FETCH done job=' + jobId);
                      window.SgBridge?.onDone(String(jobId), cloned.status, '');
                    } else {
                      const txt = await cloned.text();
                      if (txt) window.SgBridge?.onChunk(String(jobId), txt);
                      sgLog('FETCH done(noReader) len=' + txt.length + ' job=' + jobId);
                      window.SgBridge?.onDone(String(jobId), cloned.status, '');
                    }
                  } catch (e) {
                    sgLog('FETCH stream ERR ' + String(e));
                    try { window.SgBridge?.onError(String(jobId), String(e)); } catch {}
                  }
                })();
                return resp;
              } catch (e) {
                sgLog('FETCH call ERR ' + String(e));
                try { window.SgBridge?.onError(String(jobId), String(e)); } catch {}
                throw e;
              }
            }
          }
          return origFetch.apply(this, arguments);
        };
      }
    })();"""

    private class PendingJob(
        val onChunk: (String) -> Unit,
        val onStatus: ((Int) -> Unit)?,
        val done: CompletableDeferred<AiStudioExecutorResult> = CompletableDeferred(),
    )

    private val mutex = Mutex()
    private val jobSeq = AtomicLong(0L)
    private val jobs = ConcurrentHashMap<String, PendingJob>()

    @Volatile
    private var appCtx: Context? = null
    @Volatile
    private var runtimeWebView: WebView? = null
    @Volatile
    private var currentAuthUser: String = "0"

    fun init(context: Context) {
        appCtx = context.applicationContext
        AiStudioEngine.executor = this
    }

    override fun reset(accountId: String?) {
        val wv = runtimeWebView ?: return
        wv.post {
            runCatching {
                wv.evaluateJavascript("window.__sgPendingDigest=null;window.__sgPendingPayload=null;window.__sgPendingJobId=null;", null)
                wv.stopLoading()
                wv.destroy()
            }
            if (runtimeWebView === wv) runtimeWebView = null
        }
    }

    private fun buildNewChatUrl(authuser: String): String {
        val au = if (authuser.all { it.isDigit() } && authuser.isNotEmpty()) authuser else "0"
        return if (au != "0") "$AISTUDIO_ORIGIN/prompts/new_chat?temporary=true&authuser=$au"
        else "$AISTUDIO_ORIGIN/prompts/new_chat?temporary=true"
    }

    internal fun hasMatchingAuthUser(urlStr: String, authuser: String): Boolean {
        val au = if (authuser.all { it.isDigit() } && authuser.isNotEmpty()) authuser else "0"
        return runCatching {
            val uri = Uri.parse(urlStr)
            val curAu = uri.getQueryParameter("authuser")
            val pathAu = Regex("^/u/(\\d+)(?:/|$)").find(uri.path.orEmpty())?.groupValues?.get(1)
            val resolved = curAu ?: pathAu
            if (au == "0") resolved.isNullOrEmpty() || resolved == "0" else resolved == au
        }.getOrDefault(false)
    }

    fun exportMergedCookieString(fallbackHeader: String): String = runCatching {
        val cm = CookieManager.getInstance()
        val map = AiStudioEngine.parseCookiePairs(fallbackHeader)
        listOf("$ACCOUNTS_ORIGIN/", "$AISTUDIO_ORIGIN/", "$RPC_ORIGIN/").forEach { url ->
            val raw = cm.getCookie(url).orEmpty()
            AiStudioEngine.parseCookiePairs(raw).forEach { (k, v) -> if (v.isNotEmpty()) map[k] = v }
        }
        map.entries.joinToString("; ") { (k, v) -> "$k=$v" }
    }.getOrDefault(fallbackHeader)

    /** Grabs the active AI Studio session from Android's shared WebView CookieManager for 1-tap stacking. */
    fun grabSharedSessionJson(pageUrl: String, email: String? = null): String? {
        val merged = exportMergedCookieString("")
        if (merged.isBlank()) return null
        val uri = runCatching { Uri.parse(pageUrl) }.getOrNull()
        val au = uri?.getQueryParameter("authuser")?.takeIf { it.all(Char::isDigit) }
            ?: Regex("^/u/(\\d+)(?:/|$)").find(uri?.path.orEmpty())?.groupValues?.get(1)
            ?: "0"
        val hasPsid = Regex("(?:^|[;\\s])(?:__Secure-1PSID|__Secure-3PSID|SID)=[^;\\s]+").containsMatchIn(merged)
        val hasSapisid = Regex("(?:^|[;\\s])(?:SAPISID|__Secure-1PAPISID|__Secure-3PAPISID)=[^;\\s]+").containsMatchIn(merged)
        if (!hasPsid || !hasSapisid) return null
        return JSONObject().apply {
            put("cookie", merged)
            put("authuser", au)
            if (!email.isNullOrBlank()) put("email", email.trim())
        }.toString()
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private suspend fun ensureWebView(): WebView = withContext(Dispatchers.Main) {
        runtimeWebView?.let { existing ->
            existing.onResume()
            return@withContext existing
        }
        val ctx = appCtx ?: error("AI Studio runtime context not initialized")
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            error("Android System WebView is outdated — update WebView from Play Store to use AI Studio.")
        }
        val wv = WebView(ctx).apply {
            layoutParams = ViewGroup.LayoutParams(960, 720)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            @Suppress("DEPRECATION")
            settings.databaseEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            settings.mediaPlaybackRequiresUserGesture = false
            val baseUa = settings.userAgentString.orEmpty()
            val cleanUa = baseUa
                .replace(Regex(";\\s*wv", RegexOption.IGNORE_CASE), "")
                .replace(Regex("\\s*Version/\\S+", RegexOption.IGNORE_CASE), "")
                .trim()
            if (cleanUa.isNotEmpty()) settings.userAgentString = cleanUa
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            addJavascriptInterface(JsBridge(), "SgBridge")
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                    if (cm.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        Log.w("SgAiStudio", "JS[ERROR] ${cm.message()} (${cm.sourceId()}:${cm.lineNumber()})")
                    }
                    return true
                }
            }
            measure(
                View.MeasureSpec.makeMeasureSpec(960, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
            )
            layout(0, 0, 960, 720)
        }
        WebViewCompat.addDocumentStartJavaScript(wv, DOC_START_SCRIPT, setOf(AISTUDIO_ORIGIN))
        runtimeWebView = wv
        wv
    }

    private class JsBridge {
        @JavascriptInterface
        fun onStatus(jobId: String, status: Int) {
            jobs[jobId]?.onStatus?.invoke(status)
        }

        @JavascriptInterface
        fun onChunk(jobId: String, chunk: String) {
            jobs[jobId]?.onChunk?.invoke(chunk)
        }

        @JavascriptInterface
        fun onDone(jobId: String, status: Int, errorBody: String) {
            val job = jobs.remove(jobId) ?: return
            job.done.complete(AiStudioExecutorResult(status = status, errorBody = errorBody))
        }

        @JavascriptInterface
        fun onError(jobId: String, message: String) {
            Log.e("SgAiStudio", "onError job=$jobId msg=$message")
            val job = jobs.remove(jobId) ?: return
            job.done.completeExceptionally(IllegalStateException(message.ifBlank { "AI Studio WebView error" }))
        }
    }

    private suspend fun evalJs(wv: WebView, script: String): String = withContext(Dispatchers.Main) {
        val deferred = CompletableDeferred<String>()
        wv.evaluateJavascript(script) { res -> deferred.complete(res ?: "null") }
        deferred.await()
    }

    private fun unquoteJsString(raw: String): String = runCatching {
        if (raw.startsWith("\"") && raw.endsWith("\"")) JSONObject("{\"v\":$raw}").getString("v") else raw
    }.getOrDefault(raw)

    private suspend fun waitForStudioReady(wv: WebView, authuser: String) {
        val targetUrl = buildNewChatUrl(authuser)
        val curUrl = withContext(Dispatchers.Main) { wv.url.orEmpty() }
        val needsLoad = !curUrl.startsWith(AISTUDIO_ORIGIN) || !hasMatchingAuthUser(curUrl, authuser)
        if (needsLoad) {
            withContext(Dispatchers.Main) { wv.loadUrl(targetUrl) }
        } else {
            val hasTurns = evalJs(wv, "Boolean(document.querySelector('ms-chat-turn'))") == "true"
            if (hasTurns) {
                evalJs(
                    wv,
                    """(() => {
                      const stop = document.querySelector('ms-run-button button');
                      if (stop && /stop/i.test(stop.innerText || '')) stop.click();
                      const link = document.querySelector('a[href*="/prompts/new_chat"], button[aria-label*="New chat"], button[aria-label*="new chat"]');
                      if (link) link.click();
                    })()""",
                )
                delay(350)
                val afterUrl = withContext(Dispatchers.Main) { wv.url.orEmpty() }
                if (!hasMatchingAuthUser(afterUrl, authuser)) {
                    withContext(Dispatchers.Main) { wv.loadUrl(targetUrl) }
                }
            }
        }
        val deadline = System.currentTimeMillis() + BOOT_TIMEOUT_MS
        var retried = false
        while (System.currentTimeMillis() < deadline) {
            val raw = evalJs(
                wv,
                """JSON.stringify({
                  url: location.href,
                  waa: Boolean(window.__sgWaaReady),
                  ta: Boolean(document.querySelector('ms-prompt-box textarea')),
                  hasTurns: Boolean(document.querySelector('ms-chat-turn'))
                })""",
            )
            val state = runCatching { JSONObject(unquoteJsString(raw)) }.getOrNull()
            val url = state?.optString("url").orEmpty()
            if (url.startsWith(ACCOUNTS_ORIGIN)) {
                error("AI Studio session expired — sign in again in Browser & grab session in Cookie stacker.")
            }
            if (state?.optBoolean("waa") == true && state.optBoolean("ta") && !state.optBoolean("hasTurns")) {
                currentAuthUser = authuser
                return
            }
            if (state?.optBoolean("hasTurns") == true && !retried && System.currentTimeMillis() + 18_000L < deadline) {
                retried = true
                withContext(Dispatchers.Main) { wv.loadUrl(targetUrl) }
                continue
            }
            delay(350)
        }
        error("Timed out waiting for AI Studio WebView composer runtime")
    }

    override suspend fun execute(req: AiStudioExecutorRequest): AiStudioExecutorResult = mutex.withLock {
        val wv = ensureWebView()
        waitForStudioReady(wv, req.authuser)

        val jobId = "sg_${jobSeq.incrementAndGet()}"
        val pending = PendingJob(onChunk = req.onChunk, onStatus = req.onStatus)
        jobs[jobId] = pending

        val qDigest = JSONObject.quote(req.bindingDigest)
        val qPayload = JSONObject.quote(req.payloadJson)
        val qSeed = JSONObject.quote(req.uiSeedText)
        val qJob = JSONObject.quote(jobId)

        try {
            // Clear pending state while inserting seed text into Angular's textarea.
            evalJs(wv, "window.__sgPendingDigest=null;window.__sgPendingPayload=null;window.__sgPendingJobId=null;")
            val inserted = evalJs(
                wv,
                """(() => {
                  const ta = document.querySelector('ms-prompt-box textarea');
                  if (!ta) return false;
                  ta.focus();
                  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
                  if (setter) setter.call(ta, $qSeed);
                  else ta.value = $qSeed;
                  ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: $qSeed }));
                  ta.dispatchEvent(new Event('change', { bubbles: true }));
                  return true;
                })()""",
            )
            if (inserted != "true") error("AI Studio prompt input not available")

            val runDeadline = System.currentTimeMillis() + 4000L
            var runnable = false
            while (System.currentTimeMillis() < runDeadline) {
                runnable = evalJs(
                    wv,
                    """(() => {
                      const btn = document.querySelector('ms-run-button button');
                      return Boolean(btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true');
                    })()""",
                ) == "true"
                if (runnable) break
                delay(120)
            }
            if (!runnable) error("AI Studio Run button remained disabled")

            // Atomically arm WAA digest + wire payload right as we click Run.
            evalJs(
                wv,
                """(() => {
                  window.__sgPendingDigest = $qDigest;
                  window.__sgPendingPayload = $qPayload;
                  window.__sgPendingJobId = $qJob;
                  document.querySelector('ms-run-button button')?.click();
                })()""",
            )

            val result = withTimeout(TURN_TIMEOUT_MS) { pending.done.await() }
            req.onCookies?.let { cb ->
                val merged = exportMergedCookieString(req.cookie)
                if (merged.isNotBlank() && merged != req.cookie) cb(merged)
            }
            return@withLock result
        } finally {
            jobs.remove(jobId)
            runCatching {
                evalJs(wv, "window.__sgPendingDigest=null;window.__sgPendingPayload=null;window.__sgPendingJobId=null;")
                evalJs(
                    wv,
                    """(() => {
                      const link = document.querySelector('a[href*="/prompts/new_chat"], button[aria-label*="New chat"], button[aria-label*="new chat"]');
                      if (link) link.click();
                    })()""",
                )
                val resetDeadline = System.currentTimeMillis() + 1800L
                while (System.currentTimeMillis() < resetDeadline) {
                    val done = evalJs(wv, "!document.querySelector('ms-chat-turn') && Boolean(document.querySelector('ms-prompt-box textarea'))") == "true"
                    if (done) break
                    delay(80)
                }
            }
        }
    }
}
