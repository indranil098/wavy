package dev.wavy.mobile.data

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

private const val Store = "wavy_history"

/**
 * Bumped on every write, and read during composition by the Library. That is what keeps the
 * screen current without a reload timer when a track is liked from the player.
 */
object LibraryRevision {
    var value by mutableIntStateOf(0)
        private set

    internal fun bump() {
        value++
    }
}

@Volatile private var prefs: SharedPreferences? = null

/** Opens the one file behind the library. Called once, from the activity. */
fun initLibrary(context: Context) {
    prefs = context.applicationContext.getSharedPreferences(Store, Context.MODE_PRIVATE)
}

private fun readList(key: String): List<Innertube.Hit> {
    val raw = prefs?.getString(key, null) ?: return emptyList()
    return runCatching {
        val array = JSONArray(raw)
        buildList {
            for (i in 0 until array.length()) {
                val row = array.getJSONObject(i)
                add(
                    Innertube.Hit(
                        videoId = row.optString("id"),
                        title = row.optString("title"),
                        subtitle = row.optString("subtitle"),
                        duration = row.optString("duration").ifBlank { null },
                        thumb = row.optString("thumb").ifBlank { null },
                    ),
                )
            }
        }.filter { it.videoId.isNotBlank() && it.title.isNotBlank() }
    }.getOrDefault(emptyList())
}

private fun writeList(key: String, list: List<Innertube.Hit>) {
    val array = JSONArray()
    list.forEach { hit ->
        array.put(
            JSONObject()
                .put("id", hit.videoId)
                .put("title", hit.title)
                .put("subtitle", hit.subtitle)
                .put("duration", hit.duration ?: "")
                .put("thumb", hit.thumb ?: ""),
        )
    }
    prefs?.edit()?.putString(key, array.toString())?.apply()
}

/**
 * What has been played on this phone. Small enough that a preferences file is the right tool:
 * fifty rows, newest first, rewritten on each change.
 */
object History {
    private const val Key = "played"
    private const val Cap = 50

    fun recent(): List<Innertube.Hit> = readList(Key)

    fun record(hit: Innertube.Hit) {
        if (hit.videoId.isBlank() || hit.title.isBlank()) return
        writeList(Key, (listOf(hit) + recent().filterNot { it.videoId == hit.videoId }).take(Cap))
        LibraryRevision.bump()
    }

    fun clear() {
        prefs?.edit()?.remove(Key)?.apply()
        LibraryRevision.bump()
    }
}

/** The tracks someone tapped the heart on. Capped like the history, newest first. */
object Likes {
    private const val Key = "liked"
    private const val Cap = 100

    fun all(): List<Innertube.Hit> = readList(Key)

    fun isLiked(videoId: String): Boolean = all().any { it.videoId == videoId }

    /** Returns true when the track is liked after the call. */
    fun toggle(hit: Innertube.Hit): Boolean {
        val liked = all()
        val nowLiked = if (liked.any { it.videoId == hit.videoId }) {
            writeList(Key, liked.filterNot { it.videoId == hit.videoId })
            false
        } else {
            writeList(Key, (listOf(hit) + liked).take(Cap))
            true
        }
        LibraryRevision.bump()
        return nowLiked
    }
}