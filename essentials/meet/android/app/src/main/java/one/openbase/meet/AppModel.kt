package one.openbase.meet

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.lang.ref.WeakReference
import one.openbase.meet.ui.Planning
import uniffi.openmeet_engine.EnterState
import uniffi.openmeet_engine.Listener
import uniffi.openmeet_engine.MeetingRowView
import uniffi.openmeet_engine.Phase
import uniffi.openmeet_engine.SpaceState
import uniffi.openmeet_engine.Topic
import uniffi.openmeet_engine.UpcomingView
import uniffi.openmeet_engine.WorkspaceView

/**
 * The engine's views on the main thread. The engine says which views changed; only those are
 * read again, and Compose redraws only what differs (the views are data classes).
 */
class AppModel(context: Context, val demo: Boolean) {
    private val app = context.applicationContext
    /** The app's resources in the account's language. */
    var context: Context = app; private set
    private val main = Handler(Looper.getMainLooper())
    val engine = Host.engine(app, demo)
    var texts by mutableStateOf(Texts(app)); private set
    val call = CallModel(this, app)

    var account by mutableStateOf(engine.account()); private set
    var home by mutableStateOf(engine.home()); private set
    var room by mutableStateOf(engine.room()); private set
    var planning by mutableStateOf<Planning?>(null)
    var joinError by mutableStateOf<String?>(null)
    var entering by mutableStateOf(engine.entering()); private set
    var notice by mutableStateOf<String?>(null); private set
    /** How often the engine said the meetings or the open meeting were read again, changed or not: a refresh is over. */
    var homeReads by mutableIntStateOf(0); private set
    var roomReads by mutableIntStateOf(0); private set
    private var noticeSerial = 0

    /** The meeting open in the detail. */
    var selected by mutableStateOf<String?>(null); private set
    var showsNew by mutableStateOf(false)
    var showsJoin by mutableStateOf(false)

    /** The activity in front, for what opens over it (the sign-in tab, a link, a permission). */
    var host: WeakReference<Activity>? = null
    /** The sign-in tab is open and has not come back yet. */
    private var signingIn = false
    private var signingOut = false

    init {
        call.refresh(engine.meeting())
        engine.listen(object : Listener {
            override fun changed(topics: List<Topic>) {
                main.post { refresh(topics) }
            }

            override fun openUrl(url: String) {
                main.post { browse(url) }
            }
        })
    }

    private fun refresh(topics: List<Topic>) {
        for (topic in topics) {
            when (topic) {
                Topic.ACCOUNT -> {
                    val wasReady = account.phase == Phase.READY
                    val language = account.language
                    account = engine.account()
                    if (account.language != language) {
                        context = Host.localized(app, account.language)
                        texts = Texts(context)
                        Push.updateChannel(context)
                    }
                    if (account.phase == Phase.READY && !wasReady && !demo) Push.start(this)
                    if (account.phase == Phase.SIGNED_OUT && wasReady) {
                        if (!demo) Push.stop(app)
                        showsNew = false
                        showsJoin = false
                        planning = null
                        notice = null
                        signingOut = false
                    }
                }
                Topic.HOME -> {
                    home = engine.home()
                    homeReads++
                }
                Topic.ROOM -> {
                    roomReads++
                    val now = engine.room()
                    room = now
                    if (selected != now?.key) selected = now?.key
                }
                Topic.ENTERING -> {
                    entering = engine.entering()
                    if (showsJoin && (entering != null && entering?.state != EnterState.ASKING || engine.meeting() != null)) {
                        showsJoin = false
                    }
                }
                Topic.MEETING -> call.refresh(engine.meeting())
                Topic.NOTICE -> {
                    signingOut = false
                    engine.takeNotice()?.let { if (showsJoin) joinError = it else say(it) }
                }
            }
        }
    }

    fun say(text: String) {
        val serial = ++noticeSerial
        notice = text
        main.postDelayed({ if (noticeSerial == serial) notice = null }, 4_000)
    }

