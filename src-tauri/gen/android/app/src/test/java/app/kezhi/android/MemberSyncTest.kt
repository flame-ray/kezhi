package app.kezhi.android

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.net.URI
import java.security.KeyPairGenerator
import java.security.interfaces.RSAPublicKey
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import javax.crypto.Cipher

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class MemberSyncTest {
  private val stamp = "2026-10-15T03:00:00.000Z"
  private fun rows(room: String = "A101") = JSONArray().put(JSONObject().put("kcmc", "高数").put("xqj", 4).put("jc", "1-2节").put("zcd", "3-5周(单)").put("kch_id", "M").put("xm", "老师").put("cdmc", room))
  private fun snapshot() = JSONObject().put("academicYear", 2026).put("semester", 1).put("studentGrade", 1)
    .put("termStartsOn", "2026-09-14").put("teachingStartsOn", "2026-09-17").put("courseExceptions", JSONArray())
  private fun member(): JSONObject {
    val snapshot = snapshot()
    snapshot.put("courses", JSONArray(MemberScheduleMerge.parse(rows(), snapshot)))
    return JSONObject().put("id", "member-one").put("name", "成员").put("daily", true).put("snapshot", snapshot)
      .put("from", "2026-09-17").put("through", "2027-01-01")
      .put("binding", JSONObject().put("schoolId", "ndnu").put("accountId", "account-one").put("loginUrl", MemberScheduleHttp.ORIGIN + MemberScheduleHttp.LOGIN))
  }
  private fun loginPage(extra: String = "") = """
    <input name="csrftoken" value="12345678-1234-5678-9012-123456789012">
    <input id=mmsfjm value=1><input id=dxsyrz value=0><input id=mmsrddcshkzfs value=0><input id=userPolicyOn value=0>
    <input name='yhm'><input name="mm">$extra
  """.trimIndent()
  @Test fun sameOriginOnly() {
    MemberScheduleHttp.requireAllowed(URI(MemberScheduleHttp.ORIGIN + MemberScheduleHttp.LOGIN))
    listOf("http://jwgl.ndnu.edu.cn/", "https://jwgl.ndnu.edu.cn.evil.example/", "https://evil.example/", "https://jwgl.ndnu.edu.cn:444/", "https://user@jwgl.ndnu.edu.cn/", "https://jwgl.ndnu.edu.cn/#token").forEach {
      assertThrows(IllegalArgumentException::class.java) { MemberScheduleHttp.requireAllowed(URI(it)) }
    }
  }
  @Test fun knownLoginFormAndToken() { assertEquals("12345678-1234-5678-9012-123456789012", MemberScheduleHttp.loginToken(loginPage())) }
  @Test fun captchaStopsBeforePasswordSubmission() {
    assertThrows(MemberSyncAttention::class.java) { MemberScheduleHttp.loginToken(loginPage("<input name='yzm'>")) }
    assertThrows(MemberSyncAttention::class.java) { MemberScheduleHttp.loginToken(loginPage().replace("id=dxsyrz value=0", "id=dxsyrz value=1")) }
    assertThrows(MemberSyncAttention::class.java) { MemberScheduleHttp.loginToken(loginPage().replace("id=mmsfjm value=1", "id=mmsfjm value=0")) }
    assertThrows(MemberSyncAttention::class.java) { MemberScheduleHttp.loginToken("<html>SSO</html>") }
  }
  @Test fun encryptsUsingSchoolPublicKey() {
    val key = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
    val public = key.public as RSAPublicKey
    val encoded = JSONObject().put("modulus", Base64.encodeToString(public.modulus.toByteArray(), Base64.NO_WRAP)).put("exponent", Base64.encodeToString(public.publicExponent.toByteArray(), Base64.NO_WRAP))
    val encrypted = MemberScheduleHttp.encryptPassword("test-password-only", encoded)
    assertFalse(encrypted.contains("test-password-only"))
    val cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding").apply { init(Cipher.DECRYPT_MODE, key.private) }
    assertEquals("test-password-only", String(cipher.doFinal(Base64.decode(encrypted, Base64.DEFAULT)), Charsets.UTF_8))
  }
  @Test fun rejectsWeakOrUnknownPublicKey() {
    assertThrows(IllegalArgumentException::class.java) { MemberScheduleHttp.encryptPassword("test", JSONObject("{\"modulus\":\"AQ==\",\"exponent\":\"AQAB\"}")) }
  }
  @Test fun calendarAndParityArePreserved() {
    val original = member()
    assertEquals("[1,3]", original.getJSONObject("snapshot").getJSONArray("courses").getJSONObject(0).getJSONArray("weeks").toString())
    val updated = MemberScheduleMerge.apply(original, rows("C301"), stamp)
    assertEquals("2026-09-14", updated.getJSONObject("snapshot").getString("termStartsOn"))
    assertEquals("2026-09-17", updated.getJSONObject("snapshot").getString("teachingStartsOn"))
    assertEquals(original.getJSONObject("snapshot").toString(), updated.getJSONObject("previous").toString())
    assertEquals("2026-09-17", updated.getJSONObject("previousCoverage").getString("from"))
  }
  @Test fun noChangeDoesNotCreateUndo() {
    val updated = MemberScheduleMerge.apply(member(), rows(), stamp)
    assertEquals(stamp, updated.getString("successAt")); assertFalse(updated.has("previous"))
  }
  @Test fun invalidOrEmptyRowsNeverClearCourses() {
    val original = member()
    listOf(JSONArray(), JSONArray().put(JSONObject().put("kcmc", "缺周次")), JSONArray().put("invalid")).forEach { rows ->
      val updated = MemberScheduleMerge.apply(original, rows, stamp)
      assertEquals(original.getJSONObject("snapshot").toString(), updated.getJSONObject("snapshot").toString())
      assertFalse(updated.has("successAt"))
    }
  }
  @Test fun localCoursesAndColorsSurviveOfficialChange() {
    val original = member(); val courses = original.getJSONObject("snapshot").getJSONArray("courses")
    courses.getJSONObject(0).put("color", "rose")
    courses.put(JSONObject(courses.getJSONObject(0).toString()).put("id", "local-one").put("source", "manual").put("title", "我的自习"))
    val updated = MemberScheduleMerge.apply(original, rows("C301"), stamp).getJSONObject("snapshot").getJSONArray("courses")
    assertEquals(2, updated.length()); assertEquals("rose", updated.getJSONObject(0).getString("color")); assertEquals("我的自习", updated.getJSONObject(1).getString("title"))
  }
  @Test fun manualExceptionsBlockAutomaticChanges() {
    val original = member(); original.getJSONObject("snapshot").getJSONArray("courseExceptions").put(JSONObject().put("kind", "cancel"))
    val updated = MemberScheduleMerge.apply(original, rows("C301"), stamp)
    assertFalse(updated.has("successAt")); assertEquals(original.getJSONObject("snapshot").toString(), updated.getJSONObject("snapshot").toString())
  }
  @Test fun massRemovalIsHeldForReview() {
    val original = member(); val courses = original.getJSONObject("snapshot").getJSONArray("courses")
    repeat(3) { n -> courses.put(JSONObject(courses.getJSONObject(0).toString()).put("id", "zf-other-$n").put("sourceKey", "other-$n").put("title", "其他课$n")) }
    val updated = MemberScheduleMerge.apply(original, rows(), stamp)
    assertFalse(updated.has("successAt")); assertEquals(4, updated.getJSONObject("snapshot").getJSONArray("courses").length())
  }
  @Test fun dailyCheckUsesLocalDayAndOptIn() {
    val prior = TimeZone.getDefault()
    try {
      TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"))
      val now = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).parse("2026-10-15 00:05")!!
      assertTrue(MemberSyncJobs.due(member(), now))
      assertFalse(MemberSyncJobs.due(member().put("checkedAt", "2026-10-14T16:01:00.000Z"), now))
      assertTrue(MemberSyncJobs.due(member().put("checkedAt", "2026-10-14T15:59:00.000Z"), now))
      assertFalse(MemberSyncJobs.due(member().put("daily", false), now))
      val foreign = member(); foreign.getJSONObject("binding").put("schoolId", "other")
      assertFalse(MemberSyncJobs.due(foreign, now))
    } finally { TimeZone.setDefault(prior) }
  }
  @Test fun databaseReplacesOnlyUnchangedMemberAndIncrementsRevision() {
    val context: Context = RuntimeEnvironment.getApplication()
    val file = java.io.File.createTempFile("member-sync-", ".sqlite3", context.cacheDir)
    val original = member()
    val state = JSONObject().put("version", 1).put("activities", JSONArray()).put("groups", JSONArray().put(JSONObject().put("members", JSONArray().put(original))))
    SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
      db.execSQL("CREATE TABLE group_schedules(singleton INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
      db.execSQL("CREATE TABLE group_revision(singleton INTEGER PRIMARY KEY, revision INTEGER NOT NULL)")
      db.execSQL("INSERT INTO group_revision VALUES(1,7)")
      db.execSQL("INSERT INTO group_schedules VALUES(1,?)", arrayOf(state.toString()))
    }
    val store = MemberSyncStore(file.path)
    val updated = MemberScheduleMerge.apply(original, rows("C301"), stamp)
    assertTrue(store.replace(original, updated))
    assertFalse(store.replace(original, JSONObject(original.toString()).put("name", "旧编辑")))
    SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
      db.rawQuery("SELECT revision FROM group_revision", null).use { c -> c.moveToFirst(); assertEquals(8, c.getInt(0)) }
    }
    assertEquals("C301", store.read().getJSONArray("groups").getJSONObject(0).getJSONArray("members").getJSONObject(0).getJSONObject("snapshot").getJSONArray("courses").getJSONObject(0).getString("location"))
    assertTrue(file.delete())
  }
  private fun jobStore(members: List<JSONObject>): Pair<Context, MemberSyncStore> {
    val context: Context = RuntimeEnvironment.getApplication()
    context.getSharedPreferences("kezhi_member_sync", Context.MODE_PRIVATE).edit().clear().commit()
    val directory = java.nio.file.Files.createTempDirectory(context.cacheDir.toPath(), "member-job-").toFile()
    val file = java.io.File(directory, "kezhi.sqlite3")
    val state = JSONObject().put("version", 1).put("activities", JSONArray()).put("groups", JSONArray().put(JSONObject().put("members", JSONArray(members))))
    SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
      db.execSQL("CREATE TABLE group_schedules(singleton INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
      db.execSQL("CREATE TABLE group_revision(singleton INTEGER PRIMARY KEY, revision INTEGER NOT NULL)")
      db.execSQL("INSERT INTO group_revision VALUES(1,0)")
      db.execSQL("INSERT INTO group_schedules VALUES(1,?)", arrayOf(state.toString()))
    }
    assertTrue(MemberSyncJobs.configure(context, file.path))
    return context to MemberSyncStore(file.path)
  }
  private fun savedMembers(store: MemberSyncStore) = MemberScheduleMerge.objects(store.read().getJSONArray("groups").getJSONObject(0).getJSONArray("members"))
  @Test fun jobUpdatesSeparateAccountsAndDeduplicatesLocalDay() {
    val second = member().put("id", "member-two")
    second.getJSONObject("binding").put("accountId", "account-two")
    val (context, store) = jobStore(listOf(member(), second))
    val calls = mutableListOf<String>()
    val reader: (Context, String, String) -> Pair<String, String>? = { _, _, account -> account to "dummy-not-a-real-password" }
    val fetcher: (String, String, String, Int, Int) -> JSONArray = { _, username, _, _, _ -> calls.add(username); rows(username) }
    assertFalse(MemberSyncJobs.run(context, readCredential = reader, fetchSchedule = fetcher))
    assertEquals(listOf("account-one", "account-two"), calls)
    assertEquals(listOf("account-one", "account-two"), savedMembers(store).map { it.getJSONObject("snapshot").getJSONArray("courses").getJSONObject(0).getString("location") })
    MemberSyncJobs.run(context, readCredential = reader, fetchSchedule = fetcher)
    assertEquals(2, calls.size)
    assertFalse(store.read().toString().contains("dummy-not-a-real-password"))
  }
  @Test fun loginChallengePausesWithoutReplacingTimetable() {
    val original = member(); val (context, store) = jobStore(listOf(original))
    MemberSyncJobs.run(context, readCredential = { _, _, _ -> "fake" to "dummy" }, fetchSchedule = { _, _, _, _, _ -> throw MemberSyncAttention() })
    val saved = savedMembers(store).first()
    assertFalse(saved.getBoolean("daily")); assertFalse(saved.has("successAt"))
    assertEquals(original.getJSONObject("snapshot").toString(), saved.getJSONObject("snapshot").toString())
  }
  @Test fun disablingDuringRequestPreventsLateOverwrite() {
    val (context, store) = jobStore(listOf(member()))
    MemberSyncJobs.run(context, readCredential = { _, _, _ -> "fake" to "dummy" }, fetchSchedule = { _, _, _, _, _ ->
      val claimed = savedMembers(store).first()
      assertTrue(store.replace(claimed, JSONObject(claimed.toString()).put("daily", false).put("name", "已手动修改")))
      rows("不得覆盖")
    })
    val saved = savedMembers(store).first()
    assertEquals("已手动修改", saved.getString("name")); assertFalse(saved.getBoolean("daily"))
    assertEquals("A101", saved.getJSONObject("snapshot").getJSONArray("courses").getJSONObject(0).getString("location"))
  }
  @Test fun networkFailureKeepsOptInAndOldSnapshot() {
    val original = member(); val (context, store) = jobStore(listOf(original))
    MemberSyncJobs.run(context, readCredential = { _, _, _ -> "fake" to "dummy" }, fetchSchedule = { _, _, _, _, _ -> throw java.io.IOException("fake offline") })
    val saved = savedMembers(store).first()
    assertTrue(saved.getBoolean("daily")); assertFalse(saved.has("successAt"))
    assertEquals(original.getJSONObject("snapshot").toString(), saved.getJSONObject("snapshot").toString())
  }
}
