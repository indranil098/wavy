package dev.wavy.mobile.data

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Tracks kept on this phone. A download is the resolved audio stream, written as it arrives; the
 * player then opens the file and never asks the network again. A preferences file holds the
 * metadata, the files themselves live under files/kept.
 */
object Downloads {
    private const val Store = "wavy_downloads"
    private const val Key = "kept"

    @Volatile private var prefs: SharedPreferences? = null
    @Volatile private var root: File? = null

    /**
     * What is on the phone right now, as state: the queue marks its rows from here instead of
     * parsing the preferences file once per row per frame.
     */
    var keptIds by mutableStateOf<Set<String>>(emptySet())
        private set

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    fun init(context: Context) {
        val app = context.applicationContext
        prefs = app.getSharedPreferences(Store, Context.MODE_PRIVATE)
        val dir = File(app.filesDir, "kept").apply { mkdirs() }
        // halves of downloads that never finished are not worth keeping
        dir.listFiles { file -> file.name.endsWith(".part") }?.forEach { it.delete() }
        root = dir
        keptIds = all().map { it.videoId }.toSet()
    }

    /** Only entries whose file is still on disk: a listing can never point at nothing. */
    fun all(): List<Innertube.Hit> = read()
        .filter { File(root, it.file).isFile }
        .map { it.hit }

    fun bytes(): Long = read().sumOf { it.size }

    fun has(videoId: String): Boolean = videoId in keptIds

    /** The file for a track, but only if it is still there and not empty. */
    fun fileFor(videoId: String): File? {
        val entry = read().firstOrNull { it.hit.videoId == videoId } ?: return null
        val file = File(root, entry.file)
        return file.takeIf { it.isFile && it.length() > 0 }
    }

    suspend fun save(hit: Innertube.Hit, remoteUrl: String): Boolean = withContext(Dispatchers.IO) {
        val dir = root ?: return@withContext false
        val name = hit.videoId + extension(remoteUrl)
        val partial = File(dir, "$name.part")
        val target = File(dir, name)
        try {
            val request = Request.Builder().url(remoteUrl).build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("download answered HTTP ${response.code}")
                response.body.byteStream().use { input ->
                    partial.outputStream().use { output -> input.copyTo(output, 256 * 1024) }
                }
            }
            if (partial.length() == 0L) throw IOException("the download came back empty")
            if (target.exists()) target.delete()
            if (!partial.renameTo(target)) throw IOException("could not keep the file")
        } catch (t: Throwable) {
            partial.delete()
            android.util.Log.i(
                "WavyKeeps",
                "keep failed for ${hit.videoId}: ${t.javaClass.simpleName}: ${t.message}",
            )
            return@withContext false
        }
        val entry = Entry(hit, name, target.length())
        write(listOf(entry) + read().filterNot { it.hit.videoId == hit.videoId })
        keptIds = keptIds + hit.videoId
        LibraryRevision.bump()
        true
    }

    fun remove(videoId: String) {
        val entries = read()
        val entry = entries.firstOrNull { it.hit.videoId == videoId } ?: return
        root?.let { File(it, entry.file).delete() }
        write(entries.filterNot { it.hit.videoId == videoId })
        keptIds = keptIds - videoId
        LibraryRevision.bump()
    }

    private data class Entry(val hit: Innertube.Hit, val file: String, val size: Long)

    private fun read(): List<Entry> {
        val raw = prefs?.getString(Key, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            buildList {
                for (i in 0 until array.length()) {
                    val row = array.getJSONObject(i)
                    val id = row.optString("id")
                    val file = row.optString("file")
                    if (id.isBlank() || file.isBlank()) continue
                    add(
                        Entry(
                            hit = Innertube.Hit(
                                videoId = id,
                                title = row.optString("title"),
                                subtitle = row.optString("subtitle"),
                                duration = row.optString("duration").ifBlank { null },
                                thumb = row.optString("thumb").ifBlank { null },
                            ),
                            file = file,
                            size = row.optLong("size", 0L),
                        ),
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun write(entries: List<Entry>) {
        val array = JSONArray()
        entries.forEach { entry ->
            array.put(
                JSONObject()
                    .put("id", entry.hit.videoId)
                    .put("title", entry.hit.title)
                    .put("subtitle", entry.hit.subtitle)
                    .put("duration", entry.hit.duration ?: "")
                    .put("thumb", entry.hit.thumb ?: "")
                    .put("file", entry.file)
                    .put("size", entry.size),
            )
        }
        prefs?.edit()?.putString(Key, array.toString())?.apply()
    }

    /** Media3 sniffs the container, so the name only has to look plausible. */
    private fun extension(url: String): String {
        val ext = url.substringBefore('?').substringAfterLast('.', "")
        return if (ext.length in 2..5 && ext.all { it.isLetterOrDigit() }) ".$ext" else ".m4a"
    }
}