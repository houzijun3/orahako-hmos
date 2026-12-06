package me.uwen.orahako.nativebridge.capabilities.ota

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import me.uwen.orahako.nativebridge.NativeCapability
import me.uwen.orahako.nativebridge.NativeCapabilityBinding
import me.uwen.orahako.nativebridge.NativeCapabilityHost
import me.uwen.orahako.nativebridge.NativeCapabilityInitializer
import me.uwen.orahako.nativebridge.NativeInvokeResult
import me.uwen.orahako.nativebridge.capabilities.isSha256Hex
import me.uwen.orahako.nativebridge.requiredString
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Self-contained Android Web OTA capability (`native.ota@1`).
 *
 * Replaces external OTA plugins with a deterministic single-active-bundle model:
 * - Downloads and SHA-256 verifies full `dist.zip` bundles via OkHttp.
 * - Atomically extracts into `files/<directory>/bundles/<id>` and deletes staging
 *   artifacts immediately.
 * - Switches Capacitor's `CapWebViewSettings.serverBasePath` and reloads via
 *   [NativeCapabilityHost.setServerBasePath].
 * - Automatically rolls back to the previous confirmed bundle (or APK assets) if
 *   JavaScript does not call `notifyAppReady` within `appReadyTimeoutMs` or
 *   crashes before confirming.
 * - Wipes all OTA bundles automatically whenever the APK `versionCode` changes.
 */
