package one.openbase.openteams.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material3.Badge
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.SavedRowView
import uniffi.openteams_engine.Showing
import uniffi.openteams_engine.ThreadRowView

/** Threads or Saved, as in Slack, over the home tab; a thread opens on top of its list. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListingScreen(model: AppModel, showing: Showing) {
    val isThreads = showing == Showing.THREADS
    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = { model.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back)) }
                },
                title = { Text(stringResource(if (isThreads) R.string.threads else R.string.saved), fontWeight = FontWeight.Bold) },
                actions = {
                    if (isThreads) {
                        IconButton(onClick = { model.engine.readAllThreads() }, enabled = model.sidebar.unreadThreads > 0u) {
                            Icon(Icons.Filled.DoneAll, contentDescription = stringResource(R.string.mark_all_read))
                        }
                    }
                },
            )
        },
    ) { padding ->
        Box(Modifier.padding(padding)) {
            if (isThreads) {
                val list = model.threads
                Rows(model, list.loaded, list.loading, list.error, list.more, list.items.isEmpty(), R.string.no_threads, R.string.no_threads_detail) {
                    items(list.items, key = { it.root.id }) { ThreadCard(model, it) }
                }
            } else {
                val list = model.saved
                Rows(model, list.loaded, list.loading, list.error, list.more, list.items.isEmpty(), R.string.nothing_saved, R.string.nothing_saved_detail) {
                    items(list.items, key = { it.message.id }) { SavedCard(model, it) }
                }
            }
        }
    }
}

/** The rows of a list, more of them at its end, and what it says while there are none. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Rows(model: AppModel, loaded: Boolean, loading: Boolean, error: String?, more: Boolean, empty: Boolean, title: Int, detail: Int, rows: LazyListScope.() -> Unit) {
    PullToRefreshBox(isRefreshing = false, onRefresh = { model.engine.wake() }) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
            rows()
            if (more) {
                item(key = "more") {
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        TextButton(onClick = { model.engine.moreListed() }, enabled = !loading) { Text(stringResource(R.string.show_more)) }
                    }
                }
            }
        }
        when {
            !loaded && error != null -> Empty(stringResource(R.string.list_not_loaded), error)
            !loaded -> CircularProgressIndicator(Modifier.align(Alignment.Center))
            empty -> Empty(stringResource(title), stringResource(detail))
        }
    }
}

/** The name of the conversation above its messages; a tap shows the message there. */
@Composable
private fun PlaceTitle(title: String, kind: RowKind, modifier: Modifier = Modifier, open: () -> Unit) {
    val icon = when (kind) {
        RowKind.CHANNEL -> Icons.Filled.Tag
        RowKind.PRIVATE -> Icons.Filled.Lock
        RowKind.DIRECT -> Icons.Filled.Person
        RowKind.GROUP -> Icons.Filled.Groups
    }
    Row(
        modifier.clickable(onClickLabel = stringResource(R.string.show_in_conversation), onClick = open),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ThreadCard(model: AppModel, row: ThreadRowView) {
    val reveal = { model.revealListed(row.root.id, row.channel) }
    val open = { model.engine.openThread(row.root.id) }
    Column(Modifier.padding(top = 8.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                PlaceTitle(row.title, row.kind, open = reveal)
                Text(row.people, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (row.unread > 0u) Badge(containerColor = BadgeRed, contentColor = Color.White) { Text(stringResource(R.string.n_new, row.unread.toInt())) }
        }
        MessageRow(model, row.root, thread = true, reveal = reveal)
        if (row.replies.toInt() > row.latest.size) {
            TextButton(onClick = open, modifier = Modifier.padding(start = 48.dp)) { Text(stringResource(R.string.show_all_replies, row.replies.toInt())) }
        }
        for (m in row.latest) MessageRow(model, m, thread = true, reveal = reveal)
        Text(
            stringResource(R.string.reply_field),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .padding(start = 60.dp, end = 14.dp, top = 8.dp, bottom = 14.dp)
                .fillMaxWidth()
                .clip(CircleShape)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape)
                .clickable(onClick = open)
                .padding(horizontal = 16.dp, vertical = 12.dp),
        )
        HorizontalDivider()
    }
}

@Composable
private fun SavedCard(model: AppModel, row: SavedRowView) {
    val reveal = { model.revealListed(row.message.id, row.channel) }
    Column(Modifier.padding(top = 10.dp)) {
        PlaceTitle(row.title, row.kind, Modifier.padding(horizontal = 14.dp), reveal)
        MessageRow(model, row.message, thread = false, reveal = reveal)
        HorizontalDivider(Modifier.padding(top = 10.dp))
    }
}
