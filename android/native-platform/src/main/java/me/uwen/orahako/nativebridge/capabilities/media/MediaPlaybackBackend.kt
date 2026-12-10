package me.uwen.orahako.nativebridge.capabilities.media

enum class MediaPlaybackStatus(val wireName: String) {
    IDLE("idle"),
    BUFFERING("buffering"),
    PLAYING("playing"),
    PAUSED("paused"),
    ENDED("ended"),
    ERROR("error"),
}

enum class MediaPlaybackAction(val wireName: String) {
    PLAY("play"),
    PAUSE("pause"),
    NEXT("next"),
    PREVIOUS("previous"),
    SEEK("seek"),
    STOP("stop"),
}

data class MediaPlaybackTrackSpec(
    val trackId: String?,
    val url: String,
    val headers: Map<String, String>,
    val title: String,
    val artist: String,
    val album: String,
    val artworkUrl: String?,
    val artworkHeaders: Map<String, String>?,
    val durationMs: Long,
    val positionMs: Long?,
    val playing: Boolean,
    val loop: Boolean,
    val playbackRate: Float,
    val volume: Float,
    val muted: Boolean,
    val canNext: Boolean,
    val canPrevious: Boolean,
    val canSeek: Boolean,
    val deepLink: String?,
    val extras: Map<String, String?>,
)

data class MediaPlaybackMetadataPatch(
    val trackId: String? = null,
    val hasTrackId: Boolean = false,
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    val artworkUrl: String? = null,
    val hasArtworkUrl: Boolean = false,
    val artworkHeaders: Map<String, String>? = null,
    val hasArtworkHeaders: Boolean = false,
    val durationMs: Long? = null,
    val canNext: Boolean? = null,
    val canPrevious: Boolean? = null,
    val canSeek: Boolean? = null,
    val deepLink: String? = null,
    val hasDeepLink: Boolean = false,
    val extras: Map<String, String?>? = null,
)

data class MediaPlaybackSnapshot(
    val status: MediaPlaybackStatus = MediaPlaybackStatus.IDLE,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val bufferedPositionMs: Long? = null,
    val playbackRate: Float = 1f,
    val volume: Float = 1f,
    val muted: Boolean = false,
    val loop: Boolean = false,
    val updatedAtMs: Long = 0L,
    val trackId: String? = null,
    val errorMessage: String? = null,
) {
    fun toMap(): Map<String, Any?> = buildMap {
        put("status", status.wireName)
        put("positionMs", positionMs)
        put("durationMs", durationMs)
        if (bufferedPositionMs != null) put("bufferedPositionMs", bufferedPositionMs)
        put("playbackRate", playbackRate.toDouble())
        put("volume", volume.toDouble())
        put("muted", muted)
        put("loop", loop)
        put("updatedAtMs", updatedAtMs)
        if (trackId != null) put("trackId", trackId)
        if (errorMessage != null) put("errorMessage", errorMessage)
    }
}

interface MediaPlaybackListener {
    fun onAction(action: MediaPlaybackAction, positionMs: Long? = null, trackId: String? = null)
    fun onStateChanged(snapshot: MediaPlaybackSnapshot)
}

/** Platform media playback, MediaSession, and keep-alive engine owned by a capability lease. */
interface MediaPlaybackBackend {
    fun setListener(listener: MediaPlaybackListener?)
    fun setTrack(spec: MediaPlaybackTrackSpec): MediaPlaybackSnapshot
    fun setMetadata(patch: MediaPlaybackMetadataPatch): MediaPlaybackSnapshot
    fun play(positionMs: Long? = null): MediaPlaybackSnapshot
    fun pause(): MediaPlaybackSnapshot
    fun seekTo(positionMs: Long): MediaPlaybackSnapshot
    fun setVolume(volume: Float?, muted: Boolean?): MediaPlaybackSnapshot
    fun setPlaybackRate(rate: Float): MediaPlaybackSnapshot
    fun setLoop(loop: Boolean): MediaPlaybackSnapshot
    fun stop(): MediaPlaybackSnapshot
    fun getState(): MediaPlaybackSnapshot
    fun release()
}