    // Meetings

    fun select(key: String?) {
        selected = key
        if (key != null) {
            if (key != room?.key) engine.open(key)
        } else if (room != null) {
            engine.closeRoom()
        }
    }

    /** Goes into a meeting's call, or back to the call when the person is in it already. */
    fun joinLabel(key: String) = if (call.isIn && call.view?.roomKey == key) R.string.return_to_call else R.string.join

    fun join(key: String) {
        engine.startMeeting(key)
        if (call.view != null) call.open = true
    }

    /** A video meeting of the calendars: their own opens, an invitation joins by its code, any other goes through Calendar or its link. */
    fun go(item: UpcomingView) {
        val meeting = item.meeting
        val code = item.code
        when {
            meeting != null -> select(meeting)
            code != null -> engine.enter(item.workspace, code, false)
            item.url != null || item.calendarCall -> engine.joinUpcoming(item.key)
        }
    }

    /** The workspaces a meeting can be made or joined in. */
    val workspaces: List<WorkspaceView> get() = account.workspaces.filter { it.state == SpaceState.READY }

    /** The workspace the person chose while it is still there, else the first: workspaces may load after a sheet opened. */
    fun workspaceFor(chosen: String?): String =
        workspaces.firstOrNull { it.id == chosen }?.id ?: workspaces.firstOrNull()?.id.orEmpty()

    val multipleWorkspaces: Boolean get() = account.workspaces.count { it.state != SpaceState.UNAVAILABLE } > 1

    val live: List<MeetingRowView> get() = home.meetings.filter { it.live }

    val others: List<MeetingRowView> get() = home.meetings.filter { !it.live }

    fun copy(text: String) {
        app.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(null, text))
    }

    /** The system's sheet to send a link with. */
    fun share(link: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
        val chooser = Intent.createChooser(send, null)
        val activity = host?.get()
        if (activity != null) activity.startActivity(chooser) else app.startActivity(chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** A phone number of a meeting, in the phone's dialer. */
    fun dial(number: String) {
        val digits = number.filter { it.isDigit() || it == '+' }
        browse("tel:$digits")
    }

    // Outside the app

    /** A web page in a tab over the app; any other address in the app that handles it. */
    fun browse(url: String) {
        val uri = Uri.parse(url)
        val activity = host?.get()
        try {
            if (activity != null && (uri.scheme == "https" || uri.scheme == "http")) {
                CustomTabsIntent.Builder().build().launchUrl(activity, uri)
            } else {
                val action = if (uri.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW
                (activity ?: app).startActivity(Intent(action, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_link))
        }
    }

    // Lifecycle

    fun cameToFront() = engine.wake()

    // Sign-in

    fun signIn() {
        val address = if (demo) null else engine.signInUrl(REDIRECT)
        val activity = host?.get()
        if (address == null || activity == null) return
        signingIn = true
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, Uri.parse(address))
        } catch (_: ActivityNotFoundException) {
            signingIn = false
            engine.cancelSignIn()
            say(app.getString(R.string.no_app_for_link))
        }
    }

    /** The sign-in tab came back to the app's address. */
    fun signedIn(callback: Uri) {
        if (callback.scheme != "openbase" || callback.host != "openmeet") return
        signingIn = false
        if (!engine.finishSignIn(callback.toString())) engine.cancelSignIn()
    }

    /** The app came back while the sign-in tab was open: the person closed it. */
    fun resumed() {
        if (!demo && account.phase == Phase.READY && !signingOut) Push.start(this)
        call.keepService()
        if (signingIn && account.phase == Phase.SIGNING_IN) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    fun signOut() {
        if (signingOut) return
        signingOut = true
        if (demo) {
            engine.signOut()
            return
        }
        val installation = Push.stop(app)
        if (installation != null) engine.signOutAndroid(installation) else engine.signOut()
    }

    companion object {
        const val REDIRECT = "openbase://openmeet/signed-in"
    }
}
