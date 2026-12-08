package one.openbase.mail

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner

/**
 * Holds the one engine of the process. It starts with the first screen, on the sample mailboxes
 * when that screen asks for it (`--ez demo true`), and follows the app to the front and back.
 */
class MailApp : Application() {
    private var current: AppModel? = null

    override fun onCreate() {
        super.onCreate()
        Push.setUp(this)
    }

    fun model(demo: Boolean): AppModel = current ?: AppModel(this, demo).also { created ->
        current = created
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = created.cameToFront()
            override fun onStop(owner: LifecycleOwner) = created.wentToBack()
        })
    }
}
