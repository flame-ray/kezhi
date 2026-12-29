package app.kezhi.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class SavedPortalPolicyTest {
  private val hosts = setOf("school.example.test")

  @Test fun resumesOnlyRecentConfirmedSchoolDocuments() {
    val host = hosts.single()
    val page = "https://$host/home"
    assertTrue(SavedPortalPolicy.canResumeExam(page, page, host, 2_000L))
    assertFalse(SavedPortalPolicy.canResumeExam(page, page, host, 180_001L))
    assertFalse(SavedPortalPolicy.canResumeExam(page, page, host, -1L))
    assertFalse(SavedPortalPolicy.canResumeExam(null, page, host, 10L))
    assertFalse(SavedPortalPolicy.canResumeExam(page, "$page/other", host, 10L))
    assertFalse(SavedPortalPolicy.canResumeExam(page, page, "other.example.test", 10L))
    assertFalse(SavedPortalPolicy.canResumeExam("http://$host/", "http://$host/", host, 10L))
  }

  @Test fun permitsOnlyExactSavedHttpsHostAndStandardPort() {
    assertTrue(SavedPortalPolicy.isAllowedUrl("https://school.example.test/timetable?term=2026#week", hosts))
    assertTrue(SavedPortalPolicy.isAllowedUrl("https://school.example.test:443/login", hosts))
    for (url in listOf("http://school.example.test/", "https://school.example.test:8443/", "https://school.example.test.evil.test/", "https://other.example.test/", "file:///tmp/school.html", "javascript:alert(1)", "https://user:pass@school.example.test/", "https://school.example.test/" + "x".repeat(2000))) {
      assertFalse(url, SavedPortalPolicy.isAllowedUrl(url, hosts))
    }
  }

  @Test fun allowsAnExplicitlyApprovedSsoHostForNavigation() {
    assertFalse(SavedPortalPolicy.isAllowedUrl("https://sso.example.test/login", hosts))
    assertTrue(SavedPortalPolicy.isAllowedUrl("https://sso.example.test/login", hosts + "sso.example.test"))
  }

  @Test fun decodesOnlyBoundedJavascriptStringResults() {
    val expected = JSONObject().put("state", "waiting")
    assertEquals("waiting", SavedPortalPolicy.decode(JSONObject.quote(expected.toString()))?.getString("state"))
    for (raw in listOf(null, "null", "true", "{}", "\"not json\"", JSONObject.quote("x".repeat(200001)))) assertNull(SavedPortalPolicy.decode(raw))
  }

  @Test fun scheduleSignalRequiresMultipleRowsAndAcademicHeadings() {
    assertFalse(SavedPortalPolicy.hasSchedule(JSONObject()))
    assertFalse(SavedPortalPolicy.hasSchedule(JSONObject("""{"tables":[{"rows":[["登录","密码"]]}]}""")))
    assertFalse(SavedPortalPolicy.hasSchedule(JSONObject("""{"tables":[{"rows":[["余额"],["100"]]}]}""")))
    assertTrue(SavedPortalPolicy.hasSchedule(JSONObject("""{"tables":[{"rows":[["节次","星期一"],["1-2","测试课程"]]}]}""")))
  }
}
