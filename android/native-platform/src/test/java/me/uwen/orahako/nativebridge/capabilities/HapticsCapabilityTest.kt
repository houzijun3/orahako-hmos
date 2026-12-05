package me.uwen.orahako.nativebridge.capabilities

import android.app.Activity
import android.content.Context
import androidx.core.view.HapticFeedbackConstantsCompat
import me.uwen.orahako.nativebridge.NativeCapability
import me.uwen.orahako.nativebridge.NativeCapabilityHost
import me.uwen.orahako.nativebridge.NativeCapabilityRegistry
import me.uwen.orahako.nativebridge.NativeInvokeResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HapticsCapabilityTest {

    private class FakeHost(
        private val uiExecutor: (() -> Unit) -> Unit = { it() },
    ) : NativeCapabilityHost {
        var uiCalls = 0

        override val context: Context
            get() = error("haptics must not read the Android context")
        override val activity: Activity?
            get() = null

        override fun hasPermission(permission: String): Boolean =
            error("haptics must not request permissions")

        override fun requestPermissions(
            permissions: Array<String>,
            onResult: (Boolean) -> Unit,
        ) = error("haptics must not request permissions")

        override fun runOnUiThread(action: () -> Unit) {
            uiCalls += 1
            uiExecutor(action)
        }

        override fun evaluateJavascript(script: String) = Unit

        override fun setServerBasePath(path: String?) = Unit

        override fun emit(capabilityId: String, event: String, data: Map<String, Any?>) = Unit
    }

    private class RecordingPerformer(
        private val performed: Boolean = true,
    ) : HapticFeedbackPerformer {
        val effects = mutableListOf<Int>()

        override fun perform(effect: Int): Boolean {
            effects += effect
            return performed
        }
    }

    private class RecordingResult : NativeInvokeResult {
        var value: Any? = null
        var failure: String? = null
        var settles = 0

        override fun resolve(value: Any?) {
            settles += 1
            this.value = value
        }

        override fun reject(message: String, cause: Throwable?) {
            settles += 1
            failure = message
        }
    }

    private fun capability(
        host: NativeCapabilityHost,
        hasVibratorProvider: () -> Boolean = { true },
        performerProvider: () -> HapticFeedbackPerformer?,
    ): NativeCapability = HapticsCapability(
        host,
        emptyMap(),
        hasVibratorProvider,
        performerProvider,
    )

    private fun invoke(
        capability: NativeCapability,
        payload: Map<String, Any?>,
        method: String = HapticsCapability.METHOD_PERFORM,
    ): RecordingResult {
        val registry = NativeCapabilityRegistry(listOf(capability))
        val result = RecordingResult()
        registry.invoke(HapticsCapability.ID, method, payload, result)
        return result
    }

    @Test
    fun registryDescribesSemanticPerformAndCapabilityMethods() {
        val registry = NativeCapabilityRegistry(
            listOf(capability(FakeHost()) { RecordingPerformer() }),
        )

        val descriptor = registry.describe().single()
        assertEquals("native.haptics", descriptor.id)
        assertEquals(1, descriptor.version)
        assertEquals(listOf("getCapabilities", "perform"), descriptor.methods)
        assertEquals(emptyList<String>(), descriptor.dependencies)
    }

    @Test
    fun capabilityQueryReportsDeviceSupportWithoutUsingTheUiThread() {
        val host = FakeHost()
        val result = invoke(
            capability(host, { false }, { RecordingPerformer() }),
            emptyMap(),
            HapticsCapability.METHOD_GET_CAPABILITIES,
        )

        assertEquals(mapOf("hasVibrator" to false), result.value)
        assertNull(result.failure)
        assertEquals(0, host.uiCalls)
    }

    @Test
    fun everySemanticEffectMapsToItsAndroidXConstant() {
        val expected = linkedMapOf(
            "tap" to HapticFeedbackConstantsCompat.CONTEXT_CLICK,
            "longPress" to HapticFeedbackConstantsCompat.LONG_PRESS,
            "segmentTick" to HapticFeedbackConstantsCompat.SEGMENT_TICK,
            "segmentFrequentTick" to HapticFeedbackConstantsCompat.SEGMENT_FREQUENT_TICK,
            "toggleOn" to HapticFeedbackConstantsCompat.TOGGLE_ON,
            "toggleOff" to HapticFeedbackConstantsCompat.TOGGLE_OFF,
            "gestureThresholdActivate" to HapticFeedbackConstantsCompat.GESTURE_THRESHOLD_ACTIVATE,
            "gestureThresholdDeactivate" to HapticFeedbackConstantsCompat.GESTURE_THRESHOLD_DEACTIVATE,
            "dragStart" to HapticFeedbackConstantsCompat.DRAG_START,
            "gestureStart" to HapticFeedbackConstantsCompat.GESTURE_START,
            "gestureEnd" to HapticFeedbackConstantsCompat.GESTURE_END,
            "confirm" to HapticFeedbackConstantsCompat.CONFIRM,
            "reject" to HapticFeedbackConstantsCompat.REJECT,
        )
        val performer = RecordingPerformer()
        val capability = capability(FakeHost()) { performer }

        for (effect in expected.keys) {
            val result = invoke(capability, mapOf("effect" to effect))
            assertEquals(mapOf("performed" to true), result.value)
            assertNull(result.failure)
        }

        assertEquals(expected.values.toList(), performer.effects)
    }

    @Test
    fun performWaitsForTheUiThreadAndPropagatesSystemRejection() {
        var pendingAction: (() -> Unit)? = null
        val host = FakeHost { pendingAction = it }
        val performer = RecordingPerformer(performed = false)
        val result = invoke(capability(host) { performer }, mapOf("effect" to "tap"))

        assertEquals(0, result.settles)
        assertEquals(emptyList<Int>(), performer.effects)

        pendingAction?.invoke()

        assertEquals(1, host.uiCalls)
        assertEquals(listOf(HapticFeedbackConstantsCompat.CONTEXT_CLICK), performer.effects)
        assertEquals(mapOf("performed" to false), result.value)
        assertEquals(1, result.settles)
    }

    @Test
    fun missingDecorViewResolvesFalseWithoutAPerformer() {
        val host = FakeHost()
        val result = invoke(capability(host) { null }, mapOf("effect" to "confirm"))

        assertEquals(1, host.uiCalls)
        assertEquals(mapOf("performed" to false), result.value)
        assertNull(result.failure)
    }

    @Test
    fun invalidEffectsRejectBeforeTouchingTheUiThread() {
        val host = FakeHost()
        val performer = RecordingPerformer()
        val capability = capability(host) { performer }

        val unknown = invoke(capability, mapOf("effect" to "customWaveform"))
        val missing = invoke(capability, emptyMap())

        assertEquals(
            "Native capability invocation failed: Unknown haptic effect: customWaveform",
            unknown.failure,
        )
        assertEquals(
            "Native capability invocation failed: Haptic effect must be a string",
            missing.failure,
        )
        assertEquals(0, host.uiCalls)
        assertEquals(emptyList<Int>(), performer.effects)
    }

    @Test
    fun performerFailuresRejectTheInvocation() {
        val result = invoke(
            capability(FakeHost()) {
                HapticFeedbackPerformer { throw IllegalStateException("view detached") }
            },
            mapOf("effect" to "reject"),
        )

        assertEquals("Haptic feedback failed: view detached", result.failure)
        assertNull(result.value)
        assertEquals(1, result.settles)
    }
}
