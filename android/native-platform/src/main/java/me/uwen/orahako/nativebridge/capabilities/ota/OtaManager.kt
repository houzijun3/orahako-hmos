package me.uwen.orahako.nativebridge.capabilities.ota

import me.uwen.orahako.nativebridge.capabilities.isSha256Hex
import me.uwen.orahako.nativebridge.capabilities.toHexDigits
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.ZipInputStream

/**
 * Durable key-value backing store for [OtaManager].
 *
 * Implementations MUST flush writes synchronously (e.g. `SharedPreferences.Editor.commit()`)
 * so crash recovery never observes stale state after a process kill.
 */
interface OtaStateStorage {
    fun readState(): OtaPersistedState
    fun writeState(state: OtaPersistedState)
    fun writeServerBasePath(path: String?)
}

data class OtaPersistedState(
    val nativeVersionCode: Long = -1L,
    val activeBundleId: String? = null,
    val activeVersion: String? = null,
    val previousBundleId: String? = null,
    val previousVersion: String? = null,
    val pendingBundleId: String? = null,
    val pendingVersion: String? = null,
    val stagedBundleId: String? = null,
    val stagedVersion: String? = null,
    val awaitingReady: Boolean = false,
)

data class OtaBundleSnapshot(
    val id: String,
    val version: String,
    val builtin: Boolean,
)

data class OtaStartupDecision(
    val serverBasePath: String?,
    val awaitingReady: Boolean,
)

data class OtaReloadDecision(
    val serverBasePath: String?,
    val startReadyWatchdog: Boolean,
)

data class OtaRollbackDecision(
    val rolledBack: Boolean,
    val serverBasePath: String?,
)

/**
 * Self-contained, deterministic OTA bundle manager.
 *
 * Storage invariants:
 * - When `nativeVersionCode` changes (APK upgraded), the entire OTA directory is
 *   wiped and the app resets to bundled APK assets (0 B extra disk usage).
 * - In steady state after [confirmAppReady], at most 1 active OTA bundle exists
 *   on disk (or 0 when running the bundled APK assets).
 * - No persistent download/delta cache is kept; staging zips are deleted
 *   immediately after atomic extraction.
 * - Unconfirmed transitions (`awaitingReady = true`) roll back automatically on
 *   either startup (crash recovery) or watchdog timeout (white-screen recovery).
 */
