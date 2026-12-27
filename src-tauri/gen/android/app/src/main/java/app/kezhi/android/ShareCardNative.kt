package app.kezhi.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import java.io.File

internal object ShareCardNative {
  fun decode(content: String): ByteArray {
    require(content.length <= 16 * 1024 * 1024 && content.startsWith("iVBORw0KGgo")) { "图片格式或大小无效" }
    val bytes = Base64.decode(content, Base64.DEFAULT)
    require(bytes.size >= 8 && bytes.sliceArray(0..7).contentEquals(byteArrayOf(137.toByte(),80,78,71,13,10,26,10))) { "图片格式无效" }
    return bytes
  }
  fun saveIntent() = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/png").putExtra(Intent.EXTRA_TITLE, "Kezhi-课表.png")
  fun shareIntent(uri: Uri) = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  fun contentUri(context: Context, file: File): Uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
}
