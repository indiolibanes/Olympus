package org.rhea.workspace

import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.view.View
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** What a native module screen shares: its header, its status line and the workspace gate. */
abstract class ModuleScreen : Activity() {
    protected val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    internal var workspace: AlphaWorkspace? = null
    internal var access: NativeAccess? = null
    protected lateinit var body: LinearLayout
    private lateinit var status: TextView
    private lateinit var progress: ProgressBar
    private lateinit var gate: LinearLayout
    private var job: Job? = null

    /** True while a call started by [work] is still running. */
    protected val busy get() = job?.isActive == true

    internal fun setUpModule(mark: BrandMark, title: String, subtitle: String) {
        workspace = configuredWorkspace(this)
        access = workspace?.let { NativeAccess(applicationContext, it) }
        body = alphaRoot()
        alphaModuleHeader(body, mark, title, subtitle)
        status = alphaText("", 14, alphaSkin().muted).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            visibility = View.GONE
        }
        body.alphaAdd(status, 14)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(alphaSkin().accent)
            visibility = View.GONE
        }
        body.alphaAdd(progress, 4)
        gate = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(gate, 0)
    }

    private var said = ""

    protected fun say(text: String) {
        said = text
        status.text = text
        status.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
    }

    /**
     * Runs one call at a time, showing progress and turning failures into a readable status.
     * [replace] cancels the running call, for a newer search or folder.
     */
    protected fun work(label: String, replace: Boolean = false, block: suspend () -> Unit) {
        if (busy && !replace) return
        val api = access
        gate.removeAllViews()
        if (api == null) {
            say("Configure o endereço do workspace na tela inicial do Olympus.")
            return
        }
        job?.cancel()
        say(label)
        progress.visibility = View.VISIBLE
        var own: Job? = null
        own = scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
            try {
                if (!api.isConnected()) throw NativeApiError(401, "Conecte este aparelho ao workspace para usar este módulo.")
                block()
                // The screen may show a translation, so compare what was said, not what is drawn.
                if (said == label) say("")
            } catch (error: CancellationException) {
                throw error
            } catch (error: NativeApiError) {
                say(error.message.orEmpty())
                if (error.status == 401) offerLogin()
            } catch (error: IOException) {
                say(error.message ?: "Sem conexão com o workspace. Tente novamente.")
            } catch (_: Exception) {
                say("O workspace retornou uma resposta inesperada.")
            } finally {
                if (job === own) progress.visibility = View.GONE
            }
        }
        job = own
        own.start()
    }

    protected fun cancelWork() { job?.cancel() }

    private fun offerLogin() {
        gate.removeAllViews()
        gate.alphaAdd(alphaButton("Entrar no workspace", primary = true) {
            startActivity(Intent(this, NativeDriveActivity::class.java).putExtra("workspace-only", true))
        }, 12)
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}

internal fun org.json.JSONObject.objects(name: String): List<org.json.JSONObject> {
    val array = optJSONArray(name) ?: return emptyList()
    return (0 until array.length()).mapNotNull(array::optJSONObject)
}
