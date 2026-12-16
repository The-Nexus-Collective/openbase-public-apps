package one.openbase.meet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.meet.AppModel
import one.openbase.meet.R
import uniffi.openmeet_engine.MeetingRowView
import uniffi.openmeet_engine.Role
import uniffi.openmeet_engine.SpaceState
import uniffi.openmeet_engine.UpcomingView

/**
 * The meetings of every workspace in one list: running ones, what the calendars hold next, and
 * the person's meetings. Joining by a code and a new meeting sit at the bottom, in reach.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(model: AppModel, callBar: Boolean) {
    var refreshing by remember { mutableStateOf(false) }
    LaunchedEffect(model.homeReads) { refreshing = false }
    Scaffold(
        topBar = {
            Column {
                TopAppBar(title = { Text(stringResource(R.string.app_name)) }, actions = { AccountMenu(model) })
                if (callBar) CallBarSlot(model)
            }
        },
        bottomBar = {
            Surface(tonalElevation = 2.dp) {
                Row(
                    Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = { model.showsJoin = true }) { Text(stringResource(R.string.join_with_a_code)) }
                    Spacer(Modifier.weight(1f))
                    Button(
                        onClick = { model.showsNew = true },
                        enabled = model.workspaces.isNotEmpty(),
                        colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                    ) { Text(stringResource(R.string.new_meeting)) }
                }
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                model.engine.refresh()
            },
            modifier = Modifier.fillMaxSize().padding(padding),
        ) {
            val home = model.home
            if (home.meetings.isEmpty() && home.upcoming.isEmpty()) {
                Empty(model)
            } else {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
                    if (model.live.isNotEmpty()) {
                        item { SectionTitle(stringResource(R.string.live_now)) }
                        items(model.live, key = { "live:" + it.key }) { MeetingRow(model, it) }
                    }
                    if (home.upcoming.isNotEmpty()) {
                        item { SectionTitle(stringResource(R.string.coming_up)) }
                        items(home.upcoming, key = { "next:" + it.key }) { UpcomingRow(model, it) }
                    }
                    if (model.others.isNotEmpty()) {
                        item { SectionTitle(stringResource(R.string.your_meetings)) }
                        items(model.others, key = { "own:" + it.key }) { MeetingRow(model, it) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Empty(model: AppModel) {
    val home = model.home
    // A column that scrolls, so pulling it down still refreshes.
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        item {
            when {
                home.loading -> CircularProgressIndicator()
                home.error != null -> Placeholder(Icons.Outlined.WarningAmber, stringResource(R.string.could_not_load_the_meetings), home.error)
                else -> Placeholder(Icons.Outlined.Videocam, stringResource(R.string.no_meetings_yet), stringResource(R.string.start_a_meeting_or_join_one))
            }
        }
    }
}

@Composable
fun Placeholder(icon: ImageVector, title: String, detail: String?) {
    Column(Modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        if (detail != null) {
            Spacer(Modifier.height(6.dp))
            Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
    }
}

/** The person, their workspaces and signing out. */
@Composable
private fun AccountMenu(model: AppModel) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(Icons.Outlined.AccountCircle, contentDescription = stringResource(R.string.account)) }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            Text(
                model.account.name,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            for (workspace in model.account.workspaces) {
                DropdownMenuItem(
                    text = { Text(workspace.name) },
                    leadingIcon = { Icon(if (workspace.state == SpaceState.READY) Icons.Outlined.Business else Icons.Outlined.WarningAmber, null) },
                    onClick = {},
                    enabled = false,
                )
            }
            HorizontalDivider()
            DropdownMenuItem(
                text = { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) },
                leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, null, tint = MaterialTheme.colorScheme.error) },
                onClick = {
                    open = false
                    model.signOut()
                },
            )
        }
    }
}

/** One of the person's meetings, with going in while it runs. */
@Composable
private fun MeetingRow(model: AppModel, row: MeetingRowView) {
    val texts = model.texts
    val parts = buildList {
        val start = row.start
        val end = row.end
        add(
            when {
                row.live -> stringResource(R.string.in_the_call, texts.count(row.inCall.toInt()))
                start != null && end != null -> texts.time(start, end)
                else -> row.code
            },
        )
        when (row.role) {
            Role.HOST -> add(stringResource(R.string.host))
            Role.COHOST -> add(stringResource(R.string.cohost))
            Role.MEMBER -> Unit
        }
        if (row.origin.isNotEmpty()) add(row.origin)
    }
    val selected = model.selected == row.key
    ListItem(
        headlineContent = { Text(row.title.ifEmpty { row.code }, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = { Text(parts.joinToString(" · "), maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingContent = {
            Icon(
                if (row.live) Icons.Filled.Videocam else Icons.Outlined.Videocam,
                contentDescription = null,
                tint = if (row.live) LiveGreen else MaterialTheme.colorScheme.primary,
            )
        },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (row.hasRecording) Icon(Icons.Outlined.Movie, contentDescription = stringResource(R.string.recording), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                if (row.live) {
                    Button(
                        onClick = { model.join(row.key) },
                        colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                        contentPadding = PaddingValues(horizontal = 14.dp),
                    ) { Text(stringResource(R.string.join)) }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = if (selected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent),
        modifier = Modifier.clickable { model.select(row.key) },
    )
}

/**
 * A video meeting from the person's calendars: their own opens, an invitation joins by its code,
 * one the Calendar app holds joins here through it, any other link opens outside.
 */
@Composable
private fun UpcomingRow(model: AppModel, item: UpcomingView) {
    val parts = buildList {
        add(model.texts.time(item.start, item.end, item.allDay))
        item.label?.takeIf { it.isNotEmpty() }?.let { add(it) }
        if (item.origin.isNotEmpty()) add(item.origin)
    }
    val goes = item.meeting != null || item.code != null || item.url != null || item.calendarCall
    val outside = item.url != null && item.meeting == null && item.code == null && !item.calendarCall
    ListItem(
        headlineContent = { Text(item.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = { Text(parts.joinToString(" · "), maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingContent = { Icon(Icons.Outlined.CalendarMonth, contentDescription = null, tint = MaterialTheme.colorScheme.primary) },
        trailingContent = if (goes) {
            {
                Icon(
                    if (outside) Icons.AutoMirrored.Filled.OpenInNew else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else {
            null
        },
        modifier = Modifier.clickable(enabled = goes) { model.go(item) },
    )
}
