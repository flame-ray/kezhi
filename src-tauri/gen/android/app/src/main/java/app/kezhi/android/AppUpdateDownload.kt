package app.kezhi.android

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** User-initiated, app-private download. The OS still owns installation and consent. */
internal class AppUpdateDownload(
  private val activity: Activity,
  private val openConnection: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection }
) {
  private val worker = Executors.newSingleThreadExecutor()
  private val cancelled = AtomicBoolean(false)
  private val lock = Any()
  private var state = "idle"
  private var downloaded = 0L
  private var total = 0L
  private var version = ""
  private var failure = ""
  private var verifiedFile: File? = null
  private var verifiedHash = ""
  private var activeConnection: HttpURLConnection? = null

  private fun publish(next: String, error: String = "") = synchronized(lock) { state = next; failure = error }
  private fun invalidateFile(message: String) {
    verifiedFile = null
    verifiedHash = ""
    state = "error"
    failure = message
  }
  private fun checkReadyFile() {
    if (state != "ready") return
    val file = verifiedFile
    if (file == null || !file.isFile || file.length() != total) invalidateFile("安装包已丢失或不完整，请重新下载")
  }
  fun status(): JSONObject = synchronized(lock) {
    checkReadyFile()
    JSONObject().put("state", state).put("downloaded", downloaded).put("total", total).put("version", version).put("error", failure)
  }

  fun start() {
    synchronized(lock) {
      require(state !in setOf("checking", "downloading", "verifying")) { "更新下载正在进行中" }
      cancelled.set(false)
      state = "checking"; downloaded = 0; total = 0; version = ""; failure = ""; verifiedFile = null; verifiedHash = ""
    }
    worker.execute {
      val partial = File(activity.cacheDir, "kezhi-update.partial.apk")
      val completed = File(activity.cacheDir, "kezhi-update.apk")
      try {
        require(Build.SUPPORTED_ABIS.contains("arm64-v8a")) { "此设备不支持当前安装包架构" }
        partial.delete(); completed.delete()
        val metadata = request("https://api.github.com/repos/flame-ray/kezhi/releases/latest", false)
        val body = metadata.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
          val text = StringBuilder(); val buffer = CharArray(8192)
          while (true) { val count = reader.read(buffer); if (count < 0) break; require(text.length + count <= 524288) { "更新信息过大" }; text.append(buffer, 0, count) }
          text.toString()
        }
        metadata.disconnect(); synchronized(lock) { activeConnection = null }
        val asset = AppUpdatePolicy.asset(JSONObject(body))
        val expectedSize = asset.size; val expectedHash = asset.sha256
        if (cancelled.get()) throw InterruptedException()
        synchronized(lock) { version = asset.version; total = expectedSize; state = "downloading" }
        val connection = request(asset.url, true)
        val hash = MessageDigest.getInstance("SHA-256")
        connection.inputStream.use { input -> partial.outputStream().buffered().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            if (cancelled.get()) throw InterruptedException()
            val count = input.read(buffer); if (count < 0) break
            synchronized(lock) { downloaded += count; require(downloaded <= expectedSize) { "安装包大小不匹配" } }
            hash.update(buffer, 0, count); output.write(buffer, 0, count)
          }
        } }
        connection.disconnect(); synchronized(lock) { activeConnection = null }
        if (cancelled.get()) throw InterruptedException()
        publish("verifying")
        require(partial.length() == expectedSize && hash.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == expectedHash) { "安装包校验失败，请重新下载" }
        verifyPackage(partial, asset.version)
        synchronized(lock) {
          if (cancelled.get()) throw InterruptedException()
          require(partial.renameTo(completed)) { "无法保存安装包" }
          verifiedFile = completed; verifiedHash = expectedHash; state = "ready"
        }
      } catch (error: Exception) {
        synchronized(lock) { activeConnection?.disconnect(); activeConnection = null }
        partial.delete(); completed.delete()
        if (cancelled.get() || error is InterruptedException) publish("cancelled") else publish("error", AppUpdatePolicy.errorMessage(error))
      }
    }
  }

  private fun request(address: String, redirects: Boolean): HttpURLConnection {
    var current = address
    repeat(6) {
      if (cancelled.get()) throw InterruptedException()
      val url = URL(current)
      require(AppUpdatePolicy.trustedUrl(url, redirects)) { "更新服务器地址无效" }
      val connection = openConnection(url)
      connection.instanceFollowRedirects = false; connection.connectTimeout = 15000; connection.readTimeout = 30000
      connection.setRequestProperty("User-Agent", "Kezhi-Android-Updater")
      synchronized(lock) {
        if (cancelled.get()) throw InterruptedException()
        activeConnection = connection
      }
      val code = connection.responseCode
      if (code in 300..399 && redirects) { val next = connection.getHeaderField("Location") ?: error("下载重定向无效"); current = URL(url, next).toString(); connection.disconnect() }
      else { require(code in 200..299) { "更新服务暂不可用（$code）" }; return connection }
    }
    error("下载重定向过多")
  }

  private fun verifyPackage(file: File, expectedVersion: String) {
    val pm = activity.packageManager
    @Suppress("DEPRECATION") val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION") val candidate = pm.getPackageArchiveInfo(file.absolutePath, flags) ?: error("安装包无法解析")
    @Suppress("DEPRECATION") val installed = pm.getPackageInfo(activity.packageName, flags)
    fun versionCode(info: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    fun signatures(info: PackageInfo): List<String> {
      @Suppress("DEPRECATION") val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
      return signatures?.map { signature -> MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) } }?.sorted() ?: emptyList()
    }
    AppUpdatePolicy.verifyIdentity(activity.packageName, expectedVersion, candidate.packageName, candidate.versionName,
      versionCode(installed), versionCode(candidate), signatures(installed), signatures(candidate))
  }

  fun cancel() {
    synchronized(lock) { cancelled.set(true); activeConnection?.disconnect() }
  }
  fun prepareInstall(): Pair<String, Intent?> {
    val (file, expectedHash, expectedVersion) = synchronized(lock) {
      checkReadyFile()
      check(state == "ready") { failure.ifBlank { "请先下载并校验更新" } }
      Triple(checkNotNull(verifiedFile), verifiedHash, version)
    }
    if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) return Pair("permission_required", null)
    try {
      val digest = MessageDigest.getInstance("SHA-256")
      file.inputStream().buffered().use { input -> val buffer = ByteArray(64 * 1024); while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) } }
      require(digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == expectedHash) { "安装包已变化，请重新下载" }
      verifyPackage(file, expectedVersion)
    } catch (error: Exception) {
      val message = if (error is java.io.IOException) "无法读取安装包，请重新下载" else AppUpdatePolicy.errorMessage(error)
      synchronized(lock) { if (verifiedFile === file) invalidateFile(message) }
      throw IllegalStateException(message, error)
    }
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
    return Pair("installer_opened", Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }
  fun openSettings() {
    require(Build.VERSION.SDK_INT >= 26) { "此系统无需安装权限设置" }
    activity.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
  }
}
