package app.mira.reader

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

class MiraBookReaderModule : Module() {
  // Only imported, app-owned PDFs. Never arbitrary files/URLs from a document.
  private fun ownedPdf(uri: String): File {
    val context = appContext.reactContext ?: error("Android context unavailable")
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file" && parsed.host.isNullOrEmpty())
    val root = File(context.filesDir, "mira-books").canonicalFile
    val file = File(parsed.path ?: error("Invalid PDF path")).canonicalFile
    require(file.path.startsWith(root.path + File.separator) && file.extension.equals("pdf", true))
    require(file.isFile && file.length() in 1..(250L * 1024 * 1024))
    return file
  }

  private fun <T> pdf(uri: String, block: (PdfRenderer) -> T): T {
    val fd = ParcelFileDescriptor.open(ownedPdf(uri), ParcelFileDescriptor.MODE_READ_ONLY)
    val renderer = try { PdfRenderer(fd) } catch (e: Exception) { fd.close(); throw e }
    return renderer.use(block)
  }

  override fun definition() = ModuleDefinition {
    Name("MiraBookReader")
    AsyncFunction("pageCount") { uri: String ->
      pdf(uri) { it.pageCount }
    }
    AsyncFunction("readPage") { uri: String, index: Int, language: String, forceOcr: Boolean ->
      pdf(uri) { renderer ->
        require(index in 0 until renderer.pageCount)
        renderer.openPage(index).use { page ->
          if (Build.VERSION.SDK_INT >= 35 && !forceOcr) {
            val text = page.textContents.joinToString("\n") { it.text }.trim()
            if (text.count { it.isLetterOrDigit() } >= 12 && !text.contains('\uFFFD')) {
              return@pdf mapOf("text" to text, "source" to "text")
            }
          }
          // One bounded bitmap at a time, at a legible resolution even on smaller devices.
          val scale = minOf(2.6f, 2400f / maxOf(page.width, page.height).coerceAtLeast(1))
          val width = (page.width * scale).roundToInt().coerceAtLeast(1)
          val height = (page.height * scale).roundToInt().coerceAtLeast(1)
          val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
          try {
            bitmap.eraseColor(Color.WHITE)
            val matrix = Matrix().apply { setScale(scale, scale) }
            page.render(bitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            val recognizer = if (language == "en")
              TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            else TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
            try {
              val result = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 90, TimeUnit.SECONDS)
              mapOf("text" to result.textBlocks.joinToString("\n\n") { it.text }, "source" to "ocr")
            } finally {
              recognizer.close()
            }
          } finally {
            bitmap.recycle()
          }
        }
      }
    }
  }
}
