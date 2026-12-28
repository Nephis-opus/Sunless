package app.sunless.mobile.collab

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CollabCryptoTest {
    @Test
    fun matchesDesktopNodeCryptoVectors() {
        val creds = CollabCrypto.deriveRoomCredentials("YEHC-C8S9-GF4Z-WFMZ")
        assertEquals("880d98dcd5326980b78288ed01c09a7ed3b4494cbda8e271", creds.roomId)
        val hexKey = creds.key.joinToString("") { "%02x".format(it) }
        assertEquals("6f32d53ff8e85f1fc543db796dc695ac9572aaa53b40fe3f10de1884bb4c485e", hexKey)

        // Real SealedBox produced by Node desktop/electron/collab/crypto.ts
        val nodeBox = CollabCrypto.decodeBox(
            """{"v":1,"iv":"0iv177b6DIS8UtTp","tag":"2XQh1NOAEOKbM9k8cxG3LQ==","ct":"/r9P3wnXkiuevFnuYzpAmafqLS7uzbpTKhM="}""",
        )
        val opened = CollabCrypto.openJsonString(creds.key, nodeBox, "test-aad")
        assertEquals("""{"hello":"sunless","n":42}""", opened)

        // Round-trip seal/open
        val sealed = CollabCrypto.sealJsonString(creds.key, """{"ok":true}""", creds.roomId)
        val back = CollabCrypto.openJsonString(creds.key, sealed, creds.roomId)
        assertEquals("""{"ok":true}""", back)

        // Invite link extraction
        assertTrue(
            CollabCrypto.parseInviteCode("https://sunless-relay.insomniaczero.workers.dev/join/YEHC-C8S9-GF4Z-WFMZ") ==
                "YEHCC8S9GF4ZWFMZ",
        )
    }
}
