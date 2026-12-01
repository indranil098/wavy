package dev.wavy.mobile.playback

import android.content.Intent
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Owns the two ExoPlayer decks so audio keeps running with the app in the background, and so a
 * track can be blended into the next one instead of cut off. Only one deck is ever the session's
 * player: the one the listener is meant to be hearing. The other is either idle or the ghost of a
 * blend that is still fading out.
 */
class PlaybackService : MediaSessionService() {

    companion object {
        const val ActionCrossfade = "dev.wavy.mobile.CROSSFADE"
        const val ExtraStream = "stream"
        const val ExtraId = "id"
        const val ExtraTitle = "title"
        const val ExtraArtist = "artist"
        const val ExtraArt = "art"
        const val ExtraFadeMs = "fadeMs"

        /** 60 volume steps a second: finer than the ear can follow, cheap enough for the main thread. */
        private const val TickMs = 16L
        /** How long the incoming deck gets to buffer before the fade starts anyway. */
        private const val ReadyGraceMs = 2500L
    }

    private var session: MediaSession? = null
    private val decks = ArrayList<ExoPlayer>(2)
    private var activeIndex = 0
    private val handler = Handler(Looper.getMainLooper())

    private var mixing = false
    private var mixId: String? = null
    private var ghost: ExoPlayer? = null
    private var ticker: Runnable? = null
    private var fadeStartedAt = 0L
    private var fadeMs = 0L
    private var waitingForReady = false
    private var halfLogged = false

    private val audioManager: AudioManager? by lazy { getSystemService(AudioManager::class.java) }
    private var focusRequest: AudioFocusRequest? = null
    private var pausedByFocus = false

    private val active: ExoPlayer?
        get() = decks.getOrNull(activeIndex)

    private val idle: ExoPlayer?
        get() = decks.getOrNull(1 - activeIndex)

    override fun onCreate() {
        super.onCreate()
        val attributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()
        repeat(2) {
            // Focus is asked for once, by the service, while either deck plays: two players asking
            // for it themselves would steal it from each other mid-blend.
            val deck = ExoPlayer.Builder(this)
                .setAudioAttributes(attributes, false)
                .setHandleAudioBecomingNoisy(true)
                .build()
            deck.addListener(focusSync)
            decks += deck
        }
        session = MediaSession.Builder(this, decks[0]).setCallback(callback).build()
    }

