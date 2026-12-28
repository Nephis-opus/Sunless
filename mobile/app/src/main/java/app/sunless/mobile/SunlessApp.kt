package app.sunless.mobile

import android.app.Application
import android.content.Context
import app.sunless.mobile.data.DeviceCaps
import app.sunless.mobile.data.Net
import app.sunless.mobile.data.Store
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade

class SunlessApp : Application(), SingletonImageLoader.Factory {

    companion object {
        var appContext: SunlessApp? = null
            private set

        @Volatile
        var isForeground: Boolean = false
            private set
    }

    override fun onCreate() {
        super.onCreate()
        appContext = this
        Store.init(this)
        Net.init()
        if (BuildConfig.DEBUG) {
            android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        }
        app.sunless.mobile.engine.AiStudioWebViewRuntime.init(this)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            private var started = 0
            override fun onActivityStarted(activity: android.app.Activity) {
                started++
                isForeground = started > 0
            }

            override fun onActivityStopped(activity: android.app.Activity) {
                started = (started - 1).coerceAtLeast(0)
                isForeground = started > 0
            }

            override fun onActivityCreated(a: android.app.Activity, b: android.os.Bundle?) {}
            override fun onActivityResumed(a: android.app.Activity) {}
            override fun onActivityPaused(a: android.app.Activity) {}
            override fun onActivitySaveInstanceState(a: android.app.Activity, b: android.os.Bundle) {}
            override fun onActivityDestroyed(a: android.app.Activity) {}
        })
    }

    override fun newImageLoader(context: Context): ImageLoader {
        Net.init()
        val s = Store.settings.value
        val memFraction = when {
            DeviceCaps.lowEnd || s.perf == "lite" -> 0.15
            s.perf == "boost" -> 0.35
            else -> 0.25
        }
        val crossfadeMs = if (DeviceCaps.lowEnd || s.calm) 0 else 150
        return ImageLoader.Builder(context)
            .components {
                add(OkHttpNetworkFetcherFactory(callFactory = { Net.client }))
            }
            .memoryCache {
                MemoryCache.Builder()
                    .maxSizePercent(context, memFraction)
                    .build()
            }
            .crossfade(crossfadeMs)
            .build()
    }
}
