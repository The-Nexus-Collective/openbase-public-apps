package one.openbase.openteams.ui

import android.text.format.DateFormat
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Calendar
import kotlinx.coroutines.delay
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import one.openbase.openteams.Sharing
import uniffi.openteams_engine.ConversationView
import uniffi.openteams_engine.HitView
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.ProfileView
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.StatusEnd
import uniffi.openteams_engine.statusEndLabel
import uniffi.openteams_engine.statusSuggestions

/** A sheet with a title row: cancel at the start, the action at the end. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormSheet(
    title: String,
    close: () -> Unit,
    action: String? = null,
    enabled: Boolean = true,
    onAction: () -> Unit = {},
    full: Boolean = false,
    content: @Composable () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = full)) {
        Column(Modifier.fillMaxWidth().then(if (full) Modifier.fillMaxHeight(0.92f) else Modifier).imePadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = close) { Text(stringResource(R.string.cancel)) }
                Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (action != null) TextButton(onClick = onAction, enabled = enabled) { Text(action, fontWeight = FontWeight.SemiBold) } else Spacer(Modifier.width(72.dp))
            }
            content()
            Spacer(Modifier.height(16.dp))
        }
    }
}

// Search

/** Search: the conversations and people whose name matches first, then the messages. */
@Composable
fun SearchScreen(model: AppModel) {
    var query by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val trimmed = query.trim()
    var author by remember { mutableStateOf<PersonView?>(null) }
    var files by rememberSaveable { mutableStateOf(false) }
    var since by rememberSaveable { mutableStateOf<Long?>(null) }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val channel = model.searchChannel
    val filtered = channel != null || author != null || files || since != null
    LaunchedEffect(query, channel, author, files, since) {
        delay(220)
        model.engine.searchMessages(query, channel, author?.id, files, since?.let { Instant.ofEpochMilli(it).toString() })
        if (trimmed.isNotEmpty() && !filtered) {
            model.engine.findPeople(trimmed)
            model.engine.browse(trimmed)
        }
    }
    LaunchedEffect(Unit) { if (query.isEmpty()) focus.requestFocus() }
    val conversations = if (trimmed.isEmpty() || filtered) emptyList() else model.rows.filter { it.title.contains(trimmed, ignoreCase = true) }.take(5)
    val shown = conversations.mapNotNull { it.person?.id }.toSet()
    val me = model.account.person?.id
    val people = if (trimmed.isEmpty() || filtered) emptyList() else model.found.filter { it.id != me && it.id !in shown }.take(5)
    val scope = model.rows.firstOrNull { it.id == channel }?.title
    TitledList(scope ?: stringResource(R.string.search), actions = {
        TextButton(onClick = { expanded = true }) { Text(stringResource(if (filtered) R.string.filters_active else R.string.filters)) }
    }) {
        Column(Modifier.fillMaxSize()) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Filled.Close, stringResource(R.string.clear)) } },
                placeholder = { Text(stringResource(R.string.search)) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).focusRequester(focus),
            )
            if (expanded) SearchFilters(model, author, files, since) { person, attachments, date ->
                author = person
                files = attachments
                since = date
                expanded = false
                if (trimmed.isNotEmpty() && model.searchChannel == null && person == null && !attachments && date == null) model.engine.findPeople(trimmed)
            }
            if (model.search.busy) Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
            if (trimmed.isEmpty()) {
                Empty(stringResource(R.string.search), stringResource(R.string.search_detail))
                return@Column
            }
            LazyColumn(Modifier.fillMaxSize()) {
                if (conversations.isNotEmpty()) {
                    item { SectionTitle(stringResource(R.string.conversations)) }
                    items(conversations, key = { "c:${it.id}" }) { row ->
                        Row(Modifier.fillMaxWidth().clickable { model.open(row.id) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.width(30.dp), contentAlignment = Alignment.Center) { RowIcon(row, 28.dp) }
                            Text(row.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                if (people.isNotEmpty()) {
                    item { SectionTitle(stringResource(R.string.people)) }
                    items(people, key = { "p:${it.id}" }) { person ->
                        Row(Modifier.fillMaxWidth().clickable { model.message(person.id) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            AvatarWithPresence(person, 28.dp, 10.dp)
                            Text(person.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            StatusEmoji(person)
                        }
                    }
                }
                if (model.search.hits.isNotEmpty()) {
                    if (conversations.isNotEmpty() || people.isNotEmpty()) item { SectionTitle(stringResource(R.string.messages)) }
                    items(model.search.hits, key = { "h:${it.id}" }) { hit -> HitRow(hit) { model.reveal(hit.id, hit.channel) } }
                    item {
                        Text(
                            pluralStringResource(R.plurals.results, model.search.total.toInt(), model.search.total.toInt()),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                }
                model.search.error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) } }
                if (!model.search.busy && model.search.hits.isEmpty() && model.search.error == null && conversations.isEmpty() && people.isEmpty()) {
                    item { Empty(stringResource(R.string.no_results), stringResource(R.string.no_results_for, trimmed)) }
                }
            }
        }
    }
}

@Composable
private fun SectionTitle(title: String) {
    Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 4.dp))
}

