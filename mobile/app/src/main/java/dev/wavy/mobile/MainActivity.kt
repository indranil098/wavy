package dev.wavy.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import dev.wavy.mobile.data.Downloads
import dev.wavy.mobile.data.Settings
import dev.wavy.mobile.data.initLibrary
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
        initLibrary(this)
        Downloads.init(this)
        Settings.init(this)
        requestNotificationPermission()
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

    /** The media notification is the app's face on the lockscreen, so ask for it once. */
    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
        }
    }
}