package org.rhea.workspace

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

/**
 * Open the real mobile workspace in the user's browser/Custom Tab. Do not embed credentials,
 * intercept OAuth, inject JS, bypass TLS, or copy browser cookies into the native client.
 */
internal fun Activity.openWorkspacePage(workspace: AlphaWorkspace, destination: AlphaDestination) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(workspace.url(destination))).apply {
        addCategory(Intent.CATEGORY_BROWSABLE)
        putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
        putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", AlphaPalette.background)
    }
    try {
        startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, "Instale um navegador para abrir o Olympus.", Toast.LENGTH_LONG).show()
    }
}
