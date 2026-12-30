package app.kezhi.android

import android.webkit.WebView
import org.json.JSONObject
import org.json.JSONTokener

/** One reader for the visible dialog and the automatic exam check. */
internal object ExamPageReader {
  private const val ASSET = "kezhi-exam-page.js"
  private var source: String? = null

  // Called only on the WebView thread. The second pass is a separate evaluation:
  // a syntax error or a replaced global on the host page must not break both passes.
  fun read(view: WebView, host: String, term: ExamTerm? = null, queried: Boolean = false,
           current: () -> Boolean, done: (JSONObject) -> Unit) {
    if (!current()) return
    val origin = JSONObject.quote("https://$host")
    val script = source ?: try {
      view.context.assets.open(ASSET).bufferedReader().use { it.readText() }.also { source = it }
    } catch (_: Exception) { null }

    fun retryLines(first: JSONObject) {
      if (!current()) return
      view.evaluateJavascript(visibleLines(origin)) { raw ->
        if (!current()) return@evaluateJavascript
        val lines = decodeLines(raw, host)
        done(lines ?: first)
      }
    }

    if (script == null) {
      retryLines(state("asset-error"))
      return
    }
    view.evaluateJavascript(request(script, origin, term, queried)) { raw ->
      if (!current()) return@evaluateJavascript
      val response = SavedPortalPolicy.decode(raw) ?: state("script-error")
      when (response.optString("state")) {
        "script-error", "waiting" -> retryLines(response)
        else -> done(response)
      }
    }
  }

  private fun state(value: String) = JSONObject().put("state", value)

  internal fun request(script: String, origin: String, term: ExamTerm?, queried: Boolean): String {
    val args = if (term == null) "0,0,true,true" else "${term.year},${term.semester},$queried,false"
    return """
      (function () {
        if (location.origin !== $origin) return '{"state":"origin"}';
        var inputs = document.querySelectorAll('input[type=password]');
        for (var i=0; i<inputs.length; i++) {
          if (inputs[i].getClientRects().length) return '{"state":"login"}';
        }
        try {
          return (
            $script
          )($args);
        } catch (err) { return '{"state":"script-error"}'; }
      })()
    """.trimIndent()
  }

  // No clicks, JSON library, Map, iterator, date conversion or form reads.
  // Only bounded, complete exam lines after the personal heading can leave the page.
  internal fun visibleLines(origin: String) = """
    (function () {
      if (location.origin !== $origin) return 'origin';
      var docs = [document], found = '', count = 0;
      for (var i=0; i<docs.length; i++) {
        var doc = docs[i], j, frames, child, passwords, parts;
        if (!doc.body) continue;
        passwords = doc.querySelectorAll('input[type=password]');
        for (j=0; j<passwords.length; j++) {
          if (passwords[j].getClientRects().length) return 'login';
        }
        frames = doc.querySelectorAll('iframe,frame');
        for (j=0; j<frames.length && docs.length<12; j++) {
          try {
            child = frames[j].contentDocument;
            if (child && child.location.origin === $origin && frames[j].getClientRects().length) docs.push(child);
          } catch (ignore) {}
        }
        var active = doc.querySelectorAll('.nav-tabs .active,[role=tab][aria-selected=true]');
        var grades = false;
        for (j=0; j<active.length; j++) {
          if (active[j].getClientRects().length && /^成\s*绩$/.test(active[j].innerText.trim())) grades = true;
        }
        if (grades) continue;
        parts = (doc.body.innerText || '').split(/[\r\n]+/);
        var inList = false, previous = '';
        for (j=0; j<parts.length; j++) {
          var line = parts[j].trim();
          if (!line) continue;
          var heading = line.replace(/\s/g,'');
          if (/^(成绩考试|我的考试|个人考试安排|学生个人考试安排)$/.test(heading) ||
              (heading === '考试' && previous === '成绩')) {
            inList = true;
          } else if (inList) {
            if (line.length>520 || /学号|考生姓名|准考证号|\t/.test(line) ||
                !/^20\d\d\s*[-－–—]\s*20\d\d\s*[-－–—]\s*[12]\s*[-－–—].*20\d\d[-－–—]\d{1,2}[-－–—]\d{1,2}\s*[(（]\s*\d{1,2}[:：]\d\d\s*[-－–—~至]\s*\d{1,2}[:：]\d\d\s*[)）]/.test(line)) {
              inList = false;
            } else {
              found += '\n' + line;
              if (++count>150 || found.length>38000) return 'limit';
            }
          }
          previous = heading;
        }
      }
      return count ? 'exam-lines' + found : 'waiting';
    })()
  """.trimIndent()

  internal fun decodeLines(raw: String?, host: String): JSONObject? {
    if (raw == null || raw.length > 240_000) return null
    val text = try { JSONTokener(raw).nextValue() as? String } catch (_: Exception) { null } ?: return null
    return when (text) {
      "limit", "login", "origin" -> state(text)
      else -> if (text.startsWith("exam-lines\n")) ExamLines.parse(text.substringAfter('\n'), host) else null
    }
  }
}
