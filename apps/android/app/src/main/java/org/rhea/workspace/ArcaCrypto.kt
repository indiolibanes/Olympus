package org.rhea.workspace

import java.security.SecureRandom
import java.text.Normalizer
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The same Arca format as apps/web/src/rhea/arca/crypto.mjs, so a vault created on either side
 * opens on the other. Passwords, recovery codes and plaintext never leave the device.
 */
internal object ArcaCrypto {
    const val ITERATIONS = 600_000
    const val MIN_PASSWORD = 12
    const val MAX_ITEM_BYTES = 10 * 1024 * 1024
    private const val IV = 12
    private const val ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    private val random = SecureRandom()

    class Slot(val salt: String, val data: String)
    class Header(val revision: Int, val iterations: Int, val password: Slot, val recovery: Slot)
    class Created(val header: Header, val key: SecretKey, val recovery: String)

    private fun bytes(length: Int) = ByteArray(length).also(random::nextBytes)
    private fun encode(value: ByteArray): String = Base64.getEncoder().encodeToString(value)
    private fun decode(value: String): ByteArray = Base64.getDecoder().decode(value)

    /** PBKDF2-HMAC-SHA256 over the NFC UTF-8 bytes, one 32-byte block. */
    fun derive(secret: String, salt: ByteArray, iterations: Int): ByteArray {
        val password = Normalizer.normalize(secret, Normalizer.Form.NFC).toByteArray(Charsets.UTF_8)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(password, "HmacSHA256"))
        mac.update(salt)
        mac.update(byteArrayOf(0, 0, 0, 1))
        val block = mac.doFinal()
        val result = block.copyOf()
        repeat(iterations - 1) {
            mac.update(block)
            mac.doFinal(block, 0)
            for (index in result.indices) result[index] = (result[index].toInt() xor block[index].toInt()).toByte()
        }
        password.fill(0)
        return result
    }

    fun seal(key: SecretKey, purpose: String, plain: ByteArray): ByteArray {
        val iv = bytes(IV)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(purpose.toByteArray(Charsets.UTF_8))
        return iv + cipher.doFinal(plain)
    }

    fun unseal(key: SecretKey, purpose: String, sealed: ByteArray): ByteArray {
        require(sealed.size > IV)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, IV))
        cipher.updateAAD(purpose.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(sealed, IV, sealed.size - IV)
    }

    private fun wrapping(secret: String, salt: ByteArray, iterations: Int): SecretKey =
        SecretKeySpec(derive(secret, salt, iterations), "AES")

    private fun wrap(raw: ByteArray, secret: String, slot: String, iterations: Int): Slot {
        val salt = bytes(16)
        return Slot(encode(salt), encode(seal(wrapping(secret, salt, iterations), "arca:v1:$slot", raw)))
    }

    fun recoveryCode(): String = bytes(32)
        .map { ALPHABET[(it.toInt() and 0xff) % 32] }.joinToString("").chunked(4).joinToString("-")

    fun normalizeRecovery(text: String): String? {
        val clean = text.uppercase().filter { it in '0'..'9' || it in 'A'..'Z' }
            .replace('O', '0').replace('I', '1').replace('L', '1')
        return if (clean.length == 32) clean.chunked(4).joinToString("-") else null
    }

    fun passwordProblem(password: String, repeat: String): String? = when {
        password.codePointCount(0, password.length) < MIN_PASSWORD ->
            "Use pelo menos $MIN_PASSWORD caracteres. Uma frase com várias palavras funciona bem."
        password.toSet().size < 5 -> "Essa senha repete poucos caracteres. Escolha outra."
        password != repeat -> "As duas senhas não são iguais."
        else -> null
    }

    fun create(password: String, iterations: Int = ITERATIONS): Created {
        val raw = bytes(32)
        val recovery = recoveryCode()
        val header = Header(1, iterations, wrap(raw, password, "password", iterations),
            wrap(raw, recovery, "recovery", iterations))
        val key = SecretKeySpec(raw, "AES")
        raw.fill(0)
        return Created(header, key, recovery)
    }

    private fun unwrap(header: Header, secret: String): ByteArray {
        require(header.iterations in 1..5_000_000) { "Este cofre foi criado por uma versão que não sei abrir." }
        val code = normalizeRecovery(secret)
        val attempts = listOfNotNull(
            Triple("password", header.password, secret),
            code?.let { Triple("recovery", header.recovery, it) },
        )
        for ((name, slot, value) in attempts) {
            try {
                return unseal(wrapping(value, decode(slot.salt), header.iterations), "arca:v1:$name", decode(slot.data))
            } catch (_: java.security.GeneralSecurityException) {
                // The next slot may match.
            }
        }
        throw IllegalArgumentException("Senha ou código de recuperação incorretos.")
    }

    fun unlock(header: Header, secret: String): SecretKey {
        val raw = unwrap(header, secret)
        val key = SecretKeySpec(raw, "AES")
        raw.fill(0)
        return key
    }

    /** The vault key stays the same, so stored items and the recovery code remain valid. */
    fun changePassword(header: Header, secret: String, password: String): Header {
        val raw = unwrap(header, secret)
        check(header.iterations == ITERATIONS) { "Este cofre usa outra configuração e não pode trocar a senha aqui." }
        val next = Header(header.revision + 1, header.iterations,
            wrap(raw, password, "password", header.iterations), header.recovery)
        raw.fill(0)
        return next
    }

    /** For a code that was never written down or may have been seen. The previous one stops working. */
    fun renewRecovery(header: Header, secret: String): Pair<Header, String> {
        val raw = unwrap(header, secret)
        check(header.iterations == ITERATIONS) { "Este cofre usa outra configuração e não pode gerar outro código aqui." }
        val recovery = recoveryCode()
        val next = Header(header.revision + 1, header.iterations, header.password,
            wrap(raw, recovery, "recovery", header.iterations))
        raw.fill(0)
        return next to recovery
    }

    /** Item metadata travels as base64, the body as raw bytes. [id] is the item's own UUID. */
    fun sealMeta(key: SecretKey, id: String, json: String): String =
        encode(seal(key, "arca:meta:$id", json.toByteArray(Charsets.UTF_8)))

    fun openMeta(key: SecretKey, id: String, meta: String): String =
        String(unseal(key, "arca:meta:$id", decode(meta)), Charsets.UTF_8)

    fun sealBody(key: SecretKey, id: String, body: ByteArray): ByteArray = seal(key, "arca:body:$id", body)

    fun openBody(key: SecretKey, id: String, body: ByteArray): ByteArray = unseal(key, "arca:body:$id", body)
}