@Composable
private fun HitRow(hit: HitView, open: () -> Unit) {
    val place = listOfNotNull(
        hit.channelTitle.takeUnless { it == hit.author.name },
        if (hit.thread != null) stringResource(R.string.thread) else null,
    ).joinToString(" · ")
    Row(Modifier.fillMaxWidth().clickable(onClick = open).padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Avatar(hit.author, 32.dp)
        Column(Modifier.weight(1f)) {
            Row {
                Text(hit.author.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(hit.`when`, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (place.isNotEmpty()) {
                Text(place, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            Text(rich(hit.spans), maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun SearchFilters(
    model: AppModel,
    author: PersonView?,
    files: Boolean,
    since: Long?,
    close: (PersonView?, Boolean, Long?) -> Unit,
) {
    var channel by remember { mutableStateOf(model.searchChannel) }
    var person by remember { mutableStateOf(author) }
    var attachments by remember { mutableStateOf(files) }
    var date by remember { mutableStateOf(since) }
    var picking by remember { mutableStateOf(false) }
    var channels by remember { mutableStateOf(false) }
    if (picking) {
        FormSheet(stringResource(R.string.sender), { picking = false }, full = true) {
            PeoplePicker(model, emptyList(), emptySet(), allowSelf = true) { person = it.firstOrNull(); picking = false }
        }
        return
    }
    FormSheet(stringResource(R.string.filters), { close(author, files, since) }, stringResource(R.string.done), onAction = {
        model.searchChannel = channel
        close(person, attachments, date)
    }) {
        Column(Modifier.padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
            Box {
                TextButton(onClick = { channels = true }) {
                    Text(model.rows.firstOrNull { it.id == channel }?.title ?: stringResource(R.string.all_conversations))
                }
                DropdownMenu(channels, onDismissRequest = { channels = false }) {
                    DropdownMenuItem(text = { Text(stringResource(R.string.all_conversations)) }, onClick = { channel = null; channels = false })
                    for (row in model.rows) DropdownMenuItem(text = { Text(row.title) }, onClick = { channel = row.id; channels = false })
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { picking = true }) { Text(person?.name ?: stringResource(R.string.sender)) }
                if (person != null) IconButton(onClick = { person = null }) { Icon(Icons.Filled.Close, stringResource(R.string.clear)) }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.has_attachments), Modifier.weight(1f))
                Switch(attachments, onCheckedChange = { attachments = it })
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.since), Modifier.weight(1f))
                Switch(date != null, onCheckedChange = { date = if (it) java.time.LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() else null })
            }
            date?.let { day ->
                DateButton(Instant.ofEpochMilli(day).atZone(ZoneId.systemDefault())) { date = it.toLocalDate().atStartOfDay(it.zone).toInstant().toEpochMilli() }
            }
            TextButton(onClick = { channel = null; person = null; date = null; attachments = false }) { Text(stringResource(R.string.clear_filters)) }
        }
    }
}

@Composable
private fun DateButton(at: ZonedDateTime, change: (ZonedDateTime) -> Unit) {
    val context = LocalContext.current
    OutlinedButton(onClick = {
        android.app.DatePickerDialog(context, { _, year, month, day ->
            change(at.with(java.time.LocalDate.of(year, month + 1, day)))
        }, at.year, at.monthValue - 1, at.dayOfMonth).show()
    }) { Text(DateFormat.getDateFormat(context).format(java.util.Date.from(at.toInstant()))) }
}

@Composable
private fun MeetingTime(label: String, at: ZonedDateTime, change: (ZonedDateTime) -> Unit) {
    val context = LocalContext.current
    Text(label)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DateButton(at, change)
        OutlinedButton(onClick = {
            android.app.TimePickerDialog(context, { _, hour, minute ->
                change(at.withHour(hour).withMinute(minute))
            }, at.hour, at.minute, DateFormat.is24HourFormat(context)).show()
        }) { Text(DateFormat.getTimeFormat(context).format(java.util.Date.from(at.toInstant()))) }
    }
}

@Composable
fun ScheduleMeeting(model: AppModel, conv: ConversationView, close: () -> Unit) {
    var title by remember { mutableStateOf("") }
    var start by remember { mutableStateOf(ZonedDateTime.now().plusHours(1).withSecond(0).withNano(0)) }
    var end by remember { mutableStateOf(start.plusMinutes(30)) }
    val valid = title.length <= 200 && start.isAfter(ZonedDateTime.now()) && end.isAfter(start)
    FormSheet(stringResource(R.string.schedule_meeting), close, stringResource(R.string.schedule), enabled = valid, onAction = {
        model.engine.scheduleMeeting(conv.channel, title, start.toInstant().toString(), end.toInstant().toString())
        close()
    }) {
        Column(Modifier.padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(title, { title = it }, label = { Text(stringResource(R.string.meeting_title)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            MeetingTime(stringResource(R.string.starts), start) { next ->
                end = next.plusMinutes(java.time.Duration.between(start, end).toMinutes().coerceAtLeast(1))
                start = next
            }
            MeetingTime(stringResource(R.string.ends), end) { end = it }
            Text(stringResource(R.string.start_meeting_detail))
        }
    }
}

// New conversations

@Composable
fun NewChannelSheet(model: AppModel, close: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var public by remember { mutableStateOf(true) }
    FormSheet(stringResource(R.string.new_channel), close, stringResource(R.string.create), enabled = name.isNotBlank(), onAction = {
        model.createChannel(name, topic, public)
        close()
    }) {
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(name, { name = it }, label = { Text(stringResource(R.string.name)) }, prefix = { Text("#") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(topic, { topic = it }, label = { Text(stringResource(R.string.topic_optional)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.public_))
                    Text(stringResource(if (public) R.string.public_detail else R.string.private_detail), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(public, onCheckedChange = { public = it })
            }
        }
    }
}

@Composable
fun NewDirectSheet(model: AppModel, close: () -> Unit) {
    var chosen by remember { mutableStateOf(listOf<PersonView>()) }
    FormSheet(stringResource(R.string.direct_message), close, stringResource(R.string.open), enabled = chosen.isNotEmpty(), full = true, onAction = {
        model.openDirect(chosen.map { it.id })
        close()
    }) {
        PeoplePicker(model, chosen, emptySet(), allowSelf = true) { chosen = it }
    }
}

/** Picks colleagues by name, the chosen ones on top. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PeoplePicker(model: AppModel, chosen: List<PersonView>, excluded: Set<String>, allowSelf: Boolean = false, change: (List<PersonView>) -> Unit) {
    var query by remember { mutableStateOf("") }
    LaunchedEffect(query) { model.engine.findPeople(query) }
    val me = model.account.person
    val you = stringResource(R.string.you)
    val own = listOfNotNull(me).filter {
        allowSelf && chosen.all { p -> p.id == it.id } && (it.name.contains(query, true) || you.contains(query, true))
    }
    val offered = if (chosen.any { it.id == me?.id }) own else own + model.found.filter { it.id != me?.id && it.id !in excluded }
    Column {
        if (chosen.isNotEmpty()) {
            FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (p in chosen) {
                    Row(
                        Modifier.background(MaterialTheme.colorScheme.surfaceContainerHigh, CircleShape).clickable { change(chosen - p) }.padding(start = 4.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Avatar(p, 22.dp)
                        Text(p.name, style = MaterialTheme.typography.labelLarge)
                        Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.remove), modifier = Modifier.size(14.dp))
                    }
                }
            }
        }
        OutlinedTextField(
            query,
            { query = it },
            leadingIcon = { Icon(Icons.Filled.Search, null) },
            placeholder = { Text(stringResource(R.string.search_names)) },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().padding(16.dp),
        )
        LazyColumn {
            items(offered, key = { it.id }) { person ->
                val picked = chosen.any { it.id == person.id }
                Row(
                    Modifier.fillMaxWidth().clickable { change(if (picked) chosen.filter { it.id != person.id } else chosen + person) }.padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    AvatarWithPresence(person, 36.dp, 12.dp)
                    Text(if (person.id == me?.id) stringResource(R.string.self_name, person.name, you) else person.name, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Icon(
                        if (picked) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
                        contentDescription = null,
                        tint = if (picked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                    )
                }
            }
            if (offered.isEmpty()) item { Text(stringResource(R.string.nobody_found), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) }
        }
    }
}

@Composable
fun BrowseSheet(model: AppModel, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    LaunchedEffect(query) { model.engine.browse(query) }
    FormSheet(stringResource(R.string.channels), close, full = true) {
        OutlinedTextField(
            query,
            { query = it },
            leadingIcon = { Icon(Icons.Filled.Search, null) },
            placeholder = { Text(stringResource(R.string.search_channels)) },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().padding(16.dp),
        )
        LazyColumn {
            items(model.browse, key = { it.id }) { row ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("#${row.name}", fontWeight = FontWeight.SemiBold)
                        val detail = listOf(row.topic, pluralStringResource(R.plurals.members, row.members.toInt(), row.members.toInt())).filter { it.isNotEmpty() }.joinToString(" · ")
                        Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    if (row.joined) {
                        OutlinedButton(onClick = { model.open(row.id); close() }) { Text(stringResource(R.string.open)) }
                    } else {
                        Button(onClick = { model.engine.join(row.id); model.open(row.id); close() }) { Text(stringResource(R.string.join)) }
                    }
                }
            }
        }
    }
}

// Members

@Composable
fun MembersSheet(model: AppModel, conv: ConversationView, close: () -> Unit) {
    var adding by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(listOf<PersonView>()) }
    val me = model.account.person?.id
    if (adding) {
        FormSheet(stringResource(R.string.add_people), { adding = false }, stringResource(R.string.add), enabled = chosen.isNotEmpty(), full = true, onAction = {
            model.engine.addMembers(conv.channel, chosen.map { it.id })
            adding = false
            chosen = emptyList()
        }) {
            PeoplePicker(model, chosen, conv.people.map { it.id }.toSet()) { chosen = it }
        }
        return
    }
    FormSheet(stringResource(R.string.members), close, full = true) {
        LazyColumn {
            item { SelectionContainer { Text(conv.heading, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(16.dp)) } }
            if (conv.topic.isNotEmpty()) {
                item { SectionTitle(stringResource(R.string.topic)) }
                item { Text(conv.topic, modifier = Modifier.padding(horizontal = 16.dp)) }
            }
            if (conv.canAddPeople) {
                item {
                    ListItem(
                        headlineContent = { Text(stringResource(R.string.add_people)) },
                        leadingContent = { Icon(Icons.Filled.PersonAdd, null) },
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                        modifier = Modifier.clickable { adding = true },
                    )
                }
            }
            item { SectionTitle(pluralStringResource(R.plurals.members, conv.members.toInt(), conv.members.toInt())) }
            items(conv.people, key = { it.id }) { person -> MemberRow(model, conv, person, me) }
        }
    }
}

@Composable
private fun MemberRow(model: AppModel, conv: ConversationView, person: PersonView, me: String?) {
    var menu by remember { mutableStateOf(false) }
    val admin = person.id in conv.admins
    val manage = conv.canManageMembers && person.id != me
    Box {
        Row(
            Modifier.fillMaxWidth().clickable { if (manage) menu = true else model.showProfile(person.id) }.padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Avatar(person, 32.dp)
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(person.name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                StatusEmoji(person)
            }
            if (admin) Text(stringResource(R.string.admin), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Box(Modifier.size(8.dp).background(if (person.online) PresenceGreen else MaterialTheme.colorScheme.outlineVariant, CircleShape))
        }
        DropdownMenu(menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(stringResource(R.string.show_profile)) }, onClick = { menu = false; model.showProfile(person.id) })
            DropdownMenuItem(
                text = { Text(stringResource(if (admin) R.string.remove_admin else R.string.make_admin)) },
                onClick = { menu = false; model.engine.setAdmin(conv.channel, person.id, !admin) },
            )
            if (conv.canRemoveMembers) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.remove_from_channel), color = MaterialTheme.colorScheme.error) },
                    onClick = { menu = false; model.engine.removeMember(conv.channel, person.id) },
                )
            }
        }
    }
}

// Profile

/** Who someone is: their picture, their role, how they are reachable, the status they wrote. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileSheet(model: AppModel, profile: ProfileView) {
    ModalBottomSheet(onDismissRequest = { model.profile = null }) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Avatar(profile.person, 96.dp)
            val you = stringResource(R.string.you)
            Text(if (profile.me) "${profile.person.name} ($you)" else profile.person.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            if (profile.role.isNotEmpty()) Text(profile.role, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(8.dp).background(if (profile.person.online) PresenceGreen else MaterialTheme.colorScheme.outlineVariant, CircleShape))
                Text(profile.availability, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (profile.status.isNotEmpty()) Text(profile.status, textAlign = TextAlign.Center)
            Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(onClick = { model.message(profile.person.id) }, shape = RoundedCornerShape(14.dp), modifier = Modifier.weight(1f).height(50.dp)) {
                    Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.message))
                }
                if (!profile.me) {
                    OutlinedButton(onClick = { model.profile = null; model.call.huddle { model.engine.huddleWith(profile.person.id, null, null) } }, shape = RoundedCornerShape(14.dp), modifier = Modifier.weight(1f).height(50.dp)) {
                        Icon(Icons.Filled.Headphones, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.huddle))
                    }
                }
            }
            if (!profile.me) {
                if (profile.blocked) Text(stringResource(R.string.blocked_detail), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
                TextButton(onClick = { model.engine.block(profile.person.id, !profile.blocked) }) {
                    Text(stringResource(if (profile.blocked) R.string.unblock else R.string.block), color = if (profile.blocked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

// Status

/** The ends offered for a status in the order shown; none stands for a time the person picks. */
private val statusEnds: List<StatusEnd?> = listOf(StatusEnd.Never, StatusEnd.HalfHour, StatusEnd.Hour, StatusEnd.Today, StatusEnd.Week, null)

/** "Set status": an emoji and a text or a suggestion, busy, and until when. Others see it at once. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StatusSheet(model: AppModel) {
    val current = model.account.status
    var text by remember { mutableStateOf(current?.text.orEmpty()) }
    var emoji by remember { mutableStateOf(current?.emoji.orEmpty()) }
    var busy by remember { mutableStateOf(current?.busy ?: false) }
    var end by remember { mutableStateOf(0) }
    var at by remember { mutableStateOf(suggestedEnd()) }
    var picking by remember { mutableStateOf(false) }
    var endMenu by remember { mutableStateOf(false) }
    var choosingDate by remember { mutableStateOf(false) }
    var choosingTime by remember { mutableStateOf(false) }
    val context = LocalContext.current
    LaunchedEffect(Unit) { model.engine.loadStatus() }
    val written = text.trim()
    val filled = written.isNotEmpty() || emoji.isNotEmpty()
    val chosen = statusEnds[end] ?: StatusEnd.At(at.timeInMillis / 1000)
    val close = { model.editingStatus = false }
    val canSave = filled || busy || (current != null && (current.text.isNotEmpty() || current.emoji.isNotEmpty()))
    FormSheet(stringResource(R.string.set_status), close, stringResource(R.string.save), enabled = canSave, onAction = {
        if (!filled && !busy) model.engine.clearStatus() else model.engine.setStatus(written, emoji, busy, chosen)
        close()
    }) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedTextField(
                text,
                { text = it.take(100) },
                leadingIcon = {
                    IconButton(onClick = { picking = true }) {
                        if (emoji.isEmpty() && written.isEmpty()) Icon(Icons.Outlined.EmojiEmotions, stringResource(R.string.emoji))
                        else Text(emoji.ifEmpty { "💬" }, fontSize = 20.sp)
                    }
                },
                trailingIcon = { if (filled) IconButton(onClick = { text = ""; emoji = "" }) { Icon(Icons.Filled.Close, stringResource(R.string.clear)) } },
                placeholder = { Text(stringResource(R.string.whats_your_status)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.busy), modifier = Modifier.weight(1f))
                Switch(busy, onCheckedChange = { busy = it })
            }
            if (!filled) {
                Text(stringResource(R.string.suggested), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                for (s in statusSuggestions()) {
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            emoji = s.emoji
                            text = s.text
                            end = statusEnds.indexOf(s.end).coerceAtLeast(0)
                        }.padding(vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(s.emoji, modifier = Modifier.width(26.dp))
                        Text(s.text, fontWeight = FontWeight.Medium)
                        Text("— ${statusEndLabel(s.end)}", color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Box {
                Row(Modifier.fillMaxWidth().clickable { endMenu = true }.padding(vertical = 12.dp)) {
                    Text(stringResource(R.string.until), modifier = Modifier.weight(1f))
                    Text(statusEnds[end]?.let { statusEndLabel(it) } ?: stringResource(R.string.choose_time), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                DropdownMenu(endMenu, onDismissRequest = { endMenu = false }) {
                    statusEnds.forEachIndexed { i, e ->
                        DropdownMenuItem(text = { Text(e?.let { statusEndLabel(it) } ?: stringResource(R.string.choose_time)) }, onClick = { endMenu = false; end = i })
                    }
                }
            }
            if (statusEnds[end] == null) {
                val format = DateFormat.getMediumDateFormat(context)
                val time = DateFormat.getTimeFormat(context)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = { choosingDate = true }) { Text(format.format(at.time)) }
                    OutlinedButton(onClick = { choosingTime = true }) { Text(time.format(at.time)) }
                }
            }
            if (current != null && (current.text.isNotEmpty() || current.emoji.isNotEmpty() || current.busy)) {
                HorizontalDivider()
                TextButton(onClick = { model.engine.clearStatus(); close() }) { Text(stringResource(R.string.clear_status), color = MaterialTheme.colorScheme.error) }
            }
        }
    }
    if (picking) EmojiSheet(stringResource(R.string.emoji), { picking = false }) { emoji = it; picking = false }
    if (choosingDate) {
        val state = rememberDatePickerState(initialSelectedDateMillis = at.timeInMillis)
        DatePickerDialog(
            onDismissRequest = { choosingDate = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { picked ->
                        val day = Calendar.getInstance().apply { timeInMillis = picked }
                        at = (at.clone() as Calendar).apply { set(day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH)) }
                    }
                    choosingDate = false
                }) { Text(stringResource(R.string.done)) }
            },
        ) { DatePicker(state) }
    }
    if (choosingTime) {
        val state = rememberTimePickerState(at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE), DateFormat.is24HourFormat(context))
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { choosingTime = false },
            confirmButton = {
                TextButton(onClick = {
                    at = (at.clone() as Calendar).apply { set(Calendar.HOUR_OF_DAY, state.hour); set(Calendar.MINUTE, state.minute) }
                    choosingTime = false
                }) { Text(stringResource(R.string.done)) }
            },
            text = { TimePicker(state) },
        )
    }
}

/** A time to start the picker on: the next full hour after the coming one. */
private fun suggestedEnd(): Calendar = Calendar.getInstance().apply {
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
    add(Calendar.HOUR_OF_DAY, 2)
}

// Emoji

private val emojis = listOf(
    "👍", "❤️", "😂", "🎉", "👀", "🙏", "🔥", "✅", "👏", "😊", "😍", "🤔", "😅", "😢", "😮", "😎",
    "🙌", "💯", "🚀", "⭐", "💡", "📌", "✨", "🤝", "👋", "💪", "🙂", "😉", "😴", "🤒", "🥳", "🤯",
    "☕", "🍕", "🍽️", "🎂", "🌴", "🏡", "🚌", "✈️", "🗓️", "📅", "📞", "💬", "📝", "📎", "🔒", "⚠️",
    "❌", "➕", "👌", "🙈", "🤷", "🫡", "😬", "🥲", "😇", "🤗", "💚", "💙", "💜", "🖤",
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EmojiSheet(title: String, close: () -> Unit, pick: (String) -> Unit) {
    FormSheet(title, close) {
        FlowRow(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (e in emojis) {
                Box(Modifier.size(48.dp).clickable { pick(e) }, contentAlignment = Alignment.Center) { Text(e, fontSize = 26.sp) }
            }
        }
    }
}

// Sharing

/** What another app shared: the person picks the conversation it goes to. */
@Composable
fun ShareSheet(model: AppModel, sharing: Sharing) {
    var text by remember(sharing) { mutableStateOf(sharing.text) }
    var target by remember { mutableStateOf<String?>(null) }
    val close = { model.sharing = null }
    val workspace = model.account.current
    FormSheet(stringResource(R.string.share), close, stringResource(R.string.send), enabled = target != null && workspace != null, full = true, onAction = {
        val channel = target ?: return@FormSheet
        val space = workspace ?: return@FormSheet
        model.share(sharing, space, channel, text)
        close()
    }) {
        OutlinedTextField(text, { text = it }, placeholder = { Text(stringResource(R.string.add_a_message)) }, maxLines = 4, modifier = Modifier.fillMaxWidth().padding(16.dp))
        if (sharing.files.isNotEmpty()) {
            Text(pluralStringResource(R.plurals.files, sharing.files.size, sharing.files.size), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp))
        }
        LazyColumn {
            items(model.rows, key = { it.id }) { row ->
                Row(
                    Modifier.fillMaxWidth().clickable { target = row.id }.background(if (target == row.id) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else Color.Transparent).padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.width(30.dp), contentAlignment = Alignment.Center) { RowIcon(row, 28.dp) }
                    Text(if (row.kind == RowKind.CHANNEL) "#${row.title}" else row.title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (target == row.id) Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}
