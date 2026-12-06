package me.uwen.orahako.widget

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeWidgetStoreTest {

    @Test
    fun groupedWidgetsShareOneSnapshotAndMigrateLegacyCopies() {
        val preferences = InMemorySharedPreferences()
        val store = SharedPreferencesNativeWidgetStore(preferences.delegate)
        val legacy = JSONObject().put("courses", listOf(JSONObject().put("name", "Legacy")))
        val snapshot = JSONObject().put("courses", listOf(JSONObject().put("name", "Linear Algebra")))

        store.writeSnapshot("schedule", legacy, 10L, null)
        store.writeSnapshot("tomorrow", legacy, 10L, null)
        store.writeSettings("schedule", JSONObject().put("showNextDaySchedule", false))
        store.writeSettings("tomorrow", JSONObject().put("showNextDaySchedule", true))

        store.writeSnapshot("schedule", snapshot, 20L, GROUP)
        store.writeSnapshot("tomorrow", snapshot, 20L, GROUP)

        assertEquals(
            setOf("shared-snapshot:$GROUP"),
            preferences.values.keys.filter { it.startsWith("shared-snapshot:") }.toSet(),
        )
        assertFalse(preferences.values.containsKey("snapshot:schedule"))
        assertFalse(preferences.values.containsKey("snapshot:tomorrow"))
        assertFalse(preferences.values.containsKey("updated:schedule"))
        assertFalse(preferences.values.containsKey("updated:tomorrow"))
        assertEquals(setOf("schedule", "tomorrow"), store.storedWidgetIds())

        val schedule = store.readState("schedule")
        val tomorrow = store.readState("tomorrow")
        assertEquals(snapshot.toString(), schedule.snapshot?.toString())
        assertEquals(snapshot.toString(), tomorrow.snapshot?.toString())
        assertEquals(20L, schedule.updatedAt)
        assertEquals(20L, tomorrow.updatedAt)
        assertEquals(false, schedule.settings?.getBoolean("showNextDaySchedule"))
        assertEquals(true, tomorrow.settings?.getBoolean("showNextDaySchedule"))

        store.clear("schedule")
        assertTrue(preferences.values.containsKey("shared-snapshot:$GROUP"))
        assertNotNull(store.readState("tomorrow").snapshot)

        store.clear("tomorrow")
        assertFalse(preferences.values.containsKey("shared-snapshot:$GROUP"))
        assertFalse(preferences.values.containsKey("shared-updated:$GROUP"))
        assertNull(store.readState("tomorrow").snapshot)
        assertTrue(store.storedWidgetIds().isEmpty())
    }

    @Test
    fun ungroupedWidgetsRetainIndependentSnapshots() {
        val preferences = InMemorySharedPreferences()
        val store = SharedPreferencesNativeWidgetStore(preferences.delegate)
        val first = JSONObject().put("value", "first")
        val second = JSONObject().put("value", "second")

        store.writeSnapshot("first", first, 10L, null)
        store.writeSnapshot("second", second, 20L, null)

        assertEquals(first.toString(), store.readState("first").snapshot?.toString())
        assertEquals(second.toString(), store.readState("second").snapshot?.toString())
        assertTrue(preferences.values.keys.none { it.startsWith("shared-snapshot:") })

        store.clear("first")
        assertNull(store.readState("first").snapshot)
        assertEquals(second.toString(), store.readState("second").snapshot?.toString())
    }

    private class InMemorySharedPreferences {
        val values = mutableMapOf<String, Any?>()

        val delegate: SharedPreferences = Proxy.newProxyInstance(
            SharedPreferences::class.java.classLoader,
            arrayOf(SharedPreferences::class.java),
        ) { _, method, args ->
            when (method.name) {
                "getAll" -> values.toMap()
                "getString" -> values[args[0]] as? String ?: args[1]
                "getLong" -> values[args[0]] as? Long ?: args[1]
                "edit" -> newEditor()
                else -> throw UnsupportedOperationException(method.name)
            }
        } as SharedPreferences

        private fun newEditor(): SharedPreferences.Editor {
            val additions = mutableMapOf<String, Any?>()
            val removals = mutableSetOf<String>()
            var clear = false
            lateinit var editor: SharedPreferences.Editor
            editor = Proxy.newProxyInstance(
                SharedPreferences.Editor::class.java.classLoader,
                arrayOf(SharedPreferences.Editor::class.java),
            ) { _, method, args ->
                when (method.name) {
                    "putString", "putLong" -> {
                        additions[args[0] as String] = args[1]
                        editor
                    }
                    "remove" -> {
                        removals.add(args[0] as String)
                        editor
                    }
                    "clear" -> {
                        clear = true
                        editor
                    }
                    "apply" -> {
                        commit(additions, removals, clear)
                        null
                    }
                    "commit" -> {
                        commit(additions, removals, clear)
                        true
                    }
                    else -> throw UnsupportedOperationException(method.name)
                }
            } as SharedPreferences.Editor
            return editor
        }

        private fun commit(
            additions: Map<String, Any?>,
            removals: Set<String>,
            clear: Boolean,
        ) {
            if (clear) values.clear()
            values.keys.removeAll(removals)
            values.putAll(additions)
        }
    }

    companion object {
        private const val GROUP = "schedule"
    }
}
