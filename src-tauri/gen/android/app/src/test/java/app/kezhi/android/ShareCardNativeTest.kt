package app.kezhi.android

import android.content.Intent
import android.net.Uri
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], manifest = Config.NONE)
class ShareCardNativeTest {
  @Test fun saveUsesSystemDocumentPickerForPng() {
    val intent = ShareCardNative.saveIntent()
    assertEquals(Intent.ACTION_CREATE_DOCUMENT, intent.action)
    assertEquals("image/png", intent.type)
    assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE))
    assertEquals("Kezhi-课表.png", intent.getStringExtra(Intent.EXTRA_TITLE))
  }
  @Test fun shareGrantsReadAccessToContentUri() {
    val uri = Uri.parse("content://app.kezhi.android.fileprovider/my_cache_images/kezhi-share.png")
    val intent = ShareCardNative.shareIntent(uri)
    assertEquals(Intent.ACTION_SEND, intent.action)
    assertEquals("image/png", intent.type)
    assertEquals(uri, intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    assertNotEquals(0, intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }
  @Test fun rejectsInvalidAndOversizedPng() {
    assertEquals(8, ShareCardNative.decode("iVBORw0KGgo=").size)
    for (text in listOf("not-a-png", "iVBORw0KGgo" + "A".repeat(16 * 1024 * 1024))) {
      try { ShareCardNative.decode(text); fail("invalid input accepted") } catch (_: IllegalArgumentException) { }
    }
  }
}
