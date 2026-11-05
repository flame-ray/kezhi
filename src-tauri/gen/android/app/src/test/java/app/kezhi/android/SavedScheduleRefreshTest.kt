package app.kezhi.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class SavedScheduleRefreshTest {
  private lateinit var context: Context
  private val now = 1_793_750_400_000L
  private val fakeSecret = "test-only-vault-password"
  private var reads = 0
  private var requests = 0
  private val reader: (Context, String, String) -> Pair<String, String>? = { _, school, account ->
    assertEquals("ndnu", school)
    reads++
    account to fakeSecret
  }
  private val fetcher: (String, String, String, Int, Int) -> JSONArray = { url, username, password, year, semester ->
    assertEquals(MemberScheduleHttp.ORIGIN + MemberScheduleHttp.LOGIN, url)
    assertEquals(fakeSecret, password)
    assertEquals(2026, year)
    assertEquals(1, semester)
    requests++
    JSONArray().put(JSONObject().put("account", username))
  }
  @Before fun setup() {
    context = RuntimeEnvironment.getApplication()
    context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE).edit().clear().commit()
  }
  private fun fetch(account: String = "account-one", daily: Boolean = false, at: Long = now) =
    SavedScheduleRefresh.fetch(context, "ndnu", account, 2026, 1, daily, reader, fetcher, at)

  @Test fun usesOnlyRequestedNativeCredentialAndReturnsRows() {
    assertEquals("account-one", fetch().getJSONObject(0).getString("account"))
    assertEquals(1, reads)
    assertEquals(1, requests)
    val persisted = context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE).all
    assertEquals(mapOf("ndnu|account-one" to now), persisted)
    assertFalse(persisted.toString().contains(fakeSecret))
  }

  @Test fun interactiveAndDailyRefreshShareCooldownAndDayLedger() {
    fetch()
    assertThrows(SavedRefreshBusy::class.java) { fetch(at = now + 59_999) }
    assertThrows(SavedRefreshBusy::class.java) { fetch(daily = true, at = now + 120_000) }
    assertEquals(1, reads)
    assertEquals(1, requests)
    fetch(at = now + 60_000)
    assertEquals(2, requests)
    fetch(daily = true, at = now + 86_400_000)
    assertEquals(3, requests)
  }

  @Test fun differentAccountsDoNotReuseRowsOrBlockEachOther() {
    assertEquals("account-one", fetch().getJSONObject(0).getString("account"))
    assertEquals("account-two", fetch("account-two").getJSONObject(0).getString("account"))
    assertEquals(2, reads)
    assertEquals(2, requests)
  }

  @Test fun missingOrUnreadableVaultRequiresManualSaveAndNeverRequestsLogin() {
    assertThrows(SavedRefreshMissing::class.java) {
      SavedScheduleRefresh.fetch(context, "ndnu", "missing", 2026, 1, readCredential = { _, _, _ -> null }, fetchSchedule = fetcher, now = now)
    }
    assertThrows(SavedRefreshMissing::class.java) {
      SavedScheduleRefresh.fetch(context, "ndnu", "unreadable", 2026, 1, readCredential = { _, _, _ -> throw IllegalStateException(fakeSecret) }, fetchSchedule = fetcher, now = now)
    }
    assertThrows(SavedRefreshBusy::class.java) { fetch("missing", at = now + 1) }
    assertEquals(0, reads)
    assertEquals(0, requests)
  }

  @Test fun rejectedOrFailedLoginIsAttemptedOnceAndRetainsCooldown() {
    for ((account, failure) in listOf("challenge" to MemberSyncAttention(), "offline" to java.io.IOException("test offline"))) {
      var attempts = 0
      assertThrows(failure.javaClass) {
        SavedScheduleRefresh.fetch(context, "ndnu", account, 2026, 1, readCredential = reader,
          fetchSchedule = { _, _, _, _, _ -> attempts++; throw failure }, now = now)
      }
      assertEquals(1, attempts)
      assertThrows(SavedRefreshBusy::class.java) { fetch(account, at = now + 1) }
      // A later explicit attempt is allowed; the in-flight guard was released on failure.
      fetch(account, at = now + 60_000)
    }
  }

  @Test fun accountInFlightStaysBlockedAfterCooldownUntilRequestFinishes() {
    val entered = CountDownLatch(1)
    val release = CountDownLatch(1)
    val failure = AtomicReference<Throwable?>(null)
    val worker = Thread {
      try {
        SavedScheduleRefresh.fetch(context, "ndnu", "account-one", 2026, 1, readCredential = reader,
          fetchSchedule = { _, _, _, _, _ ->
            entered.countDown()
            check(release.await(5, TimeUnit.SECONDS))
            JSONArray()
          }, now = now)
      } catch (error: Throwable) { failure.set(error) }
    }
    worker.start()
    try {
      assertTrue(entered.await(5, TimeUnit.SECONDS))
      assertThrows(SavedRefreshBusy::class.java) { fetch(at = now + 120_000) }
      assertEquals(1, reads)
    } finally { release.countDown(); worker.join(5_000) }
    assertFalse(worker.isAlive)
    assertNull(failure.get())
    fetch(at = now + 120_000)
    assertEquals(2, reads)
  }

  @Test fun unsupportedSchoolAndInvalidRequestNeverReadCredentials() {
    for ((school, account, year, semester) in listOf(
      listOf("other", "account", "2026", "1"), listOf("ndnu", "bad/account", "2026", "1"),
      listOf("ndnu", "account", "1999", "1"), listOf("ndnu", "account", "2026", "3")
    )) {
      assertThrows(IllegalArgumentException::class.java) {
        SavedScheduleRefresh.fetch(context, school, account, year.toInt(), semester.toInt(), readCredential = reader, fetchSchedule = fetcher, now = now)
      }
    }
    assertEquals(0, reads)
    assertEquals(0, requests)
    assertTrue(context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE).all.isEmpty())
  }
}
