package one.openbase.openteams

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.UUID
import uniffi.openteams_engine.Phase
import uniffi.openteams_engine.PushDevice

/**
 * Push straight from OpenBase.one through Firebase (device kind `fcm`): only OpenTeams'
 * notifications reach this app. The messages carry data only, and the app draws them: a
 * message as a notification of its conversation, a huddle's call on the full screen with the
 * ringtone, taken away when the server says the call ended. Without the build's Firebase
 * project (`OPENTEAMS_ANDROID_FIREBASE_*`) there is no push.
 */
object Push {
    const val MESSAGES = "messages"
    const val CALLS = "calls"
    const val OPEN = "one.openbase.openteams.OPEN_PUSH"
    const val ANSWER = "one.openbase.openteams.ANSWER_CALL"
    private const val DECLINE = "one.openbase.openteams.DECLINE_CALL"

    private var model: AppModel? = null
    private var token: String? = null

    val available: Boolean get() = BuildConfig.FIREBASE_APP_ID.isNotEmpty()

    /** At start, before anything asks Firebase: the build's project, set up by hand. */
    fun setUp(context: Context) {
        if (!available || FirebaseApp.getApps(context).isNotEmpty()) return
        val options = FirebaseOptions.Builder()
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
            .build()
        FirebaseApp.initializeApp(context, options)
        channels(context)
    }

    /** After the sign-in: registers the device, also when notifications are not allowed. */
    fun start(model: AppModel) {
        this.model = model
        if (!available || model.demo) return
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token = it; register() }
    }

    /** Firebase gave this installation a new token. */
    fun renewed(next: String) {
        token = next
        register()
    }

    /** The person answered the system's question about notifications. */
    fun permissionChanged() = register()

    private fun register() {
        val model = model ?: return
        if (model.account.phase != Phase.READY || model.demo) return
        val context = model.context
        val granted = NotificationManagerCompat.from(context).areNotificationsEnabled()
        model.engine.registerAndroidPush(
            PushDevice(installation(context), if (granted) token else null, context.packageName, false, Build.MODEL, null),
        )
    }

    /** Stays the same for this installation of the app. */
    private fun installation(context: Context): String {
        val prefs = context.getSharedPreferences("openteams", Context.MODE_PRIVATE)
        prefs.getString("push.installation", null)?.let { return it }
        return UUID.randomUUID().toString().also { prefs.edit().putString("push.installation", it).apply() }
    }

    fun needsPermission(context: Context): Boolean =
        available && Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    private fun channels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(MESSAGES, context.getString(R.string.messages), NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(
            NotificationChannel(CALLS, context.getString(R.string.huddle_calls), NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
                )
                enableVibration(true)
            },
        )
    }

    private val inFront: Boolean get() = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

    /** What the server sent: a message, a call ringing, or a call that ended. */
    fun received(context: Context, data: Map<String, String>) {
        val id = data["id"] ?: return
        val manager = NotificationManagerCompat.from(context)
        when (data["call"]) {
            "end" -> manager.cancel(id, CALL)
            // In front, the engine's ring card with its ringtone is the ring.
            "ring" -> if (!inFront) ring(context, id, data)
            // In front, the live connection showed it already.
            else -> if (!inFront) show(context, id, data)
        }
    }

    private fun show(context: Context, id: String, data: Map<String, String>) {
        val workspace = data["tenantId"] ?: return
        val path = data["path"] ?: return
        val open = PendingIntent.getActivity(context, id.hashCode(), opening(context, OPEN, workspace, path, id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(context, MESSAGES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(data["title"])
            .setContentText(data["body"])
            .setStyle(NotificationCompat.BigTextStyle().bigText(data["body"]))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(open)
            .apply { data["group"]?.let { setGroup(it) } }
            .build()
        notify(context, data["group"] ?: id, id.hashCode(), notification)
    }

    /** A huddle's call: the full screen while the phone is locked, a heads-up otherwise. */
    private fun ring(context: Context, id: String, data: Map<String, String>) {
        val workspace = data["tenantId"] ?: return
        val channel = data["path"]?.let(::channelOf) ?: return
        val caller = Person.Builder().setName(data["title"].orEmpty()).setImportant(true).build()
        val answer = PendingIntent.getActivity(
            context,
            id.hashCode(),
            opening(context, ANSWER, workspace, channel, id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val decline = PendingIntent.getBroadcast(
            context,
            id.hashCode(),
            Intent(context, CallReceiver::class.java).setAction(DECLINE).putExtra("workspace", workspace).putExtra("channel", channel).putExtra("id", id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, CALLS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(caller.name)
            .setContentText(context.getString(R.string.huddle_invite))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setFullScreenIntent(answer, true)
            .setOngoing(true)
            .setTimeoutAfter(RING_MILLIS)
            .build()
        notification.flags = notification.flags or Notification.FLAG_INSISTENT
        notify(context, id, CALL, notification)
    }

    private fun notify(context: Context, tag: String, id: Int, notification: Notification) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && Build.VERSION.SDK_INT >= 33) return
        NotificationManagerCompat.from(context).notify(tag, id, notification)
    }

    private fun opening(context: Context, action: String, workspace: String, target: String, id: String) =
        Intent(context, MainActivity::class.java)
            .setAction(action)
            .putExtra("workspace", workspace)
            .putExtra("target", target)
            .putExtra("id", id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    /** The conversation of a call's path, `/c/<id>`. */
    fun channelOf(path: String): String? {
        if (!path.startsWith("/c/")) return null
        return path.drop(3).takeWhile { it != '/' && it != '?' && it != '#' }.ifEmpty { null }
    }

    /** The notifications of a conversation go once it is open in the app. */
    fun read(context: Context, channel: String) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.activeNotifications.filter { it.tag == "channel:$channel" }.forEach { manager.cancel(it.tag, it.id) }
    }

    fun stopRinging(context: Context, id: String) = NotificationManagerCompat.from(context).cancel(id, CALL)

    private const val CALL = 1
    /** How long a call rings: the server's own ring lasts as long. */
    private const val RING_MILLIS = 45_000L

    /** *Decline* on the call: Not now, on every device of the person, without telling anyone. */
    class CallReceiver : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != DECLINE) return
            val workspace = intent.getStringExtra("workspace") ?: return
            val channel = intent.getStringExtra("channel") ?: return
            intent.getStringExtra("id")?.let { stopRinging(context, it) }
            (context.applicationContext as OpenTeamsApp).model(demo = false).engine.declineCall(workspace, channel)
        }
    }
}

/** Firebase's service: tokens and messages, also while the app is not running. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = Push.renewed(token)

    override fun onMessageReceived(message: RemoteMessage) = Push.received(applicationContext, message.data)
}
