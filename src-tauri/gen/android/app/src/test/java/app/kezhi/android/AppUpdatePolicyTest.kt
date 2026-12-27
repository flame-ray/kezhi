package app.kezhi.android

import java.net.URL
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class AppUpdatePolicyTest {
  @Test fun networkFailuresOfferUsefulRetryGuidance() {
    assertTrue(AppUpdatePolicy.errorMessage(java.net.SocketTimeoutException()).contains("超时"))
    assertTrue(AppUpdatePolicy.errorMessage(java.net.UnknownHostException()).contains("网络"))
    assertTrue(AppUpdatePolicy.errorMessage(java.io.IOException()).contains("重新下载"))
    assertEquals("安装包签名与当前应用不一致", AppUpdatePolicy.errorMessage(IllegalArgumentException("安装包签名与当前应用不一致")))
  }
  private fun release() = JSONObject("""{"draft":false,"prerelease":false,"tag_name":"v2.1.0","assets":[{"name":"Kezhi-2.1.0-arm64.apk","size":100,"digest":"sha256:${"a".repeat(64)}","browser_download_url":"https://github.com/flame-ray/kezhi/releases/download/v2.1.0/Kezhi-2.1.0-arm64.apk"}]}""")
  private fun rejects(action: () -> Unit) { try { action(); fail("expected rejection") } catch (_: Exception) {} }

  @Test fun acceptsOnlyOfficialReleaseAssetAndDigest() {
    assertEquals("2.1.0", AppUpdatePolicy.asset(release()).version)
    rejects { AppUpdatePolicy.asset(release().put("prerelease", true)) }
    rejects { AppUpdatePolicy.asset(release().put("tag_name", "v2.1.0-beta")) }
    rejects { val r = release(); r.getJSONArray("assets").getJSONObject(0).put("browser_download_url", "https://evil.example/file.apk"); AppUpdatePolicy.asset(r) }
    rejects { val r = release(); r.getJSONArray("assets").getJSONObject(0).put("digest", ""); AppUpdatePolicy.asset(r) }
  }
  @Test fun rejectsUntrustedRedirects() {
    assertTrue(AppUpdatePolicy.trustedUrl(URL("https://release-assets.githubusercontent.com/file"), true))
    for (url in listOf("http://github.com/file", "https://github.com.evil.example/file", "https://evil.example/file", "https://u@github.com/file", "https://github.com:8443/file")) assertFalse(AppUpdatePolicy.trustedUrl(URL(url), true))
    assertFalse(AppUpdatePolicy.trustedUrl(URL("https://github.com/file"), false))
  }
  @Test fun requiresNewerVersionAndIdenticalSigningCertificate() {
    fun verify(pkg: String = "app.kezhi", version: String = "2.1.0", code: Long = 20100, signature: List<String> = listOf("abc")) = AppUpdatePolicy.verifyIdentity("app.kezhi", "2.1.0", pkg, version, 20000, code, listOf("abc"), signature)
    verify(); rejects { verify(pkg="other") }; rejects { verify(version="2.0.0") }; rejects { verify(code=20000) }; rejects { verify(signature=listOf("wrong")) }; rejects { verify(signature=emptyList()) }
  }
}
