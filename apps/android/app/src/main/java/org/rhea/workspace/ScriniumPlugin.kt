package org.rhea.workspace

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import org.json.JSONObject

internal const val SCRINIUM_PLUGIN_ID = "rhea-drive-backup"

/** manifest.json goes last: an interrupted update keeps reporting the old version and is offered again. */
private val PLUGIN_FILES = listOf("main.js", "styles.css", "manifest.json")

/** True when [bundled] is a later dotted version than [installed]. An unreadable version is never replaced. */
internal fun isNewerVersion(bundled: String, installed: String): Boolean {
    fun parts(version: String) = version.split('.').map { it.toIntOrNull() }
    val new = parts(bundled)
    val old = parts(installed)
    if (new.any { it == null } || old.any { it == null }) return false
    for (index in 0 until maxOf(new.size, old.size)) {
        val difference = (new.getOrNull(index) ?: 0).compareTo(old.getOrNull(index) ?: 0)
        if (difference != 0) return difference > 0
    }
    return false
}

internal class ScriniumUpdate(val vault: Uri, val installed: String, val bundled: String)

/** The Scrinium plugin shipped inside this app, and the vault folder the person chose for it. */
internal class ScriniumPlugin(private val context: Context) {
    private val resolver: ContentResolver get() = context.contentResolver
    private val preferences = context.getSharedPreferences("scrinium", Context.MODE_PRIVATE)

    fun bundledVersion(): String = version(context.assets.open("$SCRINIUM_PLUGIN_ID/manifest.json").use { it.readBytes() })

    /** Keeps access to the folder so that later versions can be offered without picking it again. */
    fun remember(vault: Uri) {
        resolver.takePersistableUriPermission(vault,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        preferences.edit().putString("vault", vault.toString()).apply()
    }

    /** Null when no vault is remembered, it is out of reach, or its plugin is already current. */
    fun pendingUpdate(): ScriniumUpdate? = runCatching {
        val vault = Uri.parse(preferences.getString("vault", null) ?: return null)
        val config = find(vault, DocumentsContract.getTreeDocumentId(vault), ".obsidian") ?: return null
        val plugins = find(vault, config, "plugins") ?: return null
        val plugin = find(vault, plugins, SCRINIUM_PLUGIN_ID) ?: return null
        val manifest = children(vault, plugin).firstOrNull { !it.folder && it.name == "manifest.json" } ?: return null
        val installed = version(read(vault, manifest.id))
        val bundled = bundledVersion()
        if (isNewerVersion(bundled, installed)) ScriniumUpdate(vault, installed, bundled) else null
    }.getOrNull()

    /** Replaces only the plugin's own files. Its settings and whether it is enabled stay as they are. */
    fun writeFiles(tree: Uri, config: String) {
        val plugin = folder(tree, folder(tree, config, "plugins"), SCRINIUM_PLUGIN_ID)
        PLUGIN_FILES.forEach { name ->
            write(tree, plugin, name, context.assets.open("$SCRINIUM_PLUGIN_ID/$name").use { it.readBytes() })
        }
    }

    fun update(update: ScriniumUpdate) {
        val config = find(update.vault, DocumentsContract.getTreeDocumentId(update.vault), ".obsidian")!!
        writeFiles(update.vault, config)
    }

    private fun version(manifest: ByteArray) = JSONObject(String(manifest, Charsets.UTF_8)).getString("version")

    fun read(tree: Uri, id: String): ByteArray =
        resolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id))!!.use { it.readBytes() }

    fun find(tree: Uri, parent: String, name: String): String? =
        children(tree, parent).firstOrNull { it.folder && it.name == name }?.id

    class Child(val id: String, val name: String, val folder: Boolean)

    fun children(tree: Uri, parent: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        return buildList {
            resolver.query(uri, columns, null, null, null)!!.use {
                while (it.moveToNext()) add(Child(it.getString(0), it.getString(1), it.getString(2) == Document.MIME_TYPE_DIR))
            }
        }
    }

    fun create(tree: Uri, parent: String, name: String, mime: String): String {
        val created = DocumentsContract.createDocument(resolver,
            DocumentsContract.buildDocumentUriUsingTree(tree, parent), mime, name)!!
        return DocumentsContract.getDocumentId(created)
    }

    fun folder(tree: Uri, parent: String, name: String): String =
        children(tree, parent).firstOrNull { it.folder && it.name == name }?.id ?: create(tree, parent, name, Document.MIME_TYPE_DIR)

    fun write(tree: Uri, parent: String, name: String, bytes: ByteArray) {
        // As a plain binary file the provider keeps the name exactly, without adding an extension.
        val id = children(tree, parent).firstOrNull { !it.folder && it.name == name }?.id
            ?: create(tree, parent, name, "application/octet-stream")
        resolver.openOutputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id), "wt")!!.use { it.write(bytes) }
    }
}
