package one.openbase.mail.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.InvitationView
import uniffi.openmail_engine.ThreadItemView

/**
 * The other mail of the conversation, each a line that opens it. Above the open mail, the older
 * ones fold into one line when there are many, as the web reader folds them.
 */
@Composable
fun ThreadItems(model: AppModel, items: List<ThreadItemView>, folds: Boolean) {
    if (items.isEmpty()) return
    var unfolded by remember(items.firstOrNull()?.reference) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (folds && items.size > 2 && !unfolded) {
            ThreadLine(model, items.first())
            val hidden = items.size - 2
            TextButton(onClick = { unfolded = true }, modifier = Modifier.fillMaxWidth()) { Text(pluralStringResource(R.plurals.older_messages, hidden, hidden)) }
            ThreadLine(model, items.last())
        } else {
            items.forEach { ThreadLine(model, it) }
        }
    }
}

@Composable
private fun ThreadLine(model: AppModel, item: ThreadItemView) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(10.dp))
            .clickable { model.select(item.reference) }
            .padding(10.dp),
    ) {
        UnreadDot(item.seen, size = 8)
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    item.from.firstOrNull()?.label ?: stringResource(R.string.no_sender),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (item.seen) FontWeight.Normal else FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (item.attachments) Icon(Icons.Outlined.AttachFile, null, Modifier.size(12.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                if (item.flagged) Icon(Icons.Filled.Star, null, Modifier.size(12.dp), tint = FlagOrange)
                Text(dates.short(item.date, stringResource(R.string.yesterday)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(item.preview, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** An invitation in the mail, answered right here. */
@Composable
fun InvitationCard(model: AppModel, invitation: InvitationView) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(if (invitation.cancelled) Icons.Outlined.EventBusy else Icons.Outlined.CalendarMonth, null)
            Text(invitation.summary, style = MaterialTheme.typography.titleMedium)
        }
        invitation.start?.let { Text(dates.event(it, invitation.end, invitation.allDay), style = MaterialTheme.typography.bodyMedium) }
        if (invitation.location.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Outlined.Place, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(invitation.location, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (invitation.cancelled) {
            Text(stringResource(R.string.this_event_was_cancelled), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
        } else if (invitation.answerable) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, value) in listOf(R.string.accept to "ACCEPTED", R.string.maybe to "TENTATIVE", R.string.decline to "DECLINED")) {
                    val chosen = invitation.response == value
                    OutlinedButton(
                        onClick = { model.engine.respond(value) },
                        colors = if (chosen) ButtonDefaults.outlinedButtonColors(containerColor = MaterialTheme.colorScheme.secondaryContainer) else ButtonDefaults.outlinedButtonColors(),
                    ) {
                        if (chosen) Icon(Icons.Filled.Check, null, Modifier.size(16.dp))
                        Text(stringResource(label), fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
            }
        }
    }
}

/** The open mail as it came, as mail programs show it: the facts on top, then every header and part. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OriginalSheet(model: AppModel) {
    val message = model.message ?: return
    val original = message.original ?: return
    val path = original.path
    var lines by remember(path) { mutableStateOf<List<String>?>(null) }
    LaunchedEffect(path) {
        lines = path?.let { withContext(Dispatchers.IO) { runCatching { File(it).readLines() }.getOrNull() } }
    }
    Dialog(onDismissRequest = { model.engine.closeOriginal() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { model.engine.closeOriginal() }) { Icon(Icons.Outlined.Close, stringResource(R.string.done)) } },
                    title = { Text(stringResource(R.string.original_message)) },
                    actions = {
                        if (path != null) {
                            // The clipboard carries a few hundred kilobytes; a larger mail is shared as a file.
                            if (File(path).length() < 256 * 1024) {
                                IconButton(onClick = { lines?.let { model.copy(it.joinToString("\n")) } }) { Icon(Icons.Outlined.ContentCopy, stringResource(R.string.copy)) }
                            }
                            IconButton(onClick = { model.share(file = File(path)) }) { Icon(Icons.Outlined.Share, stringResource(R.string.share)) }
                        }
                    },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize()) {
                SelectionContainer {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Fact(stringResource(R.string.message_id), message.messageId ?: "—")
                        Fact(stringResource(R.string.created_at), dates.dateTimeSeconds(message.date))
                        Fact(stringResource(R.string.from), message.from.joinToString(", ") { it.full })
                        Fact(stringResource(R.string.to), message.to.joinToString(", ") { it.full })
                        Fact(stringResource(R.string.subject), message.subject)
                        for (check in original.checks) {
                            Fact(check.method.uppercase(), check.domain?.let { "${check.result.uppercase()} · $it" } ?: check.result.uppercase())
                        }
                    }
                }
                HorizontalDivider()
                when {
                    original.loading || (path != null && lines == null) -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    lines != null -> SelectionContainer {
                        // Laid out as it scrolls by, so a mail of megabytes opens at once.
                        LazyColumn(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
                            items(lines.orEmpty()) { Text(it, fontFamily = FontFamily.Monospace, fontSize = 12.sp, lineHeight = 16.sp) }
                        }
                    }
                    else -> Text(
                        original.error ?: stringResource(R.string.original_too_large),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.widthIn(min = 96.dp, max = 120.dp))
        Text(value, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis, color = Color.Unspecified)
    }
}
