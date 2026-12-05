package me.uwen.orahako.nativebridge.capabilities

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import me.uwen.orahako.nativebridge.NativeCapability
import me.uwen.orahako.nativebridge.NativeCapabilityBinding
import me.uwen.orahako.nativebridge.NativeCapabilityHost
import me.uwen.orahako.nativebridge.NativeInvokeResult
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Per-item AES-GCM secure storage backed by AndroidKeyStore. */
class SecureStorageCapability internal constructor(
    override val config: Map<String, Any?>,
    private val preferences: SecureStoragePreferences,
    private val legacyPreferences: SecureStoragePreferences,
    private val cipher: SecureStorageCipher,
) : NativeCapability {

    constructor(host: NativeCapabilityHost, config: Map<String, Any?>) : this(
        config,
        AndroidSecureStoragePreferences(host.context, securePreferencesName(config)),
        AndroidSecureStoragePreferences(host.context, LEGACY_PREFERENCES_NAME),
        AndroidSecureStorageCipher(),
    )

    override val id: String = ID
    override val version: Int = VERSION
    override val methods: Set<String> = setOf(METHOD_GET_ITEM, METHOD_SET_ITEM, METHOD_REMOVE_ITEM)

    override fun bind(): NativeCapabilityBinding = Binding()

    private inner class Binding : NativeCapabilityBinding {
        override fun invoke(
            method: String,
            payload: Map<String, Any?>,
            result: NativeInvokeResult,
        ) {
            when (method) {
                METHOD_GET_ITEM -> result.resolve(getItem(payload))
                METHOD_SET_ITEM -> {
                    setItem(payload)
                    result.resolve(emptyMap<String, Any?>())
                }
                METHOD_REMOVE_ITEM -> {
                    removeItem(payload)
                    result.resolve(emptyMap<String, Any?>())
                }
            }
        }

        override fun release() = Unit
    }

    private fun getItem(payload: Map<String, Any?>): Map<String, Any?> {
        val key = requireKey(payload)
        preferences.get(key)?.let { encrypted ->
            return mapOf("value" to cipher.decrypt(newAlias(key), encrypted))
        }
        return mapOf("value" to migrateLegacyItem(key))
    }

    private fun setItem(payload: Map<String, Any?>) {
        val key = requireKey(payload)
        val value = payload["value"] as? String
            ?: throw IllegalArgumentException("Secure storage value must be a string")
        writeNewItem(key, value)
        clearLegacyItem(key)
    }

    private fun removeItem(payload: Map<String, Any?>) {
        val key = requireKey(payload)
        preferences.remove(key)
        cipher.delete(newAlias(key))
        clearLegacyItem(key)
    }

    private fun writeNewItem(key: String, value: String) {
        preferences.put(key, cipher.encrypt(newAlias(key), value))
    }

    // TODO(legacy-secure-storage-migration): Remove the old
    // @aparajita/capacitor-secure-storage store, aliases and migration before the stable release.
    private fun migrateLegacyItem(key: String): String? {
        val legacyAlias = legacyAlias(key)
        val value = try {
            val encrypted = legacyPreferences.get(legacyAlias)
            if (encrypted == null) {
                deleteEmptyLegacyStore()
                return null
            }
            cipher.decrypt(legacyAlias, encrypted)
        } catch (_: Exception) {
            null
        } ?: return null

        // Persist the new copy before deleting the old one so a failed write cannot lose data.
        writeNewItem(key, value)
        clearLegacyItem(key)
        return value
    }

    private fun clearLegacyItem(key: String) {
        val legacyAlias = legacyAlias(key)
        try {
            legacyPreferences.remove(legacyAlias)
            legacyPreferences.deleteIfEmpty()
        } catch (_: Exception) {
            // A later removeItem retries cleanup; the new value remains authoritative.
        }
        try {
            cipher.delete(legacyAlias)
        } catch (_: Exception) {
            // Orphaned aliases contain no plaintext and can be retried by removeItem.
        }
    }

    private fun deleteEmptyLegacyStore() {
        try {
            legacyPreferences.deleteIfEmpty()
        } catch (_: Exception) {
            // Best-effort cleanup of empty legacy XML file.
        }
    }

    private fun requireKey(payload: Map<String, Any?>): String =
        (payload["key"] as? String)?.takeIf(String::isNotEmpty)
            ?: throw IllegalArgumentException("Secure storage key must be a non-empty string")

    private fun newAlias(key: String): String = KEY_ALIAS_PREFIX + key

    private fun legacyAlias(key: String): String = LEGACY_KEY_ALIAS_PREFIX + key

    companion object {
        const val ID = "native.secure-storage"
        const val VERSION = 1
        const val METHOD_GET_ITEM = "getItem"
        const val METHOD_SET_ITEM = "setItem"
        const val METHOD_REMOVE_ITEM = "removeItem"
        const val DEFAULT_PREFERENCES_NAME = "orahako_secure_storage"

        private const val KEY_ALIAS_PREFIX = "orahako_secure_"
        private const val LEGACY_PREFERENCES_NAME = "WSSecureStorageSharedPreferences"
        private const val LEGACY_KEY_ALIAS_PREFIX = "capacitor-storage_"
    }
}

