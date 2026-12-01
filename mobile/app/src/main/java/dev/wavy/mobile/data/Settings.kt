package dev.wavy.mobile.data

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * The two decisions AutoMix needs from the listener: whether to blend at all, and how long the
 * blend runs. Kept in preferences so the answer outlives the process, and in Compose state so
 * the switch moves the moment it is flicked.
 */
object Settings {
    private const val Store = "wavy_settings"
    private const val AutoMixKey = "automix"
    private const val FadeKey = "fade_seconds"

    private var prefs: SharedPreferences? = null

    var autoMix by mutableStateOf(true)
        private set

    var fadeSec by mutableIntStateOf(9)
        private set

    fun init(context: Context) {
        val store = context.applicationContext.getSharedPreferences(Store, Context.MODE_PRIVATE)
        prefs = store
        autoMix = store.getBoolean(AutoMixKey, true)
        fadeSec = store.getInt(FadeKey, 9).coerceIn(MinFade, MaxFade)
    }

    fun setMix(on: Boolean) {
        autoMix = on
        prefs?.edit()?.putBoolean(AutoMixKey, on)?.apply()
    }

    fun setFade(seconds: Int) {
        fadeSec = seconds.coerceIn(MinFade, MaxFade)
        prefs?.edit()?.putInt(FadeKey, fadeSec)?.apply()
    }

    const val MinFade = 4
    const val MaxFade = 16
}
