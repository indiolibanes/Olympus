package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.widget.LinearLayout
import android.widget.TextView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray

private const val PICK_VAULT = 41

/**
 * Puts the Scrinium plugin, shipped inside this app, into an Obsidian vault the person chooses, then
 * lists what is left to do inside Obsidian. Nothing else in the vault is read or changed, apart from
 * adding the plugin to the list of enabled community plugins. Access to the folder is kept to offer updates.
 */
class ScriniumSetupActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var status: TextView
    private val plugin by lazy { ScriniumPlugin(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val body = alphaRoot()
        alphaModuleHeader(body, BrandMark.SCRINIUM, "Scrinium", "Instalar no Obsidian deste aparelho")
        step(body, "1. Instale",
            "Toque no botão, escolha a pasta do seu cofre e confirme. O Olympus cria a pasta oculta .obsidian, " +
                "se faltar, põe o plugin no lugar certo e passa a avisar quando houver versão nova. Ainda não tem cofre? Crie uma pasta nova na própria " +
                "tela de escolha, com o mesmo nome do cofre do seu outro aparelho.")
        body.alphaAdd(alphaButton("Escolher a pasta do cofre", primary = true, action = ::pickVault), 8)
        status = alphaText("", 14).apply { accessibilityLiveRegion = TextView.ACCESSIBILITY_LIVE_REGION_POLITE }
        body.alphaAdd(status, 12)
        step(body, "2. Ligue no Obsidian",
            "No Obsidian, abra essa pasta como cofre (se já estava aberto, feche e reabra). Quando ele perguntar, " +
                "confie no autor e ative os plugins da comunidade: essa confirmação só o Obsidian pode pedir.")
        body.alphaAdd(alphaButton("Abrir o Obsidian", action = ::openObsidian), 8)
        step(body, "3. Traga o seu cofre",
            "Nas configurações do Scrinium: “Conectar” com a mesma conta Google; depois “Vincular chave”, cole a chave " +
                "de recuperação (do seu gerenciador de senhas), deixe a opção de anexos igual à do outro aparelho e toque " +
                "em “Vincular e sincronizar”. A chave fica só no Obsidian; o Olympus nunca a pede.")
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun step(body: LinearLayout, title: String, text: String) {
        body.alphaAdd(alphaPanel(16).apply {
            addView(alphaText(title, 17, weight = true).apply { alphaHeading() })
            alphaAdd(alphaText(text, 14, alphaSkin().muted), 4)
        }, 14)
    }

    private fun openObsidian() {
        val launch = packageManager.getLaunchIntentForPackage("md.obsidian")
        if (launch != null) startActivity(launch) else status.text = "O Obsidian não está instalado neste aparelho."
    }

    @Suppress("DEPRECATION")
    private fun pickVault() {
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_VAULT)
    }

    @Deprecated("Result from the system folder picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val tree = data?.data?.takeIf { requestCode == PICK_VAULT && resultCode == RESULT_OK && it.scheme == "content" } ?: return
        status.text = "Instalando…"
        scope.launch { finish(tree, createConfig = false) }
    }

    /** Without [createConfig], a folder that was never opened in Obsidian is confirmed first. */
    private suspend fun finish(tree: Uri, createConfig: Boolean) {
        val answer = withContext(Dispatchers.IO) {
            runCatching { install(tree, createConfig) }
                .getOrElse { "Não foi possível instalar nessa pasta. Escolha a pasta do cofre de novo." }
        }
        if (answer != null) {
            status.text = answer
            return
        }
        status.text = ""
        AlertDialog.Builder(this).setTitle("Usar esta pasta como cofre?")
            .setMessage("Ela ainda não foi aberta no Obsidian. O Olympus vai criar a pasta .obsidian dentro dela.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Instalar") { _, _ -> scope.launch { finish(tree, createConfig = true) } }
            .show()
    }

    private fun install(tree: Uri, createConfig: Boolean): String? {
        val root = DocumentsContract.getTreeDocumentId(tree)
        val config = plugin.find(tree, root, ".obsidian")
            ?: if (createConfig) plugin.create(tree, root, ".obsidian", Document.MIME_TYPE_DIR) else return null
        plugin.writeFiles(tree, config)
        val listed = plugin.children(tree, config).firstOrNull { !it.folder && it.name == "community-plugins.json" }
        val enabled = if (listed == null) JSONArray()
            else JSONArray(String(plugin.read(tree, listed.id), Charsets.UTF_8))
        if ((0 until enabled.length()).none { enabled.optString(it) == SCRINIUM_PLUGIN_ID }) {
            enabled.put(SCRINIUM_PLUGIN_ID)
            plugin.write(tree, config, "community-plugins.json", enabled.toString(2).toByteArray(Charsets.UTF_8))
        }
        // Without lasting access the install still stands; only the update offer is lost.
        runCatching { plugin.remember(tree) }
        val vault = root.substringAfter(':').trimEnd('/').substringAfterLast('/')
        return "✓ Scrinium ${plugin.bundledVersion()} instalado no cofre “$vault”. Agora siga os passos 2 e 3."
    }
}
