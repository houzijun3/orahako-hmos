package me.uwen.orahako.widget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

/** Persistence for declarative widget snapshots, keyed by open widget id. */
interface NativeWidgetStore {
    fun readState(widgetId: String): NativeWidgetState
    fun writeSnapshot(
        widgetId: String,
        snapshot: JSONObject,
        updatedAt: Long,
        snapshotGroup: String?,
    )
    fun writeSettings(widgetId: String, settings: JSONObject?)
    fun clear(widgetId: String)
    fun clearAll()
    fun storedWidgetIds(): Set<String>
}

class SharedPreferencesNativeWidgetStore internal constructor(
    private val prefs: SharedPreferences,
) : NativeWidgetStore {
    constructor(context: Context) : this(
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    )

    override fun readState(widgetId: String): NativeWidgetState {
        val snapshotGroup = prefs.getString(KEY_SNAPSHOT_GROUP + widgetId, null)
        return if (snapshotGroup == null) {
            NativeWidgetState(
                snapshot = readObject(KEY_SNAPSHOT + widgetId),
                settings = readObject(KEY_SETTINGS + widgetId),
                updatedAt = prefs.getLong(KEY_UPDATED + widgetId, 0L),
            )
        } else {
            NativeWidgetState(
                snapshot = readObject(KEY_SHARED_SNAPSHOT + snapshotGroup),
                settings = readObject(KEY_SETTINGS + widgetId),
                updatedAt = prefs.getLong(KEY_SHARED_UPDATED + snapshotGroup, 0L),
            )
        }
    }

    override fun writeSnapshot(
        widgetId: String,
        snapshot: JSONObject,
        updatedAt: Long,
        snapshotGroup: String?,
    ) {
        check(widgetId.isNotBlank()) { "Widget id must not be blank" }
        check(snapshotGroup == null || snapshotGroup.isNotBlank()) {
            "Snapshot group must not be blank"
        }
        val previousGroup = prefs.getString(KEY_SNAPSHOT_GROUP + widgetId, null)
        val editor = prefs.edit()
        if (snapshotGroup == null) {
            editor
                .putString(KEY_SNAPSHOT + widgetId, snapshot.toString())
                .putLong(KEY_UPDATED + widgetId, updatedAt)
                .remove(KEY_SNAPSHOT_GROUP + widgetId)
        } else {
            editor
                .putString(KEY_SNAPSHOT_GROUP + widgetId, snapshotGroup)
                .putString(KEY_SHARED_SNAPSHOT + snapshotGroup, snapshot.toString())
                .putLong(KEY_SHARED_UPDATED + snapshotGroup, updatedAt)
                .remove(KEY_SNAPSHOT + widgetId)
                .remove(KEY_UPDATED + widgetId)
        }
        removeSharedSnapshotIfUnused(editor, previousGroup, widgetId, snapshotGroup)
        editor.apply()
    }

    override fun writeSettings(widgetId: String, settings: JSONObject?) {
        check(widgetId.isNotBlank()) { "Widget id must not be blank" }
        val editor = prefs.edit()
        if (settings == null) {
            editor.remove(KEY_SETTINGS + widgetId)
        } else {
            editor.putString(KEY_SETTINGS + widgetId, settings.toString())
        }
        editor.apply()
    }

    override fun clear(widgetId: String) {
        val snapshotGroup = prefs.getString(KEY_SNAPSHOT_GROUP + widgetId, null)
        val editor = prefs.edit()
            .remove(KEY_SNAPSHOT + widgetId)
            .remove(KEY_SNAPSHOT_GROUP + widgetId)
            .remove(KEY_SETTINGS + widgetId)
            .remove(KEY_UPDATED + widgetId)
        removeSharedSnapshotIfUnused(editor, snapshotGroup, widgetId, null)
        editor.apply()
    }

    override fun clearAll() {
        prefs.edit().clear().apply()
    }

    override fun storedWidgetIds(): Set<String> {
        val ids = LinkedHashSet<String>()
        for (key in prefs.all.keys) {
            when {
                key.startsWith(KEY_SNAPSHOT) -> ids.add(key.removePrefix(KEY_SNAPSHOT))
                key.startsWith(KEY_SNAPSHOT_GROUP) -> ids.add(key.removePrefix(KEY_SNAPSHOT_GROUP))
                key.startsWith(KEY_SETTINGS) -> ids.add(key.removePrefix(KEY_SETTINGS))
                key.startsWith(KEY_UPDATED) -> ids.add(key.removePrefix(KEY_UPDATED))
            }
        }
        return ids
    }

    private fun removeSharedSnapshotIfUnused(
        editor: SharedPreferences.Editor,
        previousGroup: String?,
        widgetId: String,
        replacementGroup: String?,
    ) {
        if (previousGroup == null || previousGroup == replacementGroup) return
        val stillUsed = prefs.all.any { (key, value) ->
            key.startsWith(KEY_SNAPSHOT_GROUP) &&
                key != KEY_SNAPSHOT_GROUP + widgetId &&
                value == previousGroup
        }
        if (!stillUsed) {
            editor
                .remove(KEY_SHARED_SNAPSHOT + previousGroup)
                .remove(KEY_SHARED_UPDATED + previousGroup)
        }
    }

    private fun readObject(key: String): JSONObject? {
        val value = prefs.getString(key, "") ?: return null
        if (value.isEmpty()) return null
        return try {
            JSONObject(value)
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        const val PREFS_NAME = "orahako_widgets"
        private const val KEY_SNAPSHOT = "snapshot:"
        private const val KEY_SNAPSHOT_GROUP = "snapshot-group:"
        private const val KEY_SHARED_SNAPSHOT = "shared-snapshot:"
        private const val KEY_SHARED_UPDATED = "shared-updated:"
        private const val KEY_SETTINGS = "settings:"
        private const val KEY_UPDATED = "updated:"
    }
}
