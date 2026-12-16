package one.openbase.meet

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner

/**
 * Holds the one engine of the process. It starts with the first screen, on the sample meetings
 * when that screen asks for it (`--ez demo true`), and reads the account and the meetings again
 * whenever the app comes to the front.
 */
class MeetApp : Application() {
    /** The model once the first screen started it; the call's service reaches the call here. */
    var current: AppModel? = null
        private set

    override fun onCreate() {
        super.onCreate()
        Push.setUp(this)
    }

    fun model(demo: Boolean): AppModel = current ?: AppModel(this, demo).also { created ->
        current = created
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = created.cameToFront()
        })
    }
}
