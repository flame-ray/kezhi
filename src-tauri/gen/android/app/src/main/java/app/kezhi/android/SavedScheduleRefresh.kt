package app.kezhi.android

import android.content.Context
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class SavedRefreshBusy : Exception()
internal class SavedRefreshMissing : Exception()

/** Shared by primary schedule refresh and member jobs; secrets never cross the JS bridge. */
internal object SavedScheduleRefresh {
  private val active = mutableSetOf<String>()
  fun fetch(
    context: Context, school: String, account: String, year: Int, semester: Int,
    daily: Boolean = false,
    readCredential: (Context, String, String) -> Pair<String, String>? = MemberCredentialReader::read,
    fetchSchedule: (String, String, String, Int, Int) -> JSONArray = { url, user, password, y, term -> MemberScheduleHttp().fetch(url, user, password, y, term) },
    now: Long = System.currentTimeMillis()
  ): JSONArray {
    require(school == "ndnu" && account.matches(Regex("[A-Za-z0-9_-]{1,64}")))
    require(year in 2000..2100 && semester in 1..2)
    val identity = "$school|$account"
    val ledger = context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE)
    synchronized(active) {
      val last = ledger.getLong(identity, 0)
      val elapsed = now - last
      val sameDay = last > 0 && last <= now && localDate(last) == localDate(now)
      if (identity in active || (last > 0 && elapsed >= 0 && elapsed < 60_000) || (daily && sameDay)) throw SavedRefreshBusy()
      // Persist before any login attempt, including failures and process interruption.
      check(ledger.edit().putLong(identity, now).commit())
      active.add(identity)
    }
    try {
      if (Thread.currentThread().isInterrupted) throw InterruptedException()
      val credentials = try { readCredential(context, school, account) } catch (_: Exception) { throw SavedRefreshMissing() }
        ?: throw SavedRefreshMissing()
      return fetchSchedule(MemberScheduleHttp.ORIGIN + MemberScheduleHttp.LOGIN, credentials.first, credentials.second, year, semester)
    } finally { synchronized(active) { active.remove(identity) } }
  }
  private fun localDate(time: Long) = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(time))
}
