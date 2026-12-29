package app.kezhi.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import androidx.core.app.NotificationCompat
import java.util.concurrent.Executors
import java.util.concurrent.Future
import org.json.JSONObject

/** Optional local checks. No school account, download or installation is involved. */
internal object UpdateReminders {
  const val JOB_ID = 74123
  const val CHANNEL = "kezhi-version-updates"
  const val ACTION = "app.kezhi.android.SHOW_UPDATE"
  private var opened: String? = null
  private fun prefs(context: Context) = context.getSharedPreferences("kezhi_release_alerts", Context.MODE_PRIVATE)
  private fun permitted(context: Context): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) return false
    return Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  @Synchronized fun capture(intent: Intent): Boolean {
    if (intent.action != ACTION) return false
    // Only select an existing validated local release. Never open external URLs from intents.
    opened = intent.getStringExtra("version")?.takeIf { it.length <= 32 }
    return opened != null
  }

  @Synchronized fun configure(context: Context, action: String): JSONObject {
    val store = prefs(context)
    val jobs = context.getSystemService(JobScheduler::class.java)
    val manager = context.getSystemService(NotificationManager::class.java)
    when (action) {
      "enable" -> {
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
          NotificationChannel(CHANNEL, "软件更新", NotificationManager.IMPORTANCE_DEFAULT)
        )
        require(permitted(context)) { "请在系统设置中允许课织发送软件更新通知" }
        val task = JobInfo.Builder(JOB_ID, ComponentName(context, ReleaseCheckService::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .setPeriodic(3 * 60 * 60 * 1000L).setPersisted(true).build()
        check(jobs.schedule(task) == JobScheduler.RESULT_SUCCESS) { "无法安排后台更新检查" }
        store.edit().putBoolean("enabled", true).apply()
      }
      "disable" -> {
        store.edit().clear().apply()
        opened = null
        jobs.cancel(JOB_ID)
        manager.cancel(JOB_ID)
      }
      "status" -> Unit
      else -> error("更新提醒操作无效")
    }
    val enabled = store.getBoolean("enabled", false) && jobs.getPendingJob(JOB_ID) != null
    val result = JSONObject().put("enabled", enabled).put("permitted", permitted(context))
    val cached = runCatching { JSONObject(store.getString("latest", "") ?: "") }.getOrNull()
    if (cached != null) {
      val version = runCatching { AppUpdatePolicy.asset(cached).version }.getOrNull()
      if (enabled && version != null && newer(version, BuildConfig.VERSION_NAME)) {
        result.put("latest", cached).put("opened", opened == version)
      } else {
        store.edit().remove("latest").apply()
        manager.cancel(JOB_ID)
      }
    }
    opened = null
    return result
  }

  fun newer(version: String, installed: String): Boolean {
    fun parts(text: String): List<Int>? {
      val items = text.split('.')
      if (items.size != 3) return null
      return items.map { it.toIntOrNull()?.takeIf { n -> n >= 0 } ?: return null }
    }
    val a = parts(version) ?: return false
    val b = parts(installed) ?: return false
    for (i in a.indices) if (a[i] != b[i]) return a[i] > b[i]
    return false
  }

  fun check(context: Context, latest: () -> JSONObject = { AppReleaseSource().latest() }) {
    val store = prefs(context)
    if (!store.getBoolean("enabled", false) || !permitted(context)) return
    val release = latest()
    val asset = AppUpdatePolicy.asset(release)
    if (!newer(asset.version, BuildConfig.VERSION_NAME) ||
        release.optString("html_url") != "https://github.com/flame-ray/kezhi/releases/tag/v" + asset.version) return
    synchronized(this) {
      if (Thread.currentThread().isInterrupted || !store.getBoolean("enabled", false) || !permitted(context)) return
      if (!newer(asset.version, store.getString("notified", "0.0.0") ?: "0.0.0")) return
      val intent = Intent(context, MainActivity::class.java).setAction(ACTION)
        .putExtra("version", asset.version).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
      val pending = PendingIntent.getActivity(context, JOB_ID, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val notification = NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setContentTitle("课织 " + asset.version + " 已发布")
        .setContentText("点此查看更新内容和安装包").setAutoCancel(true)
        .setContentIntent(pending).setCategory(NotificationCompat.CATEGORY_RECOMMENDATION).build()
      val cache = JSONObject().apply {
        for (key in listOf("tag_name", "html_url", "draft", "prerelease", "published_at")) put(key, release.get(key))
        put("body", release.optString("body").take(30000))
        put("assets", org.json.JSONArray().put(JSONObject().put("name", "Kezhi-" + asset.version + "-arm64.apk")
          .put("size",asset.size).put("browser_download_url",asset.url).put("digest","sha256:" + asset.sha256)))
      }
      context.getSystemService(NotificationManager::class.java).notify(JOB_ID, notification)
      store.edit().putString("latest", cache.toString()).putString("notified", asset.version).apply()
    }
  }
}

class ReleaseCheckService : JobService() {
  private val executor = Executors.newSingleThreadExecutor()
  private var task: Future<*>? = null
  private var generation = 0
  override fun onStartJob(params: JobParameters): Boolean {
    val run = ++generation
    task = executor.submit {
      // Periodic jobs naturally retry at the next interval.
      runCatching { UpdateReminders.check(applicationContext) }
      Handler(mainLooper).post { if (generation == run) jobFinished(params, false) }
    }
    return true
  }
  override fun onStopJob(params: JobParameters): Boolean {
    generation++
    task?.cancel(true)
    return false
  }
  override fun onDestroy() { generation++; executor.shutdownNow(); super.onDestroy() }
}
