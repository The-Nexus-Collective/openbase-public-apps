package one.openbase.openteams

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.MimeTypeMap
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import java.io.File
import java.lang.ref.WeakReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.openteams_engine.AlertView
import uniffi.openteams_engine.AssistantPlace
import uniffi.openteams_engine.Listener
import uniffi.openteams_engine.MessageView
import uniffi.openteams_engine.NoticeView
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.Phase
import uniffi.openteams_engine.ProfileView
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.RowView
import uniffi.openteams_engine.Showing
import uniffi.openteams_engine.Topic

/** What a tab shows on top of its list. */
sealed interface Route {
    data class Conversation(val channel: String) : Route
    /** Threads or Saved, over the home tab. */
    data class Listing(val showing: Showing) : Route
    data object Assistant : Route
}

enum class Tab { HOME, DIRECT, ACTIVITY, SEARCH }

/** What another app shared into Teams, waiting for the person to pick a conversation. */
data class Sharing(val text: String, val files: List<Uri>)

/** Light, dark or as the system is. */
enum class Appearance { SYSTEM, LIGHT, DARK }

/** What the composer of a conversation held when the person left it. */
data class Draft(val text: String, val mentions: Map<String, PersonView>)

/** The image shown over the screen, and whether it is one of the open thread's. */
data class ImageViewing(val file: String, val thread: Boolean)

/**
 * The engine's views on the main thread. The engine says which views changed; only those are
 * read again, and Compose redraws only what differs (the views are data classes). The engine
 * boots before the first frame, so a known account opens where the person left it.
 */
class AppModel(context: Context, val demo: Boolean) {
    private val app = context.applicationContext
    val context: Context get() = app
    private val main = Handler(Looper.getMainLooper())
    /** Work the person started that must finish after its screen is gone, such as sending a share. */
    private val work: CoroutineScope = MainScope()
    val engine = Host.engine(app, demo)
    /** The call the person is in or going into: a huddle or a meeting. */
    val call = CallModel(this, app)

    var account by mutableStateOf(engine.account()); private set
    var sidebar by mutableStateOf(engine.sidebar()); private set
    var conversation by mutableStateOf(engine.conversation()); private set
    var thread by mutableStateOf(engine.thread()); private set
    var search by mutableStateOf(engine.searchResults()); private set
    var activity by mutableStateOf(engine.activity()); private set
    var threads by mutableStateOf(engine.threads()); private set
    var saved by mutableStateOf(engine.saved()); private set
    var assistant by mutableStateOf(engine.assistant()); private set
    var ring by mutableStateOf(engine.ring()); private set
    var browse by mutableStateOf(engine.browseResults()); private set
    var found by mutableStateOf(engine.foundPeople()); private set
    /** Whose profile is open, as the engine knows them now. */
    var profile by mutableStateOf<ProfileView?>(null)
    var editingStatus by mutableStateOf(false)
    /** Catch up's stack of unread conversations is open. */
    var catchingUp by mutableStateOf(false)
    var notice by mutableStateOf<String?>(null); private set
    /** A message from another conversation, shown at the top while the app is in front. */
    var banner by mutableStateOf<AlertView?>(null); private set
    /** The message being edited, in the thread's composer or the conversation's. */
    var editing by mutableStateOf<Pair<Boolean, MessageView>?>(null)
    /** The image shown over the screen, until closed. */
    var viewing by mutableStateOf<ImageViewing?>(null)
    /** A draft the assistant wrote, for the composer it is for; taken by that composer. */
    var assistantDraft by mutableStateOf<Pair<Boolean, String>?>(null)

    var sharing by mutableStateOf<Sharing?>(null)

    /** Copies what was shared and sends it; the sheet may close at once. */
    fun share(sharing: Sharing, workspace: String, channel: String, text: String) {
        work.launch {
            val files = withContext(Dispatchers.IO) { sharing.files.mapNotNull { Host.adopt(app, it, demo) } }
            engine.sendTo(workspace, channel, text, files)
            say(app.getString(R.string.sent))
        }
    }
    private val settings = app.getSharedPreferences("openteams", Context.MODE_PRIVATE)
    var appearance by mutableStateOf(runCatching { Appearance.valueOf(settings.getString("appearance", null)!!) }.getOrDefault(Appearance.SYSTEM))
        private set

