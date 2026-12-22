package one.openbase.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID
import kotlinx.coroutines.delay
import one.openbase.calendar.AppModel
import one.openbase.calendar.EditorState
import one.openbase.calendar.R
import one.openbase.calendar.RepeatRule
import one.openbase.calendar.Texts
import uniffi.calendar_engine.BusySpan
import uniffi.calendar_engine.CalendarView
import uniffi.calendar_engine.Frequency
import uniffi.calendar_engine.GuestDraft
import uniffi.calendar_engine.Scope
import uniffi.calendar_engine.nextGuestSlot

private val TIMED_REMINDERS = listOf(0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080)
private val ALL_DAY_REMINDERS = listOf(0, 1440, 2880, 10080)

private sealed interface RepeatChoice {
    data object Never : RepeatChoice
    data class Rule(val rule: RepeatRule) : RepeatChoice
    data object Custom : RepeatChoice
}

/** When a guest is busy at the event's time, as far as the workspace knows. */
private data class Availability(val known: Boolean, val clash: BusySpan?)

/**
 * A new event or the change of one. A change of a repeating event asks which occurrences it is
 * for before it goes out. For an invitation only the person's own reminders change.
 */
@Composable
fun Editor(model: AppModel, state: EditorState) {
    val texts = Texts(LocalContext.current)
    val readOnly = state.mode == EditorState.Mode.REMINDERS
    var asksScope by remember { mutableStateOf(false) }
    var customRepeat by remember { mutableStateOf(false) }
    var guest by remember(state) { mutableStateOf("") }
    var focused by remember(state) { mutableStateOf(false) }
    var guestError by remember(state) { mutableStateOf<Int?>(null) }
    val guestFocus = remember { FocusRequester() }
    val guestField = remember { BringIntoViewRequester() }
    LaunchedEffect(guestError) {
        if (guestError != null) {
            guestFocus.requestFocus()
            guestField.bringIntoView()
        }
    }
    // New events go into any calendar; a change stays in the workspace of the event, and an event
    // with guests in its calendar. Guests need a calendar that sends invitations.
    val all = model.engine.writable()
    val fitting = if (state.isNew) all else all.filter { it.workspace == state.workspace }
    val calendars = if (state.guests.isEmpty()) fitting else fitting.filter { it.canSend || (it.workspace == state.workspace && it.id == state.calendar) }
    fun add(draft: GuestDraft): Boolean {
        guestError = state.invite(draft, calendars)
        if (guestError != null) return false
        guest = ""
        return true
    }
    val title = stringResource(
        when (state.mode) {
            EditorState.Mode.NEW, EditorState.Mode.DUPLICATE -> R.string.new_event
            EditorState.Mode.EDIT -> R.string.edit_event
            EditorState.Mode.REMINDERS -> R.string.reminders
        },
    )
    val start = state.startInstant().epochSecond
    val end = state.endInstant().epochSecond
    val addresses = if (state.allDay || readOnly) emptyList() else state.guests.map { it.address }
    val busyRequest = remember(state.workspace, addresses, start, end) { UUID.randomUUID().toString() }
    LaunchedEffect(busyRequest) {
        if (addresses.isNotEmpty() && end > start) {
            model.engine.freeBusyFor(busyRequest, state.workspace, addresses, start - 12 * 3600, end + 12 * 3600)
        }
    }
    val busy = model.availability?.takeIf { it.request == busyRequest }?.items.orEmpty()
    fun availability(address: String): Availability? {
        val found = busy.firstOrNull { it.address == address.lowercase() } ?: return null
        if (!found.known) return Availability(false, null)
        return Availability(true, found.busy.firstOrNull { it.start < end && it.end > start })
    }
    val query = guest.trim()
    val suggestionRequest = remember(state.workspace, query, focused) { UUID.randomUUID().toString() }
    LaunchedEffect(suggestionRequest) {
        if (!readOnly && focused && query.length >= 2) {
            delay(300)
            model.engine.suggestFor(suggestionRequest, state.workspace, query)
        }
    }
    val suggestions = model.suggestions?.takeIf { it.request == suggestionRequest }?.items.orEmpty()

    FullScreen(
        title = title,
        onDismiss = { if (!model.saving) model.editing = null },
        dismissible = !model.saving && !(state.isNew && state.title.isNotEmpty()),
        action = {
            TextButton(
                onClick = {
                    if (guest.isNotBlank() && !add(GuestDraft(guest, "", false))) return@TextButton
                    if (state.recurring && !readOnly) asksScope = true else model.save(state, Scope.ALL)
                },
                enabled = state.valid && !model.saving,
            ) { Text(stringResource(if (state.isNew) R.string.add else R.string.save), fontWeight = FontWeight.SemiBold) }
        },
    ) {
        Column(Modifier.verticalScroll(rememberScrollState()).imePadding().padding(bottom = 24.dp)) {
            model.saveError?.let {
                Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
            }
            if (readOnly) SectionNote(stringResource(R.string.only_the_organizer_can_change_this_event))
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    state.title,
                    { state.title = it },
                    label = { Text(stringResource(R.string.title)) },
                    enabled = !readOnly,
                    singleLine = true,
                    textStyle = MaterialTheme.typography.titleMedium,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    state.location,
                    { state.location = it },
                    label = { Text(stringResource(R.string.location)) },
                    enabled = !readOnly,
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            SwitchRow(stringResource(R.string.all_day), state.allDay, enabled = !readOnly, leading = { RowIcon(Icons.Outlined.Schedule) }) { state.allDay = it }
            DateTimeRow(stringResource(R.string.starts), state.start, state.allDay, earliest = null, enabled = !readOnly, texts) { state.moveStart(it) }
            DateTimeRow(stringResource(R.string.ends), state.end, state.allDay, earliest = state.start.toLocalDate(), enabled = !readOnly, texts) { state.end = it }
            if (!state.allDay) ZonePicker(state, readOnly)
            if (!state.valid) SectionNote(stringResource(R.string.end_invalid))
            RepeatRow(state, readOnly, texts) { customRepeat = true }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            PickerRow(
                stringResource(R.string.calendar),
                state.workspace to state.calendar,
                calendars.map { (it.workspace to it.id) to calendarLabel(model, it) },
                enabled = !readOnly && !(state.mode == EditorState.Mode.EDIT && state.hadGuests),
                leading = {
                    val colour = calendars.firstOrNull { it.workspace == state.workspace && it.id == state.calendar }?.color
                    Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                        Box(Modifier.size(16.dp).background(colour?.let { hex(it) } ?: MaterialTheme.colorScheme.outline, RoundedCornerShape(4.dp)))
                    }
                },
            ) { (workspace, id) ->
                state.workspace = workspace
                state.calendar = id
            }
            PickerRow(
                stringResource(R.string.show_as),
                state.transparent,
                listOf(false to stringResource(R.string.busy), true to stringResource(R.string.free)),
                enabled = !readOnly,
                leading = { RowIcon(Icons.Outlined.EventBusy) },
            ) { state.transparent = it }
            SwitchRow(stringResource(R.string.video_meeting), state.video, enabled = !readOnly, leading = { RowIcon(Icons.Outlined.Videocam) }) { state.video = it }

            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            state.reminders.forEachIndexed { index, minutes ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) {
                        val choices = ((if (state.allDay) ALL_DAY_REMINDERS else TIMED_REMINDERS) + minutes).distinct().sorted()
                        PickerRow(
                            stringResource(R.string.reminder),
                            minutes,
                            choices.map { it to texts.reminder(it) },
                            leading = { if (index == 0) RowIcon(Icons.Outlined.Notifications) else NoRowIcon() },
                        ) { picked ->
                            state.reminders = state.reminders.toMutableList().also { it[index] = picked }
                        }
                    }
                    IconButton(onClick = { state.reminders = state.reminders.filterIndexed { i, _ -> i != index } }) {
                        Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.remove))
                    }
                }
            }
            if (state.reminders.size < EditorState.MAX_REMINDERS) {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.add_reminder), color = MaterialTheme.colorScheme.primary) },
                    leadingContent = { if (state.reminders.isEmpty()) RowIcon(Icons.Outlined.Notifications) else NoRowIcon() },
                    modifier = Modifier.clickableRow {
                        state.reminders = state.reminders + if (state.allDay) 1440 else if (state.reminders.isEmpty()) 10 else 60
                    },
                )
            }

            val conflicts = state.guests.count { availability(it.address)?.clash != null }
            HorizontalDivider(Modifier.padding(top = 8.dp))
            SectionTitle(stringResource(R.string.guests)) {
                if (conflicts > 0) Text(stringResource(R.string.busy_guests, conflicts.toString()), style = MaterialTheme.typography.labelLarge, color = Warning)
            }
            if (conflicts > 0 && state.guests.all { availability(it.address)?.known == true }) {
                val commitments = model.events.items.filter { it.key != state.key && it.blocks }.map { BusySpan(it.start, it.end) }
                nextGuestSlot(start, end, commitments + busy.flatMap { it.busy })?.let { slot ->
                    val time = LocalDateTime.ofInstant(Instant.ofEpochSecond(slot), state.zone)
                    TextButton(onClick = { state.moveStart(time) }) {
                        Text(stringResource(R.string.next_slot, texts.format.mediumWithTime(time)))
                    }
                }
            }
            for (g in state.guests) GuestRow(g, availability(g.address), readOnly, texts, state.zone, onToggle = { state.toggleOptional(g.address) }, onRemove = { state.removeGuest(g.address) })
            if (!readOnly) {
                OutlinedTextField(
                    guest,
                    { query ->
                        guest = query
                        guestError = null
                    },
                    label = { Text(stringResource(R.string.add_guest)) },
                    isError = guestError != null,
                    supportingText = guestError?.let { error -> { Text(stringResource(error)) } },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { add(GuestDraft(guest, "", false)) }),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
                        .focusRequester(guestFocus).bringIntoViewRequester(guestField).onFocusChanged { focused = it.isFocused },
                )
                if (focused && guest.isNotEmpty()) {
                    for (person in suggestions.filter { s -> state.guests.none { it.address == s.address } }) {
                        ListItem(
                            headlineContent = { Text(person.name.ifEmpty { person.address }) },
                            supportingContent = if (person.name.isNotEmpty()) ({ Text(person.address) }) else null,
                            modifier = Modifier.clickableRow { add(GuestDraft(person.address, person.name, false)) },
                        )
                    }
                }
            }
            if (state.guests.any { availability(it.address)?.known == false }) SectionNote(stringResource(R.string.external_guests_get_the_invitation_by_email))

            SectionTitle(stringResource(R.string.notes))
            OutlinedTextField(
                state.notes,
                { state.notes = it },
                enabled = !readOnly,
                minLines = 3,
                maxLines = 12,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            )
        }
    }

    if (model.saving) {
        AlertDialog(
            onDismissRequest = {},
            confirmButton = {},
            title = { Text(stringResource(R.string.saving_event)) },
            text = { CircularProgressIndicator() },
            properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
        )
    }

    if (asksScope) {
        val choices = buildList {
            if (!state.repeatChanged) add(stringResource(R.string.this_event) to { asksScope = false; model.save(state, Scope.ONE) })
            add(stringResource(R.string.this_and_following_events) to { asksScope = false; model.save(state, Scope.FOLLOWING) })
            add(stringResource(R.string.all_events) to { asksScope = false; model.save(state, Scope.ALL) })
        }
        ChoiceDialog(stringResource(R.string.change_which_events), null, choices, destructive = false) { asksScope = false }
    }
    if (customRepeat) {
        CustomRepeat(state.rule ?: RepeatRule(Frequency.WEEKLY, byDay = listOf(RepeatRule.code(state.start.toLocalDate()))), state.start.toLocalDate(), texts, onDismiss = { customRepeat = false }) {
            state.rule = it
        }
    }
}

