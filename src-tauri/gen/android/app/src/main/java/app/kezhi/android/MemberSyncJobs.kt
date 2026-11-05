package app.kezhi.android

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean

internal object MemberSyncJobs {
  private const val PERIODIC = 74121
  private const val CATCH_UP = 74122
  private val running = AtomicBoolean(false)
  private fun prefs(context: Context) = context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE)
  fun configure(context: Context, path: String): Boolean {
    val file = File(path).canonicalFile
    // The Rust bridge supplies app_data_dir, but verify it is inside this application's private data.
    val root = File(context.applicationInfo.dataDir).canonicalFile
    require(file.name == "kezhi.sqlite3" && file.path.startsWith(root.path + File.separator) && file.isFile)
    prefs(context).edit().putString("database", file.path).apply()
    val enabled = members(MemberSyncStore(file.path).read()).any { eligible(it) }
    val scheduler = context.getSystemService(JobScheduler::class.java)
    if (!enabled) { scheduler.cancel(PERIODIC); scheduler.cancel(CATCH_UP); return false }
    if (scheduler.getPendingJob(PERIODIC) == null) {
      val job = JobInfo.Builder(PERIODIC, ComponentName(context, MemberScheduleJobService::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
        .setPeriodic(24 * 60 * 60 * 1000L, 2 * 60 * 60 * 1000L).build()
      check(scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS) { "后台任务注册失败" }
    }
    if (members(MemberSyncStore(file.path).read()).any { due(it) }) catchUp(context)
    return true
  }
  private fun catchUp(context: Context) {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    if (scheduler.getPendingJob(CATCH_UP) == null) {
      check(scheduler.schedule(JobInfo.Builder(CATCH_UP, ComponentName(context, MemberScheduleJobService::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(60_000).build()) == JobScheduler.RESULT_SUCCESS)
    }
  }
  fun run(
    context: Context,
    forcedMember: String? = null,
    readCredential: (Context, String, String) -> Pair<String, String>? = MemberCredentialReader::read,
    fetchSchedule: (String, String, String, Int, Int) -> org.json.JSONArray = { url, username, password, year, semester -> MemberScheduleHttp().fetch(url, username, password, year, semester) }
  ): Boolean {
    if (!running.compareAndSet(false, true)) throw IllegalStateException("已有课表检查正在运行，请稍后")
    try {
      val path = prefs(context).getString("database", null) ?: return false
      val store = MemberSyncStore(path)
      val targets = members(store.read()).filter { if (forcedMember == null) due(it) else it.optString("id") == forcedMember && supported(it) }
      // Bound each job below the platform execution limit; remaining members are picked up by a later job.
      val started = android.os.SystemClock.elapsedRealtime()
      val cache = mutableMapOf<String, Result<org.json.JSONArray>>()
      for (member in targets) {
        if (Thread.currentThread().isInterrupted) break
        if (android.os.SystemClock.elapsedRealtime() - started > 240_000) return true
        val stamp = timestamp()
        val binding = member.getJSONObject("binding")
        val snapshot = member.getJSONObject("snapshot")
        val account = binding.getString("accountId")
        val identity = "ndnu|$account"
        val requestKey = "$identity|${snapshot.optInt("academicYear")}|${snapshot.optInt("semester")}"
        val claimed = JSONObject(member.toString()).put("checkedAt", stamp).put("syncMessage", "检查已发起；若系统中断可稍后手动重试，原课表已保留")
        if (!store.replace(member, claimed)) continue
        val outcome = cache.getOrPut(requestKey) {
          runCatching {
            try {
              SavedScheduleRefresh.fetch(context, "ndnu", account, snapshot.getInt("academicYear"), snapshot.getInt("semester"),
                daily = forcedMember == null, readCredential = readCredential, fetchSchedule = fetchSchedule)
            } catch (_: SavedRefreshMissing) { throw MemberSyncAttention() }
          }
        }
        if (Thread.currentThread().isInterrupted) break
        val replacement = outcome.fold(
          onSuccess = { rows -> try { MemberScheduleMerge.apply(claimed, rows, stamp) } catch (_: Exception) { JSONObject(claimed.toString()).put("syncMessage", "数据格式异常，已保留旧课表，请人工核对") } },
          onFailure = { error ->
            JSONObject(claimed.toString()).put("syncMessage", if (error is MemberSyncAttention) "自动登录需人工处理：请检查保存的账号密码或在官网完成验证。已暂停每日检查，旧课表未变。" else "本次检查未完成或今天已检查此账号，旧课表未变；可稍后手动检查。")
              .also { if (error is MemberSyncAttention) it.put("daily", false) }
          }
        )
        store.replace(claimed, replacement)
      }
      return false
    } finally { running.set(false) }
  }
  private fun members(state: JSONObject) = MemberScheduleMerge.objects(state.getJSONArray("groups")).flatMap { MemberScheduleMerge.objects(it.getJSONArray("members")) }
  private fun supported(member: JSONObject): Boolean {
    val binding = member.optJSONObject("binding") ?: return false
    return binding.optString("schoolId") == "ndnu" && binding.optString("loginUrl") == MemberScheduleHttp.ORIGIN + MemberScheduleHttp.LOGIN
  }
  private fun eligible(member: JSONObject) = member.optBoolean("daily") && supported(member)
  fun due(member: JSONObject, now: Date = Date()): Boolean {
    if (!eligible(member)) return false
    val checked = member.optString("checkedAt")
    if (checked.isBlank()) return true
    val parsed = try { utcFormat().parse(checked) } catch (_: Exception) { null }
    return parsed == null || localDate(parsed) < localDate(now)
  }
  private fun utcFormat() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC"); isLenient = false }
  private fun timestamp() = utcFormat().format(Date())
  private fun localDate(date: Date) = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(date)
}

class MemberScheduleJobService : JobService() {
  private val executor = Executors.newSingleThreadExecutor()
  private val tasks = java.util.concurrent.ConcurrentHashMap<Int, Future<*>>()
  override fun onStartJob(params: JobParameters): Boolean {
    tasks[params.jobId] = executor.submit {
      val retry = try { MemberSyncJobs.run(applicationContext) } catch (_: Exception) { true }
      if (!Thread.currentThread().isInterrupted) android.os.Handler(mainLooper).post { jobFinished(params, retry) }
    }
    return true
  }
  override fun onStopJob(params: JobParameters): Boolean { tasks.remove(params.jobId)?.cancel(true); return true }
  override fun onDestroy() { tasks.values.forEach { it.cancel(true) }; executor.shutdownNow(); super.onDestroy() }
}
