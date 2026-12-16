package one.openbase.meet

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import java.lang.ref.WeakReference
import one.openbase.meet.ui.Root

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

    /** Asks once whether Meet may notify; the device is registered either way. */
    fun askForNotifications() {
        if (Push.needsPermission(this)) notifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        model = (application as MeetApp).model(demo = intent.getBooleanExtra("demo", false))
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
        if (intent.action != Intent.ACTION_VIEW) return
        val link = intent.data ?: return
        when (link.scheme) {
            "openbase" -> model.signedIn(link)
            // A meeting another app hands over (Calendar's video meetings, a join link).
            "openmeet" -> model.engine.openLink(link.toString())
        }
    }
}
