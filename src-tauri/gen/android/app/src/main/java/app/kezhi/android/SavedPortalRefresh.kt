package app.kezhi.android

import android.annotation.SuppressLint
import android.app.Activity
import android.net.Uri
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import org.json.JSONTokener
import java.util.Locale

internal data class ExamTerm(val year: Int, val semester: Int)

/** A single fresh page read, never a replay of the previous import snapshot. */
internal class SavedPortalRefresh(
  private val activity: Activity,
  private val loginUrl: String,
  private val scheduleUrl: String?,
  private val allowedHosts: Set<String>,
  private val examTerm: ExamTerm? = null,
  private val readCredential: () -> Pair<String, String>?,
  private val reserveLogin: () -> Boolean,
  private val complete: (String?, String?, String?) -> Unit
) {
  private val handler = Handler(Looper.getMainLooper())
  private var view: WebView? = null
  private var examViewport: FrameLayout? = null
  private var stopped = false
  private var checking = false
  private var submitted = false
  private var triedSavedPageAfterLogin = false
  private val examRead = ExamPageRead()
  private var pageLoading = true
  private var navigationEpoch = 0
  private var lastNavigationAt = SystemClock.elapsedRealtime()
  private val visited = mutableSetOf<String>()
  private val timeout = Runnable { finish(error = if (examTerm != null) examRead.failureMessage() else "自动刷新超时，请打开已保存的学校连接完成验证或重新选择课表页；原课表未修改") }
  private val poll = object : Runnable {
    override fun run() {
      if (stopped) return
      checkPage()
      if (!stopped) handler.postDelayed(this, 800)
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  fun start(confirmedView: WebView? = null) {
    try {
      val webView = confirmedView ?: WebView(activity)
      view = webView
      if (confirmedView != null) {
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.webChromeClient = null
      }
      webView.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
        allowFileAccess = false
        allowContentAccess = false
        javaScriptCanOpenWindowsAutomatically = false
        setSupportMultipleWindows(false)
        mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
      }
      CookieManager.getInstance().setAcceptCookie(true)
      CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)
      // A fully off-screen WebView can defer layout and lazy exam panels.
      webView.alpha = if (examTerm != null) 1f else 0f
      webView.isFocusable = false
      webView.isClickable = false
      webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      val root = activity.findViewById<ViewGroup>(android.R.id.content)
      val density = activity.resources.displayMetrics.density
      val width = (360 * density).toInt()
      val height = (640 * density).toInt()
      if (examTerm != null) {
        // Keep the viewport in bounds behind the main app. The wrapper, not the page,
        // suppresses all pixels and prevents touch or keyboard focus reaching the site.
        val viewport = object : FrameLayout(activity) {
          override fun dispatchTouchEvent(event: MotionEvent): Boolean = false
        }.apply {
          alpha = 0f
          descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        examViewport = viewport
        webView.translationX = 0f
        webView.clearFocus()
        viewport.addView(webView, ViewGroup.LayoutParams(width, height))
        root.addView(viewport, 0, ViewGroup.LayoutParams(width, height))
      } else {
        webView.translationX = -width.toFloat() - 10
        root.addView(webView, ViewGroup.LayoutParams(width, height))
      }
      webView.webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = navigation(request.url.toString())
        @Suppress("DEPRECATION")
        override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean = navigation(url)
        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
          navigationEpoch++
          examRead.pageChanged()
          checking = false
          pageLoading = true
          lastNavigationAt = SystemClock.elapsedRealtime()
          if (!SavedPortalPolicy.isAllowedUrl(url, allowedHosts)) finish(error = "学校跳转到了未确认的登录网址，请打开已保存连接确认后重试")
        }
        override fun onPageFinished(view: WebView, url: String) {
          pageLoading = false
          CookieManager.getInstance().flush()
          handler.postDelayed({ checkPage() }, 400)
        }
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
          if (request.isForMainFrame) finish(error = "学校页面加载失败，请检查网络或校园 VPN；原课表未修改")
        }
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, error: WebResourceResponse) {
          if (!request.isForMainFrame) return
          if (!submitted && error.statusCode in listOf(401, 403, 404, 410) &&
              examRead.retryLogin(request.url.toString(), loginUrl, visited)) {
            navigate(loginUrl)
          } else finish(error = "学校页面暂时不可用，请稍后重试；原课表未修改")
        }
        override fun onReceivedSslError(view: WebView, ssl: SslErrorHandler, error: SslError) {
          ssl.cancel(); finish(error = "学校证书校验失败，已停止自动登录")
        }
        override fun onFormResubmission(view: WebView, dontResend: android.os.Message, resend: android.os.Message) { dontResend.sendToTarget() }
      }
      handler.postDelayed(timeout, 60_000)
      handler.postDelayed(poll, 800)
      val current = confirmedView?.url
      if (examTerm != null && current != null && (scheduleUrl == null || scheduleUrl == current)) {
        if (scheduleUrl == null) examRead.resume(current, loginUrl)
        visited.add(current)
        pageLoading = false
        handler.post { checkPage() }
      } else {
        val start = scheduleUrl ?: if (examTerm != null) examRead.initialPage(loginUrl) else loginUrl
        navigate(start)
      }
    } catch (_: Exception) { finish(error = "无法启动已保存连接，请打开学校登录页重试") }
  }

  private fun navigation(url: String): Boolean {
    if (SavedPortalPolicy.isAllowedUrl(url, allowedHosts)) return false
    finish(error = "学校跳转到了未确认的登录网址，请打开已保存连接确认后重试")
    return true
  }

  private fun navigate(url: String) {
    if (stopped || navigation(url)) return
    visited.add(url)
    pageLoading = true
    lastNavigationAt = SystemClock.elapsedRealtime()
    view?.loadUrl(url)
  }

  private fun checkPage() {
    val webView = view ?: return
    if (stopped || checking || pageLoading) return
    val page = webView.url ?: return
    if (!SavedPortalPolicy.isAllowedUrl(page, allowedHosts)) { navigation(page); return }
    checking = true
    val epoch = navigationEpoch
    // Inspect first; decrypt only on an actual password page at the saved login origin.
    webView.evaluateJavascript("Boolean(Array.from(document.querySelectorAll('input[type=\"password\"]')).some(n=>n.getClientRects().length))") { result ->
      if (stopped) return@evaluateJavascript
      if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
      if (result == "true") login(webView, epoch, page) else capture(webView, epoch, page)
    }
  }

  private fun isCurrentPage(webView: WebView, epoch: Int, page: String): Boolean {
    val current = !stopped && !pageLoading && view === webView && navigationEpoch == epoch && webView.url == page
    // A same-document URL change has no onPageStarted callback; let the next poll inspect it.
    if (!current && navigationEpoch == epoch) checking = false
    return current
  }

  private fun login(webView: WebView, epoch: Int, page: String) {
    if (!SavedPortalPolicy.isAllowedUrl(webView.url ?: "", setOf(Uri.parse(loginUrl).host.orEmpty().lowercase(Locale.ROOT)))) {
      finish(error = "学校使用独立认证网址，请把实际登录页保存为连接网址后重试")
      return
    }
    val credential = try { readCredential() } catch (_: Exception) { null }
    if (credential == null) { finish(error = "此连接尚未保存有效账号密码，请打开已保存连接补充一次"); return }
    val script = try { activity.assets.open("kezhi-saved-login.js").bufferedReader().use { it.readText() } }
      catch (_: Exception) { finish(error = "自动登录组件不可用，请重新安装应用后重试"); return }
    val payload = JSONObject().put("host", Uri.parse(loginUrl).host.orEmpty().lowercase(Locale.ROOT))
      .put("username", credential.first).put("password", credential.second)
    // Probe without submitting, so unsupported forms do not consume a password attempt.
    webView.evaluateJavascript("$script($payload, false)") { raw ->
      if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
      val state = SavedPortalPolicy.decode(raw)?.optString("state")
      when (state) {
        "verification" -> finish(error = "学校要求验证码或短信验证，请打开已保存连接完成验证；账号密码无需重输")
        "origin", "unknown" -> finish(error = "此登录页面需要人工确认，请打开已保存连接；已保存账号密码仍会填入")
        "credentials" -> finish(error = "此连接缺少账号密码，请打开已保存连接补充一次")
        "waiting" -> {
          if (submitted) {
            checking = false
            if (SystemClock.elapsedRealtime() - lastNavigationAt > 12_000) finish(error = "自动登录未成功，请打开已保存连接检查密码或验证；原课表未修改")
          } else if (!reserveLogin()) finish(error = "该账号刚刚尝试过自动登录，请至少 60 秒后再刷新")
          else {
            submitted = true
            lastNavigationAt = SystemClock.elapsedRealtime()
            webView.evaluateJavascript("$script($payload, true)") { submittedRaw ->
              if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
              checking = false
              if (!stopped && SavedPortalPolicy.decode(submittedRaw)?.optString("state") !in listOf("submitted", "no-login")) {
                finish(error = "未识别到可自动提交的登录按钮，请打开已保存连接继续")
              }
            }
          }
        }
        else -> { checking = false }
      }
    }
  }

  private fun capture(webView: WebView, epoch: Int, page: String) {
    if (examTerm != null) {
      captureExams(webView, epoch, page, examTerm)
      return
    }
    val script = try { activity.assets.open("kezhi-schedule-snapshot.js").bufferedReader().use { it.readText() } }
      catch (_: Exception) { finish(error = "课表读取组件不可用"); return }
    webView.evaluateJavascript(script) { raw ->
      if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
      val snapshot = SavedPortalPolicy.decode(raw)
      if (snapshot != null && SavedPortalPolicy.hasSchedule(snapshot)) {
        finish(snapshot.toString(), webView.url ?: loginUrl)
        return@evaluateJavascript
      }
      if (submitted && scheduleUrl != null && !triedSavedPageAfterLogin && webView.url != scheduleUrl) {
        triedSavedPageAfterLogin = true
        checking = false
        navigate(scheduleUrl)
        return@evaluateJavascript
      }
      val linksScript = """(() => { const a=Array.from(document.querySelectorAll('a[href]')).find(a=>/^(我的课表|学生课表|个人课表|课表查询|查询课表|周课表|学期课表|课表)${'$'}/.test((a.innerText||'').replace(/\s+/g,''))); return a ? a.href : ''; })()"""
      webView.evaluateJavascript(linksScript) { linkRaw ->
        if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
        checking = false
        if (stopped) return@evaluateJavascript
        val link = try { JSONTokener(linkRaw).nextValue() as? String } catch (_: Exception) { null }
        if (!link.isNullOrBlank() && link !in visited && visited.size < 5 && SavedPortalPolicy.isAllowedUrl(link, allowedHosts)) navigate(link)
        else if (SystemClock.elapsedRealtime() - lastNavigationAt > 15_000) finish(error = "未能直接读取课表，请打开已保存连接并导入一次实际课表页，以便下次一键刷新")
      }
    }
  }

  private val examScript by lazy {
    activity.assets.open("kezhi-exam-page.js").bufferedReader().use { it.readText() }
  }
  private fun captureExams(webView: WebView, epoch: Int, page: String, term: ExamTerm) {
    val school = setOf(Uri.parse(loginUrl).host.orEmpty().lowercase(Locale.ROOT))
    if (!SavedPortalPolicy.isAllowedUrl(page, school)) {
      checking = false
      return
    }
    if (submitted && scheduleUrl != null && !triedSavedPageAfterLogin && page != scheduleUrl) {
      triedSavedPageAfterLogin = true
      checking = false
      navigate(scheduleUrl)
      return
    }
    val script = try { examScript } catch (_: Exception) { finish(error = "考试读取组件不可用，请重新安装课织"); return }
    webView.evaluateJavascript("$script(" + term.year + "," + term.semester + "," + examRead.queried + ")") { raw ->
      if (!isCurrentPage(webView, epoch, page)) return@evaluateJavascript
      checking = false
      val response = SavedPortalPolicy.decode(raw)
      val now = SystemClock.elapsedRealtime()
      val state = response?.optString("state")
      if (examRead.accept(state, now)) {
        finish(response.toString(), page)
        return@evaluateJavascript
      }
      when (state) {
        "limit" -> finish(error = "考试安排数据过多，本次未导入，请选择个人当学期考试页")
        "term" -> finish(error = "学校页面未提供所选学期的考试信息，请核对课表学期")
        "link" -> {
          val link = response?.optString("url").orEmpty()
          if (link !in visited && visited.size < 5 && SavedPortalPolicy.isAllowedUrl(link, school)) {
            navigate(link)
            return@evaluateJavascript
          }
        }
      }
      val elapsed = now - lastNavigationAt
      if (!stopped && state == "waiting" && elapsed > 4_000) {
        val next = examRead.nextPage(page, loginUrl, visited, submitted)
        if (next != null) {
          navigate(next)
          return@evaluateJavascript
        }
      }
      if (!stopped && elapsed > 18_000) {
        finish(error = examRead.failureMessage())
      }
    }
  }

  private fun finish(snapshot: String? = null, url: String? = null, error: String? = null) {
    if (stopped) return
    stopped = true
    handler.removeCallbacks(timeout)
    handler.removeCallbacks(poll)
    view?.let { webView ->
      webView.stopLoading()
      (webView.parent as? ViewGroup)?.removeView(webView)
      webView.destroy()
    }
    view = null
    examViewport?.let { (it.parent as? ViewGroup)?.removeView(it) }
    examViewport = null
    complete(snapshot, url, error)
  }
}

