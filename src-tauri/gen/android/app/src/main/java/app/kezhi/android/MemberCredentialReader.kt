package app.kezhi.android

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Read-only access to the existing login vault. Never exports secrets through the JS bridge. */
internal object MemberCredentialReader {
  fun read(context: Context, school: String, account: String): Pair<String, String>? {
    if (!school.matches(Regex("[A-Za-z0-9_-]{1,64}")) || !account.matches(Regex("[A-Za-z0-9_-]{1,64}"))) return null
    val storageKey = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest("$school|$account".toByteArray(Charsets.UTF_8)), Base64.NO_WRAP or Base64.URL_SAFE)
    val packed = context.getSharedPreferences("kezhi_secure_credentials_v1", Context.MODE_PRIVATE).getString(storageKey, null) ?: return null
    val parts = packed.split(':', limit = 2)
    if (parts.size != 2) return null
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val key = keyStore.getKey("kezhi_login_vault_v1", null) as? SecretKey ?: return null
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
    cipher.updateAAD(storageKey.toByteArray(Charsets.UTF_8))
    val decoded = cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP))
    return try {
      val payload = JSONObject(String(decoded, Charsets.UTF_8))
      val username = payload.optString("username")
      val password = payload.optString("password")
      if (username.isEmpty() || username.length > 80 || password.isEmpty() || password.length > 256) null else username to password
    } finally { decoded.fill(0) }
  }
}
