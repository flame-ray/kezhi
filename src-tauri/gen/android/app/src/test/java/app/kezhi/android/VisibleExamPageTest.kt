package app.kezhi.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class VisibleExamPageTest {
  private val host = "school.example.test"
  private val page = "https://$host/student?lang=zh#exam"
  private fun ready() = JSONObject("""
    {"state":"ready", "pageUrl":"https://school.example.test/student", "ignored":"drop",
     "tables":[{"headers":["课程名称","考试时间"],"ignored":"drop",
                "rows":[["示例课","2027-01-03(08:00-09:30)"]]}]}
  """)

  @Test fun onlyConfirmedFieldsLeaveWebView() {
    val snapshot = requireNotNull(VisibleExamPage.confirm(ready(), page, host))
    assertEquals("https://$host/", snapshot.getString("pageUrl"))
    assertEquals("ready", snapshot.getString("state"))
    assertFalse(snapshot.toString().contains("drop"))
    assertEquals("示例课", snapshot.getJSONArray("tables").getJSONObject(0).getJSONArray("rows").getJSONArray(0).getString(0))
  }

  @Test fun bothSourceAndCurrentPageMustMatchTheSavedSchoolOrigin() {
    for (foreign in listOf("http://$host/student", "https://$host:8443/", "https://$host.other.test/", "https://person@$host/")) {
      assertNull(VisibleExamPage.confirm(ready(), foreign, host))
      assertNull(VisibleExamPage.confirm(ready().put("pageUrl",foreign), page, host))
    }
  }

  @Test fun unconfirmedOrIncompleteResultsKeepWindowOpen() {
    assertNull(VisibleExamPage.confirm(null, page, host))
    for (state in listOf("waiting", "login", "empty", "limit", "link", "exam-tab")) {
      assertNull(VisibleExamPage.confirm(ready().put("state",state), page, host))
    }
    assertNull(VisibleExamPage.confirm(ready().put("tables",JSONArray()), page, host))
    for (rows in listOf(JSONArray(), JSONArray().put(JSONArray().put("missing time")))) {
      val value = ready()
      value.getJSONArray("tables").getJSONObject(0).put("rows", rows)
      assertNull(VisibleExamPage.confirm(value, page, host))
    }
  }
}
