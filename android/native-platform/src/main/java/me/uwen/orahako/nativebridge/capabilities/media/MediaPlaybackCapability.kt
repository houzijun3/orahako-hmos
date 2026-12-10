package me.uwen.orahako.nativebridge.capabilities.media

import me.uwen.orahako.nativebridge.NativeCapability
import me.uwen.orahako.nativebridge.NativeCapabilityBinding
import me.uwen.orahako.nativebridge.NativeCapabilityHost
import me.uwen.orahako.nativebridge.NativeHostApp
import me.uwen.orahako.nativebridge.NativeInvokeResult
import java.net.URI

/**
 * Android native background audio playback, `MediaSession`, and `MediaStyle`
 * foreground keep-alive capability (`native.media-playback@1`).
 */
class MediaPlaybackCapability internal constructor(
    private val host: NativeCapabilityHost,
    override val config: Map<String, Any?>,
    private val deepLinkSchemeProvider: () -> String,
    private val backendFactory: () -> MediaPlaybackBackend,
) : NativeCapability {

    constructor(host: NativeCapabilityHost, config: Map<String, Any?>) : this(
        host = host,
        config = config,
        deepLinkSchemeProvider = { NativeHostApp.deepLinkScheme(host.context) },
        backendFactory = { AndroidMediaPlaybackBackend(host.context) },
    )

    override val id: String = ID
    override val version: Int = VERSION
    override val methods: Set<String> = setOf(
        METHOD_SET_TRACK,
        METHOD_SET_METADATA,
        METHOD_PLAY,
        METHOD_PAUSE,
        METHOD_SEEK_TO,
        METHOD_SET_VOLUME,
        METHOD_SET_PLAYBACK_RATE,
        METHOD_SET_LOOP,
        METHOD_GET_STATE,
        METHOD_STOP,
    )

    override fun bind(): NativeCapabilityBinding = Binding(backendFactory())

    private inner class Binding(
        private val backend: MediaPlaybackBackend,
    ) : NativeCapabilityBinding {

        private val lock = Any()
        private var released = false

        init {
            backend.setListener(
                object : MediaPlaybackListener {
                    override fun onAction(
                        action: MediaPlaybackAction,
                        positionMs: Long?,
                        trackId: String?,
                    ) {
                        val active = synchronized(lock) { !released }
                        if (!active) return
                        val data = buildMap<String, Any?> {
                            put("action", action.wireName)
                            if (positionMs != null) put("positionMs", positionMs)
                            if (trackId != null) put("trackId", trackId)
                        }
                        host.emit(ID, EVENT_ACTION, data)
                    }

                    override fun onStateChanged(snapshot: MediaPlaybackSnapshot) {
                        val active = synchronized(lock) { !released }
                        if (!active) return
                        host.emit(ID, EVENT_STATE, snapshot.toMap())
                    }
                },
            )
        }

        override fun invoke(
            method: String,
            payload: Map<String, Any?>,
            result: NativeInvokeResult,
        ) {
            val isReleased = synchronized(lock) { released }
            if (isReleased) {
                result.reject("Media playback binding has been released")
                return
            }

            try {
                val snapshot = when (method) {
                    METHOD_SET_TRACK -> backend.setTrack(parseTrackSpec(payload))
                    METHOD_SET_METADATA -> backend.setMetadata(parseMetadataPatch(payload))
                    METHOD_PLAY -> backend.play(parseOptionalNonNegativeLong(payload["positionMs"], "positionMs"))
                    METHOD_PAUSE -> backend.pause()
                    METHOD_SEEK_TO -> backend.seekTo(
                        parseOptionalNonNegativeLong(payload["positionMs"], "positionMs")
                            ?: throw IllegalArgumentException("positionMs is required"),
                    )
                    METHOD_SET_VOLUME -> backend.setVolume(
                        parseOptionalVolume(payload["volume"]),
                        parseOptionalBoolean(payload["muted"], "muted"),
                    )
                    METHOD_SET_PLAYBACK_RATE -> backend.setPlaybackRate(
                        parsePositiveRate(payload["playbackRate"]),
                    )
                    METHOD_SET_LOOP -> backend.setLoop(
                        parseOptionalBoolean(payload["loop"], "loop")
                            ?: throw IllegalArgumentException("loop is required"),
                    )
                    METHOD_GET_STATE -> backend.getState()
                    METHOD_STOP -> backend.stop()
                    else -> throw IllegalArgumentException("Unsupported method: $method")
                }
                result.resolve(snapshot.toMap())
            } catch (error: IllegalArgumentException) {
                result.reject(error.message ?: "Invalid media playback argument", error)
            } catch (error: Exception) {
                result.reject(error.message ?: "Media playback operation failed", error)
            }
        }

        override fun release() {
            synchronized(lock) {
                if (released) return
                released = true
            }
            backend.setListener(null)
            backend.release()
        }
    }

    private fun parseTrackSpec(payload: Map<String, Any?>): MediaPlaybackTrackSpec {
        val rawUrl = payload["url"]
        val url = (rawUrl as? String)?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw IllegalArgumentException("url must be a non-empty http(s) string")
        validateHttpUrl(url)

        val artworkUrl = parseOptionalHttpUrl(payload["artworkUrl"], "artworkUrl")
        val headers = parseHeaders(payload["headers"], "headers")
        val artworkHeaders = if (payload.containsKey("artworkHeaders") && payload["artworkHeaders"] != null) {
            parseHeaders(payload["artworkHeaders"], "artworkHeaders")
        } else {
            null
        }
        val title = (payload["title"] as? String)?.trim().orEmpty()
        val artist = (payload["artist"] as? String)?.trim().orEmpty()
        val album = (payload["album"] as? String)?.trim().orEmpty()
        val trackId = (payload["trackId"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
        val durationMs = parseOptionalNonNegativeLong(payload["durationMs"], "durationMs") ?: 0L
        val positionMs = parseOptionalNonNegativeLong(payload["positionMs"], "positionMs")
        val playing = parseOptionalBoolean(payload["playing"], "playing") ?: true
        val loop = parseOptionalBoolean(payload["loop"], "loop") ?: false
        val playbackRate = payload["playbackRate"]?.let(::parsePositiveRate) ?: 1f
        val volume = parseOptionalVolume(payload["volume"]) ?: 1f
        val muted = parseOptionalBoolean(payload["muted"], "muted") ?: false
        val canNext = parseOptionalBoolean(payload["canNext"], "canNext") ?: false
        val canPrevious = parseOptionalBoolean(payload["canPrevious"], "canPrevious") ?: false
        val canSeek = parseOptionalBoolean(payload["canSeek"], "canSeek") ?: false
        val deepLink = parseOptionalDeepLink(payload["deepLink"])
        val extras = parseExtras(payload["extras"]) ?: emptyMap()

        return MediaPlaybackTrackSpec(
            trackId = trackId,
            url = url,
            headers = headers,
            title = title,
            artist = artist,
            album = album,
            artworkUrl = artworkUrl,
            artworkHeaders = artworkHeaders,
            durationMs = durationMs,
            positionMs = positionMs,
            playing = playing,
            loop = loop,
            playbackRate = playbackRate,
            volume = volume,
            muted = muted,
            canNext = canNext,
            canPrevious = canPrevious,
            canSeek = canSeek,
            deepLink = deepLink,
            extras = extras,
        )
    }

    private fun parseMetadataPatch(payload: Map<String, Any?>): MediaPlaybackMetadataPatch {
        val hasTrackId = payload.containsKey("trackId")
        val trackId = if (hasTrackId) {
            val raw = payload["trackId"]
            when (raw) {
                null -> null
                is String -> raw.trim().takeIf { it.isNotEmpty() }
                else -> throw IllegalArgumentException("trackId must be a string or null")
            }
        } else {
            null
        }
        val hasArtwork = payload.containsKey("artworkUrl")
        val artworkUrl = if (hasArtwork) parseOptionalHttpUrl(payload["artworkUrl"], "artworkUrl") else null
        val hasArtworkHeaders = payload.containsKey("artworkHeaders")
        val artworkHeaders = if (hasArtworkHeaders) {
            val raw = payload["artworkHeaders"]
            if (raw == null) null else parseHeaders(raw, "artworkHeaders")
        } else {
            null
        }
        val hasDeepLink = payload.containsKey("deepLink")
        val deepLink = if (hasDeepLink) parseOptionalDeepLink(payload["deepLink"]) else null
        val extras = if (payload.containsKey("extras")) parseExtras(payload["extras"]) else null

        return MediaPlaybackMetadataPatch(
            trackId = trackId,
            hasTrackId = hasTrackId,
            title = (payload["title"] as? String)?.trim(),
            artist = (payload["artist"] as? String)?.trim(),
            album = (payload["album"] as? String)?.trim(),
            artworkUrl = artworkUrl,
            hasArtworkUrl = hasArtwork,
            artworkHeaders = artworkHeaders,
            hasArtworkHeaders = hasArtworkHeaders,
            durationMs = parseOptionalNonNegativeLong(payload["durationMs"], "durationMs"),
            canNext = parseOptionalBoolean(payload["canNext"], "canNext"),
            canPrevious = parseOptionalBoolean(payload["canPrevious"], "canPrevious"),
            canSeek = parseOptionalBoolean(payload["canSeek"], "canSeek"),
            deepLink = deepLink,
            hasDeepLink = hasDeepLink,
            extras = extras,
        )
    }

    private fun parseOptionalHttpUrl(value: Any?, field: String): String? {
        if (value == null) return null
        val text = (value as? String)?.trim()
            ?: throw IllegalArgumentException("$field must be a string or null")
        if (text.isEmpty()) return null
        validateHttpUrl(text)
        return text
    }

    private fun validateHttpUrl(url: String) {
        val scheme = runCatching { URI(url).scheme?.lowercase() }.getOrNull()
        if (scheme != "http" && scheme != "https") {
            throw IllegalArgumentException("Only http and https media URLs are supported")
        }
    }

    private fun parseOptionalDeepLink(value: Any?): String? {
        if (value == null) return null
        val text = (value as? String)?.trim()
            ?: throw IllegalArgumentException("deepLink must be a string or null")
        if (text.isEmpty()) return null
        val scheme = runCatching { URI(text).scheme?.lowercase() }.getOrNull()
        val expectedScheme = deepLinkSchemeProvider().lowercase()
        if (scheme != expectedScheme) {
            throw IllegalArgumentException("deepLink must use host scheme '$expectedScheme'")
        }
        return text
    }

    private fun parseHeaders(value: Any?, field: String): Map<String, String> {
        if (value == null) return emptyMap()
        val raw = value as? Map<*, *>
            ?: throw IllegalArgumentException("$field must be a key-value map")
        return buildMap(raw.size) {
            for ((k, v) in raw) {
                val key = (k as? String)?.trim()?.takeIf { it.isNotEmpty() }
                    ?: throw IllegalArgumentException("Header names must be non-empty strings")
                val headerValue = v as? String
                    ?: throw IllegalArgumentException("Header values must be strings")
                put(key, headerValue)
            }
        }
    }

    private fun parseExtras(value: Any?): Map<String, String?>? {
        if (value == null) return null
        val raw = value as? Map<*, *>
            ?: throw IllegalArgumentException("extras must be a key-value map")
        if (raw.size > MAX_EXTRA_KEYS) {
            throw IllegalArgumentException("extras cannot exceed $MAX_EXTRA_KEYS entries")
        }
        return buildMap(raw.size) {
            for ((k, v) in raw) {
                val key = (k as? String)?.trim()?.takeIf { it.isNotEmpty() && it.length <= MAX_EXTRA_KEY_LENGTH }
                    ?: throw IllegalArgumentException("Extra keys must be non-empty strings up to $MAX_EXTRA_KEY_LENGTH chars")
                if (key.startsWith("android.media.metadata.")) {
                    throw IllegalArgumentException("Extra key '$key' cannot overwrite standard MediaMetadata fields")
                }
                when (v) {
                    null -> put(key, null)
                    is String -> put(key, v.ifEmpty { null })
                    else -> throw IllegalArgumentException("Extra values must be strings or null")
                }
            }
        }
    }

    private fun parseOptionalNonNegativeLong(value: Any?, field: String): Long? {
        if (value == null) return null
        val number = value as? Number
            ?: throw IllegalArgumentException("$field must be a non-negative number")
        val doubleVal = number.toDouble()
        if (!doubleVal.isFinite() || doubleVal < 0.0) {
            throw IllegalArgumentException("$field must be a non-negative number")
        }
        return doubleVal.toLong()
    }

    private fun parseOptionalVolume(value: Any?): Float? {
        if (value == null) return null
        val number = value as? Number
            ?: throw IllegalArgumentException("volume must be a finite number")
        val doubleVal = number.toDouble()
        if (!doubleVal.isFinite()) {
            throw IllegalArgumentException("volume must be a finite number")
        }
        return doubleVal.coerceIn(0.0, 1.0).toFloat()
    }

    private fun parsePositiveRate(value: Any?): Float {
        val number = value as? Number
            ?: throw IllegalArgumentException("playbackRate must be a positive finite number")
        val doubleVal = number.toDouble()
        if (!doubleVal.isFinite() || doubleVal <= 0.0) {
            throw IllegalArgumentException("playbackRate must be a positive finite number")
        }
        return doubleVal.coerceIn(0.25, 4.0).toFloat()
    }

    private fun parseOptionalBoolean(value: Any?, field: String): Boolean? {
        if (value == null) return null
        return value as? Boolean ?: throw IllegalArgumentException("$field must be a boolean")
    }

    companion object {
        const val ID = "native.media-playback"
        const val VERSION = 1

        const val METHOD_SET_TRACK = "setTrack"
        const val METHOD_SET_METADATA = "setMetadata"
        const val METHOD_PLAY = "play"
        const val METHOD_PAUSE = "pause"
        const val METHOD_SEEK_TO = "seekTo"
        const val METHOD_SET_VOLUME = "setVolume"
        const val METHOD_SET_PLAYBACK_RATE = "setPlaybackRate"
        const val METHOD_SET_LOOP = "setLoop"
        const val METHOD_GET_STATE = "getState"
        const val METHOD_STOP = "stop"

        const val EVENT_ACTION = "action"
        const val EVENT_STATE = "state"

        private const val MAX_EXTRA_KEYS = 16
        private const val MAX_EXTRA_KEY_LENGTH = 64
    }
}
