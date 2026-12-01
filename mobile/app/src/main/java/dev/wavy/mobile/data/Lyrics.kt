package dev.wavy.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Lyrics come from the same watch-next response that draws the player: the "Lyrics" tab carries
 * a browse id, and browsing it returns one description shelf of plain lines. They are unsynced
 * (YouTube Music only ships timing for some tracks), so the page presents them as they are.
 */
object Lyrics {
    data class Sheet(val lines: List<String>, val credit: String?)

    private const val Cap = 24
    private val cache = object : LinkedHashMap<String, Sheet>(Cap, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Sheet>?): Boolean =
            size > Cap
    }

    suspend fun fetch(videoId: String): Sheet? {
        synchronized(cache) { cache[videoId] }?.let { return it }
        val sheet = withContext(Dispatchers.IO) { load(videoId) } ?: return null
        synchronized(cache) { cache[videoId] = sheet }
        return sheet
    }

    private suspend fun load(videoId: String): Sheet? {
        val next = runCatching {
            Innertube.call("next", buildJsonObject { put("videoId", videoId) })
        }.getOrNull() ?: return null

        val browseId = lyricsTab(next) ?: return null
        val page = runCatching {
            Innertube.call("browse", buildJsonObject { put("browseId", browseId) })
        }.getOrNull() ?: return null

        val shelf = findFirst(page) { it.containsKey("musicDescriptionShelfRenderer") }
            ?.get("musicDescriptionShelfRenderer") as? JsonObject ?: return null

        val text = runs((shelf["description"] as? JsonObject)) ?: return null
        val lines = text.replace("\r\n", "\n")
            .split("\n")
            .map { it.trim() }
            .dropWhile { it.isEmpty() }
            .dropLastWhile { it.isEmpty() }
        if (lines.none { it.isNotEmpty() }) return null

        val credit = runs(shelf["footer"] as? JsonObject)?.trim()?.ifBlank { null }
        return Sheet(lines, credit)
    }

    /** The tab whose browse endpoint is a lyrics page, without reading the whole response. */
    private fun lyricsTab(root: JsonObject): String? {
        var found: String? = null
        walk(root) { node ->
            val tab = node["tabRenderer"] as? JsonObject ?: return@walk false
            val browse = ((tab["endpoint"] as? JsonObject)?.get("browseEndpoint")) as? JsonObject
                ?: return@walk false
            val pageType = ((browse["browseEndpointContextSupportedConfigs"] as? JsonObject)
                ?.get("browseEndpointContextMusicConfig") as? JsonObject)
                ?.string("pageType")
            if (pageType == "MUSIC_PAGE_TYPE_TRACK_LYRICS") {
                found = browse.string("browseId")
                return@walk true
            }
            false
        }
        return found
    }

    private fun findFirst(root: JsonObject, predicate: (JsonObject) -> Boolean): JsonObject? {
        var hit: JsonObject? = null
        walk(root) { node ->
            if (predicate(node)) {
                hit = node
                true
            } else {
                false
            }
        }
        return hit
    }

    /** Depth-first walk that stops as soon as the visitor says so. */
    private fun walk(node: JsonElement, visit: (JsonObject) -> Boolean): Boolean {
        when (node) {
            is JsonObject -> {
                if (visit(node)) return true
                node.values.forEach { if (walk(it, visit)) return true }
            }
            is JsonArray -> node.forEach { if (walk(it, visit)) return true }
            else -> Unit
        }
        return false
    }

    private fun runs(node: JsonObject?): String? {
        val runs = node?.get("runs") as? JsonArray ?: return null
        return runs.joinToString("") { run ->
            ((run as? JsonObject)?.get("text") as? JsonPrimitive)?.contentOrNull ?: ""
        }
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull
}