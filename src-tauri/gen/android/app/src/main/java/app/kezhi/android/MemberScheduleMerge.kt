package app.kezhi.android

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.ceil

/** Pure native counterpart of memberSync.ts. Uncertain input never deletes an old timetable. */
internal object MemberScheduleMerge {
  private val fields = listOf("courseCode", "title", "teacher", "location", "day", "startPeriod", "endPeriod", "weeks")
  private val colors = listOf("blue", "teal", "coral", "violet", "rose", "amber", "indigo")
  fun apply(member: JSONObject, rows: JSONArray, stamp: String): JSONObject {
    val result = JSONObject(member.toString()).put("checkedAt", stamp)
    val old = member.getJSONObject("snapshot")
    val courses = try { parse(rows, old) } catch (_: Exception) { emptyList() }
    if (courses.isEmpty()) return result.put("syncMessage", "官方数据为空或不完整，已保留旧课表，请重新登录核对导入")
    val remaining = courses.associateBy { it.getString("id") }.toMutableMap()
    val oldCourses = objects(old.getJSONArray("courses"))
    var removed = 0
    var changes = 0
    val merged = oldCourses.mapNotNull { local ->
      if (!schoolCourse(local)) return@mapNotNull local
      val official = remaining[local.getString("id")] ?: remaining.values.filter { canMatch(local, it) }.maxByOrNull { similarity(local, it) }
      if (official == null) { removed++; changes++; null }
      else {
        remaining.remove(official.getString("id"))
        if (fields.all { same(local.opt(it), official.opt(it)) }) local
        else { changes++; JSONObject(official.toString()).put("color", local.getString("color")) }
      }
    }.toMutableList()
    changes += remaining.size
    merged.addAll(remaining.values)
    if (removed >= maxOf(2, ceil(oldCourses.count { schoolCourse(it) } / 2.0).toInt()) || (changes > 0 && (old.optJSONArray("courseExceptions")?.length() ?: 0) > 0)) {
      return result.put("syncMessage", "检测到大量删课或与单次调课有关的变化，已保留旧课表，请人工核对导入")
    }
    if (changes == 0) return result.put("successAt", stamp).put("syncMessage", "检查成功，课表无变化")
    if (merged.size > 1000 || merged.map { it.getString("id") }.distinct().size != merged.size) return result.put("syncMessage", "课程数量或标识异常，已保留旧课表，请人工核对")
    // Preserve independently chosen calendar, bell times, local meetings and coverage.
    result.put("previous", JSONObject(old.toString())).put("previousCoverage", JSONObject().put("from", member.getString("from")).put("through", member.getString("through")))
    result.put("snapshot", JSONObject(old.toString()).put("courses", JSONArray(merged)))
    return result.put("successAt", stamp).put("updatedAt", stamp).put("syncMessage", "已更新 $changes 项课程变化，可撤销本次更新")
  }