private fun calendarLabel(model: AppModel, calendar: CalendarView): String =
    if (model.multipleWorkspaces) model.context.getString(R.string.joined_pair, calendar.name, model.workspaceName(calendar.workspace)) else calendar.name

@Composable
private fun RepeatRow(state: EditorState, readOnly: Boolean, texts: Texts, onCustom: () -> Unit) {
    val start = state.start.toLocalDate()
    val presets = RepeatRule.presets(start)
    val current = state.rule
    val options = buildList {
        add(RepeatChoice.Never to stringResource(R.string.never))
        for (rule in presets) add(RepeatChoice.Rule(rule) to texts.repeat(rule, start))
        if (current != null && current !in presets) add(RepeatChoice.Rule(current) to texts.repeat(current, start))
        add(RepeatChoice.Custom to stringResource(R.string.custom))
    }
    PickerRow(
        stringResource(R.string.repeat),
        current?.let { RepeatChoice.Rule(it) } ?: RepeatChoice.Never,
        options,
        enabled = !readOnly,
        leading = { RowIcon(Icons.Outlined.Repeat) },
    ) { choice ->
        when (choice) {
            RepeatChoice.Never -> state.rule = null
            is RepeatChoice.Rule -> state.rule = choice.rule
            RepeatChoice.Custom -> onCustom()
        }
    }
}

