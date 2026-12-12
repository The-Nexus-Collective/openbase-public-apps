package one.openbase.mail.ui

import android.text.format.Formatter
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.ReplyAll
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.mail.AppModel
import one.openbase.mail.MailAction
import one.openbase.mail.R
import uniffi.openmail_engine.DriveItem
import uniffi.openmail_engine.FolderRole
import uniffi.openmail_engine.MessageView
import uniffi.openmail_engine.PersonView

/**
 * The open mail: who wrote it to whom, the rest of its conversation, the bookings it confirms,
 * the text, an invitation to answer, the attachments, and what can be done with it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Reader(model: AppModel, back: (() -> Unit)?) {
    val message = model.message
    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = { if (back != null) IconButton(onClick = back) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } },
                title = {
                    model.position?.let { (index, count) ->
                        if (count > 1) Text(stringResource(R.string.position, "${index + 1}", "$count"), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                },
                actions = { if (message != null) Tools(model, message) },
            )
        },
    ) { padding ->
        if (message == null) {
            Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            return@Scaffold
        }
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            val current = message.thread.indexOfFirst { it.current }
            ThreadItems(model, if (current < 0) emptyList() else message.thread.take(current), folds = true)
            Header(model, message)
            message.invitation?.let { InvitationCard(model, it) }
            message.bookings?.let { BookingCard(model, it) }
            if (message.askAiBookings) AskAiBookings(model, message.reference.workspace)
            HorizontalDivider()
            when {
                message.loading && message.text.isEmpty() && message.html == null -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                message.error != null -> Text(message.error.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> MailBody(model, message.html, message.text, message.reference)
            }
            if (message.attachments.isNotEmpty()) Attachments(model, message)
            Answers(model)
            if (current >= 0) ThreadItems(model, message.thread.drop(current + 1), folds = false)
        }
        if (message.original != null) OriginalSheet(model)
    }
}

@Composable
private fun Header(model: AppModel, message: MessageView) {
    var details by remember(message.reference) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SelectionContainer {
            Text(message.subject.ifEmpty { stringResource(R.string.no_subject) }, style = MaterialTheme.typography.titleLarge)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val sender = message.from.joinToString(", ") { it.label }
            Avatar(sender)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(sender, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    Text(dates.dateTime(message.date), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
                Text(
                    stringResource(R.string.to_line, message.to.joinToString(", ") { it.label }),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = if (details) Int.MAX_VALUE else 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clickable { details = !details },
                )
            }
            IconButton(onClick = { model.act(MailAction.REPLY) }) { Icon(Icons.AutoMirrored.Outlined.Reply, stringResource(R.string.reply)) }
        }
        if (details) {
            Column(Modifier.padding(start = 52.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (message.cc.isNotEmpty()) {
                    Text(stringResource(R.string.cc_line, message.cc.joinToString(", ") { it.label }), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                SelectionContainer {
                    Column { message.from.forEach { Text(it.address, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) } }
                }
            }
        }
        model.origin(message.reference, message.origin)?.let { OriginLine(it) }
    }
}

/** Each attachment opens in the app for its kind; a long press saves it to Drive. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Attachments(model: AppModel, message: MessageView) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (attachment in message.attachments) {
            var menu by remember(attachment.index) { mutableStateOf(false) }
            Box {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth().combinedClickable(
                        onClick = { model.engine.openAttachment(attachment.index) },
                        onLongClick = { menu = true },
                    ),
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.Description, null, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f)) {
                            Text(attachment.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(Formatter.formatShortFileSize(context, attachment.size.toLong()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                DropdownMenu(menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.save_to_drive)) },
                        leadingIcon = { Icon(Icons.Outlined.SaveAlt, null) },
                        onClick = { menu = false; model.saveToDrive(DriveItem.Attachment(attachment.index)) },
                    )
                }
            }
        }
    }
}

/** Reply, reply all and forward, below the mail. */
@Composable
private fun Answers(model: AppModel) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val answer = @Composable { label: Int, icon: ImageVector, action: MailAction ->
            OutlinedButton(onClick = { model.act(action) }, contentPadding = PaddingValues(start = 12.dp, end = 16.dp), modifier = Modifier.weight(1f)) {
                Icon(icon, null, Modifier.size(18.dp))
                Text(stringResource(label), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp))
            }
        }
        answer(R.string.reply, Icons.AutoMirrored.Outlined.Reply, MailAction.REPLY)
        answer(R.string.reply_all, Icons.AutoMirrored.Outlined.ReplyAll, MailAction.REPLY_ALL)
        answer(R.string.forward, Icons.AutoMirrored.Outlined.Forward, MailAction.FORWARD)
    }
}

