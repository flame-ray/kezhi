package app.kezhi.android

import org.json.JSONArray
import org.json.JSONObject

/** Only a user-confirmed, nonempty personal listing may leave the official school page. */
internal object VisibleExamPage {
  fun confirm(page: JSONObject?, currentUrl: String, host: String): JSONObject? {
    if (page == null || page.optString("state") != "ready") return null
    val source = page.optString("pageUrl")
    if (!SavedPortalPolicy.isAllowedUrl(currentUrl, setOf(host)) ||
        !SavedPortalPolicy.isAllowedUrl(source, setOf(host))) return null
    val tables = page.optJSONArray("tables") ?: return null
    if (tables.length() !in 1..10) return null
    val output = JSONArray()
    for (i in 0 until tables.length()) {
      val table = tables.optJSONObject(i) ?: return null
      val headers = table.optJSONArray("headers") ?: return null
      val rows = table.optJSONArray("rows") ?: return null
      if (headers.length() !in 1..60 || rows.length() !in 1..150) return null
      for (j in 0 until rows.length()) {
        val row = rows.optJSONArray(j) ?: return null
        if (row.length() != headers.length()) return null
      }
      output.put(JSONObject().put("headers", headers).put("rows", rows))
    }
    // No need to retain query parameters, fragments or path-based session IDs.
    return JSONObject().put("state", "ready").put("pageUrl", "https://$host/").put("tables", output)
  }

  fun hint(state: String?) = when (state) {
    "login" -> "请先在学校官网登录，再打开个人考试列表"
    "limit" -> "当前页记录过多，请选择个人当学期考试列表后重试"
    "empty" -> "当前页暂无考试，请核对学期或等待列表加载完成"
    "origin" -> "请回到已保存的学校教务网站再读取"
    "asset-error" -> "读取组件加载失败（E01），可复制考试行后点「粘贴考试列表」"
    "script-error", null -> "网页未返回考试数据（E02），可复制考试行后点「粘贴考试列表」"
    "ready" -> "考试数据格式不完整（E03），请复制考试行后点「粘贴考试列表」"
    else -> "还没读到考试，请点「成绩」旁的「考试」，等列表显示后再读取"
  }
}
