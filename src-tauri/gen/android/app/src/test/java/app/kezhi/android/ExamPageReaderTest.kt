package app.kezhi.android

import android.webkit.ValueCallback
import android.webkit.WebView
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class ExamPageReaderTest {
  private val host = "school.example"
  private val lines = (1..5).map { "2026-2027-1-仿真课程$it-2027-01-${19+it}(10:10-11:40)-D-T10$it" }
  private val raw = JSONObject.quote("exam-lines\n" + lines.joinToString("\n"))

  private class Browser : WebView(RuntimeEnvironment.getApplication()) {
    var count = 0
    var js = ""
    lateinit var send: ValueCallback<String>
    override fun evaluateJavascript(script: String, resultCallback: ValueCallback<String>?) {
      count++
      js = script
      send = requireNotNull(resultCallback)
    }
  }

  @Test fun bothModesRecoverWhenWebViewReturnsNullInsteadOfAString() {
    for (term in listOf(null, ExamTerm(2026, 1))) {
      val view = Browser()
      var result: JSONObject? = null
      ExamPageReader.read(view, host, term, current = { true }) { result = it }
      assertTrue(view.js.contains(if (term == null) "(0,0,true,true)" else "(2026,1,false,false)"))
      view.send.onReceiveValue("null")
      assertEquals(2, view.count)
      assertTrue(view.js.contains("exam-lines"))
      assertFalse(view.js.contains("click("))
      view.send.onReceiveValue(raw)
      val page = requireNotNull(VisibleExamPage.confirm(result, "https://$host/home?secret", host))
      assertEquals("https://$host/", page.getString("pageUrl"))
      val rows = page.getJSONArray("tables").getJSONObject(0).getJSONArray("rows")
      assertEquals(5, rows.length())
      assertEquals("2027-01-20(10:10-11:40)", rows.getJSONArray(0).getString(2))
      assertEquals("D-T105", rows.getJSONArray(4).getString(3))
      view.destroy()
    }
  }

  @Test fun changingPageBeforeOrDuringRetryCannotCompleteAnOldRead() {
    for (before in listOf(true,false)) {
      val view = Browser()
      var current = true
      ExamPageReader.read(view, host, current = { current }) { fail("stale result") }
      if (before) current = false
      view.send.onReceiveValue(JSONObject.quote("""{"state":"script-error"}"""))
      assertEquals(if (before) 1 else 2, view.count)
      current = false
      if (!before) view.send.onReceiveValue(raw)
      view.destroy()
    }
  }

  @Test fun onlyUnsuccessfulReadsStartTheFallback() {
    for (state in listOf("login","origin","limit","ready","term","queried","exam-tab","empty")) {
      val view = Browser()
      var result = ""
      ExamPageReader.read(view, host, current = { true }) { result = it.getString("state") }
      view.send.onReceiveValue(JSONObject.quote(JSONObject().put("state",state).toString()))
      assertEquals(1, view.count)
      assertEquals(state, result)
      view.destroy()
    }
  }

  @Test fun pasteHandlesFullWidthCharactersAndDropsMessagesAndDuplicates() {
    val line = "2026-2027-1-测试课（一）-基础-2027-1-2（09：00—11：00）-A-B123"
    val page = requireNotNull(ExamLines.parse("消息 2026-12-01 13:12:11\r\n$line\r\n$line\n$line 学号", host))
    val rows = page.getJSONArray("tables").getJSONObject(0).getJSONArray("rows")
    assertEquals(1,rows.length())
    assertEquals("测试课(一)-基础", rows.getJSONArray(0).getString(1))
    assertEquals("2027-1-2(09:00-11:00)", rows.getJSONArray(0).getString(2))
    assertFalse(page.toString().contains("消息"))
  }

  @Test fun malformedOrOversizedDataCannotBeSaved() {
    for (input in listOf("消息", "成绩", "学号 " + lines.first(), lines.joinToString(""), "x".repeat(38001),
        "2026-2027-1-课程-2027-01-01(08:00)-A-301", lines.first() + "\t个人信息")) {
      assertNull(ExamLines.parse(input,host))
    }
    for (value in listOf(null,"null","{}","true",JSONObject.quote(lines[0]), JSONObject.quote("exam-lines\n无内容"))) {
      assertNull(ExamPageReader.decodeLines(value,host))
    }
    assertNull(ExamPageReader.decodeLines(raw,"user@school.example"))
    assertEquals("login", ExamPageReader.decodeLines(JSONObject.quote("login"),host)?.getString("state"))
  }
}
