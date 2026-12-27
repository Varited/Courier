package app.courier.desktop

import android.Manifest
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Small native bridge exposed as `window.CourierAndroid` inside the WebView.
 * Handles capabilities Tauri's Android WebView doesn't expose out of the box:
 * - Opening http/https URLs (e.g. APK release downloads) in the system browser
 * - Requesting Android 13+ runtime POST_NOTIFICATIONS permission
 * - Streaming received files into the public Downloads/Courier folder via MediaStore
 * - Opening the system Downloads app
 */
class CourierAndroidBridge(private val activity: TauriActivity) {
  private data class PendingSave(
    val stream: OutputStream,
    val uri: Uri?,
    val file: File?,
    val displayPath: String,
  )

  private val pendingSaves = ConcurrentHashMap<String, PendingSave>()

  @JavascriptInterface
  fun openUrl(rawUrl: String): Boolean {
    val trimmed = rawUrl.trim()
    val uri = try {
      Uri.parse(trimmed)
    } catch (_: Exception) {
      return false
    }
    val scheme = uri.scheme?.lowercase() ?: return false
    if (scheme != "https" && scheme != "http") return false

    activity.runOnUiThread {
      try {
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
      } catch (_: Exception) {
        // Ignore if no browser is installed
      }
    }
    return true
  }

  @JavascriptInterface
  fun requestNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val granted = ContextCompat.checkSelfPermission(
      activity,
      Manifest.permission.POST_NOTIFICATIONS,
    ) == PackageManager.PERMISSION_GRANTED
    if (granted) return

    activity.runOnUiThread {
      try {
        activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { }
      } catch (_: Exception) {
        // Ignore permission dialog failures
      }
    }
  }

  @JavascriptInterface
  fun openDownloads(): Boolean {
    activity.runOnUiThread {
      try {
        val intent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
      } catch (_: Exception) {
        try {
          val fallback = Intent(Intent.ACTION_GET_CONTENT).apply {
            type = "*/*"
            addCategory(Intent.CATEGORY_OPENABLE)
          }
          activity.startActivity(fallback)
        } catch (_: Exception) {
          // Ignore if no file manager is available
        }
      }
    }
    return true
  }

  @JavascriptInterface
  fun beginSave(rawName: String, rawMimeType: String): String {
    val safeName = sanitizeFileName(rawName)
    val mimeType = rawMimeType.ifBlank { "application/octet-stream" }
    val id = UUID.randomUUID().toString()

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = activity.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
        put(MediaStore.Downloads.MIME_TYPE, mimeType)
        put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Courier")
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        ?: throw IllegalStateException("Could not create file in Downloads")
      val stream = resolver.openOutputStream(uri, "w") ?: run {
        resolver.delete(uri, null, null)
        throw IllegalStateException("Could not open Downloads output stream")
      }
      pendingSaves[id] = PendingSave(
        stream = stream,
        uri = uri,
        file = null,
        displayPath = "Downloads/Courier/$safeName",
      )
      return id
    }

    @Suppress("DEPRECATION")
    val baseDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    val dir = File(baseDir, "Courier")
    if (!dir.exists() && !dir.mkdirs()) {
      throw IllegalStateException("Could not create Downloads/Courier folder")
    }
    val target = uniqueFile(dir, safeName)
    val stream = FileOutputStream(target)
    pendingSaves[id] = PendingSave(
      stream = stream,
      uri = null,
      file = target,
      displayPath = target.absolutePath,
    )
    return id
  }

  @JavascriptInterface
  fun writeChunk(handle: String, base64Chunk: String) {
    val save = pendingSaves[handle]
      ?: throw IllegalStateException("Unknown save handle")
    val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
    save.stream.write(bytes)
  }

  @JavascriptInterface
  fun finishSave(handle: String): String {
    val save = pendingSaves.remove(handle)
      ?: throw IllegalStateException("Unknown save handle")
    save.stream.flush()
    save.stream.close()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && save.uri != null) {
      val done = ContentValues().apply {
        put(MediaStore.Downloads.IS_PENDING, 0)
      }
      activity.contentResolver.update(save.uri, done, null, null)
    }
    return save.displayPath
  }

  @JavascriptInterface
  fun abortSave(handle: String) {
    val save = pendingSaves.remove(handle) ?: return
    try {
      save.stream.close()
    } catch (_: Exception) {
      // Ignore close failures during abort
    }
    try {
      if (save.uri != null) {
        activity.contentResolver.delete(save.uri, null, null)
      } else {
        save.file?.delete()
      }
    } catch (_: Exception) {
      // Ignore cleanup failures
    }
  }

  private fun sanitizeFileName(raw: String): String {
    val base = raw.substringAfterLast('/').substringAfterLast('\\')
    val cleaned = base
      .map { ch ->
        if (ch < ' ' || ch in charArrayOf('<', '>', ':', '"', '|', '?', '*')) '_' else ch
      }
      .joinToString("")
      .trim()
      .trim('.')
      .trim()
    return if (cleaned.isEmpty()) "file" else cleaned
  }

  private fun uniqueFile(dir: File, name: String): File {
    var candidate = File(dir, name)
    if (!candidate.exists()) return candidate
    val dot = name.lastIndexOf('.')
    val stem = if (dot > 0) name.substring(0, dot) else name
    val ext = if (dot > 0) name.substring(dot) else ""
    var attempt = 1
    while (attempt < 1000) {
      candidate = File(dir, "$stem ($attempt)$ext")
      if (!candidate.exists()) return candidate
      attempt += 1
    }
    return File(dir, "$stem-${UUID.randomUUID()}$ext")
  }
}
