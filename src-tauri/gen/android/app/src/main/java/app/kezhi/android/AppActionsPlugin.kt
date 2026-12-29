package app.kezhi.android

import android.app.Activity
import android.content.Intent
import android.content.ComponentName
import android.appwidget.AppWidgetManager
import android.os.Build
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

@InvokeArg
class UpdateAlertArgs { lateinit var action: String }
@InvokeArg
class ExamCalendarFileArgs { lateinit var content: String }
@InvokeArg
class CourseWidgetArgs { lateinit var content: String }
@InvokeArg
class ShareCardArgs { lateinit var content: String; var share: Boolean = false }

@TauriPlugin
class AppActionsPlugin(private val activity: Activity) : Plugin(activity) {
  private val exporting = AtomicBoolean(false)
  private val worker = Executors.newSingleThreadExecutor()
  private val updater = AppUpdateDownload(activity)

  @Command fun checkAppUpdate(invoke: Invoke) {
    worker.execute {
      try {
        val result = AppReleaseSource().latest()
        invoke.resolve(JSObject().apply { result.keys().forEach { put(it, result.get(it)) } })
      } catch (_: Exception) { invoke.reject("暂时无法核对 GitHub 正式版，请检查网络或稍后重试") }
    }
  }
  @Command fun updateReminders(invoke: Invoke) {
    try {
      val result = UpdateReminders.configure(activity, invoke.parseArgs(UpdateAlertArgs::class.java).action)
      invoke.resolve(JSObject().apply { result.keys().forEach { put(it, result.get(it)) } })
    } catch (error: Exception) { invoke.reject(error.message ?: "无法读取更新提醒设置") }
  }
  @Command fun startAppUpdate(invoke: Invoke) {
    try { updater.start(); invoke.resolve() } catch (error: Exception) { invoke.reject(error.message ?: "无法开始更新", error) }
  }
  @Command fun readAppUpdate(invoke: Invoke) {
    try { val value = updater.status(); invoke.resolve(JSObject().apply { value.keys().forEach { put(it, value.get(it)) } }) }
    catch (error: Exception) { invoke.reject("无法读取下载状态", error) }
  }
  @Command fun cancelAppUpdate(invoke: Invoke) { updater.cancel(); invoke.resolve() }
  @Command fun installAppUpdate(invoke: Invoke) {
    worker.execute {
      try {
        val (status, intent) = updater.prepareInstall()
        activity.runOnUiThread {
          try {
            if (intent != null) {
              // Verification runs in the background. The user may have left the app meanwhile.
              if (activity.isFinishing || activity.isDestroyed || !activity.hasWindowFocus()) {
                invoke.reject("请返回课织后点“安装更新”")
                return@runOnUiThread
              }
              activity.startActivity(intent)
            }
            invoke.resolve(JSObject().put("status", status))
          } catch (error: Exception) { invoke.reject(error.message ?: "无法打开安装界面", error) }
        }
      } catch (error: Exception) { invoke.reject(error.message ?: "无法打开安装界面", error) }
    }
  }
  @Command fun openUpdateInstallSettings(invoke: Invoke) {
    activity.runOnUiThread { try { updater.openSettings(); invoke.resolve() } catch (error: Exception) { invoke.reject(error.message ?: "无法打开安装权限设置", error) } }
  }

  @Command
  fun exportShareCard(invoke: Invoke) {
    if (!exporting.compareAndSet(false, true)) { invoke.reject("已有文件正在导出"); return }
    try {
      val args = invoke.parseArgs(ShareCardArgs::class.java)
      require(args.content.length <= 16 * 1024 * 1024 && args.content.startsWith("iVBORw0KGgo")) { "图片格式或大小无效" }
      if (args.share) {
        worker.execute {
          try {
            val file = java.io.File(activity.cacheDir, "kezhi-share.png")
            file.writeBytes(ShareCardNative.decode(args.content))
            val uri = ShareCardNative.contentUri(activity, file)
            val send = ShareCardNative.shareIntent(uri)
            activity.runOnUiThread {
              try { activity.startActivity(Intent.createChooser(send, "分享课表")); invoke.resolve(JSObject().put("shared", true)) }
              catch (error: Exception) { invoke.reject("无法打开系统分享", error) }
              finally { exporting.set(false) }
            }
          } catch (error: Exception) { exporting.set(false); invoke.reject("无法生成分享图片", error) }
        }
      } else activity.runOnUiThread {
        try { startActivityForResult(invoke, ShareCardNative.saveIntent(), "shareCardFileChosen") }
        catch (error: Exception) { exporting.set(false); invoke.reject("无法打开系统文件保存窗口", error) }
      }
    } catch (error: Exception) { exporting.set(false); invoke.reject(error.message ?: "图片无效", error) }
  }

