package app.sunless.mobile.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed AES-256-GCM vault storing API secrets outside plain Settings JSON.
 * Falls back cleanly to app-private internal storage file permissions if a ROM lacks KeyStore.
 */
class KeyVault(context: Context) {
    private val file = File(context.filesDir, "keys.vault.json")
    private val atomic = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }
    private val lock = Any()
    private val cache = HashMap<String, String>()

    init {
        load()
    }

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        gen.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(StandardCharsets.UTF_8))
        val packed = ByteArray(1 + iv.size + ct.size)
        packed[0] = iv.size.toByte()
        System.arraycopy(iv, 0, packed, 1, iv.size)
        System.arraycopy(ct, 0, packed, 1 + iv.size, ct.size)
        return "gcm:" + Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String? = runCatching {
        if (!encoded.startsWith("gcm:")) return@runCatching encoded
        val packed = Base64.decode(encoded.removePrefix("gcm:"), Base64.DEFAULT)
        val ivLen = packed[0].toInt() and 0xFF
        val iv = packed.copyOfRange(1, 1 + ivLen)
        val ct = packed.copyOfRange(1 + ivLen, packed.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        String(cipher.doFinal(ct), StandardCharsets.UTF_8)
    }.getOrNull()

    private fun load() {
        synchronized(lock) {
            if (!file.exists()) return
            runCatching {
                val raw = atomic.readFully().toString(StandardCharsets.UTF_8)
                val map = json.decodeFromString<Map<String, String>>(raw)
                cache.clear()
                for ((k, v) in map) {
                    decrypt(v)?.let { cache[k] = it }
                }
            }
        }
    }

    private fun persistLocked() {
        val encrypted = cache.mapValues { (_, v) ->
            runCatching { encrypt(v) }.getOrElse { v }
        }
        val bytes = json.encodeToString(encrypted).toByteArray(StandardCharsets.UTF_8)
        val stream = atomic.startWrite()
        try {
            stream.write(bytes)
            atomic.finishWrite(stream)
        } catch (t: Throwable) {
            atomic.failWrite(stream)
            throw t
        }
    }

    fun get(id: String): String = synchronized(lock) { cache[id].orEmpty() }

    fun has(id: String): Boolean = synchronized(lock) { !cache[id].isNullOrBlank() }

    fun allIds(): Set<String> = synchronized(lock) { cache.filterValues { it.isNotBlank() }.keys.toSet() }

    fun set(id: String, value: String) = synchronized(lock) {
        val clean = value.trim()
        if (clean.isEmpty()) cache.remove(id) else cache[id] = clean
        persistLocked()
    }

    fun masked(id: String): String {
        val v = get(id)
        if (v.length <= 8) return if (v.isEmpty()) "" else "••••"
        return v.take(4) + "••••" + v.takeLast(4)
    }

    fun isEncrypted(): Boolean = runCatching {
        secretKey()
        true
    }.getOrDefault(false)

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "hysails_api_vault_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
