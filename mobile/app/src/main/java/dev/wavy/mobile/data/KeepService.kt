package dev.wavy.mobile.data

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import dev.wavy.mobile.MainActivity
import dev.wavy.mobile.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Holds the process in the foreground while a queue is being kept, and says how far along it is in
 * the shade. Without it the run dies the moment Android reclaims the app, which for ten songs on a
 * slow connection is most of the time.
 */
class KeepService : Service() {
    companion object {
        private const val ActionStart = "dev.wavy.mobile.KEEP_START"
        private const val ActionStop = "dev.wavy.mobile.KEEP_STOP"
        private const val ChannelId = "keeps"
        private const val NotificationId = 42

        fun start(context: Context) {
            val intent = Intent(context, KeepService::class.java).setAction(ActionStart)
            context.startForegroundService(intent)
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ActionStop) {
            Keeps.cancel()
            return START_NOT_STICKY
        }
        val hits = Keeps.takeQueued()
        if (hits.isEmpty()) {
            stopSelf()
            return START_NOT_STICKY
        }
        startInForeground(hits.size)
        Keeps.onProgress = { notify(Keeps.done, Keeps.total) }
        scope.launch {
            runCatching { Keeps.run(hits) }
                .onFailure { Log.i("WavyKeeps", "run failed: ${it.message}") }
            Keeps.onProgress = null
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun startInForeground(total: Int) {
        val notification = notify(0, total)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NotificationId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NotificationId, notification)
        }
    }

    private fun notify(done: Int, total: Int): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(ChannelId, "Keeping tracks", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Progress while a queue is written to the phone"
                setShowBadge(false)
            },
        )
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, KeepService::class.java).setAction(ActionStop),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = Keeps.currentTitle.ifBlank { "Keeping your queue" }
        val builder = Notification.Builder(this, ChannelId)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(if (total == 0) "Starting" else "$done of $total on the phone")
            .setProgress(total.coerceAtLeast(1), done, total == 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
        return builder.build().also { manager.notify(NotificationId, it) }
    }
}
