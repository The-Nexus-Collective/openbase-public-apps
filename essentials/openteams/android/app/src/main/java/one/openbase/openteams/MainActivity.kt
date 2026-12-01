package one.openbase.openteams

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.IntentCompat
import java.lang.ref.WeakReference
import one.openbase.openteams.ui.Root

class MainActivity : ComponentActivity() {
    private lateinit var model: AppModel
    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { Push.permissionChanged() }

    private var asked: (() -> Unit)? = null
    private val asking = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        asked?.invoke()
        asked = null
    }

    /** Asks the person for permissions (the microphone and camera of a call); `done` runs after. */
    fun ask(permissions: List<String>, done: () -> Unit) {
        asked?.invoke()
        asked = done
        asking.launch(permissions.toTypedArray())
    }

    /** Asks once whether OpenTeams may notify; the device is registered either way. */
    fun askForNotifications() {
        if (Push.needsPermission(this)) notifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        model = (application as OpenTeamsApp).model(demo = intent.getBooleanExtra("demo", false))
        model.host = WeakReference(this)
        if (savedInstanceState == null) handle(intent)
        setContent { Root(model) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        model.host = WeakReference(this)
        model.resumed()
    }

    private fun handle(intent: Intent) {
        if (intent.getBooleanExtra(CallService.OPEN, false) && model.call.view != null) model.call.open = true
        when (intent.action) {
            Push.OPEN -> {
                val workspace = intent.getStringExtra("workspace") ?: return
                model.openPush(workspace, intent.getStringExtra("target") ?: return)
            }
            Push.ANSWER -> {
                val workspace = intent.getStringExtra("workspace") ?: return
                val channel = intent.getStringExtra("target") ?: return
                intent.getStringExtra("id")?.let { Push.stopRinging(this, it) }
                model.call.huddle { model.answerCall(workspace, channel) }
            }
            Intent.ACTION_VIEW -> intent.data?.let { model.signedIn(it) }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                val files = buildList {
                    IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { add(it) }
                    IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { addAll(it) }
                }
                val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
                if (text.isNotBlank() || files.isNotEmpty()) model.sharing = Sharing(text, files)
            }
        }
    }
}
