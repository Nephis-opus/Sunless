package app.sunless.mobile.engine

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import app.sunless.mobile.MainActivity
import app.sunless.mobile.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Termux-style sticky Foreground Service that keeps both [LocalGatewayServer]
 * and [TailscaleFunnelManager]'s `libtsfunnel.so` daemon alive across app switches,
 * screen-off doze, and Recents task dismissal.
 */
class GatewayService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var observerJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        observeStates()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP_ALL) {
            clearDesiredState(this)
            TailscaleFunnelManager.stop()
            LocalGatewayServer.stop()
            releaseLocks()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        val prefs = prefs(this)
        val mode = when (action) {
            ACTION_START_FUNNEL -> MODE_FUNNEL
            ACTION_START_LAN -> MODE_LAN
            ACTION_STOP_FUNNEL -> if (LocalGatewayServer.state.value.let { it.running && it.bindHost == "0.0.0.0" }) MODE_LAN else MODE_NONE
            ACTION_STOP_LAN -> if (TailscaleFunnelManager.state.value.state in setOf("starting", "needs_login", "online")) MODE_FUNNEL else MODE_NONE
            else -> prefs.getString(KEY_MODE, MODE_NONE).orEmpty()
        }
        val port = intent?.getIntExtra(EXTRA_PORT, 0)?.takeIf { it in 1024..65535 }
            ?: prefs.getInt(KEY_PORT, 6969).coerceIn(1024, 65535)

        if (mode == MODE_NONE) {
            clearDesiredState(this)
            releaseLocks()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        saveDesiredState(this, mode, port)
        startForegroundWithNotif(buildNotification())
        acquireLocks()

        when (action) {
            ACTION_START_FUNNEL -> {
                if (TailscaleFunnelManager.state.value.state !in setOf("starting", "needs_login", "online")) {
                    TailscaleFunnelManager.start(applicationContext, port)
                }
            }
            ACTION_STOP_FUNNEL -> {
                TailscaleFunnelManager.stop()
            }
            ACTION_START_LAN -> {
                LocalGatewayServer.start(port, exposeLan = true)
            }
            ACTION_STOP_LAN -> {
                LocalGatewayServer.stop()
            }
            null -> {
                // OS restarted sticky service after process kill: restore desired daemon
                if (mode == MODE_FUNNEL) {
                    TailscaleFunnelManager.start(applicationContext, port)
                } else if (mode == MODE_LAN) {
                    LocalGatewayServer.start(port, exposeLan = true)
                }
            }
        }

        updateNotification()
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val mode = prefs(this).getString(KEY_MODE, MODE_NONE).orEmpty()
        val port = prefs(this).getInt(KEY_PORT, 6969)
        if (mode == MODE_FUNNEL || mode == MODE_LAN) {
            val restartIntent = Intent(applicationContext, GatewayService::class.java).apply {
                action = if (mode == MODE_FUNNEL) ACTION_START_FUNNEL else ACTION_START_LAN
                putExtra(EXTRA_PORT, port)
            }
            val pi = PendingIntent.getService(
                applicationContext,
                9011,
                restartIntent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE,
            )
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            runCatching {
                am?.set(
                    AlarmManager.ELAPSED_REALTIME,
                    SystemClock.elapsedRealtime() + 800L,
                    pi,
                )
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        observerJob?.cancel()
        scope.cancel()
        releaseLocks()
        super.onDestroy()
    }

    private fun observeStates() {
        observerJob?.cancel()
        observerJob = scope.launch {
            combine(TailscaleFunnelManager.state, LocalGatewayServer.state) { f, g -> f to g }
                .collect { (funnel, gw) ->
                    val funnelActive = funnel.state in setOf("starting", "needs_login", "online")
                    val lanActive = gw.running && gw.bindHost == "0.0.0.0"
                    val desired = prefs(this@GatewayService).getString(KEY_MODE, MODE_NONE).orEmpty()
                    if (!funnelActive && !lanActive && desired == MODE_NONE) {
                        releaseLocks()
                        stopForegroundCompat()
                        stopSelf()
                    } else {
                        updateNotification()
                    }
                }
        }
    }

    private fun acquireLocks() {
        if (wakeLock?.isHeld != true) {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Singularity::GatewayWakeLock")?.apply {
                setReferenceCounted(false)
                runCatching { acquire() }
            }
        }
        if (wifiLock?.isHeld != true) {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            @Suppress("DEPRECATION")
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wm?.createWifiLock(mode, "Singularity::GatewayWifiLock")?.apply {
                setReferenceCounted(false)
                runCatching { acquire() }
            }
        }
    }

    private fun releaseLocks() {
        runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
        wakeLock = null
        runCatching { if (wifiLock?.isHeld == true) wifiLock?.release() }
        wifiLock = null
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            CHANNEL_ID,
            "Gateway & Tailscale Funnel",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Keeps your Singularity gateway and Tailscale Funnel running in the background."
            setShowBadge(false)
        }
        mgr.createNotificationChannel(ch)
    }

