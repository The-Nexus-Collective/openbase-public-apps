package one.openbase.openteams.ui

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AlternateEmail
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.Inbox
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import one.openbase.openteams.Appearance
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.NoticeView
import uniffi.openteams_engine.OwnStatusView
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.RowView
import uniffi.openteams_engine.Showing

/** The sheets the lists open. */
enum class ListSheet { NEW_CHANNEL, NEW_DIRECT, BROWSE }

/** The person's own status as one line: what they wrote, busy, and until when. */
@Composable
fun statusLine(status: OwnStatusView): String {
    val said = listOf(status.emoji, status.text).filter { it.isNotEmpty() }.joinToString(" ")
    val what = listOf(said, if (status.busy) stringResource(R.string.busy) else "").filter { it.isNotEmpty() }.joinToString(" · ")
    return listOf(what, status.untilLabel).filter { it.isNotEmpty() }.joinToString(" ")
}

fun openNotificationSettings(context: Context) {
    context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
}

/** The emoji someone set with their status, after their name. */
@Composable
fun StatusEmoji(person: PersonView) {
    if (person.statusEmoji.isNotEmpty()) Text(person.statusEmoji, style = MaterialTheme.typography.bodyMedium)
}

@Composable
fun ListSheets(model: AppModel, sheet: ListSheet?, close: () -> Unit) {
    when (sheet) {
        ListSheet.NEW_CHANNEL -> NewChannelSheet(model, close)
        ListSheet.NEW_DIRECT -> NewDirectSheet(model, close)
        ListSheet.BROWSE -> BrowseSheet(model, close)
        null -> Unit
    }
}

// Home

private data class RowGroup(val id: String, val title: String, val rows: List<RowView>)

