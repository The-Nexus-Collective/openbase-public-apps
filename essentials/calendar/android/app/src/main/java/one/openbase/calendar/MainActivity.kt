package one.openbase.calendar

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import java.lang.ref.WeakReference
import one.openbase.calendar.ui.Root

class MainActivity : ComponentActivity() {
    private lateinit var model: AppModel
    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { Push.permissionChanged() }

    /** Asks once whether Calendar may notify; the device is registered either way. */
    fun askForNotifications() {
        if (Push.needsPermission(this)) notifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        model = (application as CalendarApp).model(demo = intent.getBooleanExtra("demo", false))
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
        if (intent.action == Intent.ACTION_VIEW) intent.data?.let { model.signedIn(it) }
    }
}
