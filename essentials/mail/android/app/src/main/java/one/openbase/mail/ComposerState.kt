package one.openbase.mail

import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.openmail_engine.ComposeDraft
import uniffi.openmail_engine.ComposeMode
import uniffi.openmail_engine.NewFile
import uniffi.openmail_engine.OutgoingMail
import uniffi.openmail_engine.SenderView
import uniffi.openmail_engine.SuggestionView

/**
 * What a composer holds and does: a new mail, an answer or a forward. It goes out from one
 * address of one workspace; an answer starts from the address the mail was sent to. What is
 * written is saved as a draft while writing, and once more when the composer closes.
 */
class ComposerState(val draft: ComposeDraft, private val model: AppModel) {
    private val session = UUID.randomUUID().toString()
    private val main = Handler(Looper.getMainLooper())
    private val saving = Runnable { outgoing()?.let { model.engine.saveDraft(session, it, false) } }

    var sendError by mutableStateOf(draft.sendError); private set
    var sender by mutableStateOf(draft.sender); private set
    var to by mutableStateOf(draft.to.joinToString(", "))
    var cc by mutableStateOf(draft.cc.joinToString(", "))
    var bcc by mutableStateOf(draft.bcc.joinToString(", "))
    var subject by mutableStateOf(draft.subject)
    /** The text starts with the cursor above the signature. */
    var text by mutableStateOf(TextFieldValue(draft.body, TextRange(0)))
    val files = mutableStateListOf<NewFile>().apply { addAll(draft.attachments) }
    var forwardAttachments by mutableStateOf(draft.forwardAttachments)
    var showCopies by mutableStateOf(draft.cc.isNotEmpty() || draft.bcc.isNotEmpty())
    /** Something was written that closing must not lose. */
    var touched by mutableStateOf(draft.body.isNotEmpty() && draft.body != model.signatureBlock(sender?.workspace)); private set
    /** Sent, saved or thrown away: nothing is left to keep. */
    private var finished = false
    var importing by mutableStateOf(false); private set

    /** Everything a draft keeps, to tell whether it changed. */
    private val fingerprint: String
        get() = listOf(sender?.address.orEmpty(), to, cc, bcc, subject, text.text, files.joinToString("|") { it.path }).joinToString("\u0001")
    private var initial = fingerprint

    val title: Int
        get() = when (draft.mode) {
            ComposeMode.NEW -> R.string.new_mail
            ComposeMode.REPLY, ComposeMode.REPLY_ALL -> R.string.reply
            ComposeMode.FORWARD -> R.string.forward
        }

    val canSend by derivedStateOf {
        val addresses = recipients(to) + recipients(cc) + recipients(bcc)
        !importing && sender != null && addresses.isNotEmpty() && addresses.all(model.engine::validRecipient)
    }

    fun invalid(value: String) = recipients(value).firstOrNull { !model.engine.validRecipient(it) }

    /** Called after every change: the draft is saved a moment after writing stops. */
    fun changed() {
        sendError = null
        if (finished || fingerprint == initial) return
        touched = true
        main.removeCallbacks(saving)
        main.postDelayed(saving, 2000)
    }

    /** The signature follows the sender to another workspace, unless the person changed it. */
    fun choose(next: SenderView) {
        val old = sender
        sender = next
        if (old?.workspace == next.workspace) return changed()
        val before = model.signatureBlock(old?.workspace)
        val after = model.signatureBlock(next.workspace)
        val body = text.text
        if (before.isNotEmpty() && body.endsWith(before)) {
            text = text.copy(text = body.dropLast(before.length) + after)
        } else if (before.isEmpty() && body.isBlank()) {
            text = TextFieldValue(after, TextRange(0))
        }
        changed()
    }

    /**
     * The mailboxes were still loading when the composer opened: it takes the first sender once
     * there is one. What was written meanwhile is saved now that it has somewhere to go.
     */
    fun adopt(first: SenderView) {
        if (finished || sender != null) return
        val written = touched
        sender = first
        if (text.text.isBlank()) text = TextFieldValue(model.signatureBlock(first.workspace), TextRange(0))
        if (written) changed() else initial = fingerprint
    }

    fun close(keeping: Boolean) {
        if (finished) return
        main.removeCallbacks(saving)
        finished = true
        if (keeping) outgoing()?.let { model.engine.saveDraft(session, it, true) } else model.engine.discardDraft(session, draft.draft)
    }

    fun send() {
        if (finished || !canSend) return
        val mail = outgoing() ?: return
        main.removeCallbacks(saving)
        finished = true
        model.send(session, mail)
    }

    fun recipients(value: String): List<String> = value.split(',', ';').map { it.trim() }.filter { it.isNotEmpty() }

    /** Asks for addresses that start like the last one typed into a field. */
    fun suggest(value: String) {
        val sender = sender ?: return
        val last = value.split(',', ';').last().trim()
        model.suggest(sender.workspace, last)
    }

    /** The field with its last address replaced by the suggestion picked. */
    fun picking(suggestion: SuggestionView, value: String): String {
        val parts = value.split(',', ';').map { it.trim() }.dropLast(1) + suggestion.address
        return parts.filter { it.isNotEmpty() }.joinToString(", ") + ", "
    }

    /** Copies picked files for the engine, off the main thread. */
    suspend fun attach(uris: List<Uri>) {
        if (importing || finished) return
        importing = true
        val existing = files.toList()
        try {
            val (adopted, failed) = withContext(Dispatchers.IO) {
                val available = Host.attachmentBudget - existing.sumOf { File(it.path).length() }
                val attached = mutableListOf<NewFile>()
                var remaining = available
                for (uri in uris) {
                    val (file, bytes) = Host.adopt(model.context, uri, model.demo, remaining) ?: continue
                    remaining -= bytes
                    attached.add(file)
                }
                attached to (attached.size != uris.size)
            }
            files.addAll(adopted)
            changed()
            if (failed) model.say(model.context.getString(R.string.attachment_import_failed))
        } finally {
            importing = false
        }
    }

    fun remove(file: NewFile) {
        files.remove(file)
        changed()
    }

    private fun outgoing(): OutgoingMail? {
        val sender = sender ?: return null
        return OutgoingMail(
            workspace = sender.workspace,
            account = sender.account,
            from = sender.address,
            to = recipients(to),
            cc = recipients(cc),
            bcc = recipients(bcc),
            subject = subject,
            body = text.text,
            mode = draft.mode,
            reply = draft.reply,
            attachments = files.toList(),
            forwardAttachments = draft.mode == ComposeMode.FORWARD && draft.hasOriginalAttachments && forwardAttachments,
            draft = draft.draft,
        )
    }
}
