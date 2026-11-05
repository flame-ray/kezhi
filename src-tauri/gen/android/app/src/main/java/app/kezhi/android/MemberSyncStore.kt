package app.kezhi.android

import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject

/** Shared SQLite row with Rust. A member comparison and revision increment are one transaction. */
internal class MemberSyncStore(private val path: String) {
  private fun open() = SQLiteDatabase.openDatabase(path, null, SQLiteDatabase.OPEN_READWRITE).apply { rawQuery("PRAGMA busy_timeout=3000", null).use { it.moveToFirst() } }
  fun read(): JSONObject = open().use { read(it) }
  private fun read(db: SQLiteDatabase): JSONObject {
    db.rawQuery("SELECT payload FROM group_schedules WHERE singleton=1", null).use { cursor ->
      if (!cursor.moveToFirst()) return JSONObject("{\"version\":1,\"groups\":[],\"activities\":[]}")
      val payload = cursor.getString(0)
      require(payload.toByteArray(Charsets.UTF_8).size <= 16 * 1024 * 1024)
      return JSONObject(payload).also { require(it.getInt("version") == 1) }
    }
  }
  fun replace(expected: JSONObject, replacement: JSONObject): Boolean = open().use { db ->
    db.beginTransaction()
    try {
      val state = read(db)
      var applied = false
      MemberScheduleMerge.objects(state.getJSONArray("groups")).forEach { group ->
        val members = group.getJSONArray("members")
        for (index in 0 until members.length()) {
          val member = members.getJSONObject(index)
          if (member.optString("id") == expected.optString("id") && member.toString() == expected.toString()) {
            members.put(index, replacement); applied = true
          }
        }
      }
      if (applied) {
        val payload = state.toString()
        require(payload.toByteArray(Charsets.UTF_8).size <= 16 * 1024 * 1024)
        db.execSQL("UPDATE group_schedules SET payload=? WHERE singleton=1", arrayOf(payload))
        db.execSQL("UPDATE group_revision SET revision=revision+1 WHERE singleton=1")
      }
      db.setTransactionSuccessful()
      applied
    } finally { db.endTransaction() }
  }
}
