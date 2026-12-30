package app.kezhi.android

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer

/** Zhengfang dashboard lines. Semester filtering and conflict handling stay in parseSchoolExams. */
internal object ExamLines {
  private val pattern = Regex(
    """(20\d\d-20\d\d-[12])-(.{1,120}?)-(20\d\d-\d{1,2}-\d{1,2})\s*\(\s*(\d{1,2}:\d\d)\s*[-~至]\s*(\d{1,2}:\d\d)\s*\)(?:-(.{1,120}))?"""
  )
  private val separator = Regex("""\s*([:-])\s*""")
  private val dash = Regex("[‐‑–—−]")
  private val spaces = Regex("""\s+""")
  private val unsafe = Regex("""学号|准考证号|考生姓名|考生名单|身份证|密码|https?://|\.\.\.""")
  private val term = Regex("""20\d\d-20\d\d-[12]-""")

  fun parse(text: String, host: String): JSONObject? {
    if (text.length !in 1..38_000 || !SavedPortalPolicy.isAllowedUrl("https://$host/", setOf(host))) return null
    val rows = linkedSetOf<List<String>>()
    for (line in text.lineSequence()) {
      if (line.length !in 26..520 || '\t' in line) continue
      val clean = Normalizer.normalize(line, Normalizer.Form.NFKC)
        .replace("\u200b", "").replace("\ufeff", "").trim()
        .replace(dash, "-").replace(spaces, " ").replace(separator, "$1")
      if (unsafe.containsMatchIn(clean)) continue
      val match = pattern.matchEntire(clean) ?: continue
      val (semester, title, date, from, until, room) = match.destructured
      if (title.isBlank() || term.containsMatchIn(title + room)) continue
      rows.add(listOf(semester, title.trim(), "$date($from-$until)", room.trim()))
      if (rows.size > 150) return null
    }
    if (rows.isEmpty()) return null
    val table = JSONObject()
      .put("headers", JSONArray(listOf("学年学期", "课程名称", "考试时间", "考试地点")))
      .put("rows", JSONArray().apply { for (row in rows) put(JSONArray(row)) })
    return JSONObject().put("state", "ready").put("pageUrl", "https://$host/").put("tables", JSONArray().put(table))
  }
}
