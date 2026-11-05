package app.kezhi.android

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

@InvokeArg
class MemberSyncArgs {
  lateinit var databasePath: String
  var memberId: String? = null
  var schoolId: String? = null
  var accountId: String? = null
  var academicYear: Int = 0
  var semester: Int = 0
}

@TauriPlugin
class MemberSyncPlugin(private val activity: Activity) : Plugin(activity) {
  private val executor = Executors.newSingleThreadExecutor()
  private val refreshing = AtomicBoolean(false)
  @Command
  fun refreshSavedSchedule(invoke: Invoke) {
    val args = invoke.parseArgs(MemberSyncArgs::class.java)
    if (!refreshing.compareAndSet(false, true)) {
      invoke.resolve(JSObject().put("failure", "cooldown"))
      return
    }
    // Separate execution from member queue: the shared account gate rejects overlap,
    // rather than leaving a stale primary request queued behind unrelated members.
    Thread {
      try {
        val rows = SavedScheduleRefresh.fetch(activity, args.schoolId ?: "", args.accountId ?: "", args.academicYear, args.semester)
        invoke.resolve(JSObject().put("rows", rows))
      } catch (_: SavedRefreshMissing) { invoke.resolve(JSObject().put("failure", "credentials")) }
      catch (_: SavedRefreshBusy) { invoke.resolve(JSObject().put("failure", "cooldown")) }
      catch (_: MemberSyncAttention) { invoke.resolve(JSObject().put("failure", "verify")) }
      catch (_: IllegalArgumentException) { invoke.resolve(JSObject().put("failure", "invalid")) }
      catch (_: Exception) { invoke.resolve(JSObject().put("failure", "network")) }
      finally { refreshing.set(false) }
    }.start()
  }
  @Command
  fun configure(invoke: Invoke) {
    val args = invoke.parseArgs(MemberSyncArgs::class.java)
    executor.execute {
      try { invoke.resolve(JSObject().put("scheduled", MemberSyncJobs.configure(activity, args.databasePath))) }
      catch (_: Exception) { invoke.reject("无法注册每日后台检查，请重新打开应用重试") }
    }
  }
  @Command
  fun check(invoke: Invoke) {
    val args = invoke.parseArgs(MemberSyncArgs::class.java)
    executor.execute {
      try {
        MemberSyncJobs.configure(activity, args.databasePath)
        val id = args.memberId ?: throw IllegalArgumentException()
        require(id.length in 1..100)
        MemberSyncJobs.run(activity, id)
        invoke.resolve()
      } catch (_: Exception) { invoke.reject("课表检查未完成，可能有其他检查正在运行；请稍后重试") }
    }
  }
}