    fun choose(next: Appearance) {
        appearance = next
        settings.edit().putString("appearance", next.name).apply()
    }

    var tab by mutableStateOf(Tab.HOME); private set
    var stacks by mutableStateOf(mapOf<Tab, List<Route>>()); private set
    var demoPaused by mutableStateOf(false)
        private set

    fun toggleDemo() {
        demoPaused = !demoPaused
        engine.pauseDemo(demoPaused)
    }

    var searchChannel by mutableStateOf<String?>(null)
    var searchOrigin by mutableStateOf<Tab?>(null)
        private set

    fun searchIn(channel: String) {
        searchOrigin = tab
        searchChannel = channel
        choose(Tab.SEARCH)
    }

    /** A conversation opened from outside the lists is the next one the engine selects. */
    private var awaitingOpen = false
    private var noticeSerial = 0
    private var bannerSerial = 0
    var active = true; private set
    val drafts = mutableMapOf<String, Draft>()

    /** The activity in front, for what opens over it (the sign-in tab, a file). */
    var host: WeakReference<Activity>? = null
    /** The sign-in tab is open and has not come back yet. */
    private var signingIn = false
    private var ringtone: Ringtone? = null

    init {
        engine.listen(Bridge())
    }

    private inner class Bridge : Listener {
        override fun changed(topics: List<Topic>) {
            main.post { refresh(topics) }
        }

        override fun openUrl(url: String) {
            main.post { browse(url) }
        }

        override fun openFile(path: String) {
            main.post { view(File(path)) }
        }
    }

    private fun refresh(topics: List<Topic>) {
        for (topic in topics) {
            when (topic) {
                Topic.ACCOUNT -> {
                    val wasReady = account.phase == Phase.READY
                    account = engine.account()
                    if (account.phase == Phase.READY && !wasReady && !demo) {
                        Push.start(this)
                        (host?.get() as? MainActivity)?.askForNotifications()
                    }
                    if (account.phase != Phase.READY) catchingUp = false
                }
                Topic.SIDEBAR -> {
                    val before = sidebar
                    sidebar = engine.sidebar()
                    val now = sidebar.selected
                    if (now != null && (sidebar.opened > before.opened || awaitingOpen && now != before.selected)) {
                        awaitingOpen = false
                        follow(now)
                    }
                }
                Topic.CONVERSATION -> {
                    conversation = engine.conversation()
                    conversation?.let { Push.read(app, it.channel) }
                }
                Topic.THREAD -> thread = engine.thread()
                Topic.SEARCH -> search = engine.searchResults()
                Topic.BROWSE -> browse = engine.browseResults()
                Topic.PEOPLE -> {
                    found = engine.foundPeople()
                    profile?.let { shown -> engine.profile(shown.person.id)?.let { profile = it } }
                }
                Topic.NOTICE -> engine.takeNotice()?.let { say(it) }
                Topic.ALERT -> {
                    val alerts = engine.takeAlerts()
                    if (active) alerts.lastOrNull()?.let { show(it) }
                }
                Topic.ASSISTANT -> assistantChanged()
                Topic.ACTIVITY -> activity = engine.activity()
                Topic.THREADS -> threads = engine.threads()
                Topic.SAVED -> saved = engine.saved()
                Topic.RING -> ringChanged()
                Topic.MEETING -> call.refresh(engine.meeting())
            }
        }
    }

    // Navigation

    val stack: List<Route> get() = stacks[tab].orEmpty()

    private fun set(tab: Tab, routes: List<Route>) {
        stacks = stacks + (tab to routes)
        showFront()
    }

    fun choose(next: Tab) {
        tab = next
        if (next == Tab.SEARCH) {
            banner = null
        } else {
            searchChannel = null
            searchOrigin = null
        }
        showFront()
    }

