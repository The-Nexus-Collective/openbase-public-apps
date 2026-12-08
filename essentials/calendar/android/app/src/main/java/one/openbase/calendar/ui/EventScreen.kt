package one.openbase.calendar.ui

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.util.Patterns
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MeetingRoom
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.TripOrigin
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import one.openbase.calendar.AppModel
import one.openbase.calendar.R
import one.openbase.calendar.RepeatRule
import one.openbase.calendar.Texts
import uniffi.calendar_engine.EventView
import uniffi.calendar_engine.Scope

/** One event: when and where, the meeting to join, the answer to an invitation, the guests. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EventScreen(model: AppModel, back: Boolean) {
    val event = model.event
    val texts = Texts(LocalContext.current)
    var asksDelete by remember { mutableStateOf(false) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {},
                navigationIcon = {
                    if (back) IconButton(onClick = { model.select(null) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back)) }
                },
                actions = { if (event != null) Actions(model, event, onDelete = { asksDelete = true }) },
            )
        },
        bottomBar = { event?.row?.response?.let { AnswerBar(model, event, it) } },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            if (event == null) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            } else {
                Content(model, event, texts)
                if (event.loading) LinearProgressIndicator(Modifier.fillMaxWidth().align(Alignment.TopCenter))
            }
        }
    }
    if (asksDelete && event != null) DeleteQuestion(model, event) { asksDelete = false }
}

@Composable
private fun Actions(model: AppModel, event: EventView, onDelete: () -> Unit) {
    val row = event.row
    val context = LocalContext.current
    val people = event.guests.filter { !it.room }
    var open by remember { mutableStateOf(false) }
    if (row.editable) IconButton(onClick = { model.edit(event) }, enabled = !event.loading) { Icon(Icons.Outlined.Edit, contentDescription = stringResource(R.string.edit)) }
    Box {
        IconButton(onClick = { open = true }, enabled = !event.loading) { Icon(Icons.Outlined.MoreVert, contentDescription = stringResource(R.string.more)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            fun item(label: Int, icon: ImageVector, action: () -> Unit): @Composable () -> Unit = {
                DropdownMenuItem(text = { Text(stringResource(label)) }, leadingIcon = { Icon(icon, contentDescription = null) }, onClick = {
                    open = false
                    action()
                })
            }
            if (!row.editable) item(R.string.reminders, Icons.Outlined.Notifications) { model.edit(event) }()
            item(R.string.duplicate, Icons.Outlined.ContentCopy) { model.duplicate(event) }()
            if (people.isNotEmpty()) {
                item(R.string.email_guests, Icons.Outlined.Email) {
                    val mail = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:"))
                        .putExtra(Intent.EXTRA_EMAIL, people.map { it.address }.toTypedArray())
                        .apply { if (row.title.isNotEmpty()) putExtra(Intent.EXTRA_SUBJECT, row.title) }
                    runCatching { context.startActivity(mail) }
                }()
            }
            val guestLink = event.guestLink
            if (row.editable && guestLink != null) {
                item(R.string.share_guest_link, Icons.Outlined.Share) {
                    val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, guestLink).putExtra(Intent.EXTRA_SUBJECT, row.title)
                    context.startActivity(Intent.createChooser(share, row.title))
                }()
            }
            HorizontalDivider()
            DropdownMenuItem(
                text = { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) },
                leadingIcon = { Icon(Icons.Outlined.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error) },
                onClick = {
                    open = false
                    onDelete()
                },
            )
        }
    }
}

@Composable
private fun Content(model: AppModel, event: EventView, texts: Texts) {
    val row = event.row
    val people = event.guests.filter { !it.room }
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Box(Modifier.padding(top = 8.dp).size(24.dp), contentAlignment = Alignment.TopCenter) {
                    Box(Modifier.size(16.dp).background(hex(row.color), RoundedCornerShape(4.dp)))
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(row.title, style = MaterialTheme.typography.headlineSmall, textDecoration = if (row.cancelled) TextDecoration.LineThrough else null)
                    Text(texts.date(row) + " · " + texts.time(row), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    event.repeat?.let {
                        Text(texts.repeat(RepeatRule.of(it), texts.firstDay(row)), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (row.cancelled) Text(stringResource(R.string.this_event_was_cancelled), color = MaterialTheme.colorScheme.error)
                    if (event.ownVideo || row.meeting != null) {
                        Button(onClick = { model.joinMeeting(row) }, contentPadding = ButtonDefaults.ButtonWithIconContentPadding, modifier = Modifier.padding(top = 12.dp)) {
                            Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(ButtonDefaults.IconSize))
                            Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                            Text(stringResource(R.string.join_meeting))
                        }
                        if (event.ownVideo && row.editable) {
                            Text(stringResource(R.string.members_join_in_the_app_guests_through_the), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
                        }
                    }
                }
            }
        }
        item {
            HorizontalDivider()
            InfoRow(Icons.Outlined.CalendarToday, row.origin)
            if (row.location.isNotEmpty()) LocationRow(model, row.location)
            if (row.transparent) InfoRow(Icons.Outlined.TripOrigin, stringResource(R.string.shown_as_free))
            if (event.reminders.isNotEmpty()) InfoRow(Icons.Outlined.Notifications, event.reminders.joinToString(", ") { texts.reminder(it.toInt()) })
        }
        val links = event.links.filter { it.url != row.meeting }
        if (links.isNotEmpty()) {
            item { HorizontalDivider() }
            for (link in links) {
                item {
                    ListItem(
                        headlineContent = { Text(link.label, color = MaterialTheme.colorScheme.primary) },
                        leadingContent = { Icon(if (link.url.startsWith("tel:")) Icons.Outlined.Phone else Icons.Outlined.Link, contentDescription = null) },
                        modifier = Modifier.clickableRow { model.browse(link.url) },
                    )
                }
            }
        }
        if (event.guests.isNotEmpty() || event.organizer != null) {
            item {
                HorizontalDivider()
                ListItem(
                    headlineContent = { Text(stringResource(R.string.guests)) },
                    supportingContent = if (people.isNotEmpty()) ({ Text(texts.answerSummary(people)) }) else null,
                    leadingContent = { Icon(Icons.Outlined.People, contentDescription = null) },
                )
            }
            event.organizer?.let { organizer ->
                item { PersonRow(event.organizerName, organizer, stringResource(R.string.organizer), MaterialTheme.colorScheme.primary) }
            }
            for (guest in event.guests) {
                item {
                    if (guest.room) {
                        PersonRow(guest.name, guest.address, stringResource(R.string.room), MaterialTheme.colorScheme.onSurfaceVariant, room = true)
                    } else {
                        PersonRow(guest.name, guest.address, texts.answer(guest.response, guest.optional), answerColor(guest.response))
                    }
                }
            }
        }
        if (event.description.isNotEmpty()) {
            item {
                SectionTitle(stringResource(R.string.notes))
                SelectionContainer {
                    Text(linked(event.description, MaterialTheme.colorScheme.primary), modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                }
            }
        }
        event.error?.let { error -> item { Text(error, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) } }
        item { Spacer(Modifier.size(32.dp)) }
    }
}

@Composable
private fun InfoRow(icon: ImageVector, text: String) {
    ListItem(headlineContent = { Text(text) }, leadingContent = { Icon(icon, contentDescription = null) })
}

/** A web address opens in the browser, a place in the maps app, which the person can also copy. */
@Composable
private fun LocationRow(model: AppModel, location: String) {
    val web = place(location) != location
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    ListItem(
        headlineContent = { Text(location, color = if (web) MaterialTheme.colorScheme.primary else Color.Unspecified) },
        leadingContent = { Icon(if (web) Icons.Outlined.Link else Icons.Outlined.Place, contentDescription = null) },
        trailingContent = {
            if (!web) {
                IconButton(onClick = { scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(location, location))) } }) {
                    Icon(Icons.Outlined.ContentCopy, contentDescription = stringResource(R.string.copy))
                }
            }
        },
        modifier = Modifier.clickableRow { model.browse(if (web) location else "geo:0,0?q=" + Uri.encode(location)) },
    )
}

