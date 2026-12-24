package org.rhea.workspace

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.text.InputFilter
import android.text.format.DateFormat
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

/** The assistants connected over MCP, grouped by assistant, with the devices each one was authorized from. */
class ConnectionsActivity : ModuleScreen() {
    private class Assistant(val id: String, val name: String, val logo: Int)

    private val assistants = listOf(
        Assistant("gpt", "ChatGPT", R.drawable.brand_gpt),
        Assistant("claude", "Claude", R.drawable.brand_claude),
        Assistant("gemini", "Gemini", R.drawable.brand_gemini),
        Assistant("antigravity", "Antigravity", R.drawable.brand_antigravity),
    )
    private lateinit var content: LinearLayout
    private var loaded = false

    private val labels get() = getSharedPreferences("mcp-labels", Context.MODE_PRIVATE)
    private fun labelKey(id: String) = workspace?.connectionKey.orEmpty() + ":" + id

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.RHEA, "Conexões MCP", "Assistentes conectados ao seu workspace")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
    }

    override fun onResume() {
        super.onResume()
        // Authorizations are made in the browser, so the list is read again on the way back.
        if (!busy) load()
    }

    private fun load() = work(if (loaded) "Atualizando…" else "Lendo as conexões…") {
        val api = access ?: return@work
        render(api.request("/api/rhea/mcp-grants"), animate = !loaded)
        loaded = true
    }

    private fun render(data: JSONObject, animate: Boolean) {
        content.removeAllViews()
        val grants = data.objects("grants")
        content.alphaAdd(alphaChips(listOf(
            alphaChip("＋ Conectar assistente", true) {
                workspace?.let { openWorkspacePage(it, AlphaDestination.ASSISTANTS) }
            },
            alphaChip("↻", false) { load() }.apply { contentDescription = "Atualizar" },
        )))
        val endpoint = data.optString("endpoint")
        if (endpoint.isNotEmpty()) content.alphaAdd(endpointPanel(endpoint), 10)
        val cards = mutableListOf<View>()
        for (assistant in assistants) {
            val card = group(assistant.name, assistant.logo, grants.filter { it.optString("provider") == assistant.id })
            cards += card
            content.alphaAdd(card, 12)
        }
        val others = grants.filter { grant -> assistants.none { it.id == grant.optString("provider") } }
        if (others.isNotEmpty()) {
            val card = group("Outros", null, others)
            cards += card
            content.alphaAdd(card, 12)
        }
        if (grants.isNotEmpty()) content.alphaAdd(alphaButton("Revogar todas as conexões", action = ::revokeAll), 18)
        if (animate) alphaCascade(cards, 70L)
    }

    private fun endpointPanel(endpoint: String) = alphaPanel(14).apply {
        addView(alphaText("Endereço do conector", 12, alphaSkin().muted))
        alphaAdd(alphaText(endpoint, 14).apply { setTextIsSelectable(true) }, 4)
        alphaAdd(alphaButton("Copiar endereço") {
            getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("MCP", endpoint))
            say("Endereço copiado.")
        }, 8)
    }

    private fun group(name: String, logo: Int?, grants: List<JSONObject>) = alphaPanel(16).apply {
        addView(LinearLayout(this@ConnectionsActivity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            if (logo != null) addView(ImageView(this@ConnectionsActivity).apply {
                setImageResource(logo)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(alphaDp(36), alphaDp(36)).apply { marginEnd = alphaDp(12) })
            addView(alphaText(name, 18, weight = true).apply { alphaHeading() }, LinearLayout.LayoutParams(0, -2, 1f))
            val count = grants.count { it.optBoolean("active", true) }
            addView(badge(if (count == 0) "Sem conexão" else if (count == 1) "1 conexão" else "$count conexões", count > 0))
        })
        grants.forEachIndexed { index, grant -> alphaAdd(device(name, index + 1, grant), 12) }
    }

    private fun badge(text: String, on: Boolean): TextView = alphaText(text, 12, if (on) alphaSkin().accent else alphaSkin().muted).apply {
        background = alphaBackground(alphaSkin().background, AlphaShape.TAG, alphaSkin().rule)
        setPadding(alphaDp(10), alphaDp(4), alphaDp(10), alphaDp(4))
    }

    private fun device(assistant: String, number: Int, grant: JSONObject): View {
        val id = grant.getString("id")
        val scopes = grant.optString("scope").split(' ').map { it.substringAfter(':') }
        val permission = when {
            "organize" in scopes -> "Leitura e organização"
            "propose" in scopes -> "Leitura e propostas"
            "read" in scopes -> "Somente leitura"
            else -> "Permissões indisponíveis"
        }
        // A new connection is labeled with the assistant's name, which its card already shows.
        val remote = if (grant.isNull("label")) "" else grant.optString("label").takeIf { it != assistant }.orEmpty()
        // Names used to stay on one device; one kept here is moved to the server so every device shows it.
        val kept = labels.getString(labelKey(id), null)
        if (kept != null) upload(id, kept)
        val name = kept ?: remote.ifEmpty { "$assistant · conexão $number" }
        val expires = grant.optLong("expires")
        val last = grant.optLong("lastActivity")
        val status = when {
            !grant.optBoolean("active", true) -> "Inativa"
            grant.optBoolean("persistent") -> "Drive conectado"
            else -> "Até ${moment(expires)}"
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = alphaBackground(alphaSkin().background, AlphaShape.CONTROL)
            setPadding(alphaDp(12), alphaDp(10), alphaDp(12), alphaDp(10))
            addView(alphaText(name, 15, weight = true))
            alphaAdd(alphaText("$permission · $status", 12, alphaSkin().muted), 3)
            if (last > 0) alphaAdd(alphaText("Última atividade: ${moment(last)}", 12, alphaSkin().muted), 2)
            alphaAdd(alphaChips(listOf(
                alphaChip("Renomear", false) { rename(id, name) }.apply { contentDescription = "Renomear $name" },
                alphaChip("Revogar", false) { revoke(id, name) }.apply { contentDescription = "Revogar $name" },
            )), 8)
        }
    }

    private fun moment(seconds: Long): String {
        val date = Date(seconds * 1000)
        return DateFormat.getDateFormat(this).format(date) + " " + DateFormat.getTimeFormat(this).format(date)
    }

    private fun rename(id: String, current: String) {
        val input = EditText(this).apply {
            setText(current)
            hint = "Ex.: Celular ou Chrome do computador"
            isSingleLine = true
            filters = arrayOf(InputFilter.LengthFilter(60))
        }
        AlertDialog.Builder(this).setTitle("Nome desta conexão").setView(input)
            .setMessage("O nome aparece em todos os aparelhos.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Salvar") { _, _ ->
                val value = input.text.toString().trim()
                work("Salvando o nome…") {
                    val api = access ?: return@work
                    api.request("/api/rhea/mcp-label", JSONObject().put("id", id).put("label", value))
                    labels.edit().remove(labelKey(id)).apply()
                    render(api.request("/api/rhea/mcp-grants"), animate = false)
                }
            }.show()
    }

    /** Quietly moves a name kept on this phone; it is tried again next time if it fails. */
    private fun upload(id: String, name: String) {
        val api = access ?: return
        scope.launch {
            try {
                api.request("/api/rhea/mcp-label", JSONObject().put("id", id).put("label", name))
                labels.edit().remove(labelKey(id)).apply()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
            }
        }
    }

    private fun revoke(id: String, name: String) {
        AlertDialog.Builder(this).setTitle("Revogar “$name”?")
            .setMessage("O assistente perde o acesso por essa conexão. Para voltar, será preciso autorizar de novo.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Revogar") { _, _ ->
                work("Revogando…") {
                    val api = access ?: return@work
                    api.request("/api/rhea/mcp-unlink", JSONObject().put("id", id))
                    labels.edit().remove(labelKey(id)).apply()
                    render(api.request("/api/rhea/mcp-grants"), animate = false)
                    say("Conexão revogada.")
                }
            }.show()
    }

    private fun revokeAll() {
        AlertDialog.Builder(this).setTitle("Revogar todas as conexões?")
            .setMessage("Todas as autorizações MCP desta conta Olympus serão encerradas.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Revogar todas") { _, _ ->
                work("Revogando…") {
                    val api = access ?: return@work
                    api.request("/api/rhea/mcp-revoke-all", JSONObject().put("confirmed", true).put("global", false))
                    render(api.request("/api/rhea/mcp-grants"), animate = false)
                    say("Conexões revogadas.")
                }
            }.show()
    }
}