    /** The engine shows Threads or Saved while that list is in front, and the conversation again once the person left it. */
    private fun showFront() {
        engine.show((stack.lastOrNull() as? Route.Listing)?.showing ?: Showing.CONVERSATION)
    }

    /** Opens Threads or Saved over the home tab. */
    fun open(list: Showing) {
        set(Tab.HOME, listOf(Route.Listing(list)))
        choose(Tab.HOME)
    }

    /** Shows a message of Threads or Saved where it was written; Back returns to the list. */
    fun revealListed(message: String, channel: String) {
        engine.reveal(message)
        set(tab, stack + Route.Conversation(channel))
    }

    /** Opens a conversation from a list of the tab in front. */
    fun open(channel: String) {
        if (sidebar.selected != channel || conversation?.channel != channel) engine.open(channel)
        if (tab == Tab.SEARCH) choose(searchOrigin ?: Tab.HOME)
        set(tab, listOf(Route.Conversation(channel)))
    }

    /** Shows a conversation the engine opened (a banner, a hit, a new direct message). */
    fun follow(channel: String) {
        if (tab == Tab.SEARCH) choose(searchOrigin ?: Tab.HOME)
        if ((stack.lastOrNull() as? Route.Conversation)?.channel != channel) set(tab, listOf(Route.Conversation(channel)))
    }

    fun openAssistant() {
        if (assistant.place != AssistantPlace.CHAT && assistant.place != AssistantPlace.ALL) engine.openAssistant(null)
        else pushAssistant()
    }

    /** Back from what the tab in front shows: the thread first, then the screen on top. */
    fun back(): Boolean {
        if (tab == Tab.SEARCH) searchOrigin?.let {
            choose(it)
            return true
        }
        val top = stack.lastOrNull() ?: return false
        if ((top is Route.Conversation || top is Route.Listing) && thread != null) {
            engine.closeThread()
            return true
        }
        set(tab, stack.dropLast(1))
        if (top == Route.Assistant && assistantInMain && stacks.values.none { Route.Assistant in it }) engine.closeAssistant()
        return true
    }

    val assistantInMain: Boolean get() = assistant.place == AssistantPlace.CHAT || assistant.place == AssistantPlace.ALL

    private fun pushAssistant() {
        if (tab == Tab.SEARCH) choose(Tab.DIRECT)
        if (stack.lastOrNull() != Route.Assistant) set(tab, stack + Route.Assistant)
    }

    private fun assistantChanged() {
        val wasInMain = assistantInMain
        assistant = engine.assistant()
        engine.takeAssistantDraft()?.let { draft ->
            assistantDraft = draft.thread to draft.text
            if (assistant.place == AssistantPlace.BESIDE && !draft.thread) engine.closeAssistant()
        }
        if (assistantInMain && !wasInMain) pushAssistant()
        if (!assistantInMain && wasInMain) {
            stacks = stacks.mapValues { (_, routes) -> routes.filter { it != Route.Assistant } }
            showFront()
        }
    }

    fun openNotice(notice: NoticeView) {
        val channel = notice.channel
        if (channel != null) set(Tab.ACTIVITY, listOf(Route.Conversation(channel))) else awaitingOpen = true
        engine.openNotice(notice.id)
    }

    /** A notification the person tapped: the engine opens what it points to, in its workspace. */
    fun openPush(workspace: String, path: String) {
        // In the workspace in front the conversation may be the selected one already, and the
        // selection would not change to say so.
        val channel = Push.channelOf(path)
        if (channel != null && account.current == workspace) follow(channel) else awaitingOpen = true
        engine.openPush(workspace, path)
    }

    /** *Join* on a huddle's call that rang while the app was closed. */
    fun answerCall(workspace: String, channel: String) {
        engine.answerCall(workspace, channel)
    }

    /** Opens a search hit's conversation at once, also when it is the one already selected. */
    fun reveal(message: String, channel: String) {
        follow(channel)
        engine.reveal(message)
    }

    /** The conversations of the sidebar in its order. */
    val rows: List<RowView>
        get() {
            val seen = HashSet<String>()
            return sidebar.sections.flatMap { it.rows }.filter { seen.add(it.id) }
        }

    // People