/** Newer and older, flag, archive and trash in the bar; the rest behind More. */
@Composable
private fun Tools(model: AppModel, message: MessageView) {
    var more by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    model.position?.let { (index, count) ->
        if (count > 1) {
            IconButton(onClick = { model.step(-1) }, enabled = index > 0) { Icon(Icons.Outlined.KeyboardArrowUp, stringResource(R.string.newer)) }
            IconButton(onClick = { model.step(1) }, enabled = index + 1 < count) { Icon(Icons.Outlined.KeyboardArrowDown, stringResource(R.string.older)) }
        }
    }
    IconButton(onClick = { model.act(MailAction.FLAG) }) {
        if (message.flagged) Icon(Icons.Filled.Star, stringResource(R.string.unstar), tint = FlagOrange)
        else Icon(Icons.Outlined.StarBorder, stringResource(R.string.star))
    }
    if (message.role != FolderRole.ARCHIVE) IconButton(onClick = { model.act(MailAction.ARCHIVE) }) { Icon(Icons.Outlined.Archive, stringResource(R.string.archive)) }
    IconButton(onClick = { model.act(MailAction.TRASH) }) { Icon(Icons.Outlined.Delete, stringResource(message.role.trashLabel)) }
    Box {
        IconButton(onClick = { more = true }) { Icon(Icons.Outlined.MoreVert, stringResource(R.string.more)) }
        DropdownMenu(more, onDismissRequest = { more = false }) {
            val item = @Composable { label: Int, icon: ImageVector, action: () -> Unit ->
                DropdownMenuItem(text = { Text(stringResource(label)) }, leadingIcon = { Icon(icon, null) }, onClick = { more = false; action() })
            }
            item(R.string.mark_as_unread, Icons.Outlined.MarkEmailUnread) { model.act(MailAction.UNREAD) }
            if (model.folders(message.reference).isNotEmpty()) item(R.string.move, Icons.AutoMirrored.Outlined.DriveFileMove) { moving = true }
            message.link?.let { link -> item(R.string.share_link_to_mail, Icons.Outlined.Link) { model.share(text = link) } }
            val copied = stringResource(R.string.address_copied)
            message.from.firstOrNull()?.let { sender -> item(R.string.copy_address, Icons.Outlined.ContentCopy) { model.copy(sender.address, copied) } }
            item(R.string.save_to_drive, Icons.Outlined.SaveAlt) { saving = true }
            HorizontalDivider()
            when {
                message.role == FolderRole.JUNK -> item(R.string.not_spam, NotSpamIcon) { model.act(MailAction.SPAM) }
                message.role != FolderRole.DRAFTS && message.role != FolderRole.SENT -> item(R.string.report_spam, Icons.Outlined.Report) { model.act(MailAction.SPAM) }
            }
            item(R.string.show_original, Icons.Outlined.Code) { model.engine.showOriginal() }
        }
    }
    if (moving) FolderDialog(model.folders(message.reference), onDismiss = { moving = false }) { moving = false; model.engine.moveTo(listOf(message.reference), it.id) }
    if (saving) {
        // The mail as it came, or one of its attachments.
        AlertDialog(
            onDismissRequest = { saving = false },
            title = { Text(stringResource(R.string.save_to_drive)) },
            text = {
                Column {
                    DropdownMenuItem(text = { Text(stringResource(R.string.original_message)) }, leadingIcon = { Icon(Icons.Outlined.Email, null) }, onClick = { saving = false; model.saveToDrive(DriveItem.Original) })
                    for (attachment in message.attachments) {
                        DropdownMenuItem(
                            text = { Text(attachment.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            leadingIcon = { Icon(Icons.Outlined.Description, null) },
                            onClick = { saving = false; model.saveToDrive(DriveItem.Attachment(attachment.index)) },
                        )
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { saving = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

val PersonView.label: String get() = name.ifBlank { address }

val PersonView.full: String get() = if (name.isBlank()) address else "$name <$address>"
