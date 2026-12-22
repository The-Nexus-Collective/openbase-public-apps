package one.openbase.mail

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.UUID
import uniffi.openmail_engine.Phase
import uniffi.openmail_engine.PushDevice

/**
 * Push straight from OpenBase.one through Firebase (device kind `fcm`): only Mail's
 * notifications reach this app. The messages carry data only, and the app draws them, grouped by
 * what the server groups them by; a tap opens the mail. Without the build's Firebase project
 * (`MAIL_ANDROID_FIREBASE_*`) there is no push.
 */
object Push {
    const val MAIL = "mail"
    private const val INSTALLATION = "push.installation"
    private const val SINCE = "push.since"
    private const val ROTATE = "push.rotate"
    private const val PERMISSION_REQUESTED = "push.permissionRequested"
    private val notifications = Any()
    private val main = Handler(Looper.getMainLooper())

    private var model: AppModel? = null
    private var token: String? = null
    /** Whether notifications were allowed when this installation was last registered. */
    private var registered: Boolean? = null
    private var loading = false
    private var generation = 0
    private var deletion: Task<Void>? = null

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
        updateChannel(context)
        if (prefs(context).getBoolean(ROTATE, false)) revokeToken(FirebaseMessaging.getInstance())
    }

    fun updateChannel(context: Context) {
        if (!available) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(MAIL, context.getString(R.string.mail_channel), NotificationManager.IMPORTANCE_HIGH))
    }

    /** After sign-in, registers this installation for the current account. */
    fun start(model: AppModel) {
        if (!available || model.demo || loading) return
        if (this.model === model && token != null) {
            if (enabled(model.context) != registered) register()
            return
        }
        this.model = model
        val preferences = prefs(model.context)
        val activity = model.host?.get() as? MainActivity
        if (activity != null && needsPermission(activity) && !preferences.getBoolean(PERMISSION_REQUESTED, false)) {
            preferences.edit().putBoolean(PERMISSION_REQUESTED, true).apply()
            activity.askForNotifications()
        }
        val messaging = FirebaseMessaging.getInstance()
        loading = true
        val current = generation
        if (preferences.getBoolean(ROTATE, false)) {
            revokeToken(messaging).addOnCompleteListener { deleted ->
                if (generation != current || model.account.phase != Phase.READY) return@addOnCompleteListener
                if (!deleted.isSuccessful || !preferences.edit().remove(INSTALLATION).remove(ROTATE).commit()) {
                    loading = false
                    return@addOnCompleteListener
                }
                deletion = null
                loadToken(messaging, model, current)
            }
        } else {
            loadToken(messaging, model, current)
        }
    }

    private fun loadToken(messaging: FirebaseMessaging, owner: AppModel, current: Int) {
        messaging.token.addOnCompleteListener { result ->
            if (generation != current || owner.account.phase != Phase.READY) return@addOnCompleteListener
            loading = false
            if (result.isSuccessful) {
                token = result.result
                register()
            }
        }
    }

    /** Stops local delivery immediately, including mail already queued at Firebase. */
    fun stop(context: Context): String {
        val installation = installation(context)
        generation++
        model = null
        token = null
        registered = null
        loading = false
        synchronized(notifications) {
            prefs(context).edit().remove(SINCE).putBoolean(ROTATE, true).commit()
            NotificationManagerCompat.from(context).cancelAll()
        }
        if (available) revokeToken(FirebaseMessaging.getInstance())
        return installation
    }

    private fun revokeToken(messaging: FirebaseMessaging): Task<Void> {
        val pending = deletion
        if (pending != null && (!pending.isComplete || pending.isSuccessful)) return pending
        return messaging.deleteToken().also { deletion = it }
    }

    /** Firebase gave this installation a new token. */
    fun renewed(next: String) {
        main.post {
            val owner = model ?: return@post
            if (loading || prefs(owner.context).getBoolean(ROTATE, false)) return@post
            token = next
            register()
        }
    }

    fun permissionChanged() = register()

    private fun register() {
        val model = model ?: return
        if (model.account.phase != Phase.READY || model.demo) return
        val context = model.context
        val current = token ?: return
        val granted = enabled(context)
        val preferences = prefs(context)
        synchronized(notifications) {
            if (preferences.getLong(SINCE, 0) == 0L) {
                if (!preferences.edit().putLong(SINCE, System.currentTimeMillis()).commit()) return
            }
        }
        model.engine.registerAndroidPush(PushDevice(installation(context), if (granted) current else null, context.packageName, false, Build.MODEL))
        registered = granted
    }

    private fun enabled(context: Context) = NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun prefs(context: Context) = context.getSharedPreferences("openmail", Context.MODE_PRIVATE)

    private fun installation(context: Context): String {
        val prefs = prefs(context)
        prefs.getString(INSTALLATION, null)?.let { return it }
        return UUID.randomUUID().toString().also { prefs.edit().putString(INSTALLATION, it).commit() }
    }

    fun accepts(context: Context, sentAt: Long): Boolean {
        val since = prefs(context).getLong(SINCE, 0)
        return since > 0 && sentAt >= since
    }

    fun needsPermission(context: Context): Boolean =
        available && Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    private val inFront: Boolean get() = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

    /** What the server sent. In front the list shows the new mail already, as on the iPhone. */
    fun received(context: Context, sentAt: Long, data: Map<String, String>) {
        if (inFront || !accepts(context, sentAt)) return
        val id = data["id"] ?: return
        val workspace = data["tenantId"] ?: return
        val path = data["path"] ?: return
        val opening = Intent(context, NotificationActivity::class.java)
            .setData(android.net.Uri.Builder().scheme("openbase-mail").authority("notification").appendPath(id).build())
            .putExtra("workspace", workspace)
            .putExtra("path", path)
            .putExtra("sentAt", sentAt)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(context, id.hashCode(), opening, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(context, MAIL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(data["title"])
            .setContentText(data["body"])
            .setStyle(NotificationCompat.BigTextStyle().bigText(data["body"]))
            .setCategory(NotificationCompat.CATEGORY_EMAIL)
            .setAutoCancel(true)
            .setContentIntent(open)
            .apply { data["group"]?.let { setGroup(it) } }
            .build()
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        synchronized(notifications) {
            if (accepts(context, sentAt)) NotificationManagerCompat.from(context).notify(id, 0, notification)
        }
    }
}

/** Firebase's service: tokens and messages, also while the app is not running. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = Push.renewed(token)

    override fun onMessageReceived(message: RemoteMessage) = Push.received(applicationContext, message.sentTime, message.data)
}
