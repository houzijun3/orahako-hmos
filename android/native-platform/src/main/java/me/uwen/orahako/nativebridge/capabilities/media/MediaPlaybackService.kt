package me.uwen.orahako.nativebridge.capabilities.media

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import me.uwen.orahako.nativebridge.NativeHostApp
import me.uwen.orahako.nativebridge.NativeWebViewKeepAlive
import me.uwen.orahako.nativebridge.capabilities.R

/**
 * Foreground service hosting the `mediaPlayback` notification and partial wake
 * lock while either native-managed or external/Web-rendered playback is active.
 *
 * Keeps foreground elevation for the full lifetime of an active playback session
 * (releasing only the wake lock and marking the notification non-ongoing when
 * paused) so Android 12+ never rejects a background resume or auto-next with
 * `ForegroundServiceStartNotAllowedException`.
 */
class MediaPlaybackService : Service() {

    internal interface ActionDelegate {
        fun onNotificationAction(action: MediaPlaybackAction)
        fun onTaskRemoved()
    }

    private var foregroundStarted: Boolean = false
    private var stopReceiverRegistered: Boolean = false
    private var wakeLock: PowerManager.WakeLock? = null

    private val stopReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == ACTION_DISMISS) {
                activeDelegate?.onNotificationAction(MediaPlaybackAction.STOP)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        running = this
        ensureChannel(this)
        val powerManager = getSystemService(PowerManager::class.java)
        wakeLock = powerManager?.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "${packageName}:media-playback",
        )?.apply {
            setReferenceCounted(false)
        }
        if (!stopReceiverRegistered) {
            ContextCompat.registerReceiver(
                this,
                stopReceiver,
                IntentFilter(ACTION_DISMISS),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            stopReceiverRegistered = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = this
        ensureChannel(this)

        val activeNotification = latestNotification
        val startReason = intent?.action
        if (startReason == ACTION_START || !foregroundStarted) {
            promoteForeground(activeNotification ?: buildFallbackNotification(this))
        }

        val action = when (startReason) {
            ACTION_PLAY -> MediaPlaybackAction.PLAY
            ACTION_PAUSE -> MediaPlaybackAction.PAUSE
            ACTION_PREVIOUS -> MediaPlaybackAction.PREVIOUS
            ACTION_NEXT -> MediaPlaybackAction.NEXT
            ACTION_STOP -> MediaPlaybackAction.STOP
            else -> null
        }

        val delegate = activeDelegate
        if (action != null && delegate != null) {
            delegate.onNotificationAction(action)
        } else if (activeNotification == null || delegate == null) {
            stopPlaybackNotification()
            return START_NOT_STICKY
        }

        syncWakeLock(latestWakeLockActive)
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        activeDelegate?.onTaskRemoved()
        stopPlaybackNotification()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        NativeWebViewKeepAlive.setActive(WEBVIEW_KEEP_ALIVE_TOKEN, false)
        releaseWakeLock()
        if (stopReceiverRegistered) {
            runCatching { unregisterReceiver(stopReceiver) }
            stopReceiverRegistered = false
        }
        if (foregroundStarted) {
            runCatching {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            }
            foregroundStarted = false
        }
        if (running === this) {
            running = null
        }
        super.onDestroy()
    }

    private fun promoteForeground(notification: Notification) {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        } else {
            0
        }
        val promoted = runCatching {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
        }.isSuccess
        foregroundStarted = promoted
        if (!promoted) {
            notifyManager(this)?.notify(NOTIFICATION_ID, notification)
        }
    }

    private fun updateWhileRunning(notification: Notification, wakeLockActive: Boolean) {
        if (!foregroundStarted) {
            promoteForeground(notification)
        } else {
            notifyManager(this)?.notify(NOTIFICATION_ID, notification)
        }
        syncWakeLock(wakeLockActive)
    }

    private fun syncWakeLock(active: Boolean) {
        val lock = wakeLock ?: return
        runCatching {
            if (active) {
                // Non-reference-counted wake lock: re-acquiring refreshes the safety
                // timeout without stacking counts, preventing runaway locks on crashes.
                lock.acquire(WAKE_LOCK_TIMEOUT_MS)
            } else if (lock.isHeld) {
                lock.release()
            }
        }
    }

    private fun releaseWakeLock() {
        val lock = wakeLock ?: return
        runCatching {
            if (lock.isHeld) lock.release()
        }
    }

    private fun stopPlaybackNotification() {
        latestNotification = null
        latestWakeLockActive = false
        NativeWebViewKeepAlive.setActive(WEBVIEW_KEEP_ALIVE_TOKEN, false)
        releaseWakeLock()
        if (foregroundStarted) {
            runCatching {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            }
            foregroundStarted = false
        }
        notifyManager(this)?.cancel(NOTIFICATION_ID)
        stopSelf()
    }

    companion object {
        const val CHANNEL_ID = "orahako_media_playback"
        const val NOTIFICATION_ID = 41_201
        private const val WEBVIEW_KEEP_ALIVE_TOKEN = "native.media-playback"
        private const val WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L

        const val ACTION_START = "me.uwen.orahako.media.ACTION_START"
        const val ACTION_PLAY = "me.uwen.orahako.media.ACTION_PLAY"
        const val ACTION_PAUSE = "me.uwen.orahako.media.ACTION_PAUSE"
        const val ACTION_PREVIOUS = "me.uwen.orahako.media.ACTION_PREVIOUS"
        const val ACTION_NEXT = "me.uwen.orahako.media.ACTION_NEXT"
        const val ACTION_STOP = "me.uwen.orahako.media.ACTION_STOP"
        const val ACTION_DISMISS = "me.uwen.orahako.media.ACTION_DISMISS"

        private const val REQUEST_CONTENT = 41_210
        private const val REQUEST_PLAY = 41_211
        private const val REQUEST_PAUSE = 41_212
        private const val REQUEST_PREVIOUS = 41_213
        private const val REQUEST_NEXT = 41_214
        private const val REQUEST_DISMISS = 41_215

        @Volatile
        private var running: MediaPlaybackService? = null

        @Volatile
        private var activeDelegate: ActionDelegate? = null

        @Volatile
        private var latestNotification: Notification? = null

        @Volatile
        private var latestWakeLockActive: Boolean = false

        internal fun attachDelegate(delegate: ActionDelegate?) {
            activeDelegate = delegate
        }

        internal fun ensureChannel(context: Context) {
            val manager = notifyManager(context) ?: return
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.media_playback_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = context.getString(R.string.media_playback_channel_desc)
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            manager.createNotificationChannel(channel)
        }

        internal fun publish(
            context: Context,
            notification: Notification,
            wakeLockActive: Boolean,
        ) {
            ensureChannel(context)
            latestNotification = notification
            latestWakeLockActive = wakeLockActive
            NativeWebViewKeepAlive.setActive(WEBVIEW_KEEP_ALIVE_TOKEN, wakeLockActive)

            val service = running
            if (service != null) {
                service.updateWhileRunning(notification, wakeLockActive)
                return
            }

            val intent = Intent(context, MediaPlaybackService::class.java).setAction(ACTION_START)
            val started = runCatching {
                ContextCompat.startForegroundService(context, intent)
            }.isSuccess
            if (!started) {
                // Background FGS start restriction (API 31+): fall back to posting
                // the notification without crashing.
                notifyManager(context)?.notify(NOTIFICATION_ID, notification)
            }
        }

        internal fun syncWakeLockState(wakeLockActive: Boolean) {
            latestWakeLockActive = wakeLockActive
            NativeWebViewKeepAlive.setActive(WEBVIEW_KEEP_ALIVE_TOKEN, wakeLockActive)
            running?.syncWakeLock(wakeLockActive)
        }

        internal fun clear(context: Context) {
            latestNotification = null
            latestWakeLockActive = false
            NativeWebViewKeepAlive.setActive(WEBVIEW_KEEP_ALIVE_TOKEN, false)
            val service = running
            if (service != null) {
                service.stopPlaybackNotification()
            } else {
                notifyManager(context)?.cancel(NOTIFICATION_ID)
                runCatching {
                    context.stopService(Intent(context, MediaPlaybackService::class.java))
                }
            }
        }

        internal fun actionPendingIntent(context: Context, action: String): PendingIntent {
            val requestCode = when (action) {
                ACTION_PLAY -> REQUEST_PLAY
                ACTION_PAUSE -> REQUEST_PAUSE
                ACTION_PREVIOUS -> REQUEST_PREVIOUS
                ACTION_NEXT -> REQUEST_NEXT
                else -> REQUEST_PLAY
            }
            val intent = Intent(context, MediaPlaybackService::class.java).setAction(action)
            return PendingIntent.getService(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        internal fun dismissPendingIntent(context: Context): PendingIntent {
            val intent = Intent(ACTION_DISMISS).setPackage(context.packageName)
            return PendingIntent.getBroadcast(
                context,
                REQUEST_DISMISS,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        internal fun contentPendingIntent(context: Context, deepLink: Uri?): PendingIntent =
            NativeHostApp.activityPendingIntent(
                context,
                requestCode = REQUEST_CONTENT,
                deepLink = deepLink,
            )

        private fun buildFallbackNotification(context: Context): Notification =
            Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_media_music)
                .setContentTitle(context.getString(R.string.media_unknown_title))
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .build()

        private fun notifyManager(context: Context): NotificationManager? =
            context.getSystemService(NotificationManager::class.java)
    }
}
