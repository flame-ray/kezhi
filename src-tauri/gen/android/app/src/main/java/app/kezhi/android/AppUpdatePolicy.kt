package app.kezhi.android

import org.json.JSONObject
import java.net.URL

internal data class UpdateAsset(val version: String, val url: String, val size: Long, val sha256: String)
internal object AppUpdatePolicy {
  fun errorMessage(error: Exception): String = when (error) {
    is java.net.SocketTimeoutException -> "更新连接超时，请检查网络后重试"
    is java.net.UnknownHostException -> "无法连接更新服务器，请检查网络或 DNS 后重试"
    is javax.net.ssl.SSLException -> "更新服务器的安全连接失败，请检查系统时间和网络后重试"
    is java.io.IOException -> "下载连接中断，请检查网络后重新下载"
    else -> error.message?.takeIf { it.isNotBlank() } ?: "更新失败，请重试"
  }
  fun verifyIdentity(expectedPackage: String, expectedVersion: String, actualPackage: String, actualVersion: String?, installedVersion: Long, candidateVersion: Long, installedSignatures: List<String>, candidateSignatures: List<String>) {
    require(actualPackage == expectedPackage) { "安装包不属于课织" }
    require(actualVersion == expectedVersion) { "安装包版本与发布版本不一致" }
    require(candidateVersion > installedVersion) { "当前已是最新版本" }
    require(installedSignatures.isNotEmpty() && installedSignatures == candidateSignatures) { "安装包签名与当前应用不一致" }
  }
  fun trustedUrl(url: URL, redirects: Boolean): Boolean = url.protocol == "https" && url.port in listOf(-1, 443) && url.userInfo == null &&
    (url.host == "api.github.com" || (redirects && url.host in setOf("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")))

  fun asset(release: JSONObject): UpdateAsset {
    require(!release.optBoolean("draft", true) && !release.optBoolean("prerelease", true)) { "未找到正式版本" }
    val tag = release.getString("tag_name")
    require(tag.matches(Regex("v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)"))) { "版本号无效" }
    val version = tag.substring(1)
    val name = "Kezhi-$version-arm64.apk"
    val assets = release.getJSONArray("assets")
    val entry = (0 until assets.length()).map { assets.getJSONObject(it) }.singleOrNull { it.optString("name") == name } ?: error("该版本没有适用于此设备的安装包")
    val size = entry.getLong("size")
    require(size in 1..(200L * 1024 * 1024)) { "安装包大小无效" }
    val digest = entry.optString("digest")
    val hash = digest.removePrefix("sha256:").lowercase()
    require(digest.startsWith("sha256:") && hash.matches(Regex("[0-9a-f]{64}"))) { "更新缺少可信校验值，请稍后重试" }
    val url = "https://github.com/flame-ray/kezhi/releases/download/$tag/$name"
    require(entry.getString("browser_download_url") == url) { "更新下载地址无效" }
    return UpdateAsset(version, url, size, hash)
  }
}
