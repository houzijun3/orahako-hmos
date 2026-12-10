package me.uwen.orahako.nativebridge

import java.util.concurrent.CopyOnWriteArraySet

/**
 * Coordinates when the host WebView should defer Chromium's background page
 * freeze while a native foreground capability (such as `native.media-playback@1`)
 * is actively running and still relies on WebView JS callbacks or WebSockets.
 *
 * Capability modules toggle their own named token; the host WebView observes
 * aggregate active state without importing concrete capability modules.
 */
object NativeWebViewKeepAlive {

    private val activeTokens = CopyOnWriteArraySet<String>()
    private val listeners = CopyOnWriteArraySet<(Boolean) -> Unit>()

    fun isActive(): Boolean = activeTokens.isNotEmpty()

    fun setActive(token: String, active: Boolean) {
        val before = activeTokens.isNotEmpty()
        if (active) {
            activeTokens.add(token)
        } else {
            activeTokens.remove(token)
        }
        val after = activeTokens.isNotEmpty()
        if (before != after) {
            for (listener in listeners) {
                runCatching { listener(after) }
            }
        }
    }

    fun addListener(listener: (Boolean) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    internal fun resetForTesting() {
        activeTokens.clear()
        listeners.clear()
    }
}
