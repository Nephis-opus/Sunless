package app.sunless.mobile.engine

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.sunless.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

data class AppUpdateInfo(
    val currentVersion: String,
    val latestVersion: String,
    val apkName: String,
    val downloadUrl: String,
    val releaseUrl: String,
    val hasUpdate: Boolean,
)

/**
 * Checks Nephis-opus/Sunless GitHub Releases for `Sunless-*-android-arm64.apk`,
 * downloads via DownloadManager, and launches Android's package installer via FileProvider.
 */
object AppUpdater {
    private const val RELEASES_LATEST = "https://api.github.com/repos/Nephis-opus/Sunless/releases/latest"
    private val json = Json { ignoreUnknownKeys = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    fun isNewerVersion(latest: String, current: String): Boolean {
        val l = latest.removePrefix("v").split('.').mapNotNull { it.takeWhile(Char::isDigit).toIntOrNull() }
        val c = current.removePrefix("v").split('.').mapNotNull { it.takeWhile(Char::isDigit).toIntOrNull() }
        val max = maxOf(l.size, c.size)
        for (i in 0 until max) {
            val lv = l.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (lv != cv) return lv > cv
        }
        return false
    }

    suspend fun checkForUpdate(): Result<AppUpdateInfo> = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url(RELEASES_LATEST)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "Sunless-Android/${BuildConfig.VERSION_NAME}")
                .build()
            client.newCall(req).execute().use { res ->
                check(res.isSuccessful) { "GitHub Releases returned HTTP ${res.code}" }
                val body = res.body?.string().orEmpty()
                val obj = json.parseToJsonElement(body).jsonObject
                val tag = obj["tag_name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val htmlUrl = obj["html_url"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val assets = obj["assets"]?.jsonArray.orEmpty()
                val apkObj = assets.mapNotNull { it as? kotlinx.serialization.json.JsonObject }.firstOrNull { a ->
                    val name = a["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    name.endsWith(".apk", ignoreCase = true) && name.contains("android", ignoreCase = true)
                } ?: assets.mapNotNull { it as? kotlinx.serialization.json.JsonObject }.firstOrNull { a ->
                    a["name"]?.jsonPrimitive?.contentOrNull.orEmpty().endsWith(".apk", ignoreCase = true)
                }
                val apkName = apkObj?.get("name")?.jsonPrimitive?.contentOrNull.orEmpty()
                val dlUrl = apkObj?.get("browser_download_url")?.jsonPrimitive?.contentOrNull.orEmpty()
                val current = BuildConfig.VERSION_NAME
                val hasUpdate = dlUrl.isNotEmpty() && tag.isNotEmpty() && isNewerVersion(tag, current)
                AppUpdateInfo(
                    currentVersion = current,
                    latestVersion = tag.removePrefix("v").ifBlank { current },
                    apkName = apkName,
                    downloadUrl = dlUrl,
                    releaseUrl = htmlUrl,
                    hasUpdate = hasUpdate,
                )
            }
        }
    }

    fun downloadAndInstall(context: Context, info: AppUpdateInfo): Boolean {
        if (info.downloadUrl.isBlank() || info.apkName.isBlank()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            val perm = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(perm)
            return false
        }
        val appCtx = context.applicationContext
        val dir = appCtx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return false
        val dest = File(dir, info.apkName)
        if (dest.exists()) dest.delete()
        val dm = appCtx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        val req = DownloadManager.Request(Uri.parse(info.downloadUrl))
            .setTitle("Sunless ${info.latestVersion}")
            .setDescription("Downloading update APK…")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setMimeType("application/vnd.android.package-archive")
            .setDestinationUri(Uri.fromFile(dest))
        val downloadId = dm.enqueue(req)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                val id = intent?.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L) ?: -1L
                if (id != downloadId) return
                runCatching { appCtx.unregisterReceiver(this) }
                installApk(appCtx, dest)
            }
        }
        ContextCompat.registerReceiver(
            appCtx,
            receiver,
            IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_EXPORTED,
        )
        return true
    }

    private fun installApk(context: Context, file: File) {
        if (!file.exists()) return
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(intent) }
    }
}