/**
 * The workspace's conversations as in Slack's home: shortcuts, what is unread on top, then the
 * sections, each folding away on a tap of its title.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeList(model: AppModel, openDrawer: () -> Unit) {
    var sheet by remember { mutableStateOf<ListSheet?>(null) }
    var folded by rememberSaveable { mutableStateOf(setOf<String>()) }
    val title = model.sidebar.workspace.ifEmpty { "Teams" }
    val rows = model.rows
    val unread = rows.filter { !it.muted && (it.unread > 0u || it.mentions > 0u) }
    val groups = buildList {
        val moved = unread.map { it.id }.toSet()
        if (unread.isNotEmpty()) add(RowGroup("unread", stringResource(R.string.unread), unread))
        for (section in model.sidebar.sections) add(RowGroup(section.id, section.title, section.rows.filter { it.id !in moved }))
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { WorkspaceButton(model, title, openDrawer) },
                actions = { ComposeButton { sheet = it }; YouMenu(model) },
            )
        },
    ) { padding ->
        PullToRefreshBox(isRefreshing = false, onRefresh = { model.engine.wake() }, modifier = Modifier.padding(padding)) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                item { QuickTiles(model, unread) { sheet = it } }
                if (!model.account.online || model.account.problem != null) {
                    item {
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Filled.WifiOff, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
                            Text(model.account.problem ?: stringResource(R.string.offline), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                for (group in groups) {
                    val isFolded = group.id in folded
                    item(key = "header:${group.id}") {
                        SectionHeader(group.title, isFolded) { folded = if (isFolded) folded - group.id else folded + group.id }
                    }
                    if (!isFolded) {
                        if (group.id == "direct" && model.assistant.available) item(key = "assistant") { AssistantRow(model, 24.dp) { model.openAssistant() } }
                        items(group.rows, key = { "${group.id}:${it.id}" }) { row -> HomeRow(model, row) { model.open(row.id) } }
                        if (group.id == "channels") item(key = "add:channels") { AddChannelRow { sheet = it } }
                        if (group.id == "direct") item(key = "add:direct") { AddRow(stringResource(R.string.write_direct_message)) { sheet = ListSheet.NEW_DIRECT } }
                    }
                }
            }
            if (!model.sidebar.loaded && model.sidebar.sections.isEmpty()) CircularProgressIndicator(Modifier.align(Alignment.Center))
        }
    }
    ListSheets(model, sheet) { sheet = null }
}

@Composable
private fun SectionHeader(title: String, folded: Boolean, toggle: () -> Unit) {
    val state = if (folded) stringResource(R.string.collapsed) else stringResource(R.string.expanded)
    Row(
        Modifier.fillMaxWidth().clickable(onClick = toggle).padding(horizontal = 16.dp, vertical = 10.dp).semantics { stateDescription = state },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleSmall)
        Icon(
            if (folded) Icons.Filled.ChevronRight else Icons.Filled.ExpandMore,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun AddRow(title: String, action: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = action).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(Icons.Filled.Add, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(26.dp))
        Text(title, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun AddChannelRow(open: (ListSheet) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box {
        AddRow(stringResource(R.string.add_channel)) { menu = true }
        DropdownMenu(menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(stringResource(R.string.new_channel)) }, leadingIcon = { Icon(Icons.Filled.Add, null) }, onClick = { menu = false; open(ListSheet.NEW_CHANNEL) })
            DropdownMenuItem(text = { Text(stringResource(R.string.browse_channels)) }, leadingIcon = { Icon(Icons.Filled.Tag, null) }, onClick = { menu = false; open(ListSheet.BROWSE) })
        }
    }
}

/** Shortcuts above the lists: catching up goes through the unread conversations one by one. */
@Composable
private fun QuickTiles(model: AppModel, unread: List<RowView>, open: (ListSheet) -> Unit) {
    val mentioned = model.rows.filter { it.mentions > 0u }
    val mentions = mentioned.sumOf { it.mentions.toInt() }
    val replies = model.sidebar.unreadThreads.toInt()
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Tile(Icons.Filled.Inbox, stringResource(R.string.catch_up), if (unread.isEmpty()) stringResource(R.string.all_read) else stringResource(R.string.n_new, unread.size), unread.isNotEmpty()) {
            model.catchingUp = true
        }
        Tile(Icons.Filled.Forum, stringResource(R.string.threads), if (replies == 0) stringResource(R.string.all_read) else stringResource(R.string.n_new, replies), replies > 0) {
            model.open(Showing.THREADS)
        }
        Tile(Icons.Filled.AlternateEmail, stringResource(R.string.mentions), if (mentions == 0) stringResource(R.string.none_new) else stringResource(R.string.n_new, mentions), mentions > 0) {
            mentioned.firstOrNull()?.let { model.open(it.id) }
        }
        Tile(Icons.Filled.BookmarkBorder, stringResource(R.string.saved), stringResource(R.string.for_later), false) { model.open(Showing.SAVED) }
        Tile(Icons.Filled.Tag, stringResource(R.string.channels), stringResource(R.string.browse), false) { open(ListSheet.BROWSE) }
        Tile(Icons.Filled.People, stringResource(R.string.people), stringResource(R.string.new_message), false) { open(ListSheet.NEW_DIRECT) }
    }
}

@Composable
private fun Tile(icon: ImageVector, title: String, detail: String, lit: Boolean, action: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    // One width and one line of text for every card, so all are the same size in every language.
    val width = with(LocalDensity.current) { 124.sp.toDp() }
    Column(
        Modifier
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .clickable(onClick = action)
            .padding(12.dp)
            .width(width),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box {
            Icon(icon, contentDescription = null, modifier = Modifier.size(22.dp))
            if (lit) Box(Modifier.align(Alignment.TopEnd).size(7.dp).background(BadgeRed, CircleShape))
        }
        Column {
            Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ComposeButton(open: (ListSheet) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { menu = true }) {
            Icon(Icons.Filled.Edit, contentDescription = stringResource(R.string.new_))
        }
        DropdownMenu(menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(stringResource(R.string.new_direct_message)) }, leadingIcon = { Icon(Icons.Filled.PersonAdd, null) }, onClick = { menu = false; open(ListSheet.NEW_DIRECT) })
            DropdownMenuItem(text = { Text(stringResource(R.string.new_channel)) }, leadingIcon = { Icon(Icons.Filled.Tag, null) }, onClick = { menu = false; open(ListSheet.NEW_CHANNEL) })
            DropdownMenuItem(text = { Text(stringResource(R.string.browse_channels)) }, leadingIcon = { Icon(Icons.AutoMirrored.Filled.List, null) }, onClick = { menu = false; open(ListSheet.BROWSE) })
        }
    }
}

