package app.sunless.mobile.engine

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import app.sunless.mobile.SunlessApp
import app.sunless.mobile.MainActivity
import app.sunless.mobile.R
import app.sunless.mobile.data.Store

/**
 * Local notification dispatcher for background room completion and tool approvals.
 * Mirrors Desktop Settings -> Rooms -> Notifications without altering desktop code.
 */
object Notifier {
    const val CHANNEL_ID = "hysails_rooms"
    const val EXTRA_ROOM_ID = "hysails_room_id"
    const val EXTRA_OPEN_TAB = "singularity_open_tab"

    fun hasPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun notifyRoomFinished(roomId: String, roomName: String, agentName: String? = null) {
        val title = agentName?.takeIf { it.isNotBlank() }?.let { "$it finished in $roomName" }
            ?: "Reply ready in $roomName"
        post(
            roomId = roomId,
            notifId = roomId.hashCode(),
            title = title,
            body = "Tap to open the room",
            priority = NotificationCompat.PRIORITY_DEFAULT,
        )
    }

    fun notifyApprovalNeeded(roomId: String, roomName: String, agentName: String, toolName: String) {
        post(
            roomId = roomId,
            notifId = (roomId + ":approval").hashCode(),
            title = "$agentName wants to run $toolName",
            body = "Waiting for approval in $roomName",
            priority = NotificationCompat.PRIORITY_HIGH,
        )
    }

    private fun post(
        roomId: String,
        notifId: Int,
        title: String,
        body: String,
        priority: Int,
    ) {
        val ctx = SunlessApp.appContext ?: return
        if (SunlessApp.isForeground) return
        if (!Store.settings.value.notify) return
        if (!hasPermission(ctx)) return

        val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        ensureChannel(mgr)

        val intent = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ROOM_ID, roomId)
        }
        val pi = PendingIntent.getActivity(
            ctx,
            notifId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notif = NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_splash_logo)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setPriority(priority)
            .build()

        runCatching { mgr.notify(notifId, notif) }
    }

    private fun ensureChannel(mgr: NotificationManager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Room updates",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Alerts when an agent finishes replying or needs tool approval in the background."
        }
        mgr.createNotificationChannel(channel)
    }
}
