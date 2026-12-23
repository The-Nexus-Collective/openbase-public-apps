package one.openbase.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Deselect
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.ComposeMode
import uniffi.openmail_engine.Density
import uniffi.openmail_engine.FolderRole
import uniffi.openmail_engine.FolderView
import uniffi.openmail_engine.ListFilters
import uniffi.openmail_engine.ListView
import uniffi.openmail_engine.MailRow
import uniffi.openmail_engine.MessageRef
import uniffi.openmail_engine.Place

/**
 * The mail of the place in the drawer, newest first, one row per conversation; in the joined
 * lists, each row says which account and workspace it is from. A long press picks rows, and what
 * is done then acts on all their mail at once.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailList(model: AppModel, menu: (() -> Unit)?) {
    val list = model.list
    var picked by remember { mutableStateOf(setOf<String>()) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var before by remember { mutableStateOf<Place>(Place.AllInboxes) }
    var pulled by remember { mutableStateOf(false) }
    val selecting = picked.isNotEmpty()
    val focusManager = LocalFocusManager.current

    LaunchedEffect(list.place) { picked = emptySet() }
    LaunchedEffect(list.items) {
        val ids = list.items.map { it.id }.toSet()
        if (!ids.containsAll(picked)) picked = picked intersect ids
    }
    LaunchedEffect(list.loading) { if (!list.loading) pulled = false }
    val closeSearch = {
        searching = false
        query = ""
        if (list.place is Place.Search) model.show(before)
    }
    BackHandler(selecting) { picked = emptySet() }
    BackHandler(searching && !selecting) { closeSearch() }

    Scaffold(
        topBar = {
            when {
                selecting -> SelectingBar(model, list, picked) { picked = it }
                searching -> SearchBar(query, {
                    query = it
                    if (it.isBlank() && list.place is Place.Search) model.show(before)
                }, onClose = closeSearch) {
                    val text = query.trim()
                    if (text.isNotEmpty()) {
                        if (list.place !is Place.Search) before = list.place
                        model.show(Place.Search(text))
                        focusManager.clearFocus()
                    }
                }
                else -> TopAppBar(
                    title = {
                        Column {
                            Text(list.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                            if (model.workspaces.size > 1) Text(model.workspace?.name ?: stringResource(R.string.all_workspaces), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    },
                    navigationIcon = { if (menu != null) IconButton(onClick = menu) { Icon(Icons.Outlined.Menu, stringResource(R.string.mailboxes)) } },
                    actions = {
                        IconButton(onClick = { searching = true }) { Icon(Icons.Outlined.Search, stringResource(R.string.search)) }
                        FilterMenu(model, list.filters)
                    },
                )
            }
        },
        bottomBar = {
            if (!selecting && !searching && model.senders.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.End) {
                    ExtendedFloatingActionButton(
                        onClick = { model.compose(ComposeMode.NEW) },
                        icon = { Icon(Icons.Outlined.Edit, null) },
                        text = { Text(stringResource(R.string.new_mail)) },
                    )
                }
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding)) {
            ActiveFilters(model, list)
            PullToRefreshBox(
                isRefreshing = pulled && list.loading,
                onRefresh = { pulled = true; model.engine.refresh() },
                modifier = Modifier.fillMaxSize(),
            ) {
                Rows(model, list, picked, selecting) { picked = it }
                if (list.items.isEmpty()) Empty(list)
                if (model.engine.unsent() > 0u) {
                    Text(
                        stringResource(R.string.waiting_to_send),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.align(Alignment.BottomStart).padding(16.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh, MaterialTheme.shapes.small).padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun ActiveFilters(model: AppModel, list: ListView) {
    val f = list.filters
    if (!f.unread && !f.flagged && !f.attachments) return
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(java.text.NumberFormat.getInstance(dates.locale).format(list.items.size))
        val chip = @Composable { label: Int, next: ListFilters ->
            TextButton(onClick = { model.engine.setFilters(next) }) {
                Text(stringResource(label))
                Icon(Icons.Outlined.Close, null, Modifier.size(16.dp))
            }
        }
        if (f.unread) chip(R.string.unread, f.copy(unread = false))
        if (f.flagged) chip(R.string.starred, f.copy(flagged = false))
        if (f.attachments) chip(R.string.has_attachment, f.copy(attachments = false))
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Rows(model: AppModel, list: ListView, picked: Set<String>, selecting: Boolean, pick: (Set<String>) -> Unit) {
    val state = rememberLazyListState()
    LaunchedEffect(state, list) {
        snapshotFlow { (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.items.size - 3 }
            .distinctUntilChanged()
            .collect { near -> if (near && list.more && !list.loading && list.items.isNotEmpty()) model.engine.loadMore() }
    }
    val compact = model.settings.density == Density.COMPACT
    LazyColumn(state = state, modifier = Modifier.fillMaxSize()) {
        items(list.items, key = { it.id }) { row ->
            val chosen = row.id in picked
            val open = model.selected?.let { it in row.members } == true
            Swipeable(model, row, list.role, enabled = !selecting) {
                MailRowView(
                    row,
                    origin = if (list.role == null) model.origin(row) else null,
                    compact = compact,
                    picked = chosen,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            when {
                                chosen -> MaterialTheme.colorScheme.secondaryContainer
                                open -> MaterialTheme.colorScheme.surfaceContainerHigh
                                else -> MaterialTheme.colorScheme.surface
                            },
                        )
                        .combinedClickable(
                            onClick = { if (selecting) pick(if (chosen) picked - row.id else picked + row.id) else model.select(row.reference) },
                            onLongClick = { pick(picked + row.id) },
                        ),
                )
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        if (list.loading && list.items.isNotEmpty()) {
            item { Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) } }
        }
    }
}

/**
 * A swipe to the right marks read or unread; to the left it archives, or moves to the trash
 * where archiving is not possible, so a swipe too far loses nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Swipeable(model: AppModel, row: MailRow, role: FolderRole?, enabled: Boolean, content: @Composable () -> Unit) {
    val archives = role != FolderRole.ARCHIVE && !row.draft
    val state = rememberSwipeToDismissBoxState()
    val scope = rememberCoroutineScope()
    SwipeToDismissBox(
        state = state,
        gesturesEnabled = enabled,
        backgroundContent = {
            val (color, icon, alignment) = when (state.dismissDirection) {
                SwipeToDismissBoxValue.StartToEnd -> Triple(MaterialTheme.colorScheme.primary, if (row.seen) Icons.Outlined.MarkEmailUnread else Icons.Outlined.MarkEmailRead, Alignment.CenterStart)
                SwipeToDismissBoxValue.EndToStart -> Triple(if (archives) Color(0xFF8E5CD9) else MaterialTheme.colorScheme.error, if (archives) Icons.Outlined.Archive else Icons.Outlined.Delete, Alignment.CenterEnd)
                SwipeToDismissBoxValue.Settled -> Triple(Color.Transparent, null, Alignment.Center)
            }
            Box(Modifier.fillMaxSize().background(color).padding(horizontal = 24.dp), contentAlignment = alignment) {
                icon?.let { Icon(it, null, tint = Color.White) }
            }
        },
        onDismiss = { value ->
            when (value) {
                SwipeToDismissBoxValue.StartToEnd -> model.engine.setSeen(row.members, !row.seen)
                SwipeToDismissBoxValue.EndToStart -> if (archives) model.engine.archive(row.members) else model.trash(row.members)
                SwipeToDismissBoxValue.Settled -> Unit
            }
            // The row stays until the engine takes it out of the list, so it never stands empty.
            scope.launch { state.reset() }
        },
    ) { content() }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchBar(query: String, change: (String) -> Unit, onClose: () -> Unit, onSearch: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    TopAppBar(
        navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.close_search)) } },
        title = {
            TextField(
                value = query,
                onValueChange = change,
                trailingIcon = {
                    if (query.isNotEmpty()) IconButton(onClick = { change(""); focus.requestFocus() }) {
                        Icon(Icons.Outlined.Close, stringResource(R.string.clear_search))
                    }
                },
                placeholder = { Text(stringResource(R.string.search)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { onSearch() }),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                ),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        },
    )
}

/** What can be done with the picked conversations. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SelectingBar(model: AppModel, list: ListView, picked: Set<String>, pick: (Set<String>) -> Unit) {
    val rows = list.items.filter { it.id in picked }
    val references = rows.flatMap { it.members }
    var marking by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    val done = { action: () -> Unit -> action(); pick(emptySet()) }
    // Moving works within one mail account: the folders all picked mail shares.
    val folders = run {
        val accounts = references.map { "${it.workspace}/${it.mailbox.substringBefore(':')}" }.toSet()
        if (accounts.size == 1) rows.firstOrNull()?.let { model.folders(it.reference) }.orEmpty() else emptyList()
    }
    TopAppBar(
        navigationIcon = { IconButton(onClick = { pick(emptySet()) }) { Icon(Icons.Outlined.Close, stringResource(R.string.cancel)) } },
        title = { Text(pluralStringResource(R.plurals.selected, picked.size, picked.size)) },
        actions = {
            val all = picked.size == list.items.size
            IconButton(onClick = { pick(if (all) emptySet() else list.items.map { it.id }.toSet()) }) {
                Icon(if (all) Icons.Outlined.Deselect else Icons.Outlined.SelectAll, stringResource(if (all) R.string.deselect_all else R.string.select_all))
            }
            if (list.role != FolderRole.ARCHIVE) IconButton(onClick = { done { model.engine.archive(references) } }) { Icon(Icons.Outlined.Archive, stringResource(R.string.archive)) }
            IconButton(onClick = { done { model.trash(references) } }) { Icon(Icons.Outlined.Delete, stringResource(list.role.trashLabel)) }
            Box {
                IconButton(onClick = { marking = true }) { Icon(Icons.Outlined.MoreVert, stringResource(R.string.more)) }
                DropdownMenu(marking, onDismissRequest = { marking = false }) {
                    val item = @Composable { label: Int, icon: ImageVector, action: () -> Unit ->
                        DropdownMenuItem(text = { Text(stringResource(label)) }, leadingIcon = { Icon(icon, null) }, onClick = { marking = false; done(action) })
                    }
                    item(R.string.mark_as_read, Icons.Outlined.MarkEmailRead) { model.engine.setSeen(references, true) }
                    item(R.string.mark_as_unread, Icons.Outlined.MarkEmailUnread) { model.engine.setSeen(references, false) }
                    item(R.string.star, Icons.Outlined.StarOutline) { model.engine.setFlagged(references, true) }
                    item(R.string.unstar, Icons.Outlined.StarBorder) { model.engine.setFlagged(references, false) }
                    if (list.role == FolderRole.JUNK) item(R.string.not_spam, NotSpamIcon) { model.engine.moveToInbox(references) }
                    else item(R.string.report_spam, Icons.Outlined.Report) { model.engine.reportSpam(references) }
                    if (folders.isNotEmpty()) {
                        DropdownMenuItem(text = { Text(stringResource(R.string.move)) }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.DriveFileMove, null) }, onClick = { marking = false; moving = true })
                    }
                }
            }
        },
    )
    if (moving) FolderDialog(folders, onDismiss = { moving = false }) { folder -> moving = false; done { model.engine.moveTo(references, folder.id) } }
}

/** Keeps only unread, flagged or mail with attachments, as the web's quick filters do. */
@Composable
private fun FilterMenu(model: AppModel, filters: ListFilters) {
    var open by remember { mutableStateOf(false) }
    val active = filters.unread || filters.flagged || filters.attachments
    Box {
        IconButton(onClick = { open = true }) {
            Icon(if (active) Icons.Filled.FilterList else Icons.Outlined.FilterList, stringResource(R.string.filter), tint = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            val toggle = @Composable { label: Int, icon: ImageVector, on: Boolean, next: ListFilters ->
                DropdownMenuItem(
                    text = { Text(stringResource(label)) },
                    leadingIcon = { Icon(icon, null) },
                    trailingIcon = { if (on) Icon(Icons.Filled.Check, null) },
                    onClick = { model.engine.setFilters(next); open = false },
                )
            }
            toggle(R.string.unread, Icons.Outlined.MarkEmailUnread, filters.unread, filters.copy(unread = !filters.unread))
            toggle(R.string.starred, Icons.Outlined.StarOutline, filters.flagged, filters.copy(flagged = !filters.flagged))
            toggle(R.string.has_attachment, Icons.Outlined.AttachFile, filters.attachments, filters.copy(attachments = !filters.attachments))
        }
    }
}

@Composable
private fun Empty(list: ListView) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        when {
            list.loading -> CircularProgressIndicator()
            list.error != null -> {
                Icon(Icons.Outlined.ErrorOutline, null, Modifier.size(40.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(10.dp))
                Text(stringResource(R.string.could_not_load_the_mail), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                Text(list.error.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            }
            else -> {
                val filtered = list.filters != ListFilters(false, false, false)
                Icon(
                    when {
                        list.place is Place.Search -> Icons.Outlined.Search
                        filtered -> Icons.Outlined.FilterList
                        else -> Icons.Outlined.Inbox
                    },
                    null,
                    Modifier.size(40.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    stringResource(if (filtered && list.place !is Place.Search) R.string.no_mail_matches_the_filter else R.string.no_mail),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/** The folders of one account to move mail into. */
@Composable
fun FolderDialog(folders: List<FolderView>, onDismiss: () -> Unit, onPick: (FolderView) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.move)) },
        text = {
            LazyColumn {
                items(folders, key = { it.id }) { folder ->
                    DropdownMenuItem(text = { Text(folder.name) }, leadingIcon = { Icon(folder.role.icon, null) }, onClick = { onPick(folder) })
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}
