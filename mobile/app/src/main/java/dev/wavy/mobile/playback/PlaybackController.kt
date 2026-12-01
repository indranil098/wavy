package dev.wavy.mobile.playback

import android.content.ComponentName
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import dev.wavy.mobile.data.Innertube
import java.net.URLDecoder

/**
 * UI-side handle on the media session. The session service owns playback; this class only sends
 * commands and mirrors the state the screens draw.
 */
class PlaybackController(context: Context) {

    private val appContext = context.applicationContext

    var controller by mutableStateOf<MediaController?>(null)
        private set
    var isPlaying by mutableStateOf(false)
        private set
    var isLoading by mutableStateOf(false)
        private set
    var positionMs by mutableLongStateOf(0L)
        private set
    var durationMs by mutableLongStateOf(0L)
        private set
    var ended by mutableStateOf(false)
        private set

    fun connect() {
        if (controller != null) return
        val token = SessionToken(appContext, ComponentName(appContext, PlaybackService::class.java))
        val future = MediaController.Builder(appContext, token).buildAsync()
        future.addListener(
            {
                runCatching { controller = future.get() }
            },
            ContextCompat.getMainExecutor(appContext),
        )
    }

    fun sync() {
        val c = controller ?: return
        isPlaying = c.isPlaying
        isLoading = c.playbackState == androidx.media3.common.Player.STATE_BUFFERING
        positionMs = c.currentPosition.coerceAtLeast(0L)
        durationMs = c.duration.takeIf { it > 0 } ?: 0L
        ended = c.playbackState == androidx.media3.common.Player.STATE_ENDED
    }

    fun play(stream: String, hit: Innertube.Hit, art: String?) {
        val c = controller ?: return
        android.util.Log.i("WavyPlayback", "opening ${if (stream.startsWith("file:")) "local" else "remote"} ${hit.videoId}")
        val metadata = MediaMetadata.Builder()
            .setTitle(hit.title)
            .setArtist(hit.subtitle)
            .setArtworkUri(art?.let { android.net.Uri.parse(it) })
            .build()
        c.setMediaItem(
            MediaItem.Builder()
                .setMediaId(hit.videoId)
                .setUri(stream)
                .setMediaMetadata(metadata)
                .build(),
        )
        c.prepare()
        c.play()
    }

    /**
     * Hands the session the next track to blend into: the service loads it on its spare deck and
     * fades the two together. The session follows the incoming track from the start of the blend.
     */
    fun crossfade(stream: String, hit: Innertube.Hit, art: String?, fadeMs: Long): Boolean {
        val c = controller ?: return false
        val command = SessionCommand(PlaybackService.ActionCrossfade, android.os.Bundle.EMPTY)
        if (!c.isSessionCommandAvailable(command)) {
            android.util.Log.i("WavyPlayback", "crossfade command is not available on the session")
            return false
        }
        val args = android.os.Bundle().apply {
            putString(PlaybackService.ExtraStream, stream)
            putString(PlaybackService.ExtraId, hit.videoId)
            putString(PlaybackService.ExtraTitle, hit.title)
            putString(PlaybackService.ExtraArtist, hit.subtitle)
            putString(PlaybackService.ExtraArt, art)
            putLong(PlaybackService.ExtraFadeMs, fadeMs)
        }
        android.util.Log.i("WavyPlayback", "blending into ${hit.videoId} over ${fadeMs}ms")
        c.sendCustomCommand(command, args)
        return true
    }

    fun toggle() {
        val c = controller ?: return
        if (c.isPlaying) c.pause() else c.play()
    }

    fun seekTo(ms: Long) {
        controller?.seekTo(ms.coerceAtLeast(0L))
    }

    fun stop() {
        controller?.stop()
        controller?.clearMediaItems()
    }

    /** Album art for a resolved hit: the same thumbnail the list showed, at full size. */
    fun artworkFor(hit: Innertube.Hit): String? {
        val thumb = hit.thumb ?: return null
        return when {
            thumb.startsWith("https://") -> thumb
            thumb.startsWith("//") -> "https:" + thumb
            thumb.startsWith("/") -> "https://music.youtube.com" + thumb
            else -> URLDecoder.decode(thumb, "UTF-8")
        }
    }
}