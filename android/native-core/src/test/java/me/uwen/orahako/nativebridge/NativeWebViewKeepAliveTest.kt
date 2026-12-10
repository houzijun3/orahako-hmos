package me.uwen.orahako.nativebridge

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeWebViewKeepAliveTest {

    @After
    fun tearDown() {
        NativeWebViewKeepAlive.resetForTesting()
    }

    @Test
    fun `notifies listeners only on aggregate active state transitions`() {
        val events = mutableListOf<Boolean>()
        val remove = NativeWebViewKeepAlive.addListener { events.add(it) }

        assertFalse(NativeWebViewKeepAlive.isActive())

        NativeWebViewKeepAlive.setActive("media-playback", true)
        assertTrue(NativeWebViewKeepAlive.isActive())
        assertEquals(listOf(true), events)

        // Repeated activation or second token must not duplicate transition.
        NativeWebViewKeepAlive.setActive("media-playback", true)
        NativeWebViewKeepAlive.setActive("other", true)
        assertEquals(listOf(true), events)

        // Removing one token while another remains keeps active = true.
        NativeWebViewKeepAlive.setActive("media-playback", false)
        assertTrue(NativeWebViewKeepAlive.isActive())
        assertEquals(listOf(true), events)

        // Removing the last token transitions back to false.
        NativeWebViewKeepAlive.setActive("other", false)
        assertFalse(NativeWebViewKeepAlive.isActive())
        assertEquals(listOf(true, false), events)

        remove()
        NativeWebViewKeepAlive.setActive("media-playback", true)
        assertEquals(listOf(true, false), events)
    }
}
