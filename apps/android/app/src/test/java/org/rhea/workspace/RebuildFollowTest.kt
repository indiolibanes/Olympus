package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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

    private val occupied = RebuildCheck("O", "blocked", job, reason = RebuildIssue("destination_not_empty", "destination"),
        topics = listOf(RebuildTopic("backup", "Letter O", total = 5, files = 4)), clearable = true)

    @Test fun asksOnlyForAuthorizationWhenEveryFileHasACopy() {
        val step = checkStep(occupied, copyPending = false, now = 0)
        assertEquals(CheckAction.AUTHORIZE, step.primary)
        assertEquals(2, step.step)
        assertEquals("Letter O · backup", occupied.topics!!.single().name)
        assertEquals("4 arquivos, todos com cópia no grupo titular", occupied.topics!!.single().summary)
        assertNull(checkStep(occupied, copyPending = true, now = 0).primary)
    }

    @Test fun neverOffersToRewriteOverAFileWithoutACopy() {
        val unsafe = occupied.copy(clearable = false,
            topics = listOf(RebuildTopic("backup", "Letter O", total = 5, files = 4, missing = 1)))
        val step = checkStep(unsafe, copyPending = false, now = 0)
        assertNull(step.primary)
        assertEquals("Há arquivos sem cópia", step.headline)
    }

    @Test fun readsAnOlderOutcomeAgainBeforeAskingAnything() {
        val step = checkStep(occupied.copy(topics = null, clearable = false), copyPending = false, now = 0)
        assertEquals(CheckAction.RETRY, step.primary)
    }

    @Test fun saysAnAuthorizedRewriteIsUnderWay() {
        val step = checkStep(RebuildCheck("O", "checking", job, authorized = true), copyPending = false, now = 0)
        assertEquals(3, step.step)
        assertNull(step.primary)
        assertEquals(CheckAction.CANCEL, step.secondary)
    }

    @Test fun offersASafetyCopyAndThenANewPreparation() {
        val missing = occupied.copy(clearable = false, backup = true,
            topics = listOf(RebuildTopic("backup", "Letter O", total = 5, files = 4, missing = 2)))
        assertEquals(CheckAction.BACKUP, checkStep(missing, copyPending = false, now = 0).primary)
        val copied = RebuildCheck("O", "blocked", job, reason = RebuildIssue("selection_changed", "source"),
            backedUp = true)
        assertEquals(CheckAction.PREPARE, checkStep(copied, copyPending = false, now = 0).primary)
        assertEquals("Cópia de segurança guardada", checkStep(copied, copyPending = false, now = 0).headline)
    }
}
