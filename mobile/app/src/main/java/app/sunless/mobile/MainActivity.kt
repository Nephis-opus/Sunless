package app.sunless.mobile

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color as AndroidColor
import android.os.Build
import android.os.Bundle
import android.provider.Settings as AndroidSettings
import android.view.View
import android.view.animation.PathInterpolator
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.core.animation.doOnEnd
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.DeviceCaps
import app.sunless.mobile.ui.MainViewModel
import app.sunless.mobile.ui.RootShell
import kotlin.math.min

class MainActivity : ComponentActivity() {

    private val vm: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)

        val sysScale = runCatching {
            AndroidSettings.Global.getFloat(contentResolver, AndroidSettings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }.getOrDefault(1f)

        splash.setOnExitAnimationListener { provider ->
            val icon = runCatching { provider.iconView }.getOrNull()
            if (icon == null || sysScale <= 0f || DeviceCaps.lowEnd) {
                provider.remove()
                return@setOnExitAnimationListener
            }
            val interp = PathInterpolator(0.3f, 0f, 0.8f, 0.15f)
            val sx = ObjectAnimator.ofFloat(icon, View.SCALE_X, 1f, 1.6f)
            val sy = ObjectAnimator.ofFloat(icon, View.SCALE_Y, 1f, 1.6f)
            val alpha = ObjectAnimator.ofFloat(icon, View.ALPHA, 1f, 0f)
            AnimatorSet().apply {
                duration = 320L
                interpolator = interp
                playTogether(sx, sy, alpha)
                doOnEnd { provider.remove() }
                start()
            }
        }

        enableEdgeToEdge()
        if (phoneShaped()) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
        }
        window.decorView.post { window.setBackgroundDrawable(null) }

        handleShareIntent(intent)

        setContent {
            val settings by vm.settings.collectAsStateWithLifecycle()

            LaunchedEffect(settings.isDark) {
                val style = if (settings.isDark) {
                    SystemBarStyle.dark(AndroidColor.TRANSPARENT)
                } else {
                    SystemBarStyle.light(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT)
                }
                enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
            }

            LaunchedEffect(settings.highRefreshRate, settings.calm) {
                applyRefreshRate(enableHigh = settings.highRefreshRate && !settings.calm)
            }

            RootShell(vm = vm)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun handleShareIntent(intent: Intent?) {
        val openTab = intent?.getStringExtra(app.sunless.mobile.engine.Notifier.EXTRA_OPEN_TAB)
        if (!openTab.isNullOrBlank()) {
            vm.setTab(openTab)
            return
        }
        val roomId = intent?.getStringExtra(app.sunless.mobile.engine.Notifier.EXTRA_ROOM_ID)
        if (!roomId.isNullOrBlank()) {
            vm.openRoom(roomId)
            return
        }
        if (intent?.action == Intent.ACTION_VIEW && intent.data?.path?.startsWith("/join/") == true) {
            vm.setTab("collab:chat")
            intent.data?.toString()?.let { vm.consumeSharedText(it) }
            return
        }
        if (intent?.action != Intent.ACTION_SEND) return
        val txt = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        vm.consumeSharedText(txt)
    }

    private fun phoneShaped(): Boolean {
        val dm = resources.displayMetrics
        val minDp = min(dm.widthPixels, dm.heightPixels) / dm.density
        return minDp < 600f
    }

    @Suppress("DEPRECATION")
    private fun applyRefreshRate(enableHigh: Boolean) {
        val d = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else windowManager.defaultDisplay
        d ?: return
        val cur = d.mode
        val targetModeId = if (!enableHigh) {
            0
        } else {
            d.supportedModes
                .filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
                .maxByOrNull { it.refreshRate }
                ?.modeId ?: 0
        }
        if (window.attributes.preferredDisplayModeId != targetModeId) {
            window.attributes = window.attributes.apply {
                preferredDisplayModeId = targetModeId
            }
        }
    }
}
