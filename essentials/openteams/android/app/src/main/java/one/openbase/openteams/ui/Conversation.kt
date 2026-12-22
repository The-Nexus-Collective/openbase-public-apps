package one.openbase.openteams.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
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
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.ConversationView
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.RowKind

val ConversationView.direct: Boolean get() = kind == RowKind.DIRECT || kind == RowKind.GROUP

/** The name in words: `#name` for a public channel; a private one is drawn with its lock. */
val ConversationView.heading: String get() = if (direct || kind == RowKind.PRIVATE) title else "#$title"

/**
 * One conversation, or the thread open in it: the title bar, the messages from the newest at
 * the bottom, and the composer, which rides on the keyboard.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationScreen(model: AppModel, thread: Boolean) {
    val conv = (if (thread) model.thread else model.conversation) ?: return
    var members by remember { mutableStateOf(false) }
    var meeting by remember { mutableStateOf(false) }
    // The composer takes the navigation bar's and the keyboard's insets itself.
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = { model.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back)) }
                },
                title = { TitleView(conv, model.account.person?.id) { members = true } },
                actions = { if (!thread) ConversationActions(model, conv, { members = true }, { meeting = true }) },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
            Box(Modifier.weight(1f)) { Messages(model, conv, thread) }
            Composer(model, conv, thread)
        }
    }
    if (members) MembersSheet(model, conv) { members = false }
    if (meeting) {
        AlertDialog(
            onDismissRequest = { meeting = false },
            title = { Text(stringResource(R.string.start_meeting_question)) },
            text = { Text(stringResource(R.string.start_meeting_detail)) },
            confirmButton = { TextButton(onClick = { meeting = false; model.engine.startMeeting() }) { Text(stringResource(R.string.start_meeting)) } },
            dismissButton = { TextButton(onClick = { meeting = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
    if (!thread && model.assistant.place == uniffi.openteams_engine.AssistantPlace.BESIDE) AssistantSheet(model)
    if (!thread) conv.form?.let { SlackForm(model, it) }
}

@Composable
private fun ConversationActions(model: AppModel, conv: ConversationView, showMembers: () -> Unit, startMeeting: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    var schedule by remember { mutableStateOf(false) }
    if (schedule) ScheduleMeeting(model, conv) { schedule = false }
    val available = model.call.view == null
    if (available && conv.canHuddle && conv.huddle.isNotEmpty()) {
        val names = conv.huddle.joinToString(", ") { it.name }
        val label = stringResource(R.string.join_huddle_with, names)
        Surface(
            shape = CircleShape,
            color = HuddleGreen,
            contentColor = Color.White,
            modifier = Modifier.heightIn(min = 40.dp).semantics { contentDescription = label },
            onClick = { model.call.huddle { model.engine.openHuddle(conv.channel, null, null) } },
        ) {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Filled.Headphones, contentDescription = null, modifier = Modifier.size(18.dp))
                Text(stringResource(R.string.join), fontWeight = FontWeight.SemiBold)
            }
        }
    } else if (available && conv.canHuddle) {
        IconButton(onClick = { model.call.huddle { model.engine.openHuddle(conv.channel, null, null) } }) {
            Icon(Icons.Filled.Headphones, contentDescription = stringResource(R.string.start_huddle))
        }
    }
    if (available) IconButton(onClick = startMeeting) { Icon(Icons.Filled.Videocam, contentDescription = stringResource(R.string.start_meeting)) }
    Box {
        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more)) }
        DropdownMenu(menu, onDismissRequest = { menu = false }) {
            if (model.assistant.available) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.ask_about_conversation, model.assistant.name)) },
                    leadingIcon = { Icon(Icons.Filled.AutoAwesome, null) },
                    onClick = { menu = false; model.engine.toggleAssistantBeside() },
                )
                HorizontalDivider()
            }
            DropdownMenuItem(text = { Text(stringResource(R.string.search)) }, onClick = {
                menu = false
                model.searchIn(conv.channel)
            })
            DropdownMenuItem(text = { Text(stringResource(R.string.schedule_meeting)) }, onClick = { menu = false; schedule = true })
            DropdownMenuItem(text = { Text(stringResource(R.string.members)) }, leadingIcon = { Icon(Icons.Filled.People, null) }, onClick = { menu = false; showMembers() })
            model.rows.firstOrNull { it.id == conv.channel }?.let { row ->
                DropdownMenuItem(
                    text = { Text(stringResource(if (row.starred) R.string.unstar else R.string.star)) },
                    leadingIcon = { Icon(if (row.starred) Icons.Filled.Star else Icons.Outlined.StarOutline, null) },
                    onClick = { menu = false; model.engine.star(row.id, !row.starred) },
                )
                DropdownMenuItem(
                    text = { Text(stringResource(if (row.muted) R.string.unmute else R.string.mute)) },
                    leadingIcon = { Icon(if (row.muted) Icons.Filled.Notifications else Icons.Filled.NotificationsOff, null) },
                    onClick = { menu = false; model.engine.mute(row.id, !row.muted) },
                )
            }
            if (!conv.direct && conv.member) {
                HorizontalDivider()
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.leave_channel), color = MaterialTheme.colorScheme.error) },
                    leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, null, tint = MaterialTheme.colorScheme.error) },
                    onClick = { menu = false; model.engine.leave(conv.channel) },
                )
            }
        }
    }
}

/** The title beside the back arrow; a thread names the conversation it belongs to. */
@Composable
private fun TitleView(conv: ConversationView, me: String?, tap: () -> Unit) {
    val thread = conv.thread != null
    val other: PersonView? = if (conv.kind == RowKind.DIRECT && !thread) conv.people.firstOrNull { it.id != me } ?: conv.people.firstOrNull() else null
    val hint = stringResource(R.string.shows_members)
    Row(
        Modifier.clickable(onClickLabel = hint, onClick = tap),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (other != null) AvatarWithPresence(other, 30.dp, 10.dp)
        Column {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (!thread && conv.kind == RowKind.PRIVATE) Icon(Icons.Filled.Lock, contentDescription = null, modifier = Modifier.size(14.dp))
                Text(if (thread) stringResource(R.string.thread) else conv.heading, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (other != null) StatusEmoji(other)
            }
            val subtitle = when {
                thread -> conv.topic
                other != null -> stringResource(if (other.online) R.string.active else R.string.away)
                else -> pluralStringResource(R.plurals.members, conv.members.toInt(), conv.members.toInt())
            }
            Text(subtitle, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * The messages, newest at the bottom. Scrolling near the oldest asks for older ones, near the
 * newest for newer ones while there are; the engine marks them read while the newest is in view.
 */
@Composable
private fun Messages(model: AppModel, conv: ConversationView, thread: Boolean) {
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val current by rememberUpdatedState(conv)
    val newest = conv.messages.reversed()
    var atBottom by remember { mutableStateOf(true) }

    LaunchedEffect(state) {
        snapshotFlow { state.firstVisibleItemIndex == 0 && state.firstVisibleItemScrollOffset < 48 }.distinctUntilChanged().collect {
            atBottom = it
            model.engine.setAtBottom(thread, it)
        }
    }
    // Out of sight it reads nothing, whatever it showed last.
    DisposableEffect(thread) {
        onDispose { model.engine.setAtBottom(thread, false) }
    }
    LaunchedEffect(state) {
        snapshotFlow { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index to state.layoutInfo.totalItemsCount }.collect { (last, total) ->
            val c = current
            if (last != null && last >= total - 8 && c.hasOlder && !c.loadingOlder) model.engine.loadOlder(thread)
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { state.firstVisibleItemIndex }.collect { first ->
            val c = current
            if (first <= 4 && c.hasNewer && !c.loadingNewer) model.engine.loadNewer(thread)
        }
    }
    // What the engine asks to show: a message (a search hit, a notification) or the newest.
    LaunchedEffect(conv.scroll.serial) {
        val target = conv.scroll.message
        val index = target?.let { id -> newest.indexOfFirst { it.id == id }.takeIf { it >= 0 } ?: if (conv.root?.id == id) newest.size + 1 else null }
        state.scrollToItem(index ?: 0)
    }
    // A new message at the bottom keeps the list there while it was.
    LaunchedEffect(newest.firstOrNull()?.key) {
        if (atBottom && state.firstVisibleItemIndex <= 1) state.animateScrollToItem(0)
    }

    Box(Modifier.fillMaxSize()) {
        LazyColumn(state = state, reverseLayout = true, modifier = Modifier.fillMaxSize()) {
            items(newest, key = { it.key }, contentType = { "message" }) { message ->
                MessageRow(model, message, thread)
            }
            if (thread) {
                if (newest.isNotEmpty()) item(key = "divider", contentType = "divider") { ThreadDivider(newest.size) }
                conv.root?.let { root -> item(key = "root:${root.key}", contentType = "message") { MessageRow(model, root, thread = true) } }
            } else {
                when {
                    conv.loadingOlder -> item(key = "older", contentType = "older") {
                        Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) }
                    }
                    newest.isEmpty() && !conv.fresh -> item(key = "skeleton", contentType = "skeleton") { SkeletonRows() }
                    !conv.hasOlder -> item(key = "start", contentType = "start") { ConversationStart(conv) }
                }
            }
            if (conv.error != null) item(key = "error") {
                Text(conv.error.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp))
            }
        }
        if (!atBottom || conv.hasNewer) {
            SmallFloatingActionButton(
                onClick = {
                    if (conv.hasNewer) model.engine.showNewest(thread) else scope.launch { state.animateScrollToItem(0) }
                },
                shape = CircleShape,
                modifier = Modifier.align(Alignment.BottomEnd).padding(14.dp),
            ) { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = stringResource(R.string.jump_to_newest)) }
        }
    }
}

@Composable
private fun ThreadDivider(count: Int) {
    Row(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(pluralStringResource(R.plurals.replies, count, count), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        HorizontalDivider(Modifier.weight(1f))
    }
}

@Composable
private fun ConversationStart(conv: ConversationView) {
    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 24.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (conv.kind == RowKind.PRIVATE) Icon(Icons.Filled.Lock, contentDescription = null, modifier = Modifier.size(20.dp))
            Text(conv.heading, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        }
        Text(
            if (conv.direct) stringResource(R.string.beginning_direct) else stringResource(R.string.beginning_of, conv.heading, conv.topic),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Grey lines where messages will be, while a conversation loads for the first time. */
@Composable
fun SkeletonRows() {
    val shade = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    val loading = stringResource(R.string.loading)
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 24.dp).semantics { contentDescription = loading }, verticalArrangement = Arrangement.spacedBy(20.dp)) {
        for ((a, b, third) in listOf(Triple(96, 260, true), Triple(120, 200, false), Triple(84, 280, false), Triple(140, 220, true), Triple(104, 240, false))) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(36.dp).background(shade, RoundedCornerShape(10.dp)))
                Column(Modifier.padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.width(a.dp).height(10.dp).background(shade, CircleShape))
                    Box(Modifier.width(b.dp).height(10.dp).background(shade, CircleShape))
                    if (third) Box(Modifier.width((b * 0.6f).dp).height(10.dp).background(shade, CircleShape))
                }
            }
        }
    }
}
