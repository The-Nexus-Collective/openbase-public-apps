package one.openbase.openteams.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.filled.AddReaction
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FolderZip
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import android.content.ClipData
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalHapticFeedback
import kotlinx.coroutines.launch
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import one.openbase.openteams.AppModel
import one.openbase.openteams.ImageViewing
import one.openbase.openteams.R
import uniffi.openteams_engine.Delivery
import uniffi.openteams_engine.FileView
import uniffi.openteams_engine.LinkView
import uniffi.openteams_engine.MessageView
import uniffi.openteams_engine.ReactionView
import uniffi.openteams_engine.quickReactions

val MessageView.pending: Boolean get() = delivery != Delivery.Delivered

/**
 * One message: day and unread dividers above it, the author, the text and what hangs below. In
 * Threads or Saved it is `listed`, with `reveal` to show it where it was written.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MessageRow(model: AppModel, message: MessageView, thread: Boolean, reveal: (() -> Unit)? = null) {
    var actions by remember { mutableStateOf(false) }
    Column {
        message.day?.let { DayDivider(it) }
        if (message.unreadAbove) UnreadDivider()
        val sending = message.delivery == Delivery.Sending || message.delivery == Delivery.Waiting
        val background = when {
            message.delivery is Delivery.Failed -> MaterialTheme.colorScheme.error.copy(alpha = 0.07f)
            message.marked -> Color(0xFFFACC15).copy(alpha = 0.2f)
            else -> Color.Transparent
        }
        Row(
            Modifier
                .fillMaxWidth()
                .background(background)
                .combinedClickable(onClick = {}, onLongClick = { if (!message.deleted && !message.notice) actions = true })
                .padding(start = 14.dp, end = 14.dp, top = if (message.compact) 2.dp else 10.dp, bottom = 3.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.width(36.dp)) {
                if (!message.compact) {
                    val tap = if (message.bot == null) Modifier.clickable(onClickLabel = stringResource(R.string.show_profile)) { model.showProfile(message.author.id) } else Modifier
                    Avatar(message.author, 36.dp, tap)
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (!message.compact) Header(model, message)
                Content(model, message, thread, listed = reveal != null, if (sending) 0.55f else 1f)
            }
        }
    }
    if (actions) MessageActions(model, message, thread, reveal) { actions = false }
}

@Composable
private fun Header(model: AppModel, message: MessageView) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val bot = message.bot
        if (bot != null) {
            Text(bot, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Text(
                stringResource(R.string.app),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape(3.dp)).padding(horizontal = 4.dp),
            )
        } else {
            Text(
                message.author.name,
                style = MaterialTheme.typography.titleSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false).clickable { model.showProfile(message.author.id) },
            )
            StatusEmoji(message.author)
        }
        Text(message.time, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (message.pinned) Icon(Icons.Filled.PushPin, contentDescription = stringResource(R.string.pinned), tint = Color(0xFFE8912D), modifier = Modifier.size(12.dp))
        if (message.saved) Icon(Icons.Filled.Bookmark, contentDescription = stringResource(R.string.saved), tint = MaterialTheme.colorScheme.tertiary, modifier = Modifier.size(12.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Content(model: AppModel, message: MessageView, thread: Boolean, listed: Boolean, alpha: Float) {
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    if (message.deleted) {
        Text(stringResource(R.string.message_deleted), fontStyle = FontStyle.Italic, color = dim)
    } else if (message.spans.isNotEmpty()) {
        val text = rich(message.spans) { model.showProfile(it) }
        val edited = stringResource(R.string.edited)
        Text(
            if (message.edited) buildAnnotatedString {
                append(text)
                withStyle(SpanStyle(color = dim, fontSize = 12.sp)) { append("  $edited") }
            } else text,
            color = (if (message.notice) dim else MaterialTheme.colorScheme.onSurface).copy(alpha = alpha),
            style = MaterialTheme.typography.bodyLarge.copy(lineHeight = 22.sp),
        )
    }
    val uri = LocalUriHandler.current
    val reference = message.meeting
    val link = message.meetingUrl
    if (reference != null || link != null) {
        Button(onClick = {
            if (reference != null) model.engine.openMeeting(null, reference, link, model.conversation?.title ?: "")
            else if (link != null) uri.openUri(link)
        }) {
            Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.join))
        }
    }
    for (file in message.files) {
        FileCard(file) {
            if (file.image && file.preview != null && !listed) model.viewing = ImageViewing(file.id, thread)
            else model.engine.openFile(file.id, file.name)
        }
    }
    for (l in message.links) LinkCard(l)
    if (message.controls.isNotEmpty()) SlackControls(model, message)
    if (message.onlyMe) OnlyYou(model, message)
    if (message.reactions.isNotEmpty()) {
        val haptics = LocalHapticFeedback.current
        var reacted by remember { mutableStateOf<String?>(null) }
        reacted?.let { shown -> ReactedSheet(message.reactions, shown, { reacted = it }) { reacted = null } }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.padding(top = 2.dp)) {
            for (r in message.reactions) {
                val label = "${r.emoji} ${r.count}: ${r.people}"
                Row(
                    Modifier
                        .clip(CircleShape)
                        .background(if (r.mine) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f))
                        .then(if (r.mine) Modifier.border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.6f), CircleShape) else Modifier)
                        .combinedClickable(
                            onLongClickLabel = stringResource(R.string.reactions),
                            onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); reacted = r.emoji },
                        ) { model.engine.react(message.id, r.emoji) }
                        .semantics(mergeDescendants = true) { contentDescription = label }
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(r.emoji)
                    Text("${r.count}", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
    if (message.replies > 0u && !thread) {
        Row(
            Modifier.clip(RoundedCornerShape(6.dp)).clickable { model.engine.openThread(message.id) }.padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            for (p in message.repliers.take(3)) Avatar(p, 20.dp)
            Text(pluralStringResource(R.plurals.replies, message.replies.toInt(), message.replies.toInt()), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.tertiary)
            message.lastReply?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = dim, maxLines = 1) }
        }
    }
    val echo = message.echoOf
    if (echo != null && !thread) {
        Text(stringResource(R.string.view_in_thread), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.tertiary, modifier = Modifier.clickable { model.engine.openThread(echo) })
    }
    when (val d = message.delivery) {
        Delivery.Waiting -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(Icons.Filled.Schedule, contentDescription = null, tint = dim, modifier = Modifier.size(14.dp))
            Text(stringResource(R.string.sends_when_connected), style = MaterialTheme.typography.bodySmall, color = dim)
        }
        is Delivery.Failed -> Column {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Icons.Filled.ErrorOutline, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(14.dp))
                Text(d.reason, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
            Row {
                TextButton(onClick = { model.engine.retry(message.id) }) { Text(stringResource(R.string.send_again)) }
                TextButton(onClick = { model.engine.discard(message.id) }) { Text(stringResource(R.string.discard), color = MaterialTheme.colorScheme.error) }
            }
        }
        else -> Unit
    }
}

@Composable
fun DayDivider(label: String) {
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f))
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            modifier = Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape).padding(horizontal = 10.dp, vertical = 3.dp),
        )
        HorizontalDivider(Modifier.weight(1f))
    }
}

@Composable
private fun UnreadDivider() {
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(Modifier.weight(1f), color = BadgeRed.copy(alpha = 0.7f))
        Text(stringResource(R.string.new_divider), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = BadgeRed)
    }
}

@Composable
private fun FileCard(file: FileView, open: () -> Unit) {
    if (file.image) {
        // A fixed size whether or not the picture is here yet, so the row never jumps.
        val shape = RoundedCornerShape(12.dp)
        DiskImage(
            file.preview,
            280.dp,
            Modifier
                .width(280.dp)
                .height(200.dp)
                .clip(shape)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
                .clickable(onClick = open)
                .semantics { contentDescription = file.name },
        ) {
            Box(Modifier.width(280.dp).height(200.dp).background(MaterialTheme.colorScheme.surfaceContainer), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
            }
        }
    } else {
        val type = file.contentType
        val icon: ImageVector = when {
            type.startsWith("image/") -> Icons.Filled.Image
            type.startsWith("video/") -> Icons.Filled.Movie
            type.startsWith("audio/") -> Icons.Filled.GraphicEq
            type.contains("pdf") -> Icons.Filled.PictureAsPdf
            type.contains("zip") -> Icons.Filled.FolderZip
            else -> Icons.Filled.Description
        }
        Row(
            Modifier
                .widthIn(max = 320.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .clickable(onClick = open)
                .padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(38.dp).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.1f), RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
                Icon(icon, contentDescription = null)
            }
            Column(Modifier.weight(1f)) {
                Text(file.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(file.size, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun LinkCard(link: LinkView) {
    val uri = LocalUriHandler.current
    Row(Modifier.widthIn(max = 420.dp).clickable { runCatching { uri.openUri(link.url) } }) {
        Box(Modifier.width(3.dp).height(56.dp).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.6f)))
        Column(Modifier.padding(horizontal = 10.dp, vertical = 4.dp)) {
            if (link.site.isNotEmpty()) Text(link.site, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(link.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (link.description.isNotEmpty()) Text(link.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** A long press on a reaction, as in Slack: one tab per reaction, the pressed one open, everyone who gave it below. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ReactedSheet(reactions: List<ReactionView>, selected: String, select: (String) -> Unit, close: () -> Unit) {
    ModalBottomSheet(onDismissRequest = close) {
        Text(
            stringResource(R.string.reactions),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = 16.dp).semantics { heading() },
        )
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (r in reactions) {
                val on = r.emoji == selected
                Surface(
                    selected = on,
                    onClick = { select(r.emoji) },
                    shape = CircleShape,
                    color = if (on) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f),
                    border = if (on) BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.6f)) else null,
                ) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(r.emoji)
                        Text("${r.count}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        LazyColumn(Modifier.padding(bottom = 24.dp)) {
            items(reactions.firstOrNull { it.emoji == selected }?.who ?: emptyList(), key = { it.id }) { person ->
                ListItem(
                    headlineContent = { Text(if (person.statusEmoji.isEmpty()) person.name else "${person.name} ${person.statusEmoji}") },
                    leadingContent = { Avatar(person, 32.dp) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
            }
        }
    }
}

/** A long press on a message: reactions first, then what the person may do with it. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun MessageActions(model: AppModel, message: MessageView, thread: Boolean, reveal: (() -> Unit)?, close: () -> Unit) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var picking by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var reporting by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            for (emoji in quickReactions()) {
                Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, onClick = { model.engine.react(message.id, emoji); close() }) {
                    Text(emoji, fontSize = 24.sp, modifier = Modifier.padding(10.dp))
                }
            }
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, onClick = { picking = true }) {
                Icon(Icons.Filled.AddReaction, contentDescription = stringResource(R.string.add_reaction), modifier = Modifier.padding(12.dp))
            }
        }
        Spacer(Modifier.height(8.dp))
        val item = ListItemDefaults.colors(containerColor = Color.Transparent)
        if (!thread && !message.pending) Action(Icons.AutoMirrored.Filled.Reply, stringResource(R.string.reply_in_thread), item) { close(); model.engine.openThread(message.id) }
        Action(Icons.Filled.ContentCopy, stringResource(R.string.copy_text), item) { close(); scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("", plain(message.spans)))) } }
        if (!message.pending) {
            Action(if (message.saved) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder, stringResource(if (message.saved) R.string.remove_from_saved else R.string.save_for_later), item) {
                close()
                model.engine.save(message.id, !message.saved)
            }
        }
        if (reveal != null) Action(Icons.AutoMirrored.Filled.OpenInNew, stringResource(R.string.show_in_conversation), item) { close(); reveal() }
        if (!message.pending) {
            Action(if (message.pinned) Icons.Outlined.PushPin else Icons.Filled.PushPin, stringResource(if (message.pinned) R.string.unpin else R.string.pin), item) {
                close()
                model.engine.pin(message.id, !message.pinned)
            }
        }
        if (model.assistant.available && !message.pending) {
            Action(Icons.Filled.AutoAwesome, stringResource(R.string.ask_about_message, model.assistant.name), item) { close(); model.engine.askAssistantAbout(message.id) }
        }
        if (message.mine && !message.pending) {
            // Editing happens in the conversation's own composer, which a list does not have.
            if (reveal == null) Action(Icons.Filled.Edit, stringResource(R.string.edit), item) { close(); model.editing = thread to message }
            Action(Icons.Filled.Delete, stringResource(R.string.delete), item, destructive = true) { deleting = true }
        }
        if (!message.mine && !message.pending && !message.notice && message.bot == null) {
            Action(Icons.Filled.Flag, stringResource(R.string.report), item, destructive = true) { reporting = true }
        }
        Spacer(Modifier.height(24.dp))
    }
    if (picking) EmojiSheet(stringResource(R.string.add_reaction), { picking = false }) { model.engine.react(message.id, it); picking = false; close() }
    if (deleting) {
        AlertDialog(
            onDismissRequest = { deleting = false },
            title = { Text(stringResource(R.string.delete_message_question)) },
            text = { Text(stringResource(R.string.delete_message_detail)) },
            confirmButton = { TextButton(onClick = { deleting = false; close(); model.engine.delete(message.id) }) { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { deleting = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
    if (reporting) {
        var reason by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { reporting = false },
            title = { Text(stringResource(R.string.report_message_question)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(stringResource(R.string.report_message_detail))
                    OutlinedTextField(reason, { reason = it }, label = { Text(stringResource(R.string.report_reason)) }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = { TextButton(onClick = { reporting = false; close(); model.engine.report(message.id, reason) }) { Text(stringResource(R.string.report), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { reporting = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

@Composable
private fun Action(icon: ImageVector, title: String, colors: androidx.compose.material3.ListItemColors, destructive: Boolean = false, onClick: () -> Unit) {
    val tint = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    ListItem(
        headlineContent = { Text(title, color = tint) },
        leadingContent = { Icon(icon, contentDescription = null, tint = tint) },
        colors = colors,
        modifier = Modifier.clickable(onClick = onClick),
    )
}
