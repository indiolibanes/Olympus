package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RebuildFollowTest {
    private val job = "a".repeat(64)

    @Test fun offersOnlyWhatEachPhaseAllows() {
        val running = RebuildActivity("running", job, "K", total = 10, local = 10, backup = 5)
        assertTrue(running.canSuspend && running.canCancel)
        assertFalse(running.canContinue || running.canPublish)
        assertEquals(75, running.percent)
        val suspended = running.copy(phase = "suspended", canResume = true)
        assertTrue(suspended.canContinue && suspended.canCancel)
        assertFalse(suspended.canSuspend)
        val done = running.copy(phase = "done", repairOf = 7, topicId = 9)
        assertTrue(done.canPublish)
        assertFalse(done.canCancel)
        assertFalse(RebuildActivity("idle").canCancel)
    }

    @Test fun namesTheTopicsBeingWritten() {
        val value = RebuildActivity("running", job, "K", total = 1)
        assertEquals("Letter K [NEW]", value.localTopic)
        assertEquals("Letter K", value.copy(useCurrentTopic = true).localTopic)
        assertEquals("Letter K [NEW] [REPAIR 7]", value.copy(repairOf = 7).localTopic)
        assertEquals("Numbers 0-9 [NEW]", value.copy(letter = "#").localTopic)
    }

    @Test fun explainsWhyACopyStopped() {
        val stopped = RebuildActivity("stopped", job, "K", total = 2,
            issue = RebuildIssue("telegram_rejected", "destination", postId = 40, telegramCode = "FILE_REFERENCE_EXPIRED"))
        assertEquals("Cópia interrompida. O Telegram recusou o envio no [NEW] (#40): FILE_REFERENCE_EXPIRED.",
            rebuildMessage(stopped))
        assertEquals("Cópia interrompida. O progresso verificado foi preservado.",
            rebuildMessage(stopped.copy(issue = null)))
        assertEquals("02:05", rebuildClock(125))
    }

    @Test fun cancelsOnlyARunningCheck() {
        assertTrue(RebuildCheck("K", "checking", job).canCancel)
        assertFalse(RebuildCheck("K", "ready", job).canCancel)
    }
}
