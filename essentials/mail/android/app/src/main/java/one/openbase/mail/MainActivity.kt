package one.openbase.mail

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import android.view.Menu
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import java.lang.ref.WeakReference
import one.openbase.mail.ui.Root
import uniffi.openmail_engine.ComposeMode
import uniffi.openmail_engine.Phase

class MainActivity : ComponentActivity() {
    private lateinit var model: AppModel
    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { Push.permissionChanged() }

    /** Asks once whether Mail may notify; the device is registered either way. */
    fun askForNotifications() {
        if (Push.needsPermission(this)) notifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        model = (application as MailApp).model(demo = intent.getBooleanExtra("demo", false))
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
        when (intent.action) {
            Intent.ACTION_VIEW -> intent.data?.let { model.signedIn(it) }
            Intent.ACTION_SENDTO -> intent.data?.let { mailto(it) }?.let { model.write(it) }
        }
    }

    /** The address of a `mailto:` link, without its subject or body. */
    private fun mailto(uri: Uri): String? =
        uri.takeIf { it.scheme == "mailto" }?.schemeSpecificPart?.substringBefore('?')?.trim()?.ifEmpty { null }

    // The keyboard on a tablet, as on the iPad; Meta + / lists them.

    private data class Shortcut(val label: Int, val key: Int, val meta: Int, val run: () -> Unit)

    private val shortcuts: List<Shortcut> by lazy {
        val ctrl = KeyEvent.META_CTRL_ON
        val shift = KeyEvent.META_SHIFT_ON
        listOf(
            Shortcut(R.string.new_mail, KeyEvent.KEYCODE_N, ctrl) { if (model.senders.isNotEmpty()) model.compose(ComposeMode.NEW) },
            Shortcut(R.string.reply, KeyEvent.KEYCODE_R, ctrl) { model.act(MailAction.REPLY) },
            Shortcut(R.string.reply_all, KeyEvent.KEYCODE_R, ctrl or shift) { model.act(MailAction.REPLY_ALL) },
            Shortcut(R.string.forward, KeyEvent.KEYCODE_F, ctrl or shift) { model.act(MailAction.FORWARD) },
            Shortcut(R.string.archive, KeyEvent.KEYCODE_A, ctrl or KeyEvent.META_ALT_ON) { model.act(MailAction.ARCHIVE) },
            Shortcut(R.string.trash, KeyEvent.KEYCODE_DEL, ctrl) { model.act(MailAction.TRASH) },
            Shortcut(R.string.mark_as_unread, KeyEvent.KEYCODE_U, ctrl or shift) { model.act(MailAction.UNREAD) },
            Shortcut(R.string.star, KeyEvent.KEYCODE_L, ctrl or shift) { model.act(MailAction.FLAG) },
            Shortcut(R.string.report_spam, KeyEvent.KEYCODE_J, ctrl or shift) { model.act(MailAction.SPAM) },
            Shortcut(R.string.newer, KeyEvent.KEYCODE_DPAD_UP, ctrl) { model.step(-1) },
            Shortcut(R.string.older, KeyEvent.KEYCODE_DPAD_DOWN, ctrl) { model.step(1) },
        )
    }

    override fun onKeyShortcut(keyCode: Int, event: KeyEvent): Boolean {
        if (model.account.phase != Phase.READY || model.composing != null) return super.onKeyShortcut(keyCode, event)
        val meta = event.metaState and (KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_ALT_ON)
        val shortcut = shortcuts.firstOrNull { it.key == keyCode && it.meta == meta } ?: return super.onKeyShortcut(keyCode, event)
        shortcut.run()
        return true
    }

    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        val items = shortcuts.map { KeyboardShortcutInfo(getString(it.label), it.key, it.meta) }
        data.add(KeyboardShortcutGroup(getString(R.string.mailboxes), items))
    }
}
