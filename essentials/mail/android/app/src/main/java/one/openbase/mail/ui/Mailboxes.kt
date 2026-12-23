package one.openbase.mail.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MoveToInbox
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.UnfoldMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.FolderRole
import uniffi.openmail_engine.MailAccountView
import uniffi.openmail_engine.Place
import uniffi.openmail_engine.SpaceState
import uniffi.openmail_engine.WorkspaceView

/**
 * The lists that join every workspace first (every inbox, unread and starred mail, then every
 * sent, drafts, archive, spam and trash folder), then each workspace with its mail accounts and
 * their folders. The head switches between the workspaces and adds one; at the foot, the person
 * with the settings and signing out.
 */
@Composable
fun Mailboxes(model: AppModel, onPicked: () -> Unit) {
    var signingOut by remember { mutableStateOf(false) }
    val place = model.list.place
    val pick = { p: Place -> model.show(p); onPicked() }
    Column {
        LazyColumn(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            item { WorkspaceSwitcher(model, onPicked) }
            item { Entry(stringResource(R.string.all_inboxes), Icons.Outlined.Inbox, model.mailboxes.inboxUnread, place == Place.AllInboxes) { pick(Place.AllInboxes) } }
            item { Entry(stringResource(R.string.unread), Icons.Outlined.MarkEmailUnread, model.mailboxes.inboxUnread, place == Place.AllUnread) { pick(Place.AllUnread) } }
            item { Entry(stringResource(R.string.starred), Icons.Outlined.StarOutline, 0u, place == Place.AllFlagged) { pick(Place.AllFlagged) } }
            items(model.mailboxes.joined, key = { "joined-${it.role}" }) { joined ->
                val here = Place.AllOf(joined.role)
                Entry(joined.title, joined.role.icon, joined.count, place == here) { pick(here) }
            }
            for (section in model.mailboxes.sections) {
                item(key = "head-${section.workspace}") {
                    HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    Text(section.name, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp, top = 4.dp, bottom = 6.dp))
                }
                val note = when {
                    section.state == SpaceState.UNAVAILABLE -> R.string.not_set_up
                    section.state == SpaceState.FAILED && section.accounts.isEmpty() -> R.string.could_not_load_the_mailboxes
                    else -> null
                }
                when {
                    note != null -> item(key = "note-${section.workspace}") {
                        Text(stringResource(note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                    }
                    section.state == SpaceState.LOADING && section.accounts.isEmpty() -> item(key = "load-${section.workspace}") {
                        Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
                    }
                    else -> items(section.accounts, key = { "${it.workspace}/${it.id}" }) { account -> AccountRows(account, place, pick) }
                }
            }
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().padding(start = 28.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(model.account.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(model.account.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { model.settingsOpen = true; onPicked() }) { Icon(Icons.Outlined.Settings, stringResource(R.string.settings)) }
            IconButton(onClick = { signingOut = true }) { Icon(if (model.demo) Icons.Filled.Refresh else Icons.AutoMirrored.Outlined.Logout, stringResource(if (model.demo) R.string.reset_demo else R.string.sign_out)) }
        }
    }
    if (signingOut) {
        AlertDialog(
            onDismissRequest = { signingOut = false },
            text = { Text(stringResource(if (model.demo) R.string.reset_demo_question else R.string.sign_out_question)) },
            confirmButton = { TextButton(onClick = { signingOut = false; model.signOut(); onPicked() }) { Text(stringResource(if (model.demo) R.string.reset_demo else R.string.sign_out), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { signingOut = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

/** The app's name over the workspace in front; a tap picks another, all of them, or adds one. */
@Composable
private fun WorkspaceSwitcher(model: AppModel, onPicked: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf<WorkspaceView?>(null) }
    val workspaces = model.workspaces
    val current = model.workspace
    val several = workspaces.size > 1
    val elsewhere = model.unreadElsewhere
    val news = stringResource(R.string.new_in_others)
    Box(Modifier.padding(top = 12.dp, bottom = 8.dp)) {
        Row(
            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                .clickable(enabled = several || !model.demo, onClickLabel = stringResource(R.string.workspaces)) { open = true }
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                Text(
                    current?.name ?: if (several) stringResource(R.string.all_workspaces) else workspaces.firstOrNull()?.name.orEmpty(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (elsewhere > 0) Badge(Modifier.semantics { contentDescription = news }) { Text(if (elsewhere > 99) "99+" else "$elsewhere") }
            Icon(Icons.Outlined.UnfoldMore, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (several) {
                val choose = { id: String? ->
                    open = false
                    model.engine.selectWorkspace(id)
                    onPicked()
                }
                WorkspaceChoice(stringResource(R.string.all_workspaces), 0u, current == null) { choose(null) }
                for (w in workspaces) WorkspaceChoice(w.name, if (w.id == current?.id) 0u else w.unread, w.id == current?.id) { choose(w.id) }
            }
            if (!model.demo) {
                if (several) HorizontalDivider()
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.add_workspace)) },
                    leadingIcon = { Icon(Icons.Outlined.Add, null) },
                    onClick = {
                        open = false
                        onPicked()
                        model.addWorkspace()
                    },
                )
                if (several && current != null) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.sign_out_of, current.name)) },
                        leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Logout, null) },
                        onClick = {
                            open = false
                            leaving = current
                        },
                    )
                }
            }
        }
    }
    leaving?.let { workspace ->
        AlertDialog(
            onDismissRequest = { leaving = null },
            text = { Text(stringResource(R.string.sign_out_of_question, workspace.name)) },
            confirmButton = { TextButton(onClick = { leaving = null; model.engine.signOutOf(workspace.id) }) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { leaving = null }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

@Composable
private fun WorkspaceChoice(name: String, unread: UInt, current: Boolean, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { if (current) Icon(Icons.Outlined.Check, null) },
        trailingIcon = if (unread > 0u) ({ Text(unread.toString(), style = MaterialTheme.typography.labelLarge) }) else null,
        onClick = onClick,
        modifier = Modifier.semantics { selected = current },
    )
}

@Composable
private fun Entry(label: String, icon: ImageVector, count: UInt, selected: Boolean, detail: String? = null, trailing: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    NavigationDrawerItem(
        label = {
            Column {
                Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        },
        icon = { Icon(icon, contentDescription = null) },
        badge = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                if (count > 0u) Text(count.toString(), style = MaterialTheme.typography.labelLarge)
                trailing?.invoke()
            }
        },
        selected = selected,
        onClick = onClick,
    )
}

/** One mail account: its inbox right away, named with its address, its other folders folded in behind the arrow. */
@Composable
private fun AccountRows(account: MailAccountView, place: Place, pick: (Place) -> Unit) {
    var expanded by rememberSaveable(account.workspace, account.id) { mutableStateOf(false) }
    val others = account.folders.filter { it.role != FolderRole.INBOX }
    Column {
        account.folders.firstOrNull { it.role == FolderRole.INBOX }?.let { inbox ->
            val here = Place.Folder(inbox.workspace, inbox.id)
            Entry(
                account.name,
                if (account.shared) Icons.Outlined.Group else Icons.Outlined.Inbox,
                inbox.unseen,
                place == here,
                detail = account.address,
                trailing = if (others.isEmpty()) null else {
                    {
                        IconButton(onClick = { expanded = !expanded }, modifier = Modifier.size(36.dp)) {
                            Icon(
                                if (expanded) Icons.Outlined.KeyboardArrowDown else Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                stringResource(if (expanded) R.string.hide_folders else R.string.show_folders),
                            )
                        }
                    }
                },
            ) { pick(here) }
        }
        if (expanded) {
            for (folder in others) {
                val here = Place.Folder(folder.workspace, folder.id)
                Box(Modifier.padding(start = 20.dp)) { Entry(folder.name, folder.role.icon, folder.unseen, place == here) { pick(here) } }
            }
        }
    }
}

val FolderRole.icon: ImageVector
    get() = when (this) {
        FolderRole.INBOX -> Icons.Outlined.Inbox
        FolderRole.DRAFTS -> Icons.Outlined.Description
        FolderRole.SENT -> Icons.AutoMirrored.Outlined.Send
        FolderRole.ARCHIVE -> Icons.Outlined.Archive
        FolderRole.JUNK -> Icons.Outlined.Report
        FolderRole.TRASH -> Icons.Outlined.Delete
        FolderRole.OTHER -> Icons.Outlined.Folder
    }

/** What deleting is called where the mail lies: from the trash it is gone for good. */
val FolderRole?.trashLabel: Int get() = if (this == FolderRole.TRASH) R.string.delete_forever else R.string.trash

/** Back to the inbox, from spam. */
val NotSpamIcon: ImageVector get() = Icons.Outlined.MoveToInbox