/** A day and, unless the event lasts all day, a time, each opening its picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateTimeRow(label: String, value: LocalDateTime, allDay: Boolean, earliest: LocalDate?, enabled: Boolean, texts: Texts, onChange: (LocalDateTime) -> Unit) {
    var picksDay by remember { mutableStateOf(false) }
    var picksTime by remember { mutableStateOf(false) }
    ListItem(
        leadingContent = { NoRowIcon() },
        headlineContent = { Text(label) },
        trailingContent = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { picksDay = true }, enabled = enabled, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface)) {
                    Text(texts.format.medium(value.toLocalDate()), style = MaterialTheme.typography.bodyLarge)
                }
                if (!allDay) {
                    TextButton(onClick = { picksTime = true }, enabled = enabled, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface)) {
                        Text(texts.format.clock(value), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        },
    )
    if (picksDay) {
        val state = rememberDatePickerState(
            initialSelectedDateMillis = value.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long): Boolean =
                    earliest == null || !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isBefore(earliest)
            },
        )
        DatePickerDialog(
            onDismissRequest = { picksDay = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().atTime(value.toLocalTime())) }
                    picksDay = false
                }) { Text(stringResource(R.string.done)) }
            },
            dismissButton = { TextButton(onClick = { picksDay = false }) { Text(stringResource(R.string.cancel)) } },
        ) { DatePicker(state) }
    }
    if (picksTime) {
        val state = rememberTimePickerState(value.hour, value.minute, android.text.format.DateFormat.is24HourFormat(LocalContext.current))
        AlertDialog(
            onDismissRequest = { picksTime = false },
            icon = { Icon(Icons.Outlined.Schedule, contentDescription = null) },
            title = { Text(label) },
            text = { TimePicker(state) },
            confirmButton = {
                TextButton(onClick = {
                    onChange(value.toLocalDate().atTime(state.hour, state.minute))
                    picksTime = false
                }) { Text(stringResource(R.string.done)) }
            },
            dismissButton = { TextButton(onClick = { picksTime = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

@Composable
private fun GuestRow(guest: GuestDraft, availability: Availability?, readOnly: Boolean, texts: Texts, zone: ZoneId, onToggle: () -> Unit, onRemove: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    fun clock(seconds: Long) = texts.format.clock(LocalDateTime.ofInstant(Instant.ofEpochSecond(seconds), zone))
    val detail = listOfNotNull(guest.address.takeIf { guest.name.isNotEmpty() }, if (guest.optional) stringResource(R.string.optional) else null)
    ListItem(
        headlineContent = { Text(guest.name.ifEmpty { guest.address }) },
        supportingContent = if (detail.isNotEmpty()) ({ Text(detail.joinToString(" · ")) }) else null,
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (availability != null) {
                    val clash = availability.clash
                    when {
                        !availability.known -> Text(stringResource(R.string.availability_unknown), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        clash != null -> Text(
                            stringResource(R.string.busy_at, clock(clash.start) + "–" + clock(clash.end)),
                            style = MaterialTheme.typography.labelMedium,
                            color = Warning,
                        )
                        else -> Text(stringResource(R.string.available), style = MaterialTheme.typography.labelMedium, color = answerColor("ACCEPTED"))
                    }
                }
                if (!readOnly) {
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = stringResource(R.string.more)) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text(stringResource(if (guest.optional) R.string.mark_required else R.string.mark_optional)) }, onClick = {
                                menu = false
                                onToggle()
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.remove), color = MaterialTheme.colorScheme.error) }, onClick = {
                                menu = false
                                onRemove()
                            })
                        }
                    }
                }
            }
        },
    )
}

/** Every N days, weeks, months or years, on chosen weekdays, ending never, on a day or after a number of times. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CustomRepeat(initial: RepeatRule, start: LocalDate, texts: Texts, onDismiss: () -> Unit, done: (RepeatRule) -> Unit) {
    var rule by remember { mutableStateOf(initial) }
    var ending by remember { mutableStateOf(if (initial.count != null) 2 else if (initial.until != null) 1 else 0) }
    var picksUntil by remember { mutableStateOf(false) }
    FullScreen(
        title = stringResource(R.string.custom_repetition),
        onDismiss = onDismiss,
        action = {
            TextButton(onClick = {
                var value = rule.copy(
                    count = if (ending == 2) maxOf(1, rule.count ?: 10) else null,
                    until = if (ending == 1) rule.until ?: start.plusDays(90) else null,
                )
                if (value.frequency == Frequency.WEEKLY && value.byDay.isEmpty()) value = value.copy(byDay = listOf(RepeatRule.code(start)))
                value = value.copy(byDay = value.byDay.sortedBy { RepeatRule.WEEKDAY_ORDER.indexOf(RepeatRule.CODES.indexOf(it)) })
                if (value.frequency != Frequency.WEEKLY && value.frequency != Frequency.MONTHLY) value = value.copy(byDay = emptyList())
                if (value.frequency != Frequency.MONTHLY) value = value.copy(setpos = null)
                if (value.frequency == Frequency.MONTHLY && value.setpos == null) value = value.copy(byDay = emptyList())
                done(value)
                onDismiss()
            }) { Text(stringResource(R.string.done), fontWeight = FontWeight.SemiBold) }
        },
    ) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            Stepper(texts.frequency(rule.frequency, rule.interval), rule.interval, 1..99) { rule = rule.copy(interval = it) }
            PickerRow(
                stringResource(R.string.repeat),
                rule.frequency,
                listOf(
                    Frequency.DAILY to stringResource(R.string.daily),
                    Frequency.WEEKLY to stringResource(R.string.weekly),
                    Frequency.MONTHLY to stringResource(R.string.monthly),
                    Frequency.YEARLY to stringResource(R.string.yearly),
                ),
            ) { frequency ->
                rule = rule.copy(frequency = frequency, byDay = if (frequency == Frequency.WEEKLY) listOf(RepeatRule.code(start)) else emptyList(), setpos = null)
            }
            if (rule.frequency == Frequency.WEEKLY) {
                SectionTitle(stringResource(R.string.repeat_on))
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (index in RepeatRule.WEEKDAY_ORDER) {
                        val code = RepeatRule.CODES[index]
                        val on = code in rule.byDay
                        FilterChip(
                            selected = on,
                            onClick = { rule = rule.copy(byDay = if (on) rule.byDay - code else rule.byDay + code) },
                            label = { Text(texts.format.weekday(index, java.time.format.TextStyle.NARROW_STANDALONE)) },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
            if (rule.frequency == Frequency.MONTHLY) {
                val (n, last) = RepeatRule.place(start)
                val code = RepeatRule.code(start)
                val options = buildList {
                    add(0 to stringResource(R.string.monthly_on_day, start.dayOfMonth.toString()))
                    if (n <= 4) add(n to texts.repeat(RepeatRule(Frequency.MONTHLY, byDay = listOf(code), setpos = n), start))
                    if (last) add(-1 to texts.repeat(RepeatRule(Frequency.MONTHLY, byDay = listOf(code), setpos = -1), start))
                }
                PickerRow(stringResource(R.string.repeat), rule.setpos ?: 0, options) { pos ->
                    rule = rule.copy(setpos = if (pos == 0) null else pos, byDay = if (pos == 0) emptyList() else listOf(code))
                }
            }
            SectionTitle(stringResource(R.string.ends))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                val labels = listOf(stringResource(R.string.never), stringResource(R.string.on_date), stringResource(R.string.after))
                labels.forEachIndexed { index, label ->
                    SegmentedButton(selected = ending == index, onClick = { ending = index }, shape = SegmentedButtonDefaults.itemShape(index, labels.size)) { Text(label) }
                }
            }
            if (ending == 1) {
                val until = rule.until ?: start.plusDays(90)
                ListItem(
                    headlineContent = { Text(stringResource(R.string.last_day)) },
                    trailingContent = { TextButton(onClick = { picksUntil = true }) { Text(texts.format.medium(until)) } },
                )
            }
            if (ending == 2) {
                Stepper(stringResource(R.string.number_of_times, (rule.count ?: 10).toString()), rule.count ?: 10, 1..999) { rule = rule.copy(count = it) }
            }
        }
    }
    if (picksUntil) {
        val state = rememberDatePickerState(
            initialSelectedDateMillis = (rule.until ?: start.plusDays(90)).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long): Boolean = !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isBefore(start)
            },
        )
        DatePickerDialog(
            onDismissRequest = { picksUntil = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { rule = rule.copy(until = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    picksUntil = false
                }) { Text(stringResource(R.string.done)) }
            },
            dismissButton = { TextButton(onClick = { picksUntil = false }) { Text(stringResource(R.string.cancel)) } },
        ) { DatePicker(state) }
    }
}

/** A number to count up and down within a range. */
@Composable
private fun Stepper(label: String, value: Int, range: IntRange, onChange: (Int) -> Unit) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { onChange(value - 1) }, enabled = value > range.first, modifier = Modifier.size(48.dp)) { Text("−", style = MaterialTheme.typography.titleLarge) }
                TextButton(onClick = { onChange(value + 1) }, enabled = value < range.last, modifier = Modifier.size(48.dp)) { Text("+", style = MaterialTheme.typography.titleLarge) }
            }
        },
    )
}

@Composable
private fun ZonePicker(state: EditorState, readOnly: Boolean) {
    var open by remember { mutableStateOf(false) }
    ListItem(
        headlineContent = { Text(stringResource(R.string.time_zone)) },
        supportingContent = { Text(state.zone.id.replace('_', ' ')) },
        leadingContent = { NoRowIcon() },
        modifier = Modifier.clickableRow(enabled = !readOnly) { open = true },
    )
    if (open) {
        var query by remember { mutableStateOf("") }
        val zones = remember { ZoneId.getAvailableZoneIds().sorted() }
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(stringResource(R.string.time_zone)) },
            text = {
                Column {
                    OutlinedTextField(query, { query = it }, singleLine = true, label = { Text(stringResource(R.string.search)) })
                    LazyColumn {
                        items(zones.filter { it.replace('_', ' ').contains(query, ignoreCase = true) }) { name ->
                            TextButton(onClick = { state.changeZone(ZoneId.of(name)); open = false }) { Text(name.replace('_', ' ')) }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}
