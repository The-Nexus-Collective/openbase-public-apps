package one.openbase.mail

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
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
import uniffi.openmail_engine.ComposeDraft
import uniffi.openmail_engine.ComposeMode
import uniffi.openmail_engine.DriveItem
import uniffi.openmail_engine.FolderRole
import uniffi.openmail_engine.FolderView
import uniffi.openmail_engine.Listener
import uniffi.openmail_engine.MailRow
import uniffi.openmail_engine.MessageRef
import uniffi.openmail_engine.OutgoingMail
import uniffi.openmail_engine.Phase
import uniffi.openmail_engine.Place
import uniffi.openmail_engine.SenderView
import uniffi.openmail_engine.SpaceState
import uniffi.openmail_engine.Topic
import uniffi.openmail_engine.WorkspaceView

/** The notice of the last change at the bottom; `unsend` is the key of a sent mail it can still take back. */
data class Notice(val text: String, val unsend: String? = null, val undoMove: ULong? = null)

enum class MailAction { REPLY, REPLY_ALL, FORWARD, ARCHIVE, TRASH, UNREAD, FLAG, SPAM }

/** Where a mail lies, for the lists and the reader that join several accounts. */
data class MailOrigin(val text: String, val workspace: String? = null, val tint: Int? = null)

/**
 * The engine's views on the main thread. The engine says which views changed; only those are
 * read again, and Compose redraws only what differs (the views are data classes).
 */
class AppModel(context: Context, val demo: Boolean) {
    private val app = context.applicationContext
    val context: Context get() = Host.localized(app, account.language)
    private val main = Handler(Looper.getMainLooper())
    val engine = Host.engine(app, demo)

    var account by mutableStateOf(engine.account()); private set
    var mailboxes by mutableStateOf(engine.mailboxes()); private set
    var list by mutableStateOf(engine.list()); private set
    var message by mutableStateOf(engine.message()); private set
    var suggestions by mutableStateOf(engine.suggestions()); private set
    var settings by mutableStateOf(engine.settings()); private set
    /** The Drive folder picker, while something of the open mail is saved to Drive. */
    var drive by mutableStateOf(engine.drive()); private set
    /** What the Drive folder picker saves. */
    var driveItem by mutableStateOf<DriveItem?>(null); private set
    var pendingDeletion by mutableStateOf(emptyList<MessageRef>())
    var notice by mutableStateOf<Notice?>(null); private set
    /** The mail open in the reader. */
    var selected by mutableStateOf<MessageRef?>(null); private set
    var composing by mutableStateOf<ComposeDraft?>(null)
    var settingsOpen by mutableStateOf(false)
    /** A mail to an address another app asked for, written once the account is ready. */
    private var pendingTo: String? = null
    private var noticeSerial = 0
    var active = true; private set

    /** The activity in front, for what opens over it (the sign-in tab, a file). */
    var host: WeakReference<Activity>? = null
    /** The sign-in tab is open and has not come back yet. */
    private var signingIn = false

    init {
        engine.listen(Bridge())
    }

    private inner class Bridge : Listener {
        override fun changed(topics: List<Topic>) {
            main.post { refresh(topics) }
        }

        override fun openFile(path: String) {
            main.post { view(File(path)) }
        }
    }

    private fun refresh(topics: List<Topic>) {
        for (topic in topics) {
            when (topic) {
                Topic.ACCOUNT -> {
                    val previous = account
                    val wasReady = previous.phase == Phase.READY
                    account = engine.account()
                    if (account.language != previous.language) Push.updateChannel(context)
                    if (wasReady && account.phase == Phase.SIGNED_OUT) {
                        if (!demo) Push.stop(app)
                        composing = null
                        driveItem = null
                        settingsOpen = false
                        pendingTo = null
                        notice = null
                        pendingDeletion = emptyList()
                    }
                    if (account.phase == Phase.READY && !wasReady) {
                        if (!demo) Push.start(this)
                        pendingTo?.let { pendingTo = null; write(it) }
                    }
                }
                Topic.MAILBOXES -> mailboxes = engine.mailboxes()
                Topic.LIST -> list = engine.list()
                Topic.MESSAGE -> {
                    message = engine.message()
                    if (selected != message?.reference) selected = message?.reference
                }
                Topic.NOTICE -> engine.takeFeedback()?.let { say(it.text, undoMove = it.undoMove) }
                Topic.SUGGESTIONS -> suggestions = engine.suggestions()
                Topic.COMPOSE -> engine.takeCompose()?.let { composing = it }
                Topic.SETTINGS -> settings = engine.settings()
                Topic.DRIVE -> drive = engine.drive()
            }
        }
    }

    fun say(text: String, unsend: String? = null, seconds: Long = 4, undoMove: ULong? = null) {
        val serial = ++noticeSerial
        notice = Notice(text, unsend, undoMove)
        main.postDelayed({ if (noticeSerial == serial) notice = null }, seconds * 1000)
    }

    // Sending

    /** Sends what the composer holds; while it waits to go out, the notice can take it back. */
    fun send(session: String, mail: OutgoingMail) {
        val key = engine.sendMail(session, mail)
        val wait = settings.undoSeconds.toLong()
        if (wait > 0) say(app.getString(R.string.sending), unsend = key, seconds = wait)
    }

    fun undoMove(key: ULong) {
        notice = null
        engine.undoMove(key)
    }

    fun trash(references: List<MessageRef>) {
        if (engine.needsConfirmation(references)) pendingDeletion = references else engine.moveToTrash(references)
    }

    fun suggest(workspace: String, query: String) {
        suggestions = emptyList()
        engine.suggest(workspace, query)
    }

    fun unsend(key: String) {
        notice = null
        engine.unsend(key)
    }

    // Lists and mail

    fun show(place: Place) {
        if (place == list.place) return
        select(null)
        engine.show(place)
    }

    /** Opens a mail in the reader, none to close it; a draft opens in the composer instead. */
    fun select(reference: MessageRef?) {
        if (reference == null) {
            selected = null
            if (message != null) engine.closeMessage()
            return
        }
        if (list.items.any { it.draft && it.reference == reference }) {
            engine.openDraft(reference)
            return
        }
        selected = reference
        if (reference != message?.reference) engine.open(reference)
    }

    fun compose(mode: ComposeMode) {
        composing = engine.compose(mode)
    }

    /** A new mail to an address: a `mailto:` link in a mail or another app. */
    fun write(to: String) {
        if (account.phase != Phase.READY) {
            pendingTo = to
            return
        }
        composing = engine.composeTo(to)
    }

    /** Where the open mail's conversation stands in the list: its index and the list's length. */
    val position: Pair<Int, Int>?
        get() {
            val reference = message?.reference ?: return null
            val index = list.items.indexOfFirst { reference in it.members }
            return if (index < 0) null else index to list.items.size
        }

    /** Opens the conversation above (-1) or below (+1) the open one in the list. */
    fun step(by: Int) {
        val (index, _) = position ?: return
        val row = list.items.getOrNull(index + by) ?: return
        if (!row.draft) select(row.reference)
    }

    // The open mail

    fun saveToDrive(item: DriveItem) {
        driveItem = item
        engine.browseDrive(null)
    }

    fun act(action: MailAction) {
        val message = message ?: return
        val references = listOf(message.reference)
        when (action) {
            MailAction.REPLY -> compose(ComposeMode.REPLY)
            MailAction.REPLY_ALL -> compose(ComposeMode.REPLY_ALL)
            MailAction.FORWARD -> compose(ComposeMode.FORWARD)
            MailAction.ARCHIVE -> engine.archive(references)
            MailAction.TRASH -> trash(references)
            MailAction.UNREAD -> engine.setSeen(references, false)
            MailAction.FLAG -> engine.setFlagged(references, !message.flagged)
            MailAction.SPAM -> if (message.role == FolderRole.JUNK) engine.moveToInbox(references) else engine.reportSpam(references)
        }
    }

    /** The addresses the composer may send from. */
    val senders: List<SenderView> get() = engine.senders()

    /**
     * Which account and workspace a mail lies in, for the lists and the reader that join several
     * accounts; the engine's `text` stands when the mailboxes don't know the account yet.
     */
    fun origin(reference: MessageRef, text: String): MailOrigin? {
        if (text.isEmpty()) return null
        val sections = mailboxes.sections
        val index = sections.indexOfFirst { it.workspace == reference.workspace }
        if (index < 0) return MailOrigin(text)
        val section = sections[index]
        val account = reference.mailbox.substringBefore(':')
        val owner = section.accounts.firstOrNull { a -> a.folders.any { it.id == reference.mailbox } }
            ?: section.accounts.firstOrNull { it.id == account }
            ?: return MailOrigin(text)
        if (sections.size <= 1) return MailOrigin(owner.name)
        return MailOrigin(owner.name, section.name, index % ORIGIN_TINTS)
    }

