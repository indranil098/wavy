package dev.wavy.mobile

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import dev.wavy.mobile.ui.WavyApp
import dev.wavy.mobile.ui.motion.AppMotion
import dev.wavy.mobile.ui.theme.WavyTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        AppMotion.followSystemScale(this)
        // our own animation scale goes into the window's recomposer, so the off switch and speed
        // reach every animation in the app
        val motionRecomposer = window.decorView.createLifecycleAwareWindowRecomposer(
            AppMotion.durationScale,
            lifecycle,
        )
        setContent(parent = motionRecomposer) {
            WavyTheme {
                WavyApp()
            }
        }
    }
}
