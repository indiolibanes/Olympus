package org.rhea.workspace

/** Preserve the original Pictures/ShaftImages migration only when that exact layout is present.
 * Every other granted tree is the source itself, with artist subfolders created inside it. */
internal fun usesLegacyShaftLayout(authority: String?, documentId: String, hasShaftImages: Boolean): Boolean =
    authority == "com.android.externalstorage.documents" &&
        documentId.substringAfter(':') == "Pictures" && hasShaftImages