    fun origin(row: MailRow): MailOrigin? = origin(row.reference, row.origin)

    // Workspaces

    /** The workspaces Mail can show. */
    val workspaces: List<WorkspaceView> get() = account.workspaces.filter { it.state != SpaceState.UNAVAILABLE }

    /** The workspace in front, whose mail alone shows; none while the mail of all does. */
    val workspace: WorkspaceView? get() = workspaces.firstOrNull { it.id == account.current }

    /** Unread mail in the workspaces not shown. */
    val unreadElsewhere: Int get() = workspace?.let { shown -> workspaces.filter { it.id != shown.id }.sumOf { it.unread.toInt() } } ?: 0

    /** The folders of the mail's account the person can move it to. */
    fun folders(reference: MessageRef): List<FolderView> {
        val account = reference.mailbox.substringBefore(':')
        val accounts = mailboxes.sections.firstOrNull { it.workspace == reference.workspace }?.accounts.orEmpty()
        val owner = accounts.firstOrNull { a -> a.folders.any { it.id == reference.mailbox } } ?: accounts.firstOrNull { it.id == account }
        return owner?.folders.orEmpty().filter { it.id != reference.mailbox && it.role != FolderRole.DRAFTS && it.role != FolderRole.TRASH }
    }

    /** The signature block below what is written from a workspace, as the engine starts it. */
    fun signatureBlock(workspace: String?): String {
        val signature = settings.workspaces.firstOrNull { it.workspace == workspace }?.signature?.trim().orEmpty()
        return if (signature.isEmpty()) "" else "\n\n-- \n$signature"
    }

    // Lifecycle

    fun cameToFront() {
        active = true
        engine.wake()
    }

    /** Mail waiting to be taken back goes out now; the engine keeps sending while the process lives. */
    fun wentToBack() {
        active = false
        engine.flush()
    }

    // Sign-in

    fun signIn() {
        val address = if (demo) null else engine.signInUrl(REDIRECT)
        val activity = host?.get()
        if (address == null || activity == null) return
        signingIn = true
        if (!openSignInTab(activity, address)) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    /**
     * Signs in to one more workspace; the others stay. A tab closed without signing in changes
     * nothing, so it needs no cancelling.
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
        if (callback.scheme != "openbase" || callback.host != "openmail") return false
        signingIn = false
        if (!engine.finishSignIn(callback.toString())) engine.cancelSignIn()
        return true
    }

    /** The app came back while the sign-in tab was open: the person closed it. */
    fun resumed() {
        if (!demo && account.phase == Phase.READY) Push.start(this)
        if (signingIn && account.phase == Phase.SIGNING_IN) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    fun signOut() {
        if (demo) {
            notice = null
            engine.restartDemo()
        } else engine.signOutAndroid(Push.stop(app))
    }

    // Outside the app

    /** A link of a mail, in the app that handles it. */
    fun browse(uri: Uri) {
        val activity = host?.get()
        try {
            if (activity != null && (uri.scheme == "https" || uri.scheme == "http")) CustomTabsIntent.Builder().build().launchUrl(activity, uri)
            else (activity ?: app).startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_browser))
        }
    }

    fun copy(text: String, confirmation: String? = null) {
        app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(null, text))
        // From Android 13 the system confirms what was copied itself.
        if (confirmation != null && Build.VERSION.SDK_INT < 33) say(confirmation)
    }

    /** Offers text or a file to the apps that take it. */
    fun share(text: String? = null, file: File? = null) {
        val intent = Intent(Intent.ACTION_SEND)
        if (file != null) {
            intent.setType(mimeType(file)).putExtra(Intent.EXTRA_STREAM, uriOf(file)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } else {
            intent.setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        }
        start(Intent.createChooser(intent, null))
    }

    /** An attachment the engine saved, in the app that opens its kind. */
    private fun view(file: File) {
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uriOf(file), mimeType(file)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        start(Intent.createChooser(intent, file.name))
    }

    private fun start(intent: Intent) {
        try {
            (host?.get() ?: app).startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_file))
        }
    }

    private fun uriOf(file: File): Uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)

    private fun mimeType(file: File): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: if (file.extension == "eml") "message/rfc822" else "application/octet-stream"

    companion object {
        const val REDIRECT = "openbase://openmail/signed-in"
        /** How many workspace colours the lists tell apart. */
        const val ORIGIN_TINTS = 8
    }
}
