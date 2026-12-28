package app.sunless.mobile.collab

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

@Serializable
data class SealedBox(
    val v: Int = 1,
    val iv: String,
    val tag: String,
    val ct: String,
)

data class DerivedRoomCredentials(
    val roomId: String,
    val key: ByteArray,
)

/**
 * Byte-for-byte port of desktop/electron/collab/crypto.ts.
 * Derives a public roomId (sent to the relay) and an AES-256-GCM key (never leaves devices).
 */
object CollabCrypto {
    private val HKDF_SALT = "sunless-collab-v1-salt".toByteArray(Charsets.UTF_8)
    private val rng = SecureRandom()
    val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private fun normalizeCodeMaterial(code: String): ByteArray {
        val clean = code.replace(Regex("[^A-Za-z0-9]"), "").uppercase()
        require(clean.length >= 8) { "Invite code is too short." }
        return clean.toByteArray(Charsets.UTF_8)
    }

    private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    /** RFC 5869 HKDF-SHA256 matching Node's crypto.hkdfSync('sha256', ikm, salt, info, length). */
    private fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        val prk = hmacSha256(if (salt.isEmpty()) ByteArray(32) else salt, ikm)
        val out = ByteArray(length)
        var t = ByteArray(0)
        var pos = 0
        var counter = 1
        while (pos < length) {
            val input = ByteArray(t.size + info.size + 1)
            System.arraycopy(t, 0, input, 0, t.size)
            System.arraycopy(info, 0, input, t.size, info.size)
            input[input.size - 1] = counter.toByte()
            t = hmacSha256(prk, input)
            val take = minOf(t.size, length - pos)
            System.arraycopy(t, 0, out, pos, take)
            pos += take
            counter++
        }
        return out
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) sb.append(String.format("%02x", b))
        return sb.toString()
    }

    fun deriveRoomCredentials(code: String): DerivedRoomCredentials {
        val ikm = normalizeCodeMaterial(code)
        val roomSeed = hkdfSha256(ikm, HKDF_SALT, "room-id".toByteArray(Charsets.UTF_8), 32)
        val key = hkdfSha256(ikm, HKDF_SALT, "aes-256-gcm-key".toByteArray(Charsets.UTF_8), 32)
        val roomId = sha256Hex(roomSeed).take(48)
        return DerivedRoomCredentials(roomId = roomId, key = key)
    }

    fun sealJsonString(key: ByteArray, plaintextJson: String, aad: String = ""): SealedBox {
        require(key.size == 32) { "Invalid key length." }
        val iv = ByteArray(12).also { rng.nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        if (aad.isNotEmpty()) cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val combined = cipher.doFinal(plaintextJson.toByteArray(Charsets.UTF_8))
        val ctLen = combined.size - 16
        val ct = combined.copyOfRange(0, ctLen)
        val tag = combined.copyOfRange(ctLen, combined.size)
        val enc = Base64.getEncoder()
        return SealedBox(
            v = 1,
            iv = enc.encodeToString(iv),
            tag = enc.encodeToString(tag),
            ct = enc.encodeToString(ct),
        )
    }

    fun sealObject(key: ByteArray, value: JsonObject, aad: String = ""): SealedBox =
        sealJsonString(key, value.toString(), aad)

    fun openJsonString(key: ByteArray, box: SealedBox, aad: String = ""): String {
        require(key.size == 32) { "Invalid key length." }
        require(box.v == 1) { "Malformed encrypted packet." }
        val dec = Base64.getDecoder()
        val iv = dec.decode(box.iv)
        val tag = dec.decode(box.tag)
        val ct = dec.decode(box.ct)
        require(iv.size == 12 && tag.size == 16) { "Malformed encrypted packet." }
        val combined = ByteArray(ct.size + tag.size)
        System.arraycopy(ct, 0, combined, 0, ct.size)
        System.arraycopy(tag, 0, combined, ct.size, tag.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        if (aad.isNotEmpty()) cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val plain = cipher.doFinal(combined)
        return String(plain, Charsets.UTF_8)
    }

    fun encodeBox(box: SealedBox): String = json.encodeToString(box)

    fun decodeBox(raw: String): SealedBox = json.decodeFromString(raw)

    fun parseInviteCode(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val fromUrl = Regex("""/join/([A-Za-z0-9-]+)""").find(trimmed)?.groupValues?.getOrNull(1)
        val candidate = (fromUrl ?: trimmed).replace(Regex("[^A-Za-z0-9]"), "").uppercase()
        return if (candidate.length >= 8) candidate else null
    }
}
