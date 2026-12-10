package me.uwen.orahako.notify

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ClassLiveUpdateTest {
    @Test
    fun nextClassWaitsForTheActiveClassToEnd() {
        val currentStart = 10_000L
        val currentEnd = 20_000L
        val nextStart = 25_000L
        assertTrue(shouldDeferLiveUpdate(15_000L, nextStart, currentStart, currentEnd))
        assertFalse(shouldDeferLiveUpdate(currentEnd, nextStart, currentStart, currentEnd))
    }

    @Test
    fun upcomingOrInvalidActiveClassDoesNotBlockAnotherReminder() {
        val now = 15_000L
        val nextStart = 25_000L
        assertFalse(shouldDeferLiveUpdate(now, nextStart, 20_000L, 30_000L))
        assertFalse(shouldDeferLiveUpdate(now, nextStart, 0L, 30_000L))
        assertFalse(shouldDeferLiveUpdate(now, now, 10_000L, 20_000L))
    }

    @Test
    fun parsesAndFormatsGenericAlarmLabels() {
        val labels = AlarmLabels.fromJson(
            """{"fallbackTitle":"考试","before":"{location} · 还有 {minutes} 分钟开考","conflict":"{count} 项冲突"}"""
        )
        assertEquals("考试", labels.fallbackTitle)
        assertNull(labels.ended)
        assertEquals(
            "东区 B201 · 还有 15 分钟开考",
            formatLabelTemplate(labels.before!!, location = "东区 B201", minutes = 15),
        )
        assertEquals(
            "2 项冲突",
            formatLabelTemplate(labels.conflict!!, count = 2),
        )
        assertEquals(AlarmLabels.EMPTY, AlarmLabels.fromJson("not-json"))
    }
}
