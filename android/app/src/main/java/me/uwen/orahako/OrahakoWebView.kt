package me.uwen.orahako

import android.content.Context
import android.util.AttributeSet
import android.view.View
import com.getcapacitor.CapacitorWebView
import me.uwen.orahako.nativebridge.NativeWebViewKeepAlive

/**
 * Host WebView that defers Chromium's hidden-page suspension only while an
 * active native foreground capability (e.g. `native.media-playback@1`) is
 * running, so lock-screen WebSocket events and track transitions remain live.
 *
 * As soon as the native capability becomes inactive, the real window visibility
 * (typically `View.GONE` while screen-off) is forwarded to Chromium immediately
 * so idle battery usage is unchanged.
 */
class OrahakoWebView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : CapacitorWebView(context, attrs) {

    private var actualWindowVisibility: Int = View.VISIBLE
    private var reportedWindowVisibility: Int = View.VISIBLE
    private var hasReportedVisibility: Boolean = false
    private var removeKeepAliveListener: (() -> Unit)? = null

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        removeKeepAliveListener?.invoke()
        removeKeepAliveListener = NativeWebViewKeepAlive.addListener {
            post { syncEffectiveWindowVisibility() }
        }
        syncEffectiveWindowVisibility()
    }

    override fun onDetachedFromWindow() {
        removeKeepAliveListener?.invoke()
        removeKeepAliveListener = null
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        actualWindowVisibility = visibility
        syncEffectiveWindowVisibility()
    }

    private fun syncEffectiveWindowVisibility() {
        val effective =
            if (actualWindowVisibility != View.VISIBLE && NativeWebViewKeepAlive.isActive()) {
                View.VISIBLE
            } else {
                actualWindowVisibility
            }
        if (!hasReportedVisibility || effective != reportedWindowVisibility) {
            hasReportedVisibility = true
            reportedWindowVisibility = effective
            super.onWindowVisibilityChanged(effective)
        }
    }
}
