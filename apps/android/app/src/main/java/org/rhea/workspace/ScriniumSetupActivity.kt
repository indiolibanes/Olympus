package org.rhea.workspace

import android.app.Activity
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

private const val PLUGIN_ID = "rhea-drive-backup"
private val PLUGIN_FILES = listOf("main.js", "manifest.json", "styles.css")
private const val PICK_VAULT = 41

/**
 * Puts the Scrinium plugin, shipped inside this app, into an Obsidian vault the person chooses, then
 * lists what is left to do inside Obsidian. Nothing else in the vault is read or changed, apart from
 * adding the plugin to the list of enabled community plugins.
 */
class ScriniumSetupActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val body = alphaRoot()
        alphaModuleHeader(body, BrandMark.SCRINIUM, "Scrinium", "Instalar no Obsidian deste aparelho")
        step(body, "1. Prepare o cofre",
            "No Obsidian, crie um cofre com exatamente o mesmo nome do cofre do seu outro aparelho, " +
                "em “Armazenamento do dispositivo” (não em “Armazenamento do app”), e abra-o uma vez.")
        body.alphaAdd(alphaButton("Abrir o Obsidian", action = ::openObsidian), 8)
        step(body, "2. Instale o plugin", "Volte aqui e escolha a pasta desse cofre.")
        body.alphaAdd(alphaButton("Escolher a pasta do cofre", primary = true, action = ::pickVault), 8)
        status = alphaText("", 14).apply { accessibilityLiveRegion = TextView.ACCESSIBILITY_LIVE_REGION_POLITE }
        body.alphaAdd(status, 12)
        step(body, "3. Ligue no Obsidian",
            "Feche e reabra o Obsidian. Em Configurações → Plugins da comunidade, ative os plugins da comunidade " +
                "e confira se o Scrinium está ligado.")
        step(body, "4. Traga o seu cofre",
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
        scope.launch {
            status.text = withContext(Dispatchers.IO) {
                runCatching { install(tree) }.getOrElse { "Não foi possível instalar nessa pasta. Escolha a pasta do cofre de novo." }
            }
        }
    }

    private class Child(val id: String, val name: String, val folder: Boolean)

    private fun children(tree: Uri, parent: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        return buildList {
            contentResolver.query(uri, columns, null, null, null)!!.use {
                while (it.moveToNext()) add(Child(it.getString(0), it.getString(1), it.getString(2) == Document.MIME_TYPE_DIR))
            }
        }
    }

    private fun create(tree: Uri, parent: String, name: String, mime: String): String {
        val created = DocumentsContract.createDocument(contentResolver,
            DocumentsContract.buildDocumentUriUsingTree(tree, parent), mime, name)!!
        return DocumentsContract.getDocumentId(created)
    }

    private fun folder(tree: Uri, parent: String, name: String): String =
        children(tree, parent).firstOrNull { it.folder && it.name == name }?.id ?: create(tree, parent, name, Document.MIME_TYPE_DIR)

    private fun write(tree: Uri, parent: String, name: String, bytes: ByteArray) {
        // As a plain binary file the provider keeps the name exactly, without adding an extension.
        val id = children(tree, parent).firstOrNull { !it.folder && it.name == name }?.id
            ?: create(tree, parent, name, "application/octet-stream")
        contentResolver.openOutputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id), "wt")!!.use { it.write(bytes) }
    }

    private fun install(tree: Uri): String {
        val root = DocumentsContract.getTreeDocumentId(tree)
        val config = children(tree, root).firstOrNull { it.folder && it.name == ".obsidian" }?.id
            ?: return "Essa pasta não é um cofre do Obsidian. Abra o cofre no Obsidian uma vez e escolha a pasta dele."
        val plugin = folder(tree, folder(tree, config, "plugins"), PLUGIN_ID)
        PLUGIN_FILES.forEach { name -> write(tree, plugin, name, assets.open("$PLUGIN_ID/$name").use { it.readBytes() }) }
        val listed = children(tree, config).firstOrNull { !it.folder && it.name == "community-plugins.json" }
        val enabled = if (listed == null) JSONArray() else JSONArray(contentResolver
            .openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, listed.id))!!.use { String(it.readBytes(), Charsets.UTF_8) })
        if ((0 until enabled.length()).none { enabled.optString(it) == PLUGIN_ID }) {
            enabled.put(PLUGIN_ID)
            write(tree, config, "community-plugins.json", enabled.toString(2).toByteArray(Charsets.UTF_8))
        }
        val vault = root.substringAfter(':').trimEnd('/').substringAfterLast('/')
        return "✓ Scrinium instalado no cofre “$vault”. Confira se o nome é igual ao do outro aparelho e siga os passos 3 e 4."
    }
}
