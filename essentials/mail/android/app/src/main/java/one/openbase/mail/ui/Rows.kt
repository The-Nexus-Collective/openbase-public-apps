package one.openbase.mail.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Person
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import java.util.Locale
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.mail.MailOrigin
import one.openbase.mail.R
import uniffi.openmail_engine.MailRow

/**
 * The account a mail lies in and, with several workspaces, its workspace, told apart by a dot of
 * the workspace's colour; the words keep the secondary colour so they stay readable.
 */
@Composable
fun OriginLine(origin: MailOrigin) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        origin.workspace?.let { workspace ->
            Row(
                Modifier.background(MaterialTheme.colorScheme.surfaceVariant, CircleShape).padding(horizontal = 6.dp, vertical = 1.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box(Modifier.size(7.dp).background(origin.tint?.let { OriginTints[it] } ?: MaterialTheme.colorScheme.outline, CircleShape))
                Text(workspace, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
        }
        Text(origin.text, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A dot for unread mail, as in the list. */
@Composable
fun UnreadDot(seen: Boolean, size: Int = 9) {
    Box(Modifier.padding(top = 6.dp).size(size.dp).background(if (seen) Color.Transparent else MaterialTheme.colorScheme.primary, CircleShape))
}

/** The first letter of a name in a round of one of three quiet tones, picked by the name; a tick once the row is picked. */
@Composable
fun Avatar(name: String, size: Dp = 40.dp, picked: Boolean = false) {
    val scheme = MaterialTheme.colorScheme
    val (back, front) = if (picked) {
        scheme.primary to scheme.onPrimary
    } else {
        listOf(
            scheme.primaryContainer to scheme.onPrimaryContainer,
            scheme.secondaryContainer to scheme.onSecondaryContainer,
            scheme.tertiaryContainer to scheme.onTertiaryContainer,
        )[name.hashCode().mod(3)]
    }
    val initial = name.firstOrNull { it.isLetterOrDigit() }?.toString()?.uppercase(Locale.getDefault())
    Box(Modifier.size(size).background(back, CircleShape).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        when {
            picked -> Icon(Icons.Filled.Check, null, Modifier.size(size / 2), tint = front)
            initial != null -> Text(initial, color = front, style = if (size >= 40.dp) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge)
            else -> Icon(Icons.Outlined.Person, null, Modifier.size(size / 2), tint = front)
        }
    }
}

/** A conversation in the list: unread ones stand out in bold, as in Material's mail lists. */
@Composable
fun MailRowView(row: MailRow, origin: MailOrigin?, compact: Boolean, picked: Boolean, modifier: Modifier = Modifier) {
    val dates = dates
    val unread = !row.seen
    val weight = if (unread) FontWeight.Bold else FontWeight.Normal
    val unreadLabel = stringResource(R.string.unread)
    val gap = if (compact) 8.dp else 12.dp
    Row(
        modifier.semantics { if (unread) stateDescription = unreadLabel }.padding(horizontal = 16.dp, vertical = gap),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box {
            Avatar(row.correspondent, if (compact) 32.dp else 40.dp, picked)
            if (unread && !picked) {
                Box(Modifier.align(Alignment.TopEnd).background(MaterialTheme.colorScheme.surface, CircleShape)
                    .padding(2.dp).size(9.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
            }
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (row.draft) Text(stringResource(R.string.draft), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.error)
                    Text(
                        row.correspondent.ifEmpty { stringResource(if (row.draft) R.string.no_recipients else R.string.no_sender) },
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = weight,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (row.members.size > 1) {
                        val count = row.members.size
                        val label = pluralStringResource(R.plurals.messages, count, count)
                        Text(
                            "$count",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.semantics { contentDescription = label },
                        )
                    }
                }
                if (row.attachments) Icon(Icons.Outlined.AttachFile, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                if (row.flagged) Icon(Icons.Filled.Star, null, Modifier.size(16.dp), tint = FlagOrange)
                Text(
                    dates.short(row.date, stringResource(R.string.yesterday)),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = weight,
                    color = if (unread) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(row.subject.ifEmpty { stringResource(R.string.no_subject) }, style = MaterialTheme.typography.bodyMedium, fontWeight = weight, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!compact) {
                Text(row.preview, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            origin?.let {
                Spacer(Modifier.height(4.dp))
                OriginLine(it)
            }
        }
    }
}
