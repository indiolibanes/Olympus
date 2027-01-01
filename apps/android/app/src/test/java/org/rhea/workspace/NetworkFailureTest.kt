package org.rhea.workspace

import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Test

class NetworkFailureTest {
    private val translator = File("src/main/assets/en.tsv").useLines { Translator.parse(it) }

    @Test fun platformMessagesAreReplacedAndTranslatable() {
        val failures = listOf(
            UnknownHostException("Unable to resolve host \"workspace.example\""),
            ConnectException("Failed to connect"),
            SocketTimeoutException("timeout"),
            SSLHandshakeException("handshake"),
        )
        for (failure in failures) {
            val shown = networkFailure(failure)
            assertSame(failure, shown.cause)
            assertNotEquals(failure.message, shown.message)
            assertNotEquals(shown.message, translator.translate(shown.message!!))
        }
    }

    @Test fun ownMessagesStayAsTheyAre() {
        val own = IOException("Resposta do workspace extensa demais.")
        assertSame(own, networkFailure(own))
        val refused = NativeApiError(409, "O Drive não disponibilizou este arquivo.")
        assertEquals(refused, networkFailure(refused))
    }
}