/** The person's own answer to an invitation, at the foot of the event: none yet while it waits for one. */
@Composable
private fun AnswerBar(model: AppModel, event: EventView, response: String) {
    val options = listOf(R.string.answer_yes to "ACCEPTED", R.string.maybe to "TENTATIVE", R.string.answer_no to "DECLINED")
    Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val organizer = event.organizer
            Text(
                when {
                    response != "NEEDS-ACTION" -> stringResource(R.string.going_question)
                    organizer == null -> stringResource(R.string.you_are_invited_are_you_going)
                    else -> stringResource(R.string.invited_you_are_you_going, event.organizerName.ifEmpty { organizer })
                },
                style = MaterialTheme.typography.labelLarge,
            )
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                options.forEachIndexed { index, (label, value) ->
                    SegmentedButton(
                        selected = response == value,
                        onClick = { if (response != value) model.engine.respond(event.row.key, value) },
                        shape = SegmentedButtonDefaults.itemShape(index, options.size),
                    ) { Text(stringResource(label), maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
            }
        }
    }
}

/** A person of the event: their initials, name and address, and their part or answer. */
@Composable
private fun PersonRow(name: String, address: String, detail: String, tint: Color, room: Boolean = false) {
    ListItem(
        leadingContent = { Avatar(name, address, room) },
        headlineContent = { Text(name.ifEmpty { address }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = if (name.isNotEmpty()) ({ Text(address, maxLines = 1, overflow = TextOverflow.Ellipsis) }) else null,
        trailingContent = {
            Text(detail, style = MaterialTheme.typography.labelMedium, color = tint)
        },
    )
}

private val AVATAR_COLOURS = listOf(
    Color(0xFF1F70B3), Color(0xFF2E7D33), Color(0xFF7A40B0), Color(0xFFB3261F),
    Color(0xFF995900), Color(0xFF00786B), Color(0xFF5C6BBF),
)

/** Up to two initials on a colour that stays the same for the address; a room shows a building. */
@Composable
private fun Avatar(name: String, address: String, room: Boolean) {
    val size = 36.dp
    if (room) {
        Box(Modifier.size(size).background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.MeetingRoom, contentDescription = null, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        return
    }
    val colour = AVATAR_COLOURS[address.lowercase().sumOf { it.code } % AVATAR_COLOURS.size]
    val words = name.split(Regex("\\s+")).filter { it.firstOrNull()?.isLetter() == true }
    val initials = if (words.isNotEmpty()) words.take(2).joinToString("") { it.first().uppercase() } else address.firstOrNull()?.uppercase() ?: "?"
    Box(Modifier.size(size).background(colour, CircleShape), contentAlignment = Alignment.Center) {
        Text(initials, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
    }
}

/** Web addresses, mail addresses and phone numbers in the notes open when tapped. */
private fun linked(text: String, colour: Color): AnnotatedString = buildAnnotatedString {
    append(text)
    val style = TextLinkStyles(SpanStyle(color = colour, textDecoration = TextDecoration.Underline))
    val taken = mutableListOf<IntRange>()
    fun mark(pattern: java.util.regex.Pattern, url: (String) -> String) {
        val matcher = pattern.matcher(text)
        while (matcher.find()) {
            val range = matcher.start() until matcher.end()
            if (taken.any { it.first < range.last && range.first < it.last }) continue
            taken.add(range)
            addLink(LinkAnnotation.Url(url(matcher.group()), style), matcher.start(), matcher.end())
        }
    }
    mark(Patterns.EMAIL_ADDRESS) { "mailto:$it" }
    mark(Patterns.WEB_URL) { if (it.contains("://")) it else "https://$it" }
    mark(Patterns.PHONE) { "tel:" + it.filter { c -> c == '+' || c.isDigit() } }
}

/** Asks before the event goes: for a repeating one which occurrences, and says who is told. */
@Composable
private fun DeleteQuestion(model: AppModel, event: EventView, onDismiss: () -> Unit) {
    val row = event.row
    val remove = { scope: Scope -> model.engine.remove(row.key, scope) }
    val choices = if (row.recurring && row.editable) {
        listOf(
            stringResource(R.string.this_event) to { remove(Scope.ONE) },
            stringResource(R.string.this_and_following_events) to { remove(Scope.FOLLOWING) },
            stringResource(R.string.all_events) to { remove(Scope.ALL) },
        )
    } else {
        listOf(stringResource(R.string.delete) to { remove(Scope.ALL) })
    }
    val message = when {
        !row.editable -> stringResource(R.string.you_will_not_attend_the_organizer_is_told)
        event.guests.any { !it.room } -> stringResource(R.string.guests_are_told_it_is_cancelled)
        else -> null
    }
    ChoiceDialog(stringResource(R.string.delete_this_event), message, choices, destructive = true, onDismiss = onDismiss)
}