@Composable
private fun WorkspaceButton(model: AppModel, title: String, openDrawer: () -> Unit) {
    val current = model.account.workspaces.firstOrNull { it.id == model.account.current }
    val others = model.account.workspaces.filter { it.id != model.account.current }.sumOf { it.attention.toInt() }
    val label = stringResource(R.string.workspaces)
    Row(
        Modifier.clip(RoundedCornerShape(10.dp)).clickable(onClick = openDrawer).semantics { contentDescription = label }.padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box {
            if (current != null) WorkspaceTile(current, 30.dp)
            if (others > 0) Box(Modifier.align(Alignment.TopEnd).size(10.dp).background(BadgeRed, CircleShape).border(1.5.dp, Color.White, CircleShape))
        }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 230.dp))
    }
}

/** The person's own menu: status, notifications, appearance and signing out. */
@Composable
fun YouMenu(model: AppModel) {
    var open by remember { mutableStateOf(false) }
    val context = LocalContext.current
    Box {
        IconButton(onClick = { open = true }) {
            val me = model.account.person
            if (me != null) {
                Box {
                    Avatar(me, 30.dp)
                    Presence(model.account.online, 10.dp, Modifier.align(Alignment.BottomEnd))
                }
            }
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            model.account.person?.let { me ->
                Text(me.name, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                val line = model.account.status?.let { statusLine(it) }.orEmpty()
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(stringResource(R.string.set_status))
                            if (line.isNotEmpty()) Text(line, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    },
                    leadingIcon = { Icon(Icons.Outlined.EmojiEmotions, null) },
                    onClick = { open = false; model.editingStatus = true },
                )
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.notification_settings)) },
                    leadingIcon = { Icon(Icons.Outlined.Notifications, null) },
                    onClick = { open = false; openNotificationSettings(context) },
                )
                HorizontalDivider()
            }
            Text(stringResource(R.string.appearance), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            for ((choice, label) in listOf(Appearance.SYSTEM to R.string.appearance_system, Appearance.LIGHT to R.string.appearance_light, Appearance.DARK to R.string.appearance_dark)) {
                DropdownMenuItem(
                    text = { Text(stringResource(label)) },
                    leadingIcon = { if (model.appearance == choice) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                    onClick = { open = false; model.choose(choice) },
                )
            }
            if (model.demo) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.pause_demo)) },
                    leadingIcon = { if (model.demoPaused) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                    onClick = { model.toggleDemo(); open = false },
                )
            }
            if (!model.demo) {
                HorizontalDivider()
                val current = model.account.workspaces.takeIf { it.size > 1 }?.firstOrNull { it.id == model.account.current }
                if (current != null) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.sign_out_of, current.name), color = MaterialTheme.colorScheme.error) },
                        leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, null, tint = MaterialTheme.colorScheme.error) },
                        onClick = { open = false; model.engine.signOutOf(current.id) },
                    )
                }
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) },
                    leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, null, tint = MaterialTheme.colorScheme.error) },
                    onClick = { open = false; model.engine.signOut() },
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeRow(model: AppModel, row: RowView, open: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val bold = (row.unread > 0u || row.mentions > 0u) && !row.muted
    val count = when {
        row.mentions > 0u -> row.mentions.toInt()
        (row.kind == RowKind.DIRECT || row.kind == RowKind.GROUP) && !row.muted -> row.unread.toInt()
        else -> 0
    }
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (row.selected && model.stack.isNotEmpty()) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else Color.Transparent)
                .combinedClickable(onClick = open, onLongClick = { menu = true })
                .padding(horizontal = 16.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.width(26.dp), contentAlignment = Alignment.Center) { RowIcon(row, 24.dp) }
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                // Weight alone tells unread from read: a paler read row would fall under 4.5:1.
                Text(row.title, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                row.person?.let { StatusEmoji(it) }
            }
            if (row.huddle) Icon(Icons.Filled.Headphones, contentDescription = stringResource(R.string.huddle_going_on), tint = HuddleGreen, modifier = Modifier.size(16.dp))
            if (row.muted) Icon(Icons.Filled.NotificationsOff, contentDescription = null, tint = MaterialTheme.colorScheme.outline, modifier = Modifier.size(16.dp))
            if (count > 0) CountBadge(count)
        }
        RowMenu(model, row, menu) { menu = false }
    }
}