class OtaManager(
    private val rootDir: File,
    private val storage: OtaStateStorage,
    // SUNSET(after: v0.15.0, #33): Remove legacy directory sweep after Capgo migration completes.
    private val legacyDirsToSweep: List<File> = emptyList(),
) {
    private val lock = Any()
    private val bundlesDir: File get() = File(rootDir, BUNDLES_DIR)
    private val stagingDir: File get() = File(rootDir, STAGING_DIR)

    fun reconcileOnStartup(currentNativeVersionCode: Long): OtaStartupDecision = synchronized(lock) {
        deleteRecursivelyQuietly(stagingDir)
        for (legacy in legacyDirsToSweep) {
            if (legacy.exists()) {
                deleteRecursivelyQuietly(legacy)
            }
        }

        var state = storage.readState()

        // APK versionCode changed -> wipe all OTA bundles and fall back to bundled APK assets.
        if (state.nativeVersionCode != currentNativeVersionCode) {
            deleteRecursivelyQuietly(rootDir)
            val resetState = OtaPersistedState(nativeVersionCode = currentNativeVersionCode)
            storage.writeState(resetState)
            storage.writeServerBasePath(null)
            return OtaStartupDecision(serverBasePath = null, awaitingReady = false)
        }

        // Promote a pending bundle scheduled for next launch.
        if (state.pendingBundleId != null) {
            val pendingId = state.pendingBundleId
            if (isValidBundle(pendingId)) {
                val prevId = state.activeBundleId?.takeIf { it != pendingId && isValidBundle(it) }
                val prevVersion = if (prevId != null) state.activeVersion else null
                state = state.copy(
                    previousBundleId = prevId,
                    previousVersion = prevVersion,
                    activeBundleId = pendingId,
                    activeVersion = state.pendingVersion,
                    pendingBundleId = null,
                    pendingVersion = null,
                    stagedBundleId = null,
                    stagedVersion = null,
                    awaitingReady = true,
                )
            } else {
                state = state.copy(pendingBundleId = null, pendingVersion = null)
            }
        } else if (state.awaitingReady) {
            // Previous launch did not confirm notifyAppReady() before exiting/crashing -> roll back.
            state = rollbackActiveLocked(state)
        }

        // Validate active bundle integrity; fall back to builtin if missing/corrupt.
        if (state.activeBundleId != null && !isValidBundle(state.activeBundleId)) {
            deleteBundleDir(state.activeBundleId)
            state = state.copy(
                activeBundleId = null,
                activeVersion = null,
                awaitingReady = false,
            )
        }

        storage.writeState(state)
        sweepOrphanBundlesLocked(
            keepIds = setOfNotNull(
                state.activeBundleId,
                state.previousBundleId,
                state.pendingBundleId,
            ),
        )

        val serverPath = state.activeBundleId?.let { bundleDir(it).absolutePath }
        storage.writeServerBasePath(serverPath)
        return OtaStartupDecision(
            serverBasePath = serverPath,
            awaitingReady = state.awaitingReady,
        )
    }

    /**
     * Validates [expectedSha256] against [zipFile], safely extracts into staging,
     * verifies `index.html`, and atomically publishes the bundle directory.
     * Always deletes [zipFile] and staging intermediates before returning.
     */
    fun installZip(
        zipFile: File,
        version: String,
        expectedSha256: String,
    ): OtaBundleSnapshot {
        val normalizedSha256 = expectedSha256.trim().lowercase()
        require(isSha256Hex(normalizedSha256)) { "Invalid sha256" }
        require(version.isNotBlank()) { "Missing version" }

        val actualSha256 = computeFileSha256(zipFile)
        if (actualSha256 != normalizedSha256) {
            deleteQuietly(zipFile)
            throw IOException("Checksum mismatch")
        }

        val bundleId = generateBundleId()
        val extractDir = File(stagingDir, "extract_$bundleId")
        try {
            deleteRecursivelyQuietly(extractDir)
            extractZipSafely(zipFile, extractDir)

            val entryHtml = File(extractDir, ENTRY_HTML)
            if (!entryHtml.isFile) {
                throw IOException("Bundle missing $ENTRY_HTML")
            }

            synchronized(lock) {
                if (!bundlesDir.exists() && !bundlesDir.mkdirs()) {
                    throw IOException("Unable to create bundles directory")
                }
                val destination = bundleDir(bundleId)
                deleteRecursivelyQuietly(destination)
                if (!extractDir.renameTo(destination)) {
                    throw IOException("Failed to publish staged OTA bundle")
                }

                val state = storage.readState()
                val nextState = state.copy(
                    stagedBundleId = bundleId,
                    stagedVersion = version,
                )
                storage.writeState(nextState)
                sweepOrphanBundlesLocked(
                    keepIds = setOfNotNull(
                        nextState.activeBundleId,
                        nextState.previousBundleId,
                        nextState.pendingBundleId,
                        bundleId,
                    ),
                )
            }

            return OtaBundleSnapshot(id = bundleId, version = version, builtin = false)
        } finally {
            deleteQuietly(zipFile)
            deleteRecursivelyQuietly(extractDir)
        }
    }

    fun setNext(bundleId: String): OtaBundleSnapshot = synchronized(lock) {
        require(bundleId.isNotBlank()) { "Missing bundle id" }
        if (!isValidBundle(bundleId)) {
            throw IllegalArgumentException("Bundle does not exist or is invalid: $bundleId")
        }
        val state = storage.readState()
        val version = when (bundleId) {
            state.stagedBundleId -> state.stagedVersion
            state.pendingBundleId -> state.pendingVersion
            state.activeBundleId -> state.activeVersion
            else -> null
        } ?: bundleId
        val nextState = state.copy(
            pendingBundleId = bundleId,
            pendingVersion = version,
        )
        storage.writeState(nextState)
        return OtaBundleSnapshot(id = bundleId, version = version, builtin = false)
    }

    fun prepareReload(): OtaReloadDecision = synchronized(lock) {
        var state = storage.readState()
        val pendingId = state.pendingBundleId
        if (pendingId != null && isValidBundle(pendingId)) {
            val prevId = state.activeBundleId?.takeIf { it != pendingId && isValidBundle(it) }
            val prevVersion = if (prevId != null) state.activeVersion else null
            state = state.copy(
                previousBundleId = prevId,
                previousVersion = prevVersion,
                activeBundleId = pendingId,
                activeVersion = state.pendingVersion,
                pendingBundleId = null,
                pendingVersion = null,
                stagedBundleId = null,
                stagedVersion = null,
                awaitingReady = true,
            )
            storage.writeState(state)
            val serverPath = bundleDir(pendingId).absolutePath
            storage.writeServerBasePath(serverPath)
            return OtaReloadDecision(
                serverBasePath = serverPath,
                startReadyWatchdog = true,
            )
        }

        val activePath = state.activeBundleId
            ?.takeIf { isValidBundle(it) }
            ?.let { bundleDir(it).absolutePath }
        storage.writeServerBasePath(activePath)
        return OtaReloadDecision(
            serverBasePath = activePath,
            startReadyWatchdog = state.awaitingReady,
        )
    }

    fun confirmAppReady(): OtaBundleSnapshot = synchronized(lock) {
        val state = storage.readState()
        val nextState = state.copy(
            previousBundleId = null,
            previousVersion = null,
            awaitingReady = false,
        )
        storage.writeState(nextState)
        sweepOrphanBundlesLocked(
            keepIds = setOfNotNull(
                nextState.activeBundleId,
                nextState.pendingBundleId,
                nextState.stagedBundleId,
            ),
        )
        return currentLocked(nextState)
    }

    fun rollbackIfAwaitingReady(): OtaRollbackDecision = synchronized(lock) {
        val state = storage.readState()
        if (!state.awaitingReady) {
            return OtaRollbackDecision(rolledBack = false, serverBasePath = null)
        }
        val rolledBack = rollbackActiveLocked(state)
        storage.writeState(rolledBack)
        sweepOrphanBundlesLocked(
            keepIds = setOfNotNull(rolledBack.activeBundleId, rolledBack.pendingBundleId),
        )
        val serverPath = rolledBack.activeBundleId?.let { bundleDir(it).absolutePath }
        storage.writeServerBasePath(serverPath)
        return OtaRollbackDecision(rolledBack = true, serverBasePath = serverPath)
    }

    fun resetToBuiltin(): OtaBundleSnapshot = synchronized(lock) {
        val state = storage.readState()
        val resetState = OtaPersistedState(nativeVersionCode = state.nativeVersionCode)
        storage.writeState(resetState)
        deleteRecursivelyQuietly(rootDir)
        storage.writeServerBasePath(null)
        return currentLocked(resetState)
    }

    fun current(): OtaBundleSnapshot = synchronized(lock) {
        currentLocked(storage.readState())
    }

    fun isAwaitingReady(): Boolean = synchronized(lock) {
        storage.readState().awaitingReady
    }

    fun createStagingZipFile(): File {
        if (!stagingDir.exists()) {
            stagingDir.mkdirs()
        }
        return File(stagingDir, "download_${UUID.randomUUID().toString().replace("-", "")}.zip.tmp")
    }

    private fun rollbackActiveLocked(state: OtaPersistedState): OtaPersistedState {
        val badId = state.activeBundleId
        if (badId != null) {
            deleteBundleDir(badId)
        }
        val fallbackId = state.previousBundleId?.takeIf { it != badId && isValidBundle(it) }
        val fallbackVersion = if (fallbackId != null) state.previousVersion else null
        return state.copy(
            activeBundleId = fallbackId,
            activeVersion = fallbackVersion,
            previousBundleId = null,
            previousVersion = null,
            awaitingReady = false,
        )
    }

    private fun currentLocked(state: OtaPersistedState): OtaBundleSnapshot {
        val activeId = state.activeBundleId?.takeIf { isValidBundle(it) }
        return if (activeId != null) {
            OtaBundleSnapshot(
                id = activeId,
                version = state.activeVersion ?: activeId,
                builtin = false,
            )
        } else {
            OtaBundleSnapshot(id = BUILTIN_ID, version = BUILTIN_ID, builtin = true)
        }
    }

    private fun bundleDir(bundleId: String): File = File(bundlesDir, bundleId)

    private fun isValidBundle(bundleId: String): Boolean {
        if (bundleId.isBlank() || bundleId.contains('/') || bundleId.contains('\\') || bundleId.contains("..")) {
            return false
        }
        val dir = bundleDir(bundleId)
        return dir.isDirectory && File(dir, ENTRY_HTML).isFile
    }

    private fun deleteBundleDir(bundleId: String) {
        deleteRecursivelyQuietly(bundleDir(bundleId))
    }

    private fun sweepOrphanBundlesLocked(keepIds: Set<String>) {
        val entries = bundlesDir.listFiles() ?: return
        for (entry in entries) {
            if (entry.name !in keepIds) {
                deleteRecursivelyQuietly(entry)
            }
        }
        // If no bundles remain, remove the empty root directory cleanly.
        if (keepIds.isEmpty()) {
            deleteRecursivelyQuietly(rootDir)
        }
    }

    private fun generateBundleId(): String =
        UUID.randomUUID().toString().replace("-", "").take(16)

    companion object {
        const val BUILTIN_ID = "builtin"
        private const val BUNDLES_DIR = "bundles"
        private const val STAGING_DIR = "staging"
        private const val ENTRY_HTML = "index.html"
        private const val COPY_BUFFER_BYTES = 64 * 1024

        internal fun computeFileSha256(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { input ->
                val buffer = ByteArray(COPY_BUFFER_BYTES)
                var read: Int
                while (input.read(buffer).also { read = it } != -1) {
                    digest.update(buffer, 0, read)
                }
            }
            return digest.digest().toHexDigits()
        }

        internal fun extractZipSafely(zipFile: File, targetDir: File) {
            if (!targetDir.exists() && !targetDir.mkdirs()) {
                throw IOException("Unable to create extraction directory: ${targetDir.absolutePath}")
            }
            val canonicalTargetPath = targetDir.canonicalPath
            val canonicalPrefix = canonicalTargetPath + File.separator

            ZipInputStream(FileInputStream(zipFile)).use { zip ->
                val buffer = ByteArray(COPY_BUFFER_BYTES)
                var entry = zip.nextEntry
                while (entry != null) {
                    val rawName = entry.name
                    if (rawName.isNotEmpty()) {
                        val outFile = File(targetDir, rawName)
                        val canonicalOut = outFile.canonicalFile
                        if (canonicalOut.path != canonicalTargetPath &&
                            !canonicalOut.path.startsWith(canonicalPrefix)
                        ) {
                            throw SecurityException("Zip entry escapes target directory: $rawName")
                        }
                        if (entry.isDirectory) {
                            if (!canonicalOut.exists() && !canonicalOut.mkdirs()) {
                                throw IOException("Unable to create directory: $rawName")
                            }
                        } else {
                            val parent = canonicalOut.parentFile
                            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                                throw IOException("Unable to create parent directory for: $rawName")
                            }
                            FileOutputStream(canonicalOut).use { output ->
                                var read: Int
                                while (zip.read(buffer).also { read = it } != -1) {
                                    output.write(buffer, 0, read)
                                }
                            }
                        }
                    }
                    zip.closeEntry()
                    entry = zip.nextEntry
                }
            }
        }

        private fun deleteQuietly(file: File) {
            runCatching { if (file.exists()) file.delete() }
        }

        private fun deleteRecursivelyQuietly(file: File) {
            runCatching { if (file.exists()) file.deleteRecursively() }
        }
    }
}