    /** Opens someone's profile and has the engine read them again, for their status of now. */
    fun showProfile(person: String) {
        val known = engine.profile(person) ?: return
        profile = known
        engine.showProfile(person)
    }

    /** Leaves a profile for the direct conversation with them, the one there is or a new one. */
    fun message(person: String) {
        profile = null
        val row = rows.firstOrNull { it.kind == RowKind.DIRECT && it.person?.id == person }
        if (row != null) open(row.id) else openDirect(listOf(person))
    }

    fun openDirect(people: List<String>) {
        engine.openDirect(people)
    }

    fun createChannel(name: String, topic: String, public: Boolean) {
        engine.createChannel(name, topic, public)
    }

    // Notices

    fun say(text: String) {
        val serial = ++noticeSerial
        notice = text
        main.postDelayed({ if (noticeSerial == serial) notice = null }, 4000)
    }

    private fun show(alert: AlertView) {
        if (call.open || call.view != null || tab == Tab.SEARCH || catchingUp || ring != null) return
        val serial = ++bannerSerial
        banner = alert
        main.postDelayed({ if (bannerSerial == serial) banner = null }, 4000)
    }

    fun openBanner() {
        val alert = banner ?: return
        engine.openAlert(alert)
        follow(alert.channel)
        banner = null
    }

    fun hideBanner() {
        banner = null
    }

    // Ring

    private fun ringChanged() {
        ring = engine.ring()
        if (ring != null && active) startRingtone() else stopRingtone()
    }

    private fun startRingtone() {
        if (ringtone?.isPlaying == true) return
        ringtone = RingtoneManager.getRingtone(app, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))?.apply {
            isLooping = true
            play()
        }
    }

    private fun stopRingtone() {
        ringtone?.stop()
        ringtone = null
    }

    // Lifecycle

    fun cameToFront() {
        active = true
        engine.wake()
        engine.setFocused(true)
        if (ring != null) startRingtone()
    }

    fun wentToBack() {
        active = false
        engine.setFocused(false)
        stopRingtone()
    }

    // Sign-in

    fun signIn() {
        val address = if (demo) null else engine.signInUrl(REDIRECT)
        val activity = host?.get()
        if (address == null || activity == null) {
            engine.signIn()
            return
        }
        signingIn = true
        if (!openSignInTab(activity, address)) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    /**
     * Signs in one more account, whose workspaces join the ones there are. A tab closed without
     * signing in changes nothing, so it needs no cancelling.
     */
    fun addWorkspace() {
        val address = if (demo) null else engine.addWorkspaceUrl(REDIRECT)
        val activity = host?.get()
        if (address != null && activity != null) openSignInTab(activity, address)
    }

    private fun openSignInTab(activity: Activity, address: String): Boolean =
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, Uri.parse(address))
            true
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_browser))
            false
        }

    /** The sign-in tab came back to the app's address. */
    fun signedIn(callback: Uri): Boolean {
        if (callback.scheme != "openbase" || callback.host != "openteams") return false
        signingIn = false
        if (!engine.finishSignIn(callback.toString())) engine.cancelSignIn()
        return true
    }

    /** The app came back while the sign-in tab was open: the person closed it. */
    fun resumed() {
        if (signingIn && account.phase == Phase.SIGNING_IN) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    // Outside the app

    fun browse(url: String) {
        val uri = Uri.parse(url)
        val activity = host?.get()
        try {
            if (activity != null) CustomTabsIntent.Builder().build().launchUrl(activity, uri)
            else app.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_browser))
        }
    }

    /** An image of a message, sent on with another app. */
    fun share(path: String) {
        val file = File(path)
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "image/*"
        val intent = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val chooser = Intent.createChooser(intent, file.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            (host?.get() ?: app).startActivity(chooser)
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_file))
        }
    }

    /** An attachment the engine saved, in the app that opens its kind. */
    private fun view(file: File) {
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val chooser = Intent.createChooser(intent, file.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            (host?.get() ?: app).startActivity(chooser)
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_file))
        }
    }

    companion object {
        const val REDIRECT = "openbase://openteams/signed-in"
    }
}