internal interface SecureStoragePreferences {
    fun get(key: String): String?
    fun put(key: String, value: String)
    fun remove(key: String)
    fun deleteIfEmpty() {}
}

internal interface SecureStorageCipher {
    fun encrypt(alias: String, value: String): String
    fun decrypt(alias: String, encrypted: String): String?
    fun delete(alias: String)
}

private fun securePreferencesName(config: Map<String, Any?>): String =
    (config["preferencesName"] as? String)?.takeIf(String::isNotBlank)
        ?: SecureStorageCapability.DEFAULT_PREFERENCES_NAME

private class AndroidSecureStoragePreferences(
    private val context: Context,
    private val name: String,
) : SecureStoragePreferences {
    private val delegate: SharedPreferences = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun get(key: String): String? = delegate.getString(key, null)

    override fun put(key: String, value: String) {
        check(delegate.edit().putString(key, value).commit()) {
            "Unable to persist secure storage item"
        }
    }

    override fun remove(key: String) {
        check(delegate.edit().remove(key).commit()) {
            "Unable to remove secure storage item"
        }
    }

    override fun deleteIfEmpty() {
        if (delegate.all.isEmpty()) {
            context.deleteSharedPreferences(name)
        }
    }
}

private class AndroidSecureStorageCipher : SecureStorageCipher {
    private val keyStore: KeyStore by lazy {
        KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
    }

    override fun encrypt(alias: String, value: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey(alias, create = true))
        val encrypted = cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
        return encode(encrypted) + DATA_IV_SEPARATOR + encode(cipher.iv)
    }

    override fun decrypt(alias: String, encrypted: String): String? {
        val separator = encrypted.indexOf(DATA_IV_SEPARATOR)
        require(separator >= 0 && separator == encrypted.lastIndexOf(DATA_IV_SEPARATOR)) {
            "Invalid secure storage payload"
        }
        val key = secretKey(alias, create = false) ?: return null
        val cipher = Cipher.getInstance(TRANSFORMATION)
        val iv = decode(encrypted.substring(separator + 1))
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintext = cipher.doFinal(decode(encrypted.substring(0, separator)))
        return String(plaintext, StandardCharsets.UTF_8)
    }

    override fun delete(alias: String) {
        if (keyStore.containsAlias(alias)) {
            keyStore.deleteEntry(alias)
        }
    }

    private fun secretKey(alias: String, create: Boolean): SecretKey? {
        val existing = try {
            keyStore.getKey(alias, null) as? SecretKey
        } catch (_: UnrecoverableKeyException) {
            null
        }
        if (existing != null) return existing
        if (!create) return null

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return generator.generateKey()
    }

    private fun encode(value: ByteArray): String = Base64.encodeToString(value, BASE64_FLAGS)

    private fun decode(value: String): ByteArray = Base64.decode(value, BASE64_FLAGS)

    companion object {
        private const val ANDROID_KEY_STORE = "AndroidKeyStore"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val DATA_IV_SEPARATOR = '\u0010'
        private const val GCM_TAG_BITS = 128
        private const val BASE64_FLAGS = Base64.NO_PADDING or Base64.NO_WRAP
    }
}
