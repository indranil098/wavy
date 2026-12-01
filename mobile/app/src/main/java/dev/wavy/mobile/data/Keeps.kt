package dev.wavy.mobile.data

import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

/**
 * Keeping a whole queue on the phone, one track at a time. KeepService holds the process in the
 * foreground for as long as this runs, so a run survives the app going to the background; this
 * object carries the work and the state the queue reads.
 */
object Keeps {
    var running by mutableStateOf(false)
        private set
    var done by mutableIntStateOf(0)
        private set
    var total by mutableIntStateOf(0)
        private set
    var failed by mutableIntStateOf(0)
        private set

    /** The track being written right now, or null between tracks. */
    var currentId by mutableStateOf<String?>(null)
        private set
    var currentTitle by mutableStateOf("")
        private set

    /** Told after every track, so the notification can follow along. */
    var onProgress: (() -> Unit)? = null

    private var stopRequested = false
    private var queued: List<Innertube.Hit> = emptyList()

    /** How many of these are not on the phone yet: what the button is offering to do. */
    fun pending(hits: List<Innertube.Hit>): Int = hits.count { it.videoId !in Downloads.keptIds }

    /** Hands the work to the service, which starts the run once it is in the foreground. */
    fun start(context: Context, hits: List<Innertube.Hit>) {
        if (running) return
        val todo = hits.filter { it.videoId !in Downloads.keptIds }
        if (todo.isEmpty()) return
        queued = todo
        KeepService.start(context)
    }

    fun takeQueued(): List<Innertube.Hit> = queued.also { queued = emptyList() }

    /** Runs to the end, or to the end of the track in flight after cancel(). */
    suspend fun run(hits: List<Innertube.Hit>) {
        stopRequested = false
        running = true
        done = 0
        failed = 0
        total = hits.size
        Log.i("WavyKeeps", "keeping ${hits.size} tracks")
        onProgress?.invoke()
        try {
            for (hit in hits) {
                if (stopRequested) break
                currentId = hit.videoId
                currentTitle = hit.title
                onProgress?.invoke()
                val stream = runCatching { Streams.resolveKeep(hit.videoId) }.getOrNull()
                var kept = stream != null && Downloads.save(hit, stream.url)
                if (!kept && stream != null && !stopRequested) {
                    // a phone connection drops a transfer every so often; the URL is good for
                    // minutes, so one more try is cheaper than a track the queue never got
                    Log.i("WavyKeeps", "retrying ${hit.videoId}")
                    delay(1500)
                    kept = Downloads.save(hit, stream.url)
                }
                if (kept) done++ else failed++
                Log.i("WavyKeeps", if (kept) "kept ${hit.videoId} ($done/$total)" else "could not keep ${hit.videoId}")
                onProgress?.invoke()
            }
        } finally {
            currentId = null
            currentTitle = ""
            running = false
            Log.i(
                "WavyKeeps",
                if (stopRequested) "stopped after $done" else "finished, $done kept, $failed missed",
            )
        }
    }

    /** Stops after the track in flight: a half-written file is worth less than a whole one. */
    fun cancel() {
        if (running) {
            stopRequested = true
            Log.i("WavyKeeps", "stop asked for")
        }
    }
}
