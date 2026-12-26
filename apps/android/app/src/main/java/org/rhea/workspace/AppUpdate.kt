package org.rhea.workspace

import android.app.Activity
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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

private val downloading = Mutex()

private fun installedVersion(context: Context): Int {
    @Suppress("DEPRECATION")
    return context.packageManager.getPackageInfo(context.packageName, 0).versionCode
}

private suspend fun publishedUpdate(context: Context): AppRelease? {
    if (BuildConfig.OLYMPUS_BUILD == 0) return null
    val installed = installedVersion(context)
    return withContext(Dispatchers.IO) {
        runCatching { fetch("update.json") { newerRelease(it.readBytes().decodeToString(), installed) } }.getOrNull()
    }
}

/** Downloads, checks and hands the APK to Android. The process ends if the installation goes through. */
private suspend fun install(context: Context, release: AppRelease) = downloading.withLock {
    withContext(Dispatchers.IO) {
        val file = File(File(context.cacheDir, "updates").apply { mkdirs() }, "olympus-latest.apk")
        download(release, file)
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("olympus.apk", 0, file.length()).use { output ->
                file.inputStream().use { it.copyTo(output) }
                session.fsync(output)
            }
            // Android fills in the result, so this explicit intent has to stay mutable.
            val result = PendingIntent.getBroadcast(context, id, Intent(context, UpdateResultReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0))
            session.commit(result.intentSender)
        }
    }
}

/** Installing replaces the running app, so it waits until nothing is on screen or being worked on. */
internal fun mayInstallSilently(sdk: Int, onScreen: Boolean, working: Boolean, idleMillis: Long) =
    sdk >= 31 && !onScreen && !working && idleMillis >= QUIET_MILLIS

internal const val QUIET_MILLIS = 5 * 60_000L

private const val PERIODIC_JOB = 301
private const val AFTER_LEAVING_JOB = 302

internal object AutoUpdate {
    fun schedule(context: Context) {
        if (BuildConfig.OLYMPUS_BUILD == 0 || Build.VERSION.SDK_INT < 31) return
        val scheduler = context.getSystemService(JobScheduler::class.java)
        // This runs while the app starts: a refused schedule must never keep it from opening.
        runCatching {
            if (scheduler.getPendingJob(PERIODIC_JOB) == null) {
                scheduler.schedule(job(context, PERIODIC_JOB).setPeriodic(6 * 60 * 60_000L).setPersisted(true).build())
            }
        }
    }

    /** One more look shortly after the app leaves the screen, which is the best moment to install. */
    fun afterLeaving(context: Context) {
        if (BuildConfig.OLYMPUS_BUILD == 0 || Build.VERSION.SDK_INT < 31) return
        runCatching {
            context.getSystemService(JobScheduler::class.java)
                .schedule(job(context, AFTER_LEAVING_JOB).setMinimumLatency(QUIET_MILLIS + 10_000).build())
        }
    }

    private fun job(context: Context, id: Int) =
        JobInfo.Builder(id, ComponentName(context, UpdateJobService::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
}

class UpdateJobService : JobService() {
    private val scope = MainScope()
    private var running: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        running = scope.launch {
            try {
                val release = publishedUpdate(applicationContext)
                val app = application as OlympusApp
                if (release != null && mayInstallSilently(Build.VERSION.SDK_INT, app.onScreen,
                        LibraryWork.current != null, app.idleMillis())) {
                    install(applicationContext, release)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // The next round tries again, and the button on the home screen still works.
            }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        return false
    }
}

class UpdateResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) return
        @Suppress("DEPRECATION")
        val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
        // Android only lets a visible app open the confirmation; otherwise the home button offers it later.
        if ((context.applicationContext as OlympusApp).onScreen) {
            context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}

/** Adds an update button to [area] when a newer build was published, for who does not want to wait. */
internal fun Activity.offerUpdate(area: LinearLayout) {
    val scope = MainScope()
    scope.launch {
        val release = publishedUpdate(applicationContext) ?: return@launch
        lateinit var button: TextView
        var running = false
        button = alphaButton("Atualizar o Olympus", primary = true) {
            if (running) return@alphaButton
            running = true
            button.text = "Baixando a atualização…"
            scope.launch {
                val sent = runCatching { install(applicationContext, release) }.isSuccess
                running = false
                button.text = if (sent) "Instalando a atualização…" else "Falhou. Tentar de novo"
            }
        }
        area.alphaAdd(button, 12)
    }
}
