package org.rhea.workspace

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScriniumPluginTest {
    @Test fun offersOnlyLaterVersions() {
        assertTrue(isNewerVersion("0.5.4", "0.5.2"))
        assertTrue(isNewerVersion("0.5.10", "0.5.9"))
        assertTrue(isNewerVersion("1.0", "0.9.9"))
        assertFalse(isNewerVersion("0.5.4", "0.5.4"))
        assertFalse(isNewerVersion("0.5.4", "0.6.0"))
        assertFalse(isNewerVersion("0.5", "0.5.0"))
        assertFalse(isNewerVersion("0.5.4", "0.5.4-beta"))
    }
}
