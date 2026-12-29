package app.kezhi.android

import android.app.Application
import android.app.NotificationManager
import android.app.job.JobScheduler
import java.net.HttpURLConnection
import java.net.URL
import java.net.UnknownHostException
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class UpdateReminderTest {
  private val hash = "b".repeat(64)
  private val root = "https://github.com/flame-ray/kezhi/releases/download/v19.3.2/"
  private val calls = mutableListOf<String>()
  private fun github(status: Int = 403, line: String = "$hash  Kezhi-19.3.2-arm64.apk", first: String = root + "SHA256SUMS.txt") =
    AppReleaseSource(connect = { address ->
      object : HttpURLConnection(address) {
        override fun connect() {}
        override fun disconnect() {}
        override fun usingProxy() = false
        override fun getResponseCode(): Int {
          calls.add("$requestMethod $address")
          if (address.host == "api.github.com") {
            if (status == 0) throw UnknownHostException()
            return status
          }
          return if (address.host == "github.com") 302 else 200
        }
        override fun getHeaderField(key: String): String? {
          if (key != "Location") return null
          return if (address.path.contains("/latest/")) first
            else "https://release-assets.githubusercontent.com/" + address.path.substringAfterLast("/")
        }
        override fun getContentLengthLong() = 23000000L
        override fun getLastModified() = 1798503855000L
        override fun getInputStream() = if (address.path.endsWith("SHA256SUMS.txt")) line.byteInputStream()
          else error("must not automatically download an APK")
      }
    })

  @Test fun rateLimitOrApiOutageUsesOnlyChecksumAndHead() {
    for (status in listOf(403, 429, 503, 0)) {
      calls.clear()
      val release = github(status).latest()
      val asset = AppUpdatePolicy.asset(release)
      assertEquals("19.3.2", asset.version)
      assertEquals(hash, asset.sha256)
      assertEquals(23000000L, asset.size)
      // API, then 3 requests through the checksum redirects and 2 HEAD requests.
      assertEquals(listOf("GET", "GET", "GET", "GET", "HEAD", "HEAD"), calls.map { it.substringBefore(" ") })
      assertTrue(calls.none { it.startsWith("GET ") && it.endsWith(".apk") })
      assertTrue(calls.takeLast(2).all { it.startsWith("HEAD ") })
      assertTrue(release.getString("published_at").endsWith("Z"))
    }
  }

  @Test fun rejectsForeignRedirectsAndWrongChecksums() {
    assertTrue(runCatching { github(first="https://other.example/test").latest() }.isFailure)
    assertTrue(runCatching { github(line="bad  Kezhi-19.3.2-arm64.apk").latest() }.isFailure)
    assertTrue(runCatching { github(line="$hash  Kezhi-1.0.1-arm64.apk").latest() }.isFailure)
    val line = "$hash  Kezhi-19.3.2-arm64.apk"
    assertTrue(runCatching { github(line="$line\n$line").latest() }.isFailure)
  }

  @Test fun onlyNewerNumericReleasesNotify() {
    assertTrue(UpdateReminders.newer("2.10.0","2.9.9"))
    assertFalse(UpdateReminders.newer("2.2.1","2.2.1"))
    assertFalse(UpdateReminders.newer("2.2.0","2.2.1"))
    assertFalse(UpdateReminders.newer("2.3.0-beta","2.2.1"))
  }

  @Test fun optInNotifiesOnceAndTapOpensOnlyTheVerifiedRelease() {
    val app = RuntimeEnvironment.getApplication() as Application
    val jobs = app.getSystemService(JobScheduler::class.java)
    val notices = shadowOf(app.getSystemService(NotificationManager::class.java))
    UpdateReminders.check(app) { error("disabled should not fetch") }
    assertTrue(UpdateReminders.configure(app, "enable").getBoolean("enabled"))
    assertTrue(checkNotNull(jobs.getPendingJob(UpdateReminders.JOB_ID)).isPersisted)
    val release = github().latest()
    UpdateReminders.check(app) { release }
    val notification = notices.getNotification(UpdateReminders.JOB_ID)
    assertNotNull(notification)
    assertTrue(UpdateReminders.capture(shadowOf(notification.contentIntent).savedIntent))
    val route = UpdateReminders.configure(app, "status")
    assertTrue(route.getBoolean("opened"))
    assertEquals("19.3.2", AppUpdatePolicy.asset(route.getJSONObject("latest")).version)
    assertFalse(UpdateReminders.configure(app, "status").getBoolean("opened"))
    app.getSystemService(NotificationManager::class.java).cancel(UpdateReminders.JOB_ID)
    UpdateReminders.check(app) { release }
    assertNull(notices.getNotification(UpdateReminders.JOB_ID))
    UpdateReminders.configure(app,"disable")
    assertNull(jobs.getPendingJob(UpdateReminders.JOB_ID))
    UpdateReminders.check(app) { error("disabled should not fetch") }
  }
}
