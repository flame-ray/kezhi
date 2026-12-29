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

  private val ndnu = "https://jwgl.ndnu.edu.cn/jwglxt"
  private val login = "$ndnu/xtgl/login_slogin.html"
  private val timetable = "$ndnu/kbcx/xskbcx_cxXskbcxIndex.html"
  private val home = "$ndnu/xtgl/index_initMenu.html"

  @Test fun confirmedTimetableTriesSignedInHomeBeforeLoginOnlyOnce() {
    val read = ExamPageRead()
    val visited = mutableSetOf(timetable)
    assertNull(read.nextPage(timetable, login, visited)) // no confirmed document or an explicit exam URL
    read.resume(timetable, login)
    assertNull(read.nextPage("$timetable/other", login, visited))
    assertEquals(home, read.nextPage(timetable, login, visited))
    visited.add(home)
    assertEquals(login, read.nextPage(home, login, visited))
    assertNull(read.nextPage(home, login, visited))
  }

  @Test fun unavailableHomeCanFallBackToSavedLoginWithoutLooping() {
    val read = ExamPageRead()
    read.resume(timetable, login)
    val visited = mutableSetOf(timetable)
    assertEquals(home, read.nextPage(timetable, login, visited))
    visited.add(home)
    assertFalse(read.retryLogin("https://other.example.test/", login, visited))
    assertTrue(read.retryLogin(home, login, visited))
    assertFalse(read.retryLogin(home, login, visited))
    read.resume(timetable, login)
    assertNull(read.nextPage(timetable, login, visited + login))
  }

  @Test fun otherSchoolsAndOpenHomeNeverGetAnExtraHomepageHop() {
    val other = "https://school.example.test/home"
    for (page in listOf(other, "$home?lang=zh", "https://jwgl.ndnu.edu.cn.evil.test/index",
        "https://jwgl.ndnu.edu.cn:8443/index", "http://jwgl.ndnu.edu.cn/home")) {
      val schoolLogin = if (page == other) "https://school.example.test/login" else login
      val read = ExamPageRead()
      read.resume(page, schoolLogin)
      assertEquals(schoolLogin, read.nextPage(page, schoolLogin, setOf(page)))
    }
  }

  @Test fun openingExamTabKeepsThePageAndDoesNotConsumeTheQuery() {
    val read = ExamPageRead()
    read.resume(timetable, login)
    assertFalse(read.accept("exam-tab", 100))
    assertFalse(read.queried)
    assertFalse(read.accept("waiting", 5_000))
    assertNull(read.nextPage(timetable, login, setOf(timetable)))
    assertFalse(read.accept("queried", 6_000))
    assertTrue(read.queried)
    assertTrue(read.accept("ready", 7_000))
  }

  @Test fun emptyMustBeStableOnOnePageAndNeverMaskLateResults() {
    val read = ExamPageRead()
    read.accept("queried", 0)
    assertFalse(read.accept("empty", 800))
    assertFalse(read.accept("empty", 2_400))
    assertTrue(read.accept("ready", 3_200))
    assertFalse(read.accept("empty", 4_000))
    read.pageChanged()
    assertFalse(read.accept("empty", 6_400))
    assertFalse(read.accept("waiting", 7_200))
    assertFalse(read.accept("empty", 8_800))
    assertTrue(read.accept("empty", 11_200))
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
