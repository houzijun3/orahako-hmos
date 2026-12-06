package me.uwen.orahako.nativebridge.capabilities.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class OtaManagerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class InMemoryOtaStateStorage : OtaStateStorage {
        var state: OtaPersistedState = OtaPersistedState()
        var serverBasePath: String? = null

        override fun readState(): OtaPersistedState = state

        override fun writeState(state: OtaPersistedState) {
            this.state = state
        }

        override fun writeServerBasePath(path: String?) {
            this.serverBasePath = path
        }
    }

    private fun createZip(entries: Map<String, String>): Pair<File, String> {
        val file = tempFolder.newFile("bundle_${System.nanoTime()}.zip")
        ZipOutputStream(FileOutputStream(file)).use { zip ->
            for ((name, content) in entries) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(content.toByteArray())
                zip.closeEntry()
            }
        }
        return file to OtaManager.computeFileSha256(file)
    }

    @Test
    fun startupWipesLegacyCapgoPathsAndResetsOnNativeVersionChange() {
        val rootDir = File(tempFolder.root, "orahako_ota")
        val legacyVersions = File(tempFolder.root, "versions").apply {
            mkdirs()
            File(this, "old.txt").writeText("legacy")
        }
        val legacyCache = File(tempFolder.root, "capgo_downloads").apply {
            mkdirs()
            File(this, "cached.pack").writeText("legacy-cache")
        }
        val noBackupDir = tempFolder.newFolder("no_backup")
        val legacyPendingStats = File(noBackupDir, "capgo_pending_stats.json").apply {
            writeText("legacy-stats")
        }
        val unrelatedNoBackup = File(noBackupDir, "unrelated.json").apply { writeText("keep") }
        val sharedPrefsDir = tempFolder.newFolder("shared_prefs")
        val legacyDeviceId = File(sharedPrefsDir, "capgo_device_id.xml").apply {
            writeText("legacy-device-id")
        }
        val unrelatedPrefs = File(sharedPrefsDir, "unrelated.xml").apply { writeText("keep") }
        val storage = InMemoryOtaStateStorage()
        val manager = OtaManager(
            rootDir,
            storage,
            listOf(legacyVersions, legacyCache, legacyPendingStats, legacyDeviceId),
        )

        // First boot at native versionCode 100
        val firstBoot = manager.reconcileOnStartup(100L)
        assertNull(firstBoot.serverBasePath)
        assertFalse(firstBoot.awaitingReady)
        assertFalse(legacyVersions.exists())
        assertFalse(legacyCache.exists())
        assertFalse(legacyPendingStats.exists())
        assertFalse(legacyDeviceId.exists())
        assertEquals("keep", unrelatedNoBackup.readText())
        assertEquals("keep", unrelatedPrefs.readText())
        assertFalse(rootDir.exists())

        // Install and confirm an OTA bundle
        val (zip, sha) = createZip(mapOf("index.html" to "<html>v1</html>"))
        val staged = manager.installZip(zip, "1.0.1", sha)
        assertFalse(zip.exists())
        manager.setNext(staged.id)
        val reload = manager.prepareReload()
        assertTrue(reload.startReadyWatchdog)
        assertNotNull(reload.serverBasePath)
        manager.confirmAppReady()
        assertEquals(listOf(staged.id), File(rootDir, "bundles").list()?.toList())

        // Upgrade APK to native versionCode 101 -> wipes OTA dir and resets to builtin
        val upgradeBoot = manager.reconcileOnStartup(101L)
        assertNull(upgradeBoot.serverBasePath)
        assertFalse(upgradeBoot.awaitingReady)
        assertNull(storage.serverBasePath)
        assertFalse(rootDir.exists())
        assertTrue(manager.current().builtin)
    }

    @Test
    fun steadyStateKeepsExactlyOneActiveBundleAfterSequentialUpdates() {
        val rootDir = File(tempFolder.root, "orahako_ota")
        val storage = InMemoryOtaStateStorage()
        val manager = OtaManager(rootDir, storage)
        manager.reconcileOnStartup(200L)

        // First OTA: 1.0.1
        val (zip1, sha1) = createZip(mapOf("index.html" to "<html>1.0.1</html>"))
        val b1 = manager.installZip(zip1, "1.0.1", sha1)
        manager.setNext(b1.id)
        manager.prepareReload()
        val confirmed1 = manager.confirmAppReady()
        assertEquals(b1.id, confirmed1.id)
        assertEquals("1.0.1", confirmed1.version)
        assertEquals(listOf(b1.id), File(rootDir, "bundles").list()?.toList())

        // Second OTA: 1.0.2
        val (zip2, sha2) = createZip(mapOf("index.html" to "<html>1.0.2</html>"))
        val b2 = manager.installZip(zip2, "1.0.2", sha2)
        manager.setNext(b2.id)
        val reload2 = manager.prepareReload()
        assertTrue(reload2.startReadyWatchdog)
        // Before confirmAppReady, previous bundle is retained for rollback.
        assertEquals(setOf(b1.id, b2.id), File(rootDir, "bundles").list()?.toSet())

        // After confirmAppReady, previous bundle is deleted immediately.
        val confirmed2 = manager.confirmAppReady()
        assertEquals(b2.id, confirmed2.id)
        assertEquals("1.0.2", confirmed2.version)
        assertEquals(listOf(b2.id), File(rootDir, "bundles").list()?.toList())
    }

    @Test
    fun rollsBackToPreviousConfirmedBundleOnTimeoutAndCrash() {
        val rootDir = File(tempFolder.root, "orahako_ota")
        val storage = InMemoryOtaStateStorage()
        val manager = OtaManager(rootDir, storage)
        manager.reconcileOnStartup(300L)

        // Confirm v1
        val (zip1, sha1) = createZip(mapOf("index.html" to "<html>good</html>"))
        val b1 = manager.installZip(zip1, "1.0.1", sha1)
        manager.setNext(b1.id)
        manager.prepareReload()
        manager.confirmAppReady()

        // Apply bad v2 and simulate timeout rollback
        val (zip2, sha2) = createZip(mapOf("index.html" to "<html>bad-timeout</html>"))
        val b2 = manager.installZip(zip2, "1.0.2", sha2)
        manager.setNext(b2.id)
        manager.prepareReload()
        val timeoutRollback = manager.rollbackIfAwaitingReady()
        assertTrue(timeoutRollback.rolledBack)
        assertTrue(timeoutRollback.serverBasePath!!.endsWith(b1.id))
        assertEquals(listOf(b1.id), File(rootDir, "bundles").list()?.toList())

        // Apply bad v3 and simulate process crash before notifyAppReady -> cold start rolls back
        val (zip3, sha3) = createZip(mapOf("index.html" to "<html>bad-crash</html>"))
        val b3 = manager.installZip(zip3, "1.0.3", sha3)
        manager.setNext(b3.id)
        manager.prepareReload()
        val crashRecovery = manager.reconcileOnStartup(300L)
        assertFalse(crashRecovery.awaitingReady)
        assertTrue(crashRecovery.serverBasePath!!.endsWith(b1.id))
        assertEquals(listOf(b1.id), File(rootDir, "bundles").list()?.toList())
        assertEquals(b1.id, manager.current().id)
    }

    @Test
    fun rejectsChecksumMismatchMissingIndexAndZipSlip() {
        val rootDir = File(tempFolder.root, "orahako_ota")
        val storage = InMemoryOtaStateStorage()
        val manager = OtaManager(rootDir, storage)
        manager.reconcileOnStartup(400L)

        // Checksum mismatch
        val (zip1, _) = createZip(mapOf("index.html" to "<html>ok</html>"))
        try {
            manager.installZip(zip1, "1.0.1", "0".repeat(64))
            throw AssertionError("Expected checksum failure")
        } catch (_: IOException) {
            assertFalse(zip1.exists())
        }

        // Missing index.html
        val (zip2, sha2) = createZip(mapOf("other.txt" to "hello"))
        try {
            manager.installZip(zip2, "1.0.1", sha2)
            throw AssertionError("Expected missing index.html failure")
        } catch (_: IOException) {
            assertFalse(zip2.exists())
        }

        // Zip Slip traversal
        val (zip3, sha3) = createZip(
            mapOf(
                "index.html" to "<html>ok</html>",
                "../escaped.txt" to "evil",
            )
        )
        try {
            manager.installZip(zip3, "1.0.1", sha3)
            throw AssertionError("Expected Zip Slip SecurityException")
        } catch (_: SecurityException) {
            assertFalse(zip3.exists())
            assertFalse(File(tempFolder.root, "escaped.txt").exists())
        }
    }

    @Test
    fun resetToBuiltinDeletesAllOtaFiles() {
        val rootDir = File(tempFolder.root, "orahako_ota")
        val storage = InMemoryOtaStateStorage()
        val manager = OtaManager(rootDir, storage)
        manager.reconcileOnStartup(500L)

        val (zip, sha) = createZip(mapOf("index.html" to "<html>v1</html>"))
        val b1 = manager.installZip(zip, "1.0.1", sha)
        manager.setNext(b1.id)
        manager.prepareReload()
        manager.confirmAppReady()
        assertTrue(rootDir.exists())

        val snapshot = manager.resetToBuiltin()
        assertTrue(snapshot.builtin)
        assertNull(storage.serverBasePath)
        assertFalse(rootDir.exists())
    }
}
