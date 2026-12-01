package dev.wavy.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * The smallest honest slice of the desktop provider layer: an unauthenticated WEB_REMIX
 * request. No PO token and no cookies yet, so this is the catalogue only — stream URLs come
 * from NewPipeExtractor in [Streams].
 */
object Innertube {
    private const val CLIENT_NAME = "WEB_REMIX"
    private const val CLIENT_ID = "67"
    private const val CLIENT_VERSION = "1.20250219.01.00"

    data class Hit(
        val videoId: String,
        val title: String,
        val subtitle: String,
        val duration: String?,
        val thumb: String?,
    )

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun search(query: String, limit: Int = 20): List<Hit> = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            put("context", buildJsonObject {
                put("client", buildJsonObject {
                    put("clientName", CLIENT_NAME)
                    put("clientVersion", CLIENT_VERSION)
                    put("hl", "en")
                    put("gl", "US")
                })
            })
            put("query", query)
        }.toString()

        val request = Request.Builder()
            .url("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
            .post(payload.toRequestBody(jsonType))
            .header("User-Agent", DESKTOP_UA)
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("X-YouTube-Client-Name", CLIENT_ID)
            .header("X-YouTube-Client-Version", CLIENT_VERSION)
            .build()

        client.newCall(request).execute().use { response ->
            val body = response.body.string()
            if (!response.isSuccessful) {
                throw IOException("YouTube Music answered HTTP ${response.code}")
            }
            val renderers = mutableListOf<JsonObject>()
            collectRenderers(json.parseToJsonElement(body), renderers)
            renderers.mapNotNull(::toHit).distinctBy { it.videoId }.take(limit)
        }
    }

    /**
     * One InnerTube call with the same client and headers as [search], for the endpoints that
     * only need a body: next (tabs), browse (lyrics), and their continuations.
     */
    suspend fun call(path: String, body: JsonObject): JsonObject = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            put("context", buildJsonObject {
                put("client", buildJsonObject {
                    put("clientName", CLIENT_NAME)
                    put("clientVersion", CLIENT_VERSION)
                    put("hl", "en")
                    put("gl", "US")
                })
            })
            body.forEach { (key, value) -> put(key, value) }
        }.toString()

        val request = Request.Builder()
            .url("https://music.youtube.com/youtubei/v1/$path?prettyPrint=false")
            .post(payload.toRequestBody(jsonType))
            .header("User-Agent", DESKTOP_UA)
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("X-YouTube-Client-Name", CLIENT_ID)
            .header("X-YouTube-Client-Version", CLIENT_VERSION)
            .build()

        client.newCall(request).execute().use { response ->
            val text = response.body.string()
            if (!response.isSuccessful) throw IOException("YouTube Music answered HTTP ${response.code}")
            json.parseToJsonElement(text) as? JsonObject
                ?: throw IOException("YouTube Music answered with no body")
        }
    }

    private fun collectRenderers(element: JsonElement, out: MutableList<JsonObject>) {
        when (element) {
            is JsonObject -> {
                (element["musicResponsiveListItemRenderer"] as? JsonObject)?.let(out::add)
                element.values.forEach { collectRenderers(it, out) }
            }
            is JsonArray -> element.forEach { collectRenderers(it, out) }
            else -> Unit
        }
    }

    private fun toHit(raw: JsonObject): Hit? {
        val videoId = (raw["playlistItemData"] as? JsonObject)?.string("videoId")
            ?: findWatchId(raw)
            ?: return null
        val columns = raw["flexColumns"] as? JsonArray ?: return null
        val title = flexText(columns.getOrNull(0))?.trim().orEmpty()
        if (title.isBlank()) return null
        val subtitle = flexText(columns.getOrNull(1)).orEmpty()
        val duration = ((raw["fixedColumns"] as? JsonArray)?.firstOrNull() as? JsonObject)
            ?.get("musicResponsiveListItemFixedColumnRenderer").obj()
            ?.get("text").obj()
            ?.runsText()
            ?.takeIf { it.matches(Regex("""\d{1,2}(:\d{2}){1,2}""")) }
        val thumbs = (raw["thumbnail"] as? JsonObject)
            ?.get("musicThumbnailRenderer").obj()
            ?.get("thumbnail").obj()
            ?.get("thumbnails") as? JsonArray
        val thumb = thumbs.orEmpty()
            .mapNotNull { (it as? JsonObject)?.string("url") }
            .lastOrNull { it.startsWith("https://") }
        return Hit(videoId, title, cleanSubtitle(subtitle), duration, thumb)
    }

    private fun findWatchId(element: JsonElement): String? {
        when (element) {
            is JsonObject -> {
                (element["watchEndpoint"] as? JsonObject)?.string("videoId")?.let { return it }
                element.values.forEach { kid -> findWatchId(kid)?.let { return it } }
            }
            is JsonArray -> element.forEach { kid -> findWatchId(kid)?.let { return it } }
            else -> Unit
        }
        return null
    }

    private fun cleanSubtitle(raw: String): String {
        if (raw.isBlank()) return ""
        return raw.split("•")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .filterNot {
                it.equals("Song", ignoreCase = true) ||
                    it.equals("Video", ignoreCase = true) ||
                    it.matches(Regex("""\d{4}"""))
            }
            .distinct()
            .joinToString(" · ")
    }

    private fun JsonElement?.obj(): JsonObject? = this as? JsonObject

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.runsText(): String =
        (this["runs"] as? JsonArray)?.joinToString("") { run ->
            ((run as? JsonObject)?.get("text") as? JsonPrimitive)?.contentOrNull ?: ""
        } ?: ""

    private fun flexText(column: JsonElement?): String? {
        val text = (column as? JsonObject)
            ?.get("musicResponsiveListItemFlexColumnRenderer").obj()
            ?.get("text").obj() ?: return null
        return text.runsText().ifBlank { text.string("simpleText") }
    }

    private const val DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
}