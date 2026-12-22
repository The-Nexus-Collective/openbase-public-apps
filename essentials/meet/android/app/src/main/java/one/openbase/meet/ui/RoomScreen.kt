package one.openbase.meet.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.Autorenew
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Sensors
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import one.openbase.meet.AppModel
import one.openbase.meet.R
import uniffi.openmeet_engine.DialInView
import uniffi.openmeet_engine.RoomChange
import uniffi.openmeet_engine.RoomView

/** A meeting: going in, its links, who asks to come in, who belongs to it, and for its hosts its settings. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RoomScreen(model: AppModel, back: Boolean) {
    val room = model.room
    Scaffold(
        topBar = {
            Column {
                TopAppBar(
                    title = {},
                    navigationIcon = {
                        if (back) IconButton(onClick = { model.select(null) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back)) }
                    },
                    actions = {
                        if (room != null) {
                            IconButton(onClick = { model.share(room.link) }) { Icon(Icons.Outlined.Share, contentDescription = stringResource(R.string.share_the_meeting_link)) }
                        }
                    },
                )
                CallBarSlot(model)
            }
        },
    ) { padding ->
        if (room == null) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            return@Scaffold
        }
        var refreshing by remember { mutableStateOf(false) }
        LaunchedEffect(model.roomReads) { refreshing = false }
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                model.engine.refresh()
            },
            modifier = Modifier.fillMaxSize().padding(padding),
        ) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 24.dp)) {
                Header(model, room)
                room.error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) }
                if (room.canEdit && room.requests.isNotEmpty()) Requests(model, room)
                Invite(model, room)
                People(model, room)
                if (room.notes.isNotEmpty()) {
                    SectionTitle(stringResource(R.string.notes))
                    Text(room.notes, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                }
                if (room.canEdit) Settings(model, room)
            }
        }
    }
}

@Composable
private fun Header(model: AppModel, room: RoomView) {
    val texts = model.texts
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (room.live) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Outlined.Sensors, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                Text(stringResource(R.string.in_the_call, texts.count(room.inCall.size)), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
            }
        }
        Text(room.title.ifEmpty { room.code }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
        val start = room.start
        val end = room.end
        if (start != null && end != null) Text(texts.time(start, end))
        if (model.multipleWorkspaces) Text(room.workspaceName, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (room.inCall.isNotEmpty()) {
            Text(texts.names(room.inCall.map { it.name }), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Button(
            onClick = { model.join(room.key) },
            colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp).height(44.dp),
        ) {
            Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.padding(end = 8.dp))
            Text(stringResource(R.string.join), style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
private fun Requests(model: AppModel, room: RoomView) {
    SectionTitle(stringResource(R.string.asking_to_join))
    for (request in room.requests) {
        ListItem(
            headlineContent = { Text(request.name) },
            trailingContent = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (request.declined) {
                        Text(stringResource(R.string.declined), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        OutlinedButton(onClick = { model.engine.answer(room.key, request.id, false) }) { Text(stringResource(R.string.decline)) }
                    }
                    Button(
                        onClick = { model.engine.answer(room.key, request.id, true) },
                        colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                    ) { Text(stringResource(R.string.let_in)) }
                }
            },
        )
    }
}

@Composable
private fun Invite(model: AppModel, room: RoomView) {
    val copied = stringResource(R.string.copied)
    SectionTitle(stringResource(R.string.invite))
    ActionRow(stringResource(R.string.share_the_meeting_link), leading = { RowIcon(Icons.Outlined.Link) }) { model.share(room.link) }
    ActionRow(
        stringResource(R.string.code),
        leading = { RowIcon(Icons.Outlined.Tag) },
        trailing = { Text(room.code, fontFamily = FontFamily.Monospace) },
    ) {
        model.copy(room.code)
        model.say(copied)
    }
    if (room.guests) {
        room.guestLink?.let { link ->
            ActionRow(stringResource(R.string.share_the_guest_link), leading = { RowIcon(Icons.Outlined.PersonAdd) }) { model.share(link) }
        }
        if (room.canEdit) {
            ActionRow(
                stringResource(if (room.guestLink == null) R.string.create_a_guest_link else R.string.new_guest_link),
                leading = { RowIcon(Icons.Outlined.Autorenew) },
            ) { model.engine.newGuestLink(room.key) }
        }
    }
    room.dialIn?.let { DialIn(model, it) }
}

/** The phone numbers and the PIN to dial in by phone. */
@Composable
fun DialIn(model: AppModel, dialIn: DialInView) {
    for (number in dialIn.numbers) {
        ActionRow(number, leading = { RowIcon(Icons.Outlined.Phone) }) { model.dial(number) }
    }
    ListItem(
        headlineContent = { Text(stringResource(R.string.pin)) },
        trailingContent = { Text(dialIn.pin, fontFamily = FontFamily.Monospace) },
    )
}

@Composable
fun RowIcon(icon: ImageVector) = Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun People(model: AppModel, room: RoomView) {
    SectionTitle(stringResource(R.string.people))
    Person(room.host, stringResource(R.string.host))
    val cohost = stringResource(R.string.cohost)
    for (person in room.cohosts) Person(person.name, cohost)
    for (person in room.members) Person(person.name, null)
    if (room.openToWorkspace) SectionNote(stringResource(R.string.everyone_in_may_join, room.workspaceName))
}

@Composable
private fun Person(name: String, role: String?) {
    ListItem(
        headlineContent = { Text(name) },
        trailingContent = role?.let { { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) } },
    )
}

@Composable
private fun Settings(model: AppModel, room: RoomView) {
    var title by remember(room.key) { mutableStateOf(room.title) }
    LaunchedEffect(room.title) { title = room.title }
    var focused by remember { mutableStateOf(false) }
    var confirmsRemove by remember { mutableStateOf(false) }
    var confirmsEnd by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    fun change(change: RoomChange) = model.engine.update(room.key, change)
    fun saveTitle() {
        val new = title.trim()
        if (new != room.title) change(RoomChange(new, null, null, null, null))
    }
    SectionTitle(stringResource(R.string.settings))
    OutlinedTextField(
        title,
        onValueChange = { title = it },
        label = { Text(stringResource(R.string.title)) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).onFocusChanged {
            if (focused && !it.isFocused) saveTitle()
            focused = it.isFocused
        },
    )
    Toggle(stringResource(R.string.everyone_in_the_workspace_may_join), room.openToWorkspace) { change(RoomChange(null, it, null, null, null)) }
    Toggle(stringResource(R.string.hosts_let_people_in), room.lobby) { change(RoomChange(null, null, it, null, null)) }
    Toggle(stringResource(R.string.guests_without_an_account), room.guests) { change(RoomChange(null, null, null, it, null)) }
    Toggle(stringResource(R.string.may_be_recorded), room.recordable) { change(RoomChange(null, null, null, null, it)) }
    if (room.live) {
        ActionRow(stringResource(R.string.end_for_everyone), leading = { Icon(Icons.Outlined.Sensors, null, tint = MaterialTheme.colorScheme.error) }) { confirmsEnd = true }
    }
    ActionRow(stringResource(R.string.delete_meeting), leading = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) }) { confirmsRemove = true }
    if (confirmsRemove) {
        AlertDialog(
            onDismissRequest = { confirmsRemove = false },
            title = { Text(stringResource(R.string.delete_this_meeting)) },
            text = { Text(stringResource(R.string.its_links_stop_working)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmsRemove = false
                    model.engine.remove(room.key)
                }) { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmsRemove = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
    if (confirmsEnd) {
        AlertDialog(
            onDismissRequest = { confirmsEnd = false },
            title = { Text(stringResource(R.string.end_the_meeting_for_everyone)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmsEnd = false
                    model.engine.end(room.key)
                }) { Text(stringResource(R.string.end_for_everyone), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmsEnd = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

@Composable
private fun Toggle(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = { Switch(checked = checked, onCheckedChange = null) },
        modifier = Modifier.toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
    )
}
