package one.openbase.openteams

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import uniffi.openteams_engine.MeetingPhase
import uniffi.openteams_engine.MeetingView

/**
 * Keeps a running call's microphone while the screen is off or another app is in front, as a
 * foreground service with an ongoing notice: a tap reopens the call, *Leave* leaves it. Without
 * the microphone allowed it does not run; the call then goes on while the app is in front.
 */
class CallService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val call = (application as OpenTeamsApp).current?.call
        if (intent?.action == LEAVE) {
            call?.leave()
            return START_NOT_STICKY
        }
        val view = call?.view
        if (view == null || !allowed(this, Manifest.permission.RECORD_AUDIO)) {
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            ServiceCompat.startForeground(this, ID, notice(this, view), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (_: Exception) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    companion object {
        private const val ID = 7
        private const val CHANNEL = "calls"
        private const val LEAVE = "one.openbase.openteams.LEAVE_CALL"
        /** The extra of the intent that opens the call over the app. */
        const val OPEN = "call"

        fun start(context: Context) {
            if (!allowed(context, Manifest.permission.RECORD_AUDIO)) return
            runCatching { ContextCompat.startForegroundService(context, Intent(context, CallService::class.java)) }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, CallService::class.java))
        }

        /** The notice follows the call: its title and how it stands. */
        fun show(context: Context, view: MeetingView) {
            if (!allowed(context, Manifest.permission.RECORD_AUDIO)) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !allowed(context, Manifest.permission.POST_NOTIFICATIONS)) return
            context.getSystemService(NotificationManager::class.java).notify(ID, notice(context, view))
        }

        private fun allowed(context: Context, permission: String) =
            ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

        private fun notice(context: Context, view: MeetingView): Notification {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.calls), NotificationManager.IMPORTANCE_LOW))
            val open = PendingIntent.getActivity(
                context, 0,
                Intent(context, MainActivity::class.java).putExtra(OPEN, true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val leave = PendingIntent.getService(
                context, 1,
                Intent(context, CallService::class.java).setAction(LEAVE),
                PendingIntent.FLAG_IMMUTABLE,
            )
            return NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_call)
                .setContentTitle(view.title)
                .setContentText(state(context, view))
                .setContentIntent(open)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .addAction(0, context.getString(R.string.leave), leave)
                .build()
        }

        /** How the call stands, in a line: for the bar above the app and the notice. */
        fun state(context: Context, view: MeetingView): String = when (view.phase) {
            MeetingPhase.PREJOIN, MeetingPhase.JOINING, MeetingPhase.ASKING, MeetingPhase.WAITING, MeetingPhase.CONNECTING -> context.getString(R.string.connecting)
            MeetingPhase.RECONNECTING -> context.getString(R.string.connection_lost_again)
            MeetingPhase.DECLINED, MeetingPhase.ENDED -> view.ended ?: context.getString(if (view.huddle) R.string.huddle_ended else R.string.meeting_ended)
            MeetingPhase.LIVE -> {
                val count = view.people.size
                context.resources.getQuantityString(if (view.huddle) R.plurals.in_the_huddle else R.plurals.in_the_meeting, count, count)
            }
        }
    }
}
