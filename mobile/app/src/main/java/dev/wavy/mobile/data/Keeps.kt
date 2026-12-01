package dev.wavy.mobile.data

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Keeping a whole queue on the phone, one track at a time. The work lives outside the screen on
 * purpose: closing the sheet or changing tabs must not cancel a download half way. The state is
 * observable, so the queue can say which track is being written without being told.
 */
object Keeps {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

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

    private var stopRequested = false

    /** How many of these are not on the phone yet: what the button is offering to do. */
    fun pending(hits: List<Innertube.Hit>): Int = hits.count { it.videoId !in Downloads.keptIds }

    fun start(hits: List<Innertube.Hit>) {
        if (running) return
        val todo = hits.filter { it.videoId !in Downloads.keptIds }
        if (todo.isEmpty()) return
        stopRequested = false
        running = true
        done = 0
        failed = 0
        total = todo.size
        Log.i("WavyKeeps", "keeping ${todo.size} of ${hits.size} tracks")
        scope.launch {
            for (hit in todo) {
                if (stopRequested) break
                currentId = hit.videoId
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
                Log.i("WavyKeeps", if (kept) "kept ${hit.videoId} (${done}/${total})" else "could not keep ${hit.videoId}")
            }
            currentId = null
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
