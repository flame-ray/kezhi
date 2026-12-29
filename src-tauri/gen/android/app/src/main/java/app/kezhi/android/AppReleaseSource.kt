package app.kezhi.android

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.net.ssl.SSLException
import org.json.JSONArray
import org.json.JSONObject

/** Shared by foreground checks, notifications and the user-initiated downloader. */
internal class AppReleaseSource(
  private val connect: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
  private val cancelled: () -> Boolean = { false },
  private val active: (HttpURLConnection?) -> Unit = {}
) {
  private val releases = "https://github.com/flame-ray/kezhi/releases"
  private val api = "https://api.github.com/repos/flame-ray/kezhi/releases/latest"

  fun latest(): JSONObject {
    val apiText = try {
      request(api, redirects = false) { readLimited(it, 524288) }
    } catch (error: IOException) {
      if (error is SSLException) throw error
      checkActive()
      return fromReleaseFiles()
    }
    // Invalid or untrusted release data must not trigger an alternate download.
    return JSONObject(apiText)
  }

  private fun fromReleaseFiles(): JSONObject {
    // GitHub's latest asset permalink redirects first to the concrete release tag.
    var tag = ""
    val checksum = request("$releases/latest/download/SHA256SUMS.txt", firstRedirect = { target ->
      val candidate = target.removePrefix("$releases/download/").removeSuffix("/SHA256SUMS.txt")
      require(target == "$releases/download/$candidate/SHA256SUMS.txt" &&
        candidate.matches(Regex("""v\d{1,8}\.\d{1,8}\.\d{1,8}"""))) { "正式版标签无效" }
      tag = candidate
    }) { readLimited(it, 8192) }
    require(tag.isNotEmpty()) { "未找到正式版本标签" }
    val name = "Kezhi-" + tag.substring(1) + "-arm64.apk"
    val entry = checksum.lineSequence().map { it.trim().split(Regex("\\s+"), limit = 2) }
      .singleOrNull { it.size == 2 && it[1] == name } ?: error("未找到唯一的官方安装包校验值")
    val digest = entry[0].lowercase()
    require(digest.matches(Regex("[0-9a-f]{64}"))) { "安装包校验值无效" }
    val address = "$releases/download/$tag/$name"
    // Check size without transferring the APK. Never guess length or a publication date.
    val asset = request(address, method = "HEAD") { it.contentLengthLong to it.lastModified }
    require(asset.second > 0) { "未读取到安装包发布时间" }
    val published = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
      timeZone = TimeZone.getTimeZone("UTC")
    }.format(Date(asset.second))
    val result = JSONObject().put("draft", false).put("prerelease", false)
      .put("tag_name", tag).put("html_url", "$releases/tag/$tag").put("published_at", published)
      .put("body", "已从官方发布页核对安装包，暂时无法获取详细更新说明。")
      .put("assets", JSONArray().put(JSONObject().put("name", name).put("size", asset.first)
        .put("digest", "sha256:$digest").put("browser_download_url", address)))
    AppUpdatePolicy.asset(result)
    return result
  }

  private fun readLimited(connection: HttpURLConnection, limit: Int): String =
    connection.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
      val text = StringBuilder()
      val buffer = CharArray(4096)
      while (true) {
        checkActive()
        val count = reader.read(buffer)
        if (count < 0) break
        require(text.length + count <= limit) { "更新信息过大" }
        text.append(buffer, 0, count)
      }
      text.toString()
    }

  private fun checkActive() {
    if (cancelled() || Thread.currentThread().isInterrupted) throw InterruptedException()
  }

  fun <T> request(
    address: String, method: String = "GET", redirects: Boolean = true,
    firstRedirect: ((String) -> Unit)? = null, read: (HttpURLConnection) -> T
  ): T {
    var current = URL(address)
    repeat(6) { hop ->
      checkActive()
      require(AppUpdatePolicy.trustedUrl(current, redirects)) { "更新服务器地址无效" }
      val connection = connect(current)
      try {
        active(connection)
        checkActive()
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.requestMethod = method
        connection.connectTimeout = 10000
        connection.readTimeout = if (address.endsWith(".apk") && method == "GET") 30000 else 12000
        connection.setRequestProperty("User-Agent", "Kezhi-Android-Updater")
        connection.setRequestProperty("Accept-Encoding", "identity")
        if (!redirects) connection.setRequestProperty("Accept", "application/vnd.github+json")
        val code = connection.responseCode
        if (code in setOf(301, 302, 303, 307, 308) && redirects) {
          current = URL(current, connection.getHeaderField("Location") ?: error("下载重定向无效"))
          if (hop == 0) firstRedirect?.invoke(current.toString())
        } else {
          if (code == 403 || code == 429 || code in 500..599) throw IOException("更新服务暂不可用（$code）")
          require(code == 200) { "更新服务暂不可用（$code）" }
          return read(connection)
        }
      } finally {
        connection.disconnect()
        active(null)
      }
    }
    error("下载重定向过多")
  }
}
