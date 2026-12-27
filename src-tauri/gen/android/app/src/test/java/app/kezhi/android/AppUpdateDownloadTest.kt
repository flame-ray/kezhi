package app.kezhi.android

import android.app.Activity
import android.content.pm.PackageInfo
import android.content.pm.Signature
import android.content.pm.SigningInfo
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowBuild
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class AppUpdateDownloadTest {
  private fun response(url: URL, body: InputStream) = object : HttpURLConnection(url) {
    override fun getResponseCode() = 200
    override fun getInputStream() = body
    override fun connect() {}
    override fun disconnect() { body.close() }
    override fun usingProxy() = false
  }

  private fun awaitState(download: AppUpdateDownload, expected: String) {
    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    while (System.nanoTime() < deadline) {
      val state = download.status().getString("state")
      if (state == expected) return
      if (state == "error") break
      Thread.sleep(10)
    }
    fail("Expected $expected, saw ${download.status()}")
  }

  @Test fun canImmediatelyRetryAfterNetworkLossAndAfterCacheLoss() {
    ShadowBuild.setSupportedAbis(arrayOf("arm64-v8a"))
    val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    val pm = shadowOf(activity.packageManager)
    fun versionInfo(version: String, code: Long) = PackageInfo().apply {
      packageName = activity.packageName
      applicationInfo = activity.applicationInfo
      longVersionCode = code
      versionName = version
      signingInfo = SigningInfo().also { shadowOf(it).setSignatures(arrayOf(Signature("aabb"))) }
    }
    val partial = File(activity.cacheDir, "kezhi-update.partial.apk")
    val completed = File(activity.cacheDir, "kezhi-update.apk")
    pm.installPackage(versionInfo("1.0.0", 1))
    pm.setPackageArchiveInfo(partial.absolutePath, versionInfo("2.0.0", 2))
    pm.setCanRequestPackageInstalls(true)
    val metadata = """{"draft":false,"prerelease":false,"tag_name":"v2.0.0","assets":[{"name":"Kezhi-2.0.0-arm64.apk","size":3,"digest":"sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","browser_download_url":"https://github.com/flame-ray/kezhi/releases/download/v2.0.0/Kezhi-2.0.0-arm64.apk"}]}"""
    var attempts = 0
    val download = AppUpdateDownload(activity) { url ->
      val body = when {
        url.host == "api.github.com" -> metadata.byteInputStream()
        ++attempts == 1 -> object : ByteArrayInputStream("abc".toByteArray()) {
          override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (pos > 0) throw IOException("disconnected")
            return super.read(buffer, offset, 1)
          }
        }
        else -> "abc".byteInputStream()
      }
      response(url, body)
    }

    download.start()
    awaitState(download, "error")
    assertEquals(1L, download.status().getLong("downloaded"))
    assertFalse(partial.exists())
    download.start()
    awaitState(download, "ready")
    assertTrue(completed.delete())
    assertTrue(download.status().getString("error").contains("重新下载"))
    download.start()
    awaitState(download, "ready")
    completed.writeText("abx")
    assertThrows(IllegalStateException::class.java) { download.prepareInstall() }
    assertEquals("error", download.status().getString("state"))
    download.start()
    awaitState(download, "ready")
    assertEquals(4, attempts)
  }
}