class OtaCapability(
    private val host: NativeCapabilityHost,
    override val config: Map<String, Any?>,
) : NativeCapability, NativeCapabilityInitializer {

    override val id: String = ID
    override val version: Int = 1
    override val methods: Set<String> = setOf(
        "download",
        "setNext",
        "reload",
        "notifyAppReady",
        "reset",
        "current",
    )

    private val directoryName: String = config.requiredString("directory")
    private val appReadyTimeoutMs: Long =
        (config["appReadyTimeoutMs"] as? Number)?.toLong()?.takeIf { it > 0L }
            ?: DEFAULT_APP_READY_TIMEOUT_MS

    private val manager: OtaManager by lazy {
        val appContext = host.context.applicationContext
        OtaManager(
            rootDir = File(appContext.filesDir, directoryName),
            storage = SharedPreferencesOtaStorage(appContext),
            // SUNSET(after: v0.15.0, #33): Remove once active installs have upgraded past Capgo.
            legacyPathsToSweep = listOf(
                File(appContext.filesDir, LEGACY_CAPGO_VERSIONS_DIR),
                File(appContext.cacheDir, LEGACY_CAPGO_DOWNLOADS_DIR),
                File(appContext.noBackupFilesDir, LEGACY_CAPGO_PENDING_STATS_FILE),
                File(
                    appContext.applicationInfo.dataDir,
                    "shared_prefs/$LEGACY_CAPGO_DEVICE_ID_PREFS",
                ),
            ),
        )
    }

    init {
        // When mounted inside the Capacitor bridge (activity != null), arm the
        // ready watchdog immediately if startup promoted an unconfirmed OTA bundle.
        if (host.activity != null && manager.isAwaitingReady()) {
            armReadyWatchdog()
        }
    }

    override fun initialize() {
        val versionCode = resolveInstalledVersionCode(host.context.applicationContext)
        manager.reconcileOnStartup(versionCode)
    }

    override fun bind(): NativeCapabilityBinding = Binding()

    private inner class Binding : NativeCapabilityBinding {
        override fun invoke(
            method: String,
            payload: Map<String, Any?>,
            result: NativeInvokeResult,
        ) {
            when (method) {
                "download" -> download(payload, result)
                "setNext" -> setNext(payload, result)
                "reload" -> reload(result)
                "notifyAppReady" -> notifyAppReady(result)
                "reset" -> reset(result)
                "current" -> current(result)
            }
        }

        override fun release() {
            cancelReadyWatchdog()
        }
    }

    private fun download(payload: Map<String, Any?>, result: NativeInvokeResult) {
        val url = payload["url"] as? String
        if (url.isNullOrBlank()) {
            result.reject("Missing url")
            return
        }
        val version = payload["version"] as? String
        if (version.isNullOrBlank()) {
            result.reject("Missing version")
            return
        }
        val sha256 = (payload["sha256"] as? String)?.trim()?.lowercase()
        if (sha256.isNullOrBlank() || !isSha256Hex(sha256)) {
            result.reject("Invalid sha256")
            return
        }

        Thread({
            val zipFile = manager.createStagingZipFile()
            try {
                val request = Request.Builder().url(url).get().build()
                httpClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) {
                        throw IOException("HTTP ${response.code}")
                    }
                    val body = response.body ?: throw IOException("Empty response body")
                    val totalBytes = body.contentLength()
                    var downloaded = 0L
                    var lastPercent = -1

                    body.byteStream().use { input ->
                        FileOutputStream(zipFile).use { output ->
                            val buffer = ByteArray(64 * 1024)
                            var read: Int
                            while (input.read(buffer).also { read = it } != -1) {
                                output.write(buffer, 0, read)
                                downloaded += read
                                if (totalBytes > 0) {
                                    val percent = ((downloaded * 100L) / totalBytes).toInt()
                                        .coerceIn(0, 100)
                                    if (percent != lastPercent) {
                                        lastPercent = percent
                                        host.emit(
                                            id,
                                            "downloadProgress",
                                            mapOf("percent" to percent),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                val staged = manager.installZip(zipFile, version, sha256)
                result.resolve(staged.toResultMap())
            } catch (error: Exception) {
                runCatching { if (zipFile.exists()) zipFile.delete() }
                result.reject(error.message ?: "OTA download failed", error)
            }
        }, "OrahakoOtaDownload").start()
    }

    private fun setNext(payload: Map<String, Any?>, result: NativeInvokeResult) {
        val bundleId = payload["id"] as? String
        if (bundleId.isNullOrBlank()) {
            result.reject("Missing id")
            return
        }
        try {
            val snapshot = manager.setNext(bundleId)
            result.resolve(snapshot.toResultMap())
        } catch (error: Exception) {
            result.reject(error.message ?: "Failed to schedule OTA bundle", error)
        }
    }

    private fun reload(result: NativeInvokeResult) {
        try {
            val decision = manager.prepareReload()
            if (decision.startReadyWatchdog) {
                armReadyWatchdog()
            } else {
                cancelReadyWatchdog()
            }
            host.setServerBasePath(decision.serverBasePath)
            result.resolve(mapOf("reloaded" to true))
        } catch (error: Exception) {
            result.reject(error.message ?: "Failed to reload OTA bundle", error)
        }
    }

    private fun notifyAppReady(result: NativeInvokeResult) {
        try {
            cancelReadyWatchdog()
            val snapshot = manager.confirmAppReady()
            result.resolve(snapshot.toResultMap())
        } catch (error: Exception) {
            result.reject(error.message ?: "Failed to confirm OTA bundle", error)
        }
    }

    private fun reset(result: NativeInvokeResult) {
        try {
            cancelReadyWatchdog()
            val snapshot = manager.resetToBuiltin()
            host.setServerBasePath(null)
            result.resolve(snapshot.toResultMap())
        } catch (error: Exception) {
            result.reject(error.message ?: "Failed to reset OTA bundle", error)
        }
    }

    private fun current(result: NativeInvokeResult) {
        try {
            result.resolve(manager.current().toResultMap())
        } catch (error: Exception) {
            result.reject(error.message ?: "Failed to query OTA bundle", error)
        }
    }

    private fun armReadyWatchdog() {
        cancelReadyWatchdog()
        val task = Runnable {
            activeWatchdog.set(null)
            val decision = manager.rollbackIfAwaitingReady()
            if (decision.rolledBack) {
                host.setServerBasePath(decision.serverBasePath)
            }
        }
        activeWatchdog.set(task)
        mainHandler.postDelayed(task, appReadyTimeoutMs)
    }

    private fun cancelReadyWatchdog() {
        val pending = activeWatchdog.getAndSet(null) ?: return
        mainHandler.removeCallbacks(pending)
    }

    private fun OtaBundleSnapshot.toResultMap(): Map<String, Any?> = mapOf(
        "id" to id,
        "version" to version,
        "builtin" to builtin,
    )

    companion object {
        const val ID = "native.ota"
        const val DEFAULT_APP_READY_TIMEOUT_MS = 15_000L

        // SUNSET(after: v0.15.0, #33): Legacy @capgo/capacitor-updater paths to sweep on startup.
        private const val LEGACY_CAPGO_VERSIONS_DIR = "versions"
        private const val LEGACY_CAPGO_DOWNLOADS_DIR = "capgo_downloads"
        private const val LEGACY_CAPGO_PENDING_STATS_FILE = "capgo_pending_stats.json"
        private const val LEGACY_CAPGO_DEVICE_ID_PREFS = "capgo_device_id.xml"

        private val mainHandler: Handler by lazy { Handler(Looper.getMainLooper()) }
        private val activeWatchdog = AtomicReference<Runnable?>(null)

        private val httpClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(60, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .build()
        }

        private fun resolveInstalledVersionCode(context: Context): Long = try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(0),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
        } catch (_: Exception) {
            -1L
        }
    }
}

private class SharedPreferencesOtaStorage(context: Context) : OtaStateStorage {
    private val otaPrefs = context.getSharedPreferences(OTA_PREFS_NAME, Context.MODE_PRIVATE)
    private val webViewPrefs =
        context.getSharedPreferences(CAP_WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE)

    override fun readState(): OtaPersistedState = OtaPersistedState(
        nativeVersionCode = otaPrefs.getLong(KEY_NATIVE_VERSION_CODE, -1L),
        activeBundleId = otaPrefs.getString(KEY_ACTIVE_ID, null),
        activeVersion = otaPrefs.getString(KEY_ACTIVE_VERSION, null),
        previousBundleId = otaPrefs.getString(KEY_PREVIOUS_ID, null),
        previousVersion = otaPrefs.getString(KEY_PREVIOUS_VERSION, null),
        pendingBundleId = otaPrefs.getString(KEY_PENDING_ID, null),
        pendingVersion = otaPrefs.getString(KEY_PENDING_VERSION, null),
        stagedBundleId = otaPrefs.getString(KEY_STAGED_ID, null),
        stagedVersion = otaPrefs.getString(KEY_STAGED_VERSION, null),
        awaitingReady = otaPrefs.getBoolean(KEY_AWAITING_READY, false),
    )

    override fun writeState(state: OtaPersistedState) {
        otaPrefs.edit()
            .putLong(KEY_NATIVE_VERSION_CODE, state.nativeVersionCode)
            .putString(KEY_ACTIVE_ID, state.activeBundleId)
            .putString(KEY_ACTIVE_VERSION, state.activeVersion)
            .putString(KEY_PREVIOUS_ID, state.previousBundleId)
            .putString(KEY_PREVIOUS_VERSION, state.previousVersion)
            .putString(KEY_PENDING_ID, state.pendingBundleId)
            .putString(KEY_PENDING_VERSION, state.pendingVersion)
            .putString(KEY_STAGED_ID, state.stagedBundleId)
            .putString(KEY_STAGED_VERSION, state.stagedVersion)
            .putBoolean(KEY_AWAITING_READY, state.awaitingReady)
            .commit()
    }

    override fun writeServerBasePath(path: String?) {
        val editor = webViewPrefs.edit()
        if (path.isNullOrBlank()) {
            editor.remove(CAP_SERVER_PATH_KEY)
        } else {
            editor.putString(CAP_SERVER_PATH_KEY, path)
        }
        editor.commit()
    }

    companion object {
        private const val OTA_PREFS_NAME = "orahako_ota_state"
        private const val CAP_WEBVIEW_PREFS_NAME = "CapWebViewSettings"
        private const val CAP_SERVER_PATH_KEY = "serverBasePath"

        private const val KEY_NATIVE_VERSION_CODE = "native_version_code"
        private const val KEY_ACTIVE_ID = "active_bundle_id"
        private const val KEY_ACTIVE_VERSION = "active_version"
        private const val KEY_PREVIOUS_ID = "previous_bundle_id"
        private const val KEY_PREVIOUS_VERSION = "previous_version"
        private const val KEY_PENDING_ID = "pending_bundle_id"
        private const val KEY_PENDING_VERSION = "pending_version"
        private const val KEY_STAGED_ID = "staged_bundle_id"
        private const val KEY_STAGED_VERSION = "staged_version"
        private const val KEY_AWAITING_READY = "awaiting_ready"
    }
}
