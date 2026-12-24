package org.rhea.workspace

import android.app.Activity
import android.content.Intent
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val RELEASE = "https://github.com/indiolibanes/Olympus/releases/download/android-latest"
private const val MAX_APK_BYTES = 100 * 1024 * 1024

internal data class AppRelease(val versionCode: Int, val sha256: String)

/** Null unless the published build is newer and its description is well formed. */
internal fun newerRelease(json: String, installed: Int): AppRelease? {
    val data = runCatching { JSONObject(json) }.getOrNull() ?: return null
    val release = AppRelease(data.optInt("versionCode"), data.optString("sha256").lowercase())
    return release.takeIf { it.versionCode > installed && Regex("[0-9a-f]{64}").matches(it.sha256) }
}

private fun <T> fetch(name: String, read: (java.io.InputStream) -> T): T {
    val connection = URL("$RELEASE/$name").openConnection() as HttpURLConnection
    return try {
        connection.useCaches = false
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
        connection.inputStream.use(read)
    } finally {
        connection.disconnect()
    }
}

private fun download(release: AppRelease, target: File) {
    val digest = MessageDigest.getInstance("SHA-256")
    fetch("olympus-latest.apk") { input ->
        target.outputStream().use { output ->
            val buffer = ByteArray(64 * 1024)
            var total = 0
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                if (total > MAX_APK_BYTES) throw IOException("Arquivo grande demais.")
                digest.update(buffer, 0, count)
                output.write(buffer, 0, count)
            }
        }
    }
    if (digest.digest().joinToString("") { "%02x".format(it) } != release.sha256) {
        target.delete()
        throw IOException("O arquivo baixado não confere.")
    }
}

/** Adds an update button to [area] when a newer build was published; Android asks before installing. */
internal fun Activity.offerUpdate(area: LinearLayout) {
    if (BuildConfig.OLYMPUS_BUILD == 0) return
    @Suppress("DEPRECATION")
    val installed = packageManager.getPackageInfo(packageName, 0).versionCode
    val scope = MainScope()
    scope.launch {
        val release = withContext(Dispatchers.IO) {
            runCatching { fetch("update.json") { newerRelease(it.readBytes().decodeToString(), installed) } }.getOrNull()
        } ?: return@launch
        lateinit var button: TextView
        var running = false
        button = alphaButton("Atualizar o Olympus", primary = true) {
            if (running) return@alphaButton
            running = true
            button.text = "Baixando a atualização…"
            scope.launch {
                val file = File(File(cacheDir, "updates").apply { mkdirs() }, "olympus-latest.apk")
                val ready = withContext(Dispatchers.IO) { runCatching { download(release, file) }.isSuccess }
                running = false
                button.text = if (ready) "Instalar a atualização" else "Falhou. Tentar de novo"
                if (ready) startActivity(Intent(Intent.ACTION_VIEW)
                    .setDataAndType(FileProvider.getUriForFile(this@offerUpdate, "$packageName.files", file),
                        "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
        }
        area.alphaAdd(button, 12)
    }
}
