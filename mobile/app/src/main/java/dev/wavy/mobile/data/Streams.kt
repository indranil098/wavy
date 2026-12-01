package dev.wavy.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.StreamInfo
import java.io.IOException
import java.util.Locale

/** One playable audio track: the URL ExoPlayer streams, and what it is. */
data class ResolvedStream(
    val url: String,
    val mimeType: String,
    val bitrate: Int,
    val durationMs: Long,
)

/**
 * Stream resolution through NewPipeExtractor: it fetches the player response and runs YouTube's
 * signature deciphering locally, which is the piece youtubei.js gives the desktop app.
 */
object Streams {
    private val client = OkHttpClient.Builder().build()

    @Volatile
    private var started = false

    private fun start() {
        if (started) return
        synchronized(this) {
            if (started) return
            NewPipe.init(OkHttpDownloader(client), Localization.fromLocale(Locale.US))
            started = true
        }
    }

    /**
     * The last few resolved tracks, so skipping back and forth (and prefetching the next one)
     * does not pay for a fresh player response every time. Small on purpose: URLs expire.
     */
    private val cache = object : LinkedHashMap<String, ResolvedStream>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ResolvedStream>) = size > 12
    }

    suspend fun resolveCached(videoId: String): ResolvedStream {
        synchronized(cache) { cache[videoId] }?.let { return it }
        val stream = resolve(videoId)
        synchronized(cache) { cache[videoId] = stream }
        return stream
    }

    suspend fun resolve(videoId: String): ResolvedStream = withContext(Dispatchers.IO) {
        start()
        val info = try {
            StreamInfo.getInfo(ServiceList.YouTube, "https://music.youtube.com/watch?v=$videoId")
        } catch (t: Throwable) {
            throw IOException("resolve failed: ${t.javaClass.simpleName}: ${t.message}", t)
        }
        val audio = info.audioStreams
            .filter { it.isUrl && !it.content.isNullOrBlank() }
            .maxByOrNull { it.averageBitrate }
            ?: throw IOException("no playable audio stream")
        ResolvedStream(
            url = audio.content,
            mimeType = audio.format?.mimeType ?: "audio/mp4",
            bitrate = audio.averageBitrate,
            durationMs = if (info.duration > 0) info.duration * 1000 else 0L,
        )
    }

    private class OkHttpDownloader(private val client: OkHttpClient) : Downloader() {
        override fun execute(request: Request): Response {
            val body = request.dataToSend()?.toRequestBody(
                request.headers()["Content-Type"]?.firstOrNull()?.toMediaTypeOrNull(),
            )
            val builder = okhttp3.Request.Builder()
                .method(request.httpMethod(), body)
                .url(request.url())
            request.headers().forEach { (key, values) ->
                values.forEach { value -> builder.addHeader(key, value) }
            }
            client.newCall(builder.build()).execute().use { response ->
                return Response(
                    response.code,
                    response.message,
                    response.headers.toMultimap(),
                    response.body.string(),
                    request.url(),
                )
            }
        }
    }
}
