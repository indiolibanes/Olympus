package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class AlphaWorkspaceTest {
    @Test
    fun normalizesUserWorkspaceAndKeepsOnlyTheOriginAndRoot() {
        val workspace = requireNotNull(AlphaWorkspace.fromInput(" OLYMPUS.example:8443/olympus/arquivos#recents "))
        assertEquals("olympus.example:8443/olympus", workspace.label)
        assertEquals("https://olympus.example:8443/olympus", workspace.address)
        assertEquals("https://olympus.example:8443/olympus/#assistente", workspace.url(AlphaDestination.ASSISTANTS))
        assertNotNull(AlphaWorkspace.fromInput("https://olympus.example/olympus/"))
        assertNotNull(AlphaWorkspace.fromInput("https://olympus.example"))
    }

    @Test
    fun rejectsServerEndpointsAndUnsafeUrls() {
        for (url in listOf("http://olympus.example", "https://user:pass@olympus.example", "https://olympus.example/mcp",
            "https://olympus.example/api/rhea/status", "https://olympus.example/olympus?token=test",
            "https://olympus.example/olympus/../elsewhere", "file:///olympus", "https://olympus.example\\@elsewhere/",
            "https://olympus.example:99999", "https:///olympus", "https://olympus.example/olympus/%2e%2e",
            "https://olympus.example/olympus/unknown")) {
            assertNull("Accepted invalid workspace: $url", AlphaWorkspace.fromInput(url))
        }
    }

    @Test
    fun routesEveryModuleToItsCanonicalMobilePage() {
        val workspace = requireNotNull(AlphaWorkspace.fromInput("olympus.example"))
        val paths = mapOf(
            AlphaDestination.HOME to "/", AlphaDestination.DRIVE to "/arquivos",
            AlphaDestination.FULL_DRIVE to "/gdrive", AlphaDestination.UPLOAD to "/#enviar",
            AlphaDestination.DRIVE_SETTINGS to "/#armazenamento", AlphaDestination.ASSISTANTS to "/#assistente",
            AlphaDestination.CATALOG to "/image-catalog", AlphaDestination.IRIS to "/iris",
            AlphaDestination.IRIS_COLLECTION to "/iris/acervo", AlphaDestination.MEGA to "/mega",
            AlphaDestination.TELEGRAM to "/library", AlphaDestination.CLOUD to "/acervo",
            AlphaDestination.SCRINIUM to "/scrinium",
            AlphaDestination.ARCA to "/arca", AlphaDestination.IRIS_WALLPAPERS to "/iris/wallpapers",
        )
        assertEquals(AlphaDestination.entries.toSet(), paths.keys)
        paths.forEach { (destination, path) ->
            assertEquals("https://olympus.example/olympus$path", workspace.url(destination))
        }
    }

    @Test
    fun mirrorRoutingIsExplicitAndPreservesOrigin() {
        val old = requireNotNull(AlphaWorkspace.fromInput("https://mirror.example/rhea/iris"))
        assertEquals("https://mirror.example/rhea/iris", old.url(AlphaDestination.IRIS))
        assertEquals("/api/rhea/status", old.apiPath("/api/rhea/status"))
        val mirror = requireNotNull(AlphaWorkspace.fromInput("https://mirror.example", mirror = true))
        assertEquals("https://mirror.example/rhea/acervo", mirror.url(AlphaDestination.CLOUD))
        assertEquals("/api/relay/mobile-drive", mirror.apiPath("/api/rhea/mobile-drive"))
        assertEquals("X-Relay-Account", mirror.header("X-Rhea-Account"))
        assertEquals("Content-Range", mirror.header("Content-Range"))
        assertEquals("X-Rhea-Account", old.header("X-Rhea-Account"))
        assertNull(AlphaWorkspace.fromInput("https://mirror.example/api/relay/status", true))
    }
}