    private val focusSync = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (decks.any { it.isPlaying }) requestFocus() else abandonFocus()
        }
    }

    private val callback = object : MediaSession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(SessionCommand(ActionCrossfade, Bundle.EMPTY))
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(commands)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            val code = if (customCommand.customAction == ActionCrossfade && startMix(args)) {
                SessionResult.RESULT_SUCCESS
            } else {
                SessionResult.RESULT_ERROR_INVALID_STATE
            }
            return Futures.immediateFuture(SessionResult(code))
        }
    }

    /**
     * Puts the incoming track on the idle deck at silence and hands the session to it, so the
     * notification names the track the listener is moving towards. The outgoing deck keeps
     * playing while the two curves swap.
     */
    private fun startMix(args: Bundle): Boolean {
        val stream = args.getString(ExtraStream) ?: return false
        val session = session ?: return false
        if (decks.size < 2) return false
        finishMix()
        val outgoing = active ?: return false
        val incoming = idle ?: return false
        val id = args.getString(ExtraId).orEmpty()

        val metadata = MediaMetadata.Builder()
            .setTitle(args.getString(ExtraTitle).orEmpty())
            .setArtist(args.getString(ExtraArtist).orEmpty())
            .setArtworkUri(args.getString(ExtraArt)?.let { android.net.Uri.parse(it) })
            .build()
        incoming.setMediaItem(
            MediaItem.Builder()
                .setMediaId(id)
                .setUri(stream)
                .setMediaMetadata(metadata)
                .build(),
        )
        incoming.volume = 0f
        incoming.prepare()
        incoming.play()

        activeIndex = 1 - activeIndex
        session.setPlayer(incoming)

        mixing = true
        halfLogged = false
        mixId = id
        ghost = outgoing
        fadeMs = args.getLong(ExtraFadeMs, 8000L).coerceIn(1500L, 20000L)
        waitingForReady = true
        Log.i("WavyMix", "fade into $id over ${fadeMs}ms, ghost ${outgoing.currentMediaItem?.mediaId}")
        fadeStartedAt = System.nanoTime()
        val step = object : Runnable {
            override fun run() = tick()
        }
        ticker = step
        handler.post(step)
        return true
    }

    private fun tick() {
        val incoming = active
        val outgoing = ghost
        if (!mixing || incoming == null || outgoing == null) return

        // The listener moved on (paused, picked another track, stopped): end the blend at once and
        // let whatever they asked for happen.
        if (incoming.currentMediaItem?.mediaId != mixId || incoming.playbackState == Player.STATE_IDLE) {
            finishMix()
            return
        }
        if (!incoming.playWhenReady) {
            finishMix()
            return
        }

        val now = System.nanoTime()
        if (waitingForReady) {
            val waited = (now - fadeStartedAt) / 1_000_000.0
            if (incoming.playbackState != Player.STATE_READY && waited < ReadyGraceMs) {
                handler.postDelayed(ticker ?: return, TickMs)
                return
            }
            waitingForReady = false
            fadeStartedAt = now
        }

        val progress = (((now - fadeStartedAt) / 1_000_000.0) / fadeMs).coerceIn(0.0, 1.0)
        // Equal power, so the sum of the two decks keeps the same loudness through the middle.
        incoming.volume = sin(progress * PI / 2).toFloat()
        outgoing.volume = cos(progress * PI / 2).toFloat()
        if (!halfLogged && progress >= 0.5) {
            halfLogged = true
            Log.i("WavyMix", "half way: ghost playing=${outgoing.isPlaying}, incoming playing=${incoming.isPlaying}")
        }
        if (progress >= 1.0) {
            finishMix()
        } else {
            handler.postDelayed(ticker ?: return, TickMs)
        }
    }

    /** Ends a blend wherever it is: the ghost goes quiet and is put away, the incoming keeps playing. */
    private fun finishMix() {
        if (mixing) Log.i("WavyMix", "fade done, ${active?.currentMediaItem?.mediaId} keeps playing")
        mixing = false
        waitingForReady = false
        mixId = null
        ticker?.let { handler.removeCallbacks(it) }
        ticker = null
        ghost?.let { deck ->
            deck.volume = 0f
            if (deck.playbackState != Player.STATE_IDLE) {
                deck.pause()
                deck.stop()
                deck.clearMediaItems()
            }
        }
        ghost = null
        active?.volume = 1f
        if (decks.none { it.isPlaying }) abandonFocus()
    }

    private fun stopEverything() {
        finishMix()
        decks.forEach { deck ->
            if (deck.playbackState != Player.STATE_IDLE) {
                deck.pause()
                deck.stop()
                deck.clearMediaItems()
            }
            deck.volume = 1f
        }
    }

    private fun requestFocus() {
        val manager = audioManager ?: return
        val request = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build(),
            )
            .setOnAudioFocusChangeListener { change -> onFocusChange(change) }
            .build()
            .also { focusRequest = it }
        manager.requestAudioFocus(request)
    }

    private fun abandonFocus() {
        pausedByFocus = false
        val request = focusRequest ?: return
        audioManager?.abandonAudioFocusRequest(request)
    }

    private fun onFocusChange(change: Int) {
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                pausedByFocus = false
                stopEverything()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK,
            -> {
                val player = session?.player
                if (player != null && player.isPlaying) {
                    pausedByFocus = true
                    player.pause()
                }
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                if (pausedByFocus) {
                    pausedByFocus = false
                    session?.player?.play()
                }
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = session?.player
        val playing = (player != null && player.playWhenReady && player.mediaItemCount > 0) ||
            decks.any { it.playWhenReady && it.mediaItemCount > 0 }
        if (!playing) {
            stopEverything()
            stopSelf()
        }
    }

    override fun onDestroy() {
        finishMix()
        session?.release()
        session = null
        decks.forEach { it.removeListener(focusSync); it.release() }
        decks.clear()
        abandonFocus()
        super.onDestroy()
    }
}
