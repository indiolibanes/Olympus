package org.rhea.workspace

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {
    @Test fun installsSilentlyOnlyWhenNothingIsInUse() {
        assertTrue(mayInstallSilently(31, onScreen = false, working = false, idleMillis = QUIET_MILLIS))
        assertFalse(mayInstallSilently(30, onScreen = false, working = false, idleMillis = QUIET_MILLIS))
        assertFalse(mayInstallSilently(35, onScreen = true, working = false, idleMillis = QUIET_MILLIS))
        assertFalse(mayInstallSilently(35, onScreen = false, working = true, idleMillis = QUIET_MILLIS))
        assertFalse(mayInstallSilently(35, onScreen = false, working = false, idleMillis = 1_000))
    }
}
