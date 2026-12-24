package org.rhea.workspace

import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ArcaCryptoTest {
    // Synthetic vault and item produced by apps/web/src/rhea/arca/crypto.mjs with 1000 rounds.
    private val password = "maçã azul à beira do rio"
    private val recovery = "0SVV-JD5T-STTT-GKMZ-ZTHB-XP5K-ANFZ-ZGZN"
    private val id = "00000000-0000-4000-8000-000000000001"
    private val header = ArcaCrypto.Header(1, 1000,
        ArcaCrypto.Slot("mbhgmSRTI9MRKMSFYEB65g==",
            "LAVzv/k1kE00sGzo4XcX4DHcuywmA++yt1dmGhJT7M2jFuIptFHshnsvJAmtXNhA00yeBej7Q3gyixNz"),
        ArcaCrypto.Slot("y+SFlSEoylW188LRaBQqRQ==",
            "DK4S3EDwYLZjMDrrA5p+qSvbq7y36Uy/Bya9bIuqbw6Mwehg/fLJihB9aIm5vZUZC4g55udy9uHnCihr"))
    private val meta =
        "BvjhCCVCYIpaPRK0csSDl7yv2jiA3ReKMpt5/mfsEAJztoFBeK8HVCE3gbT8pgQKcABD5KzmkVhA/i0ikpTiJEodPdjA2mRVI5o="
    private val body = "OQBDR63GUeRQgf3DQDobdC0GPfnyEkCYDBcZOQvbeeF3EineZGaTng=="

    @Test fun opensAnItemSealedByTheWebArca() {
        val key = ArcaCrypto.unlock(header, password)
        assertEquals("""{"kind":"text","title":"Anotação","size":12}""", ArcaCrypto.openMeta(key, id, meta))
        assertEquals("segredo 🔐", String(ArcaCrypto.openBody(key, id, Base64.getDecoder().decode(body)), Charsets.UTF_8))
    }

    @Test fun acceptsTheRecoveryCodeTypedLoosely() {
        val typed = recovery.lowercase().replace("-", " ").replace('0', 'o')
        val key = ArcaCrypto.unlock(header, typed)
        assertEquals("""{"kind":"text","title":"Anotação","size":12}""", ArcaCrypto.openMeta(key, id, meta))
        assertNull(ArcaCrypto.normalizeRecovery("curto"))
    }

    @Test fun refusesAWrongPassword() {
        assertThrows(IllegalArgumentException::class.java) { ArcaCrypto.unlock(header, "senha que não é essa") }
    }

    @Test fun roundTripsItsOwnVault() {
        val created = ArcaCrypto.create("uma frase longa de teste", 1000)
        val key = ArcaCrypto.unlock(created.header, created.recovery)
        val content = byteArrayOf(1, 2, 3, 4)
        val sealed = ArcaCrypto.sealBody(created.key, id, content)
        assertArrayEquals(content, ArcaCrypto.openBody(key, id, sealed))
        assertThrows(java.security.GeneralSecurityException::class.java) {
            ArcaCrypto.openMeta(key, id, Base64.getEncoder().encodeToString(sealed))
        }
    }

    @Test fun appliesTheWebPasswordRules() {
        assertEquals(null, ArcaCrypto.passwordProblem("uma frase longa", "uma frase longa"))
        assert(ArcaCrypto.passwordProblem("curta", "curta") != null)
        assert(ArcaCrypto.passwordProblem("aaaaaaaaaaaaaa", "aaaaaaaaaaaaaa") != null)
        assert(ArcaCrypto.passwordProblem("uma frase longa", "outra frase longa") != null)
    }
}