    private fun buildNotification(): Notification {
        val funnel = TailscaleFunnelManager.state.value
        val gw = LocalGatewayServer.state.value

        val title: String
        val body: String
        when {
            funnel.state == "online" && funnel.endpointUrl.isNotEmpty() -> {
                title = "Singularity · Tailscale Funnel Online"
                body = "${funnel.endpointUrl} (${gw.requestCount} req)"
            }
            funnel.state == "needs_login" -> {
                title = "Singularity · Tailscale Waiting Approval"
                body = "Tap to finish Tailscale verification in browser"
            }
            funnel.state == "starting" -> {
                title = "Singularity · Starting Tailscale Funnel…"
                body = "Connecting to tailnet on port ${funnel.port}"
            }
            gw.running && gw.bindHost == "0.0.0.0" -> {
                title = "Singularity · Local Gateway Online (:${gw.port})"
                val ip = gw.lanAddresses.firstOrNull() ?: "127.0.0.1"
                body = "http://$ip:${gw.port}/v1/chat/completions"
            }
            else -> {
                title = "Singularity · Background Gateway"
                body = "Running on port ${gw.port}"
            }
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(Notifier.EXTRA_OPEN_TAB, "access")
        }
        val openPi = PendingIntent.getActivity(
            this,
            9001,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = Intent(this, GatewayService::class.java).apply { action = ACTION_STOP_ALL }
        val stopPi = PendingIntent.getService(
            this,
            9002,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_splash_logo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(openPi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, "Stop", stopPi)
            .build()
    }

    private fun startForegroundWithNotif(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    private fun updateNotification() {
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        mgr.notify(NOTIFICATION_ID, buildNotification())
    }

    companion object {
        const val CHANNEL_ID = "singularity_gateway"
        const val NOTIFICATION_ID = 6969

        private const val PREFS = "singularity_gateway_service"
        private const val KEY_MODE = "mode"
        private const val KEY_PORT = "port"

        private const val MODE_NONE = ""
        private const val MODE_FUNNEL = "funnel"
        private const val MODE_LAN = "lan"

        const val ACTION_START_FUNNEL = "app.sunless.mobile.action.START_FUNNEL"
        const val ACTION_STOP_FUNNEL = "app.sunless.mobile.action.STOP_FUNNEL"
        const val ACTION_START_LAN = "app.sunless.mobile.action.START_LAN"
        const val ACTION_STOP_LAN = "app.sunless.mobile.action.STOP_LAN"
        const val ACTION_STOP_ALL = "app.sunless.mobile.action.STOP_ALL"
        const val EXTRA_PORT = "port"

        private fun prefs(ctx: Context) =
            ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private fun saveDesiredState(ctx: Context, mode: String, port: Int) {
            prefs(ctx).edit().putString(KEY_MODE, mode).putInt(KEY_PORT, port).apply()
        }

        private fun clearDesiredState(ctx: Context) {
            prefs(ctx).edit().putString(KEY_MODE, MODE_NONE).apply()
        }

        fun startFunnel(context: Context, port: Int) {
            val cleanPort = port.coerceIn(1024, 65535)
            TailscaleFunnelManager.start(context.applicationContext, cleanPort)
            val intent = Intent(context.applicationContext, GatewayService::class.java).apply {
                action = ACTION_START_FUNNEL
                putExtra(EXTRA_PORT, cleanPort)
            }
            ContextCompat.startForegroundService(context.applicationContext, intent)
        }

        fun stopFunnel(context: Context) {
            TailscaleFunnelManager.stop()
            val intent = Intent(context.applicationContext, GatewayService::class.java).apply {
                action = ACTION_STOP_FUNNEL
            }
            runCatching { context.applicationContext.startService(intent) }
        }

        fun startLan(context: Context, port: Int) {
            val cleanPort = port.coerceIn(1024, 65535)
            LocalGatewayServer.start(cleanPort, exposeLan = true)
            val intent = Intent(context.applicationContext, GatewayService::class.java).apply {
                action = ACTION_START_LAN
                putExtra(EXTRA_PORT, cleanPort)
            }
            ContextCompat.startForegroundService(context.applicationContext, intent)
        }

        fun stopLan(context: Context) {
            LocalGatewayServer.stop()
            val intent = Intent(context.applicationContext, GatewayService::class.java).apply {
                action = ACTION_STOP_LAN
            }
            runCatching { context.applicationContext.startService(intent) }
        }
    }
}