/** One exam read, across the confirmed timetable, the school home and an optional search. */
internal class ExamPageRead {
  private var resumedPage: String? = null
  private var home: String? = null
  private var postLoginHomeTried = false
  private var inspected = false
  private var scriptFailed = false
  private var tabOpened = false
  private var emptySince: Long? = null
  var queried = false
    private set

  // Same entry as the desktop session check. Never infer a home for another school.
  private val ndnu = setOf("jwgl.ndnu.edu.cn")
  private val homePath = "/jwglxt/xtgl/index_initMenu.html"
  private fun schoolHome(login: String) = if (SavedPortalPolicy.isAllowedUrl(login, ndnu))
    "https://jwgl.ndnu.edu.cn" + homePath else null

  // Manual and periodic checks have no recently confirmed timetable WebView.
  // Start with the saved session; only fall back to login if necessary.
  fun initialPage(login: String): String {
    home = schoolHome(login)
    resumedPage = home
    return home ?: login
  }

  fun resume(page: String, login: String) {
    resumedPage = page
    home = if (SavedPortalPolicy.isAllowedUrl(page, ndnu)) schoolHome(login) else null
  }

  fun nextPage(page: String, login: String, visited: Set<String>, submitted: Boolean = false): String? {
    if (tabOpened || queried) return null
    val target = home
    if (submitted) {
      // A successful login can land on a standalone timetable. Even if we visited
      // the home before authentication, it is now worth trying once with the session.
      if (target == null || postLoginHomeTried || !SavedPortalPolicy.isAllowedUrl(page, ndnu)) return null
      postLoginHomeTried = true
      return target.takeUnless { java.net.URI(page).path == homePath }
    }
    if (login in visited) return null
    if (page != resumedPage) {
      // The signed-in page may redirect to a language variant or another school view.
      if (target == null || resumedPage != target || !SavedPortalPolicy.isAllowedUrl(page, ndnu)) return null
      resumedPage = null
      return login.takeUnless { it == page }
    }
    val next = target?.takeUnless { it in visited || java.net.URI(page).path == homePath }
    resumedPage = next
    return next ?: login
  }

  fun retryLogin(page: String, login: String, visited: Set<String>): Boolean =
    page == home && nextPage(page, login, visited) == login

  fun pageChanged() {
    emptySince = null
    inspected = false
    scriptFailed = false
  }

  fun failureMessage(): String {
    val reason = when {
      !inspected -> "教务页面未能加载完成"
      scriptFailed -> "教务页面读取失败"
      tabOpened -> "已找到「考试」标签，但未读到考试列表"
      queried -> "已查询考试，但未读到查询结果"
      else -> "未找到个人考试入口"
    }
    return reason + "。请点「打开教务页」，切换到「考试」后读取当前页面"
  }

  // The tab can still contain a search button, so selecting it must not consume the search.
  fun accept(state: String?, now: Long): Boolean {
    inspected = true
    scriptFailed = state.isNullOrBlank()
    if (state != "empty") emptySince = null
    when (state) {
      "exam-tab" -> tabOpened = true
      "queried" -> queried = true
      "ready" -> return true
      "empty" -> {
        // Some portals keep their empty placeholder visible while fetching the actual rows.
        val since = emptySince ?: now.also { emptySince = it }
        return now - since >= 2_400L
      }
    }
    return false
  }
}

internal object SavedPortalPolicy {
  fun canResumeExam(current: String?, confirmed: String, host: String, elapsedMs: Long): Boolean =
    current != null && current == confirmed && elapsedMs in 0L..180_000L && isAllowedUrl(current, setOf(host))

  fun isAllowedUrl(value: String, hosts: Set<String>): Boolean = try {
    val uri = java.net.URI(value)
    value.length in 1..2000 && uri.scheme == "https" && uri.rawUserInfo == null && uri.port in listOf(-1, 443) && uri.host?.lowercase(Locale.ROOT) in hosts
  } catch (_: Exception) { false }
  fun decode(raw: String?): JSONObject? = try {
    val decoded = JSONTokener(raw ?: "").nextValue() as? String
    if (decoded == null || decoded.toByteArray(Charsets.UTF_8).size > 200_000) null else JSONObject(decoded)
  } catch (_: Exception) { null }
  fun hasSchedule(snapshot: JSONObject): Boolean {
    val tables = snapshot.optJSONArray("tables") ?: return false
    for (index in 0 until tables.length()) {
      val table = tables.optJSONObject(index) ?: continue
      val rows = table.optJSONArray("rows") ?: continue
      if (rows.length() < 2) continue
      val content = rows.toString()
      if (Regex("星期[一二三四五六日天]|周[一二三四五六日天]|课程名称|课程名|上课时间|节次|教学周").containsMatchIn(content)) return true
    }
    return false
  }
}
