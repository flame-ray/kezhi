package app.kezhi.android

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.URI
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.spec.RSAPublicKeySpec
import javax.crypto.Cipher
import javax.net.ssl.HttpsURLConnection

internal class MemberSyncAttention : Exception()

/** One instance, one account, one run. No system CookieHandler/WebView cookies or persisted sessions. */
internal class MemberScheduleHttp {
  private val cookies = CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER)
  private val deadline = android.os.SystemClock.elapsedRealtime() + 90_000

  fun fetch(loginUrl: String, username: String, password: String, year: Int, semester: Int): JSONArray {
    require(year in 2000..2100 && semester in 1..2)
    val uri = URI(loginUrl)
    requireAllowed(uri)
    require(uri.path == LOGIN && uri.rawQuery == null)
    val page = request(LOGIN)
    val csrf = loginToken(page)
    val publicKey = JSONObject(request("/jwglxt/xtgl/login_getPublicKey.html"))
    val encrypted = encryptPassword(password, publicKey)
    val response = request(LOGIN, mapOf("csrftoken" to csrf, "yhm" to username, "mm" to encrypted, "language" to "zh_CN"))
    if (Regex("(?:id|name)\\s*=\\s*['\"](?:yhm|csrftoken)['\"]", RegexOption.IGNORE_CASE).containsMatchIn(response)) throw MemberSyncAttention()
    val payload = JSONObject(request("/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151", mapOf("xnm" to year.toString(), "xqm" to if (semester == 1) "3" else "12", "kzlx" to "ck")))
    // An identity supplied by the server must agree with this account. Never guess on a mismatch.
    val owner = payload.optJSONObject("xsxx")?.optString("XH")?.ifBlank { payload.optJSONObject("xsxx")?.optString("xh") ?: "" }
    if (!owner.isNullOrBlank() && owner != username) throw MemberSyncAttention()
    return payload.optJSONArray("kbList") ?: throw MemberSyncAttention()
  }

  private fun request(path: String, form: Map<String, String>? = null): String {
    var target = URI(ORIGIN + path)
    var body = form?.entries?.joinToString("&") { encode(it.key) + "=" + encode(it.value) }
    repeat(4) {
      requireAllowed(target)
      if (Thread.currentThread().isInterrupted || android.os.SystemClock.elapsedRealtime() >= deadline) throw InterruptedException()
      val connection = target.toURL().openConnection() as HttpsURLConnection
      try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 12_000
        connection.readTimeout = 15_000
        connection.setRequestProperty("User-Agent", "Kezhi/1 Android ScheduleSync")
        connection.setRequestProperty("Referer", ORIGIN + LOGIN)
        connection.setRequestProperty("Accept", "application/json,text/html")
        cookies.get(target, emptyMap()).forEach { (key, values) -> connection.setRequestProperty(key, values.joinToString("; ")) }
        if (body != null) {
          connection.requestMethod = "POST"
          connection.doOutput = true
          connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
          connection.outputStream.use { it.write(body!!.toByteArray(Charsets.UTF_8)) }
        }
        val code = connection.responseCode
        cookies.put(target, connection.headerFields.filterKeys { it != null })
        if (code in listOf(301, 302, 303, 307, 308)) {
          val next = target.resolve(connection.getHeaderField("Location") ?: throw MemberSyncAttention())
          requireAllowed(next)
          // Never forward a password POST on a 307/308 or an unexpected path.
          if (code == 307 || code == 308 || !next.path.startsWith("/jwglxt/")) throw MemberSyncAttention()
          target = next
          body = null
        } else {
          if (code != 200 || connection.contentLengthLong > MAX_BYTES) throw MemberSyncAttention()
          val output = ByteArrayOutputStream()
          connection.inputStream.use { input ->
            val buffer = ByteArray(8192)
            while (true) {
              if (Thread.currentThread().isInterrupted || android.os.SystemClock.elapsedRealtime() >= deadline) throw InterruptedException()
              val count = input.read(buffer)
              if (count < 0) break
              if (output.size() + count > MAX_BYTES) throw MemberSyncAttention()
              output.write(buffer, 0, count)
            }
          }
          return output.toString("UTF-8")
        }
      } finally { connection.disconnect() }
    }
    throw MemberSyncAttention()
  }

  companion object {
    const val ORIGIN = "https://jwgl.ndnu.edu.cn"
    const val LOGIN = "/jwglxt/xtgl/login_slogin.html"
    private const val MAX_BYTES = 4 * 1024 * 1024
    fun requireAllowed(uri: URI) {
      require(uri.scheme == "https" && uri.host == "jwgl.ndnu.edu.cn" && uri.port in listOf(-1, 443) && uri.userInfo == null && uri.fragment == null)
    }
    fun loginToken(html: String): String {
      val inputs = Regex("<input\\b[^>]*>", RegexOption.IGNORE_CASE).findAll(html).map { tag ->
        Regex("([\\w-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))").findAll(tag.value).associate { match ->
          match.groupValues[1].lowercase() to match.groupValues.drop(2).firstOrNull { it.isNotEmpty() }.orEmpty()
        }
      }.toList()
      fun value(name: String) = inputs.firstOrNull { it["id"] == name || it["name"] == name }?.get("value")
      // Fail closed on CAPTCHA, SMS, terms/identity confirmation, unencrypted or unknown forms.
      if (inputs.any { it["name"] in listOf("yzm", "dlyzm") } || value("mmsfjm") != "1" || value("dxsyrz") != "0" || value("mmsrddcshkzfs") != "0" || value("userPolicyOn") != "0") throw MemberSyncAttention()
      if (inputs.none { it["name"] == "yhm" } || inputs.none { it["name"] == "mm" }) throw MemberSyncAttention()
      val token = value("csrftoken") ?: throw MemberSyncAttention()
      if (!token.matches(Regex("[A-Za-z0-9,._-]{16,256}"))) throw MemberSyncAttention()
      return token
    }
    fun encryptPassword(password: String, key: JSONObject): String {
      val modulus = BigInteger(1, Base64.decode(key.getString("modulus"), Base64.DEFAULT))
      val exponent = BigInteger(1, Base64.decode(key.getString("exponent"), Base64.DEFAULT))
      require(modulus.bitLength() in 1024..8192 && exponent == BigInteger.valueOf(65537))
      val cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding")
      cipher.init(Cipher.ENCRYPT_MODE, KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(modulus, exponent)))
      val bytes = password.toByteArray(Charsets.UTF_8)
      return try { Base64.encodeToString(cipher.doFinal(bytes), Base64.NO_WRAP) } finally { bytes.fill(0) }
    }
    private fun encode(value: String) = URLEncoder.encode(value, "UTF-8")
  }
}