  fun parse(rows: JSONArray, snapshot: JSONObject): List<JSONObject> {
    require(rows.length() in 1..1000)
    val courses = linkedMapOf<String, JSONObject>()
    objects(rows).forEach { row ->
      val title = text(row, "kcmc")
      val numericDay = Regex("^\\d+").find(row.optString("xqj"))?.value?.toIntOrNull()
      val day = numericDay?.takeIf { it in 1..7 } ?: listOf("一", "二", "三", "四", "五", "六", "日").indexOfFirst { row.optString("xqjmc").contains(it) }.let { it + 1 }
      val periods = Regex("\\d{1,2}").findAll(text(row, "jc", "jcs")).map { it.value.toInt() }.filter { it in 1..30 }.toList()
      val weeks = weeks(text(row, "zcd", "zcdmc"))
      require(title.isNotEmpty() && day in 1..7 && periods.isNotEmpty() && weeks.isNotEmpty())
      val code = text(row, "kch_id", "kch").ifEmpty { "ZF-COURSE" }
      val teacher = text(row, "xm", "jsxm", "jsxx").ifEmpty { "未设置教师" }
      val location = text(row, "cdmc", "jxdd").ifEmpty { "未设置教室" }
      val sourceKey = text(row, "jxb_id", "do_jxb_id").ifEmpty { "$code|$title|$teacher" }
      val identity = listOf(code, title, day, periods.min(), periods.max(), weeks.joinToString("."), location, teacher).joinToString("|")
      val id = "zf-" + hash(identity).toString(36)
      courses[id] = JSONObject().put("id", id).put("courseCode", code).put("title", title).put("teacher", teacher).put("location", location)
        .put("day", day).put("startPeriod", periods.min()).put("endPeriod", periods.max()).put("weeks", JSONArray(weeks))
        .put("color", colors[(hash(sourceKey) % colors.size).toInt()]).put("status", "normal").put("source", "school").put("sourceKey", sourceKey)
    }
    // Match academicCalendar.ts' verified freshman offsets, never infer a new opening date.
    val offset = if (snapshot.optInt("studentGrade", 1) == 1 && snapshot.optInt("semester") == 1) when (snapshot.optInt("academicYear")) { 2025 -> 1; 2026 -> 2; else -> 0 } else 0
    val earliest = courses.values.minOf { course -> ints(course.getJSONArray("weeks")).min() }
    if (offset > 0 && earliest > offset) courses.values.forEach { course -> course.put("weeks", JSONArray(ints(course.getJSONArray("weeks")).map { it - offset })) }
    return courses.values.toList()
  }

  private fun weeks(raw: String): List<Int> {
    val normalized = raw.replace('（', '(').replace('）', ')').replace(Regex("[，、；;]"), ",").replace(Regex("\\s+"), "").replace("单周", "周(单)").replace("双周", "周(双)")
    val weeks = sortedSetOf<Int>()
    normalized.split(',').forEach { part ->
      val range = Regex("(\\d{1,2})(?:-(\\d{1,2}))?").find(part) ?: throw IllegalArgumentException()
      val start = range.groupValues[1].toInt()
      val end = range.groupValues[2].ifEmpty { range.groupValues[1] }.toInt()
      require(start in 1..30 && end in start..30)
      (start..end).filter { if (part.contains("(单)")) it % 2 == 1 else if (part.contains("(双)")) it % 2 == 0 else true }.forEach { weeks.add(it) }
    }
    return weeks.toList()
  }
  private fun hash(value: String): Long { var hash = 0x811c9dc5.toInt(); value.forEach { hash = (hash xor it.code) * 0x01000193 }; return hash.toLong() and 0xffffffffL }
  private fun text(row: JSONObject, vararg keys: String): String = keys.firstNotNullOfOrNull { key -> row.opt(key)?.takeIf { it is String || it is Number }?.toString()?.trim()?.take(200)?.takeIf { it.isNotEmpty() } } ?: ""
  private fun ints(array: JSONArray) = (0 until array.length()).map { array.getInt(it) }
  fun objects(array: JSONArray): List<JSONObject> = (0 until array.length()).map { array.getJSONObject(it) }
  private fun schoolCourse(course: JSONObject) = course.optString("source") == "school" || course.optString("id").startsWith("zf-")
  private fun same(a: Any?, b: Any?) = a?.toString() == b?.toString()
  private fun canMatch(a: JSONObject, b: JSONObject): Boolean = (a.optString("sourceKey").isNotBlank() && a.optString("sourceKey").trim().equals(b.optString("sourceKey").trim(), true)) || listOf("courseCode", "title", "teacher").all { a.optString(it).trim().equals(b.optString(it).trim(), true) }
  private fun similarity(a: JSONObject, b: JSONObject): Int = (if (same(a.opt("day"), b.opt("day"))) 4 else 0) +
    (if (same(a.opt("startPeriod"), b.opt("startPeriod")) && same(a.opt("endPeriod"), b.opt("endPeriod"))) 4 else 0) +
    (if (same(a.opt("weeks"), b.opt("weeks"))) 3 else 0) + (if (same(a.opt("location"), b.opt("location"))) 2 else 0) + (if (same(a.opt("teacher"), b.opt("teacher"))) 1 else 0)
}
