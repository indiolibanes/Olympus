package org.rhea.workspace

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast

/**
 * Use the same Android web intent for hosted modules and service authorization.
 * No embedded browser, Custom Tabs session, intercepted OAuth, or copied cookies.
 */
internal fun Context.openExternalBrowser(uri: Uri): Boolean {
    if (uri.scheme != "https" || uri.host.isNullOrBlank()) return false
    return try {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).apply {
            if (this@openExternalBrowser !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }
}

internal fun Activity.openWorkspacePage(workspace: AlphaWorkspace, destination: AlphaDestination) {
    if (!openExternalBrowser(Uri.parse(workspace.url(destination)))) {
        Toast.makeText(this, "Não foi possível abrir o navegador padrão do Android.", Toast.LENGTH_LONG).show()
    }
}