@Composable
private fun RowMenu(model: AppModel, row: RowView, open: Boolean, close: () -> Unit) {
    DropdownMenu(open, onDismissRequest = close) {
        DropdownMenuItem(
            text = { Text(stringResource(if (row.starred) R.string.unstar else R.string.star)) },
            leadingIcon = { Icon(if (row.starred) Icons.Filled.Star else Icons.Outlined.StarOutline, null) },
            onClick = { close(); model.engine.star(row.id, !row.starred) },
        )
        DropdownMenuItem(
            text = { Text(stringResource(if (row.muted) R.string.unmute else R.string.mute)) },
            leadingIcon = { Icon(if (row.muted) Icons.Filled.Notifications else Icons.Filled.NotificationsOff, null) },
            onClick = { close(); model.engine.mute(row.id, !row.muted) },
        )
        if (row.kind == RowKind.CHANNEL || row.kind == RowKind.PRIVATE) {
            HorizontalDivider()
            DropdownMenuItem(
                text = { Text(stringResource(R.string.leave_channel), color = MaterialTheme.colorScheme.error) },
                leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, null, tint = MaterialTheme.colorScheme.error) },
                onClick = { close(); model.engine.leave(row.id) },
            )
        }
    }
}

@Composable
fun RowIcon(row: RowView, size: Dp) {
    when (row.kind) {
        RowKind.CHANNEL -> Icon(Icons.Filled.Tag, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(size * 0.8f))
        RowKind.PRIVATE -> Icon(Icons.Filled.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(size * 0.7f))
        RowKind.GROUP -> Box(Modifier.size(size).background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape(size * 0.28f)), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.Groups, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(size * 0.6f))
        }
        RowKind.DIRECT -> row.person?.let { AvatarWithPresence(it, size) }
    }
}

