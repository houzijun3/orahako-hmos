package me.uwen.orahako.nativebridge.capabilities

import me.uwen.orahako.nativebridge.NativeCapability
import me.uwen.orahako.nativebridge.NativeCapabilityRegistry
import me.uwen.orahako.nativebridge.NativeInvokeResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SecureStorageCapabilityTest {

    private class FakePreferences : SecureStoragePreferences {
        val values = mutableMapOf<String, String>()
        var failRemoval = false
        var deletedWhenEmptyCount = 0

        override fun get(key: String): String? = values[key]

        override fun put(key: String, value: String) {
            values[key] = value
        }

        override fun remove(key: String) {
            if (failRemoval) throw IllegalStateException("preferences unavailable")
            values.remove(key)
        }

        override fun deleteIfEmpty() {
            if (values.isEmpty()) {
                deletedWhenEmptyCount += 1
            }
        }
    }

    private class FakeCipher : SecureStorageCipher {
        val plaintextByCiphertext = mutableMapOf<Pair<String, String>, String>()
        val deletedAliases = mutableListOf<String>()
        val failingDecryptions = mutableSetOf<String>()
        val failingDeletions = mutableSetOf<String>()

        override fun encrypt(alias: String, value: String): String {
            val encrypted = "encrypted:$alias:$value"
            plaintextByCiphertext[alias to encrypted] = value
            return encrypted
        }

        override fun decrypt(alias: String, encrypted: String): String? {
            if (alias in failingDecryptions) throw IllegalArgumentException("corrupt ciphertext")
            return plaintextByCiphertext[alias to encrypted]
        }

        override fun delete(alias: String) {
            deletedAliases += alias
            if (alias in failingDeletions) throw IllegalStateException("keystore unavailable")
            plaintextByCiphertext.keys.removeAll { it.first == alias }
        }
    }

    private class RecordingResult : NativeInvokeResult {
        var value: Any? = null
        var failure: String? = null

        override fun resolve(value: Any?) {
            this.value = value
        }

        override fun reject(message: String, cause: Throwable?) {
            failure = message
        }
    }

    private class Fixture {
        val preferences = FakePreferences()
        val legacyPreferences = FakePreferences()
        val cipher = FakeCipher()
        val capability: NativeCapability = SecureStorageCapability(
            emptyMap(),
            preferences,
            legacyPreferences,
            cipher,
        )
    }

    private fun invoke(
        capability: NativeCapability,
        method: String,
        payload: Map<String, Any?>,
    ): RecordingResult {
        val result = RecordingResult()
        NativeCapabilityRegistry(listOf(capability)).invoke(
            SecureStorageCapability.ID,
            method,
            payload,
            result,
        )
        return result
    }

    private fun seedLegacyItem(fixture: Fixture, key: String, value: String) {
        val alias = "capacitor-storage_$key"
        val encrypted = "legacy-encrypted:$key"
        fixture.legacyPreferences.values[alias] = encrypted
        fixture.cipher.plaintextByCiphertext[alias to encrypted] = value
    }

    @Test
    fun descriptorExposesOnlyTheVersionedKeyValueMethods() {
        val descriptor = NativeCapabilityRegistry(listOf(Fixture().capability)).describe().single()

        assertEquals("native.secure-storage", descriptor.id)
        assertEquals(1, descriptor.version)
        assertEquals(listOf("getItem", "removeItem", "setItem"), descriptor.methods)
    }

    @Test
    fun setGetAndRemoveRoundTripThroughTheNewStore() {
        val fixture = Fixture()

        val set = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_SET_ITEM,
            mapOf("key" to "token", "value" to "secret"),
        )
        assertEquals(emptyMap<String, Any?>(), set.value)
        assertNull(set.failure)
        assertTrue(fixture.preferences.values.containsKey("token"))

        val get = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "token"),
        )
        assertEquals(mapOf("value" to "secret"), get.value)

        val remove = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_REMOVE_ITEM,
            mapOf("key" to "token"),
        )
        assertEquals(emptyMap<String, Any?>(), remove.value)
        assertTrue(fixture.preferences.values.isEmpty())
        assertTrue("orahako_secure_token" in fixture.cipher.deletedAliases)
        assertEquals(
            mapOf("value" to null),
            invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_GET_ITEM,
                mapOf("key" to "token"),
            ).value,
        )
    }

    @Test
    fun emptyStringValuesAreValidAndMissingKeysOrValuesReject() {
        val fixture = Fixture()
        val emptyValue = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_SET_ITEM,
            mapOf("key" to "empty", "value" to ""),
        )
        assertNull(emptyValue.failure)
        assertEquals(
            mapOf("value" to ""),
            invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_GET_ITEM,
                mapOf("key" to "empty"),
            ).value,
        )

        for (method in listOf(
            SecureStorageCapability.METHOD_GET_ITEM,
            SecureStorageCapability.METHOD_SET_ITEM,
            SecureStorageCapability.METHOD_REMOVE_ITEM,
        )) {
            val missingKey = invoke(fixture.capability, method, emptyMap())
            assertTrue(missingKey.failure?.contains("key must be a non-empty string") == true)
        }
        val emptyKey = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to ""),
        )
        assertTrue(emptyKey.failure?.contains("key must be a non-empty string") == true)

        for (payload in listOf(mapOf("key" to "token"), mapOf("key" to "token", "value" to null))) {
            val missingValue = invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_SET_ITEM,
                payload,
            )
            assertTrue(missingValue.failure?.contains("value must be a string") == true)
        }
    }

    @Test
    fun getMigratesAValidLegacyItemThenDeletesItsPreferencesAndAlias() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "session", "legacy-secret")

        val result = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "session"),
        )

        assertEquals(mapOf("value" to "legacy-secret"), result.value)
        assertNull(result.failure)
        assertTrue(fixture.preferences.values.containsKey("session"))
        assertTrue(fixture.cipher.plaintextByCiphertext.keys.any {
            it.first == "orahako_secure_session"
        })
        assertTrue(fixture.legacyPreferences.values.isEmpty())
        assertTrue("capacitor-storage_session" in fixture.cipher.deletedAliases)
        assertTrue(fixture.cipher.plaintextByCiphertext.keys.none {
            it.first == "capacitor-storage_session"
        })
    }

    @Test
    fun setCleansLegacyResidueSoAnOldValueCannotBeResurrected() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "session", "old")

        val result = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_SET_ITEM,
            mapOf("key" to "session", "value" to "new"),
        )

        assertNull(result.failure)
        assertTrue(fixture.legacyPreferences.values.isEmpty())
        assertTrue("capacitor-storage_session" in fixture.cipher.deletedAliases)
        assertEquals(
            mapOf("value" to "new"),
            invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_GET_ITEM,
                mapOf("key" to "session"),
            ).value,
        )
    }

    @Test
    fun removeCleansBothStoresAndAliases() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "session", "old")
        invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_SET_ITEM,
            mapOf("key" to "session", "value" to "new"),
        )
        seedLegacyItem(fixture, "session", "resurrected")

        val result = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_REMOVE_ITEM,
            mapOf("key" to "session"),
        )

        assertNull(result.failure)
        assertTrue(fixture.preferences.values.isEmpty())
        assertTrue(fixture.legacyPreferences.values.isEmpty())
        assertTrue(fixture.cipher.plaintextByCiphertext.isEmpty())
        assertEquals(
            mapOf("value" to null),
            invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_GET_ITEM,
                mapOf("key" to "session"),
            ).value,
        )
    }

    @Test
    fun corruptLegacyDataSafelyResolvesNullWithoutCreatingANewItem() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "broken", "unreachable")
        fixture.cipher.failingDecryptions += "capacitor-storage_broken"

        val result = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "broken"),
        )

        assertEquals(mapOf("value" to null), result.value)
        assertNull(result.failure)
        assertTrue(fixture.preferences.values.isEmpty())
        assertEquals(
            mapOf("capacitor-storage_broken" to "legacy-encrypted:broken"),
            fixture.legacyPreferences.values,
        )
    }

    @Test
    fun missingLegacyAliasAlsoSafelyResolvesNull() {
        val fixture = Fixture()
        fixture.legacyPreferences.values["capacitor-storage_missing"] = "orphaned-ciphertext"

        val result = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "missing"),
        )

        assertEquals(mapOf("value" to null), result.value)
        assertNull(result.failure)
    }

    @Test
    fun bestEffortLegacyCleanupFailuresDoNotUndoNewOperations() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "session", "old")
        fixture.legacyPreferences.failRemoval = true
        fixture.cipher.failingDeletions += "capacitor-storage_session"

        val set = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_SET_ITEM,
            mapOf("key" to "session", "value" to "new"),
        )
        assertNull(set.failure)
        assertEquals(
            mapOf("value" to "new"),
            invoke(
                fixture.capability,
                SecureStorageCapability.METHOD_GET_ITEM,
                mapOf("key" to "session"),
            ).value,
        )

        val remove = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_REMOVE_ITEM,
            mapOf("key" to "session"),
        )
        assertNull(remove.failure)
        assertTrue(fixture.preferences.values.isEmpty())
    }

    @Test
    fun deletesLegacyStoreOnlyAfterLastLegacyEntryIsMigrated() {
        val fixture = Fixture()
        seedLegacyItem(fixture, "first", "one")
        seedLegacyItem(fixture, "second", "two")

        val first = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "first"),
        )
        assertEquals(mapOf("value" to "one"), first.value)
        assertEquals(0, fixture.legacyPreferences.deletedWhenEmptyCount)

        val second = invoke(
            fixture.capability,
            SecureStorageCapability.METHOD_GET_ITEM,
            mapOf("key" to "second"),
        )
        assertEquals(mapOf("value" to "two"), second.value)
        assertEquals(1, fixture.legacyPreferences.deletedWhenEmptyCount)
    }
}