  @ActivityCallback
  fun shareCardFileChosen(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) { exporting.set(false); invoke.resolve(JSObject().put("saved", false)); return }
    worker.execute {
      try {
        val bytes = ShareCardNative.decode(invoke.parseArgs(ShareCardArgs::class.java).content)
        val stream = activity.contentResolver.openOutputStream(uri, "w") ?: error("文件不可写")
        stream.use { it.write(bytes) }
        invoke.resolve(JSObject().put("saved", true))
      } catch (error: Exception) { invoke.reject("图片保存失败，请重新选择位置", error) }
      finally { exporting.set(false) }
    }
  }

  @Command
  fun readCourseWidgetStatus(invoke: Invoke) {
    worker.execute {
      try {
        val report = CourseWidgetDiagnostics.read(activity)
        invoke.resolve(JSObject().apply { report.keys().forEach { key -> put(key, report.get(key)) } })
      }
      catch (error: Exception) { invoke.reject("无法读取小组件状态", error) }
    }
  }

  @Command
  fun configureCourseWidget(invoke: Invoke) {
    activity.runOnUiThread {
      try { activity.startActivity(Intent(activity, CourseWidgetConfigureActivity::class.java)); invoke.resolve() }
      catch (error: Exception) { invoke.reject("无法打开小组件设置", error) }
    }
  }

  @Command
  fun readWidgetNavigation(invoke: Invoke) {
    val value = WidgetNavigation.read(activity)
    invoke.resolve(JSObject().put("pending", value ?: org.json.JSONObject.NULL))
  }

  @Command
  fun acknowledgeWidgetNavigation(invoke: Invoke) {
    try { WidgetNavigation.acknowledge(activity, invoke.parseArgs(CourseWidgetArgs::class.java).content); invoke.resolve() }
    catch (error: Exception) { invoke.reject("无法确认小组件跳转", error) }
  }

  @Command
  fun syncCourseWidget(invoke: Invoke) {
    try {
      val content = invoke.parseArgs(CourseWidgetArgs::class.java).content
      worker.execute {
        try { CourseWidgetStore.save(activity, content); CourseWidgetProvider.refresh(activity); invoke.resolve() }
        catch (error: Exception) { invoke.reject("桌面小组件同步失败", error) }
      }
    } catch (error: Exception) { invoke.reject("小组件数据无效", error) }
  }

  @Command
  fun pinCourseWidget(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val manager = AppWidgetManager.getInstance(activity)
        val supported = Build.VERSION.SDK_INT >= 26 && manager.isRequestPinAppWidgetSupported
        val requested = supported && manager.requestPinAppWidget(ComponentName(activity, CourseWidgetProvider::class.java), null, null)
        invoke.resolveObject(requested)
      } catch (error: Exception) { invoke.reject("无法打开桌面添加窗口，请从桌面小组件列表添加", error) }
    }
  }

  @Command
  fun goHome(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        // Open the launcher without finishing the activity or terminating the process.
        activity.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        invoke.resolve()
      } catch (error: Exception) { invoke.reject("无法返回桌面，请使用系统主页手势", error) }
    }
  }

  @Command
  fun saveExamCalendar(invoke: Invoke) {
    if (!exporting.compareAndSet(false, true)) { invoke.reject("已有文件正在导出"); return }
    try {
      val text = invoke.parseArgs(ExamCalendarFileArgs::class.java).content
      require(text.toByteArray(Charsets.UTF_8).size <= 4 * 1024 * 1024 && text.startsWith("BEGIN:VCALENDAR\r\n") && text.endsWith("END:VCALENDAR\r\n")) { "日历内容格式或大小无效" }
      activity.runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/calendar").putExtra(Intent.EXTRA_TITLE, "Kezhi-exams.ics")
          startActivityForResult(invoke, intent, "calendarFileChosen")
        } catch (error: Exception) { exporting.set(false); invoke.reject("无法打开系统文件保存窗口", error) }
      }
    } catch (error: Exception) { exporting.set(false); invoke.reject(error.message ?: "无法导出日历", error) }
  }

  @ActivityCallback
  fun calendarFileChosen(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) {
      exporting.set(false); invoke.resolve(JSObject().put("saved", false)); return
    }
    worker.execute {
      try {
        val bytes = invoke.parseArgs(ExamCalendarFileArgs::class.java).content.toByteArray(Charsets.UTF_8)
        val stream = activity.contentResolver.openOutputStream(uri, "wt") ?: error("文件不可写")
        stream.use { it.write(bytes) }
        invoke.resolve(JSObject().put("saved", true))
      } catch (error: Exception) { invoke.reject("日历文件写入失败，请重新选择保存位置", error) }
      finally { exporting.set(false) }
    }
  }
}
