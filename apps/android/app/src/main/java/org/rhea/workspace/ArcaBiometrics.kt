package org.rhea.workspace

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.RequiresApi
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Opening the Arca with a fingerprint or face. The vault key is kept on this phone only, sealed by an
 * Android Keystore key that works for one operation after a strong biometric check, and that Android
 * destroys when a new biometric is enrolled. The password is never stored.
 *
 * [binding] names the account and password the key was saved for, so changing either asks for the
 * password again. Needs Android 11.
 */
internal object ArcaBiometrics {
    private const val ALIAS = "olympus-arca-biometric"
    private const val PREFS = "arca-biometric"

    fun binding(account: String, passwordSalt: String) = "$account|$passwordSalt"

    fun available(context: Context): Boolean = unavailable(context) == null

    /** Why this phone cannot open the Arca with biometrics, or null when it can. */
    fun unavailable(context: Context): String? {
        if (Build.VERSION.SDK_INT < 30) return "A biometria da Arca precisa do Android 11 ou mais novo."
        val manager = context.getSystemService(BiometricManager::class.java)
            ?: return "Este aparelho não informa a biometria."
        return when (manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)) {
            BiometricManager.BIOMETRIC_SUCCESS -> null
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ->
                "Cadastre uma digital (ou rosto de segurança forte) nos ajustes do Android."
            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE ->
                "Este aparelho não tem um sensor biométrico de segurança forte."
            else -> "A biometria está indisponível agora. Tente de novo depois de desbloquear o aparelho."
        }
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saved(context: Context, binding: String): Boolean =
        available(context) && prefs(context).getString("binding", null) == binding &&
            prefs(context).contains("sealed")

    fun declined(context: Context, binding: String): Boolean = prefs(context).getString("declined", null) == binding

    fun decline(context: Context, binding: String) {
        prefs(context).edit().putString("declined", binding).apply()
    }

    fun forget(context: Context) {
        prefs(context).edit().remove("binding").remove("iv").remove("sealed").apply()
        runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS) }
    }

    /** Asks for the biometric and keeps [raw] sealed. [done] gets the reason when it was not kept. */
    @RequiresApi(30)
    fun enroll(activity: Activity, raw: ByteArray, binding: String, signal: CancellationSignal,
        done: (String?) -> Unit) {
        val cipher = try {
            forget(activity)
            Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, createKey()) }
        } catch (_: GeneralSecurityException) {
            raw.fill(0)
            done("Este aparelho não conseguiu criar a chave biométrica.")
            return
        } catch (_: RuntimeException) {
            raw.fill(0)
            done("Este aparelho não conseguiu criar a chave biométrica.")
            return
        }
        prompt(activity, "Lembrar a Arca com biometria", "Confirme para abrir sem senha da próxima vez",
            cipher, signal, onFailure = { raw.fill(0); done(it) }) { ready ->
            val failure = try {
                ready.updateAAD(binding.toByteArray(Charsets.UTF_8))
                val sealed = ready.doFinal(raw)
                prefs(activity).edit().putString("binding", binding).remove("declined")
                    .putString("iv", Base64.encodeToString(ready.iv, Base64.NO_WRAP))
                    .putString("sealed", Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
                null
            } catch (_: GeneralSecurityException) {
                "Não foi possível guardar a chave. Use a senha."
            } finally {
                raw.fill(0)
            }
            done(failure)
        }
    }

    /** Hands the vault key to [opened], which owns and must clear it. */
    @RequiresApi(30)
    fun unlock(activity: Activity, binding: String, signal: CancellationSignal, failed: (String) -> Unit,
        opened: (ByteArray) -> Unit) {
        val preferences = prefs(activity)
        val cipher: Cipher
        val sealed: ByteArray
        try {
            sealed = Base64.decode(preferences.getString("sealed", "").orEmpty(), Base64.NO_WRAP)
            val iv = Base64.decode(preferences.getString("iv", "").orEmpty(), Base64.NO_WRAP)
            val key = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(ALIAS, null) as? SecretKey
                ?: throw KeyPermanentlyInvalidatedException()
            cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        } catch (_: KeyPermanentlyInvalidatedException) {
            forget(activity)
            failed("A biometria do aparelho mudou. Digite a senha e ative de novo.")
            return
        } catch (_: Exception) {
            forget(activity)
            failed("A chave biométrica não está mais disponível. Digite a senha.")
            return
        }
        prompt(activity, "Abrir a Arca", "Use a sua biometria", cipher, signal,
            onFailure = { it?.let(failed) }) { ready ->
            val raw = try {
                ready.updateAAD(binding.toByteArray(Charsets.UTF_8))
                ready.doFinal(sealed)
            } catch (_: GeneralSecurityException) {
                forget(activity)
                failed("A chave guardada não confere. Digite a senha.")
                return@prompt
            }
            opened(raw)
        }
    }

    @RequiresApi(30)
    private fun createKey(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
            .setInvalidatedByBiometricEnrollment(true)
            .build())
        generateKey()
    }

    /** [onFailure] gets null when the person simply chose the password instead. */
    @RequiresApi(30)
    private fun prompt(activity: Activity, title: String, subtitle: String, cipher: Cipher,
        signal: CancellationSignal, onFailure: (String?) -> Unit, onSuccess: (Cipher) -> Unit) {
        BiometricPrompt.Builder(activity).setTitle(title).setSubtitle(subtitle)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButton("Usar a senha", activity.mainExecutor) { _, _ -> onFailure(null) }
            .build()
            .authenticate(BiometricPrompt.CryptoObject(cipher), signal, activity.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val ready = result.cryptoObject?.cipher
                        if (ready == null) onFailure("A biometria não respondeu. Use a senha.") else onSuccess(ready)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        val dismissed = errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED ||
                            errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                        onFailure(if (dismissed) null else errString.toString())
                    }
                })
    }
}