@Composable
fun AssistantRow(model: AppModel, size: Dp, open: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = open).padding(horizontal = 16.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(size).background(MaterialTheme.colorScheme.tertiary, RoundedCornerShape(size * 0.28f)), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = Color.White, modifier = Modifier.size(size * 0.6f))
        }
        Column(Modifier.weight(1f)) {
            Text(model.assistant.name, maxLines = 1)
            model.assistant.chats.firstOrNull()?.let {
                Text(it.title, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (model.assistant.waiting > 0u) CountBadge(model.assistant.waiting.toInt())
    }
}

// Direct messages

@Composable
fun DirectList(model: AppModel) {
    var sheet by remember { mutableStateOf<ListSheet?>(null) }
    val rows = model.sidebar.direct
    TitledList(stringResource(R.string.direct_messages), actions = {
        IconButton(onClick = { sheet = ListSheet.NEW_DIRECT }) { Icon(Icons.Filled.Edit, contentDescription = stringResource(R.string.new_direct_message)) }
    }) {
        PullToRefreshBox(isRefreshing = false, onRefresh = { model.engine.wake() }) {
            LazyColumn(Modifier.fillMaxSize()) {
                if (model.assistant.available) item(key = "assistant") { AssistantRow(model, 44.dp) { model.openAssistant() } }
                items(rows, key = { it.id }) { row -> DirectRow(model, row) }
            }
            if (rows.isEmpty() && model.sidebar.loaded && !model.assistant.available) {
                Empty(stringResource(R.string.no_direct_messages), stringResource(R.string.no_direct_messages_detail), stringResource(R.string.new_message)) { sheet = ListSheet.NEW_DIRECT }
            }
        }
    }
    ListSheets(model, sheet) { sheet = null }
}

@Composable
private fun DirectRow(model: AppModel, row: RowView) {
    val unread = row.unread > 0u && !row.muted
    val subtitle = when {
        row.preview.isNotEmpty() -> row.preview
        row.kind == RowKind.GROUP -> stringResource(R.string.group)
        row.person != null -> stringResource(if (row.person!!.online) R.string.active else R.string.away)
        else -> ""
    }
    Row(
        Modifier.fillMaxWidth().clickable { model.open(row.id) }.padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RowIcon(row, 44.dp)
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(row.title, fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                row.person?.let { StatusEmoji(it) }
            }
            Text(
                subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = if (unread && row.preview.isNotEmpty()) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.`when`, style = MaterialTheme.typography.bodySmall, color = if (unread) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
            if (unread) CountBadge(row.unread.toInt())
        }
    }
}

// Activity

/** Slack's Activity: the person's notifications here, the newest first. */
@Composable
fun ActivityList(model: AppModel) {
    var unreadOnly by rememberSaveable { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val items = model.activity.items.filter { !unreadOnly || it.unread }
    TitledList(stringResource(R.string.activity), actions = {
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.FilterList, contentDescription = stringResource(R.string.unread_only)) }
            DropdownMenu(menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.unread_only)) },
                    leadingIcon = { if (unreadOnly) Icon(Icons.Filled.Check, null) else Spacer(Modifier.size(24.dp)) },
                    onClick = { menu = false; unreadOnly = !unreadOnly },
                )
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.mark_all_read)) },
                    enabled = model.activity.unread > 0u,
                    onClick = { menu = false; model.engine.readAllNotices() },
                )
            }
        }
    }) {
        PullToRefreshBox(isRefreshing = false, onRefresh = { model.engine.wake() }) {
            LazyColumn(Modifier.fillMaxSize()) {
                items(items, key = { it.id }) { notice -> NoticeRow(notice) { model.openNotice(notice) } }
            }
            when {
                !model.activity.loaded -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                items.isEmpty() -> Empty(stringResource(R.string.no_activity), stringResource(R.string.no_activity_detail))
            }
        }
    }
}

@Composable
private fun NoticeRow(notice: NoticeView, open: () -> Unit) {
    val unreadLabel = stringResource(R.string.unread_item, notice.title)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = open)
            .semantics { if (notice.unread) contentDescription = unreadLabel }
            .padding(start = 8.dp, end = 16.dp, top = 10.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.padding(top = 16.dp).size(8.dp).background(if (notice.unread) MaterialTheme.colorScheme.primary else Color.Transparent, CircleShape))
        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
            val sender = notice.sender
            if (sender != null) Avatar(sender, 40.dp) else Icon(Icons.Filled.Notifications, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.width(6.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(notice.title, fontWeight = if (notice.unread) FontWeight.SemiBold else FontWeight.Normal, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(6.dp))
                Text(notice.`when`, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            if (notice.body.isNotEmpty()) Text(notice.body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TitledList(title: String, actions: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    Scaffold(topBar = { TopAppBar(title = { Text(title, fontWeight = FontWeight.Bold) }, actions = { actions() }) }) { padding ->
        Box(Modifier.padding(padding)) { content() }
    }
}

/** What a list says while it holds nothing. */
@Composable
fun Empty(title: String, detail: String, action: String? = null, onAction: () -> Unit = {}) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.size(6.dp))
        Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (action != null) {
            Spacer(Modifier.size(12.dp))
            Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.primary) {
                TextButton(onClick = onAction) { Text(action, color = MaterialTheme.colorScheme.onPrimary) }
            }
        }
    }
}
