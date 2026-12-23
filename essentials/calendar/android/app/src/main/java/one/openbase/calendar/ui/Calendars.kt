package one.openbase.calendar.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.util.TimeZone
import one.openbase.calendar.AppModel
import one.openbase.calendar.R
import one.openbase.calendar.Texts
import uniffi.calendar_engine.CalendarView
import uniffi.calendar_engine.PrefsPatch
import uniffi.calendar_engine.SpaceState
import uniffi.calendar_engine.WeekStart

/**
 * The calendars of every workspace, each to show or hide in the combined view, then the person's
 * settings, in a sheet over the agenda.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarsSheet(model: AppModel) {
    val close = { model.showsCalendars = false }
    ModalBottomSheet(
        onDismissRequest = close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        // The rows are list items on surface; the sheet takes the same so it reads as one list.
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        val all = model.calendars.sections.flatMap { it.calendars }
        LazyColumn(Modifier.fillMaxWidth()) {
            item {
                Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.calendars), style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                    if (all.any { it.hidden }) TextButton(onClick = { model.showOnly(null) }) { Text(stringResource(R.string.show_all)) }
                    TextButton(onClick = close) { Text(stringResource(R.string.done)) }
                }
            }
            for (section in model.calendars.sections) {
                item(key = "head-${section.workspace}") { SheetTitle(section.name) }
                when {
                    section.state == SpaceState.UNAVAILABLE -> item { SectionNote(stringResource(R.string.calendar_is_not_available_in_this_workspace)) }
                    section.state == SpaceState.LOADING && section.calendars.isEmpty() -> item {
                        Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp)) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) }
                    }
                    section.state == SpaceState.FAILED && section.calendars.isEmpty() -> item { SectionNote(stringResource(R.string.could_not_load_the_calendars)) }
                    else -> for (calendar in section.calendars) item(key = "${calendar.workspace}/${calendar.id}") { CalendarRow(model, calendar) }
                }
            }
            item {
                if (!model.demo) {
                    HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    ListItem(
                        leadingContent = { Icon(Icons.Filled.Add, contentDescription = null) },
                        headlineContent = { Text(stringResource(R.string.add_workspace)) },
                        modifier = Modifier.clickableRow {
                            close()
                            model.addWorkspace()
                        },
                    )
                }
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                SheetTitle(stringResource(R.string.settings))
                Settings(model)
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                ListItem(
                    headlineContent = { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) },
                    modifier = Modifier.clickableRow {
                        close()
                        model.signOut()
                    },
                )
                if (model.account.email.isNotEmpty()) SectionNote(stringResource(R.string.signed_in_as, model.account.email))
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun SheetTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() },
    )
}

/** One calendar to show or hide, ticked in its colour; a long press shows it alone or picks a colour. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CalendarRow(model: AppModel, calendar: CalendarView) {
    var colours by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val colour = hex(calendar.color)
    val toggle = { model.engine.setHidden(calendar.workspace, calendar.id, !calendar.hidden) }
    Box {
        ListItem(
            leadingContent = {
                Checkbox(
                    checked = !calendar.hidden,
                    onCheckedChange = { toggle() },
                    colors = CheckboxDefaults.colors(checkedColor = colour, uncheckedColor = colour),
                )
            },
            headlineContent = { Text(calendar.name) },
            trailingContent = {
                IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, stringResource(R.string.more)) }
            },
            supportingContent = if (!calendar.own) ({ Text(calendar.accountName) }) else null,
            modifier = Modifier.combinedClickable(onClick = toggle, onLongClick = { menu = true }),
        )
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.display_this_only)) },
                leadingIcon = { Icon(Icons.Outlined.Visibility, contentDescription = null) },
                onClick = {
                    menu = false
                    model.showOnly(calendar)
                },
            )
            DropdownMenuItem(
                text = { Text(stringResource(R.string.colour)) },
                leadingIcon = { Box(Modifier.size(16.dp).background(colour, CircleShape)) },
                onClick = {
                    menu = false
                    colours = true
                },
            )
        }
        Palette(model, calendar, colours) { colours = false }
    }
}

/** The palette's colours for a calendar, the one it has ticked. */
@Composable
private fun Palette(model: AppModel, calendar: CalendarView, open: Boolean, onDismiss: () -> Unit) {
    DropdownMenu(expanded = open, onDismissRequest = onDismiss) {
        model.engine.palette().forEachIndexed { index, colour ->
            DropdownMenuItem(
                text = { Text(stringResource(R.string.colour_number, (index + 1).toString())) },
                leadingIcon = {
                    Box(Modifier.size(20.dp).background(hex(colour), CircleShape), contentAlignment = Alignment.Center) {
                        if (colour.equals(calendar.color, ignoreCase = true)) Icon(Icons.Filled.Check, contentDescription = null, tint = androidx.compose.ui.graphics.Color.White, modifier = Modifier.size(14.dp))
                    }
                },
                onClick = {
                    onDismiss()
                    model.engine.setColor(calendar.workspace, calendar.id, colour)
                },
            )
        }
    }
}

private val DURATIONS = listOf(15, 30, 45, 60, 90, 120)
private val REMINDERS = listOf(-1, 0, 5, 10, 15, 30, 60, 120, 1440)

/** The person's calendar settings, the same in every workspace and in the browser. */
@Composable
private fun Settings(model: AppModel) {
    val texts = Texts(LocalContext.current)
    val prefs = model.prefs
    fun set(patch: PrefsPatch) = model.engine.setPrefs(patch)
    val none = PrefsPatch(null, null, null, null, null)
    Column {
        PickerRow(
            stringResource(R.string.start_week_on),
            prefs.weekStart,
            listOf(WeekStart.MONDAY to texts.format.weekday(1), WeekStart.SUNDAY to texts.format.weekday(0), WeekStart.SATURDAY to texts.format.weekday(6)),
            stacked = true,
        ) { set(none.copy(weekStart = it)) }
        SwitchRow(stringResource(R.string.show_declined_events), prefs.declined) { set(none.copy(declined = it)) }
        val duration = prefs.duration.toInt()
        PickerRow(
            stringResource(R.string.default_event_duration),
            duration,
            (DURATIONS + duration).distinct().sorted().map { it to texts.format.span(it.toLong(), android.icu.text.MeasureFormat.FormatWidth.WIDE) },
            stacked = true,
        ) { set(none.copy(duration = it.toUInt())) }
        val reminder = prefs.reminder?.toInt() ?: -1
        PickerRow(
            stringResource(R.string.default_notification),
            reminder,
            (REMINDERS + reminder).distinct().sorted().map { it to if (it < 0) model.context.getString(R.string.none) else texts.reminder(it) },
            stacked = true,
        ) { set(none.copy(reminder = it)) }
        SwitchRow(stringResource(R.string.events_with_guests_get_a_video_meeting), prefs.video) { set(none.copy(video = it)) }
        PickerRow(
            stringResource(R.string.open_meetings_in),
            model.preferBrowser,
            listOf(false to stringResource(R.string.meet_app), true to stringResource(R.string.browser)),
            stacked = true,
        ) { model.chooseBrowser(it) }
        SectionNote(stringResource(R.string.notifications_arrive_on_your_devices))
        val zone = TimeZone.getDefault()
        ListItem(
            headlineContent = { Text(stringResource(R.string.time_zone)) },
            supportingContent = { Text(zone.getDisplayName(false, TimeZone.LONG, texts.format.locale)) },
        )
    }
}
