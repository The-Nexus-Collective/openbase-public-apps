package one.openbase.calendar.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.TextStyle
import kotlin.math.abs
import kotlinx.coroutines.delay
import one.openbase.calendar.AgendaLayout
import one.openbase.calendar.AppModel
import one.openbase.calendar.Days
import one.openbase.calendar.R
import one.openbase.calendar.Texts
import uniffi.calendar_engine.EventRow

/** The time now, again every minute: what is happening and about to start follows it. */
@Composable
fun rememberNow(): LocalDateTime {
    val now by produceState(LocalDateTime.now()) {
        while (true) {
            delay(60_000L - System.currentTimeMillis() % 60_000L)
            value = LocalDateTime.now()
        }
    }
    return now
}

/** The days ahead with the events of every visible calendar of every workspace. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AgendaScreen(model: AppModel) {
    val texts = Texts(LocalContext.current)
    var picksDay by rememberSaveable { mutableStateOf(false) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    BackHandler(enabled = searching) { searching = false }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(
                        Modifier.clickable { picksDay = true }.semantics { contentDescription = texts.format.monthYear(model.day) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(texts.format.monthYear(model.day), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Filled.ArrowDropDown, contentDescription = stringResource(R.string.go_to_date))
                    }
                },
                actions = {
                    if (model.events.loading) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    IconButton(onClick = { model.go(Days.today()) }) { Icon(Icons.Outlined.Today, contentDescription = stringResource(R.string.today)) }
                    IconButton(onClick = { searching = !searching; query = "" }) {
                        Icon(if (searching) Icons.Outlined.Close else Icons.Outlined.Search, stringResource(if (searching) R.string.cancel else R.string.search))
                    }
                    IconButton(onClick = { model.showsCalendars = true }) {
                        val filtered = model.calendars.sections.any { section -> section.calendars.any { it.hidden } }
                        Icon(if (filtered) Icons.Outlined.FilterAlt else Icons.Outlined.CalendarMonth, stringResource(R.string.calendars))
                    }
                    IconButton(onClick = { model.create() }) { Icon(Icons.Filled.Add, stringResource(R.string.new_event)) }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (searching) {
                val focus = remember { FocusRequester() }
                LaunchedEffect(Unit) { focus.requestFocus() }
                OutlinedTextField(
                    value = query, onValueChange = { query = it }, singleLine = true,
                    label = { Text(stringResource(R.string.search)) },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).focusRequester(focus),
                )
                SearchResults(model, texts, query.trim())
                return@Column
            }
            if (model.layout != AgendaLayout.MONTH) WeekStrip(model, texts)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val options = listOf(
                    AgendaLayout.LIST to R.string.list, AgendaLayout.DAY to R.string.day,
                    AgendaLayout.THREE_DAYS to R.string.three_days, AgendaLayout.WEEK to R.string.week, AgendaLayout.MONTH to R.string.month,
                )
                for ((layout, label) in options) {
                    FilterChip(selected = model.layout == layout, onClick = { model.choose(layout) }, label = { Text(stringResource(label)) })
                }
            }
            HorizontalDivider()
            PullToRefreshBox(isRefreshing = false, onRefresh = { model.engine.refresh() }, modifier = Modifier.fillMaxSize()) {
                when (model.layout) {
                    AgendaLayout.LIST -> AgendaList(model, texts)
                    AgendaLayout.DAY -> DayTimeline(model, texts)
                    AgendaLayout.THREE_DAYS -> PlanningGrid(model, texts, 3)
                    AgendaLayout.WEEK -> PlanningGrid(model, texts, 7)
                    AgendaLayout.MONTH -> MonthAgenda(model, texts)
                }
                val error = model.events.error
                if (error != null && model.events.items.isEmpty()) {
                    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Outlined.Warning, contentDescription = null, modifier = Modifier.size(40.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.height(8.dp))
                        Text(stringResource(R.string.could_not_load_the_events), style = MaterialTheme.typography.titleMedium)
                        Text(error, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
    }
    if (picksDay) DayPicker(model, onDismiss = { picksDay = false })
}

@Composable
private fun SearchResults(model: AppModel, texts: Texts, query: String) {
    val now = rememberNow()
    val width = timeColumnWidth(texts)
    val rows = remember(query, model.events.items) {
        model.events.items.filter { row ->
            query.isEmpty() || listOf(row.title, row.location, row.origin, row.guestSearch).any { it.contains(query, ignoreCase = true) }
        }
    }
    LazyColumn {
        item { TextButton(onClick = { model.earlier() }) { Text(stringResource(R.string.show_earlier)) } }
        if (rows.isEmpty()) item { SectionNote(stringResource(R.string.no_events_found)) }
        for (row in rows) item(key = row.key) {
            val day = Days.date(row.startDay) ?: Days.of(row.start)
            SectionNote(texts.format.medium(day) + " · " + row.origin)
            EventCell(model, row, day, now, texts, width)
        }
        item { TextButton(onClick = { model.later() }) { Text(stringResource(R.string.show_later)) } }
    }
}

@Composable
private fun MonthAgenda(model: AppModel, texts: Texts) {
    val day = model.day
    LaunchedEffect(day) { model.loadMonth(day) }
    val now = rememberNow()
    val width = timeColumnWidth(texts)
    val rows = model.rows(day)
    LazyColumn {
        item {
            MonthGrid(model, day, day, texts, onMonth = { model.go(it) }, onDay = { model.go(it) })
            DayHeader(day, model.holiday(day), texts)
        }
        if (rows.isEmpty()) item { SectionNote(stringResource(R.string.nothing_planned)) }
        for (row in rows) item(key = row.key) { EventCell(model, row, day, now, texts, width) }
    }
}

/**
 * The week of the day shown, to pick a day; swiping goes a week on. A dot per calendar with
 * events that day, in its colour.
 */
@Composable
private fun WeekStrip(model: AppModel, texts: Texts) {
    val swipe = with(LocalDensity.current) { 30.dp.toPx() }
    val today = Days.today()
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 4.dp)
            .pointerInput(model.day) {
                var total = 0f
                detectHorizontalDragGestures(onDragStart = { total = 0f }, onDragEnd = {
                    if (abs(total) > swipe) model.go(model.day.plusDays(if (total < 0) 7 else -7))
                }) { _, delta -> total += delta }
            },
    ) {
        for (day in Days.week(model.day, model.prefs.weekStart)) {
            val picked = day == model.day
            val isToday = day == today
            Column(
                Modifier
                    .weight(1f)
                    .clickable { model.go(day) }
                    .semantics { contentDescription = texts.format.full(day) }
                    .padding(vertical = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(day.dayOfWeek.getDisplayName(TextStyle.NARROW_STANDALONE, texts.format.locale), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Box(
                    Modifier.size(40.dp).background(if (picked) MaterialTheme.colorScheme.primary else Color.Transparent, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        day.dayOfMonth.toString(),
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (picked || isToday) FontWeight.Medium else FontWeight.Normal,
                        color = when {
                            picked -> MaterialTheme.colorScheme.onPrimary
                            isToday -> MaterialTheme.colorScheme.primary
                            else -> MaterialTheme.colorScheme.onSurface
                        },
                    )
                }
                Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    for (colour in model.rows(day).map { it.color }.distinct().take(3)) {
                        Box(Modifier.size(5.dp).background(hex(colour), CircleShape))
                    }
                }
            }
        }
    }
}

/** A row of the agenda's list. */
private sealed interface AgendaItem {
    val id: String

    data class Header(val day: LocalDate, val holiday: String?) : AgendaItem {
        override val id get() = "day-$day"
    }

    data class Event(val row: EventRow, val day: LocalDate) : AgendaItem {
        override val id get() = "${row.key}@$day"
    }

    data class Free(val from: LocalDateTime, val to: LocalDateTime) : AgendaItem {
        override val id get() = "free-$from"
    }

    data class Empty(val day: LocalDate) : AgendaItem {
        override val id get() = "empty-$day"
    }
}

/** The events of a day, with the free time of half an hour or more between ones that keep the person busy. */
private fun items(rows: List<EventRow>, day: LocalDate): List<AgendaItem> {
    val dayStart = day.atStartOfDay()
    val dayEnd = day.plusDays(1).atStartOfDay()
    var busyUntil: LocalDateTime? = null
    return buildList {
        for (row in rows) {
            if (!row.allDay && row.blocks) {
                val start = maxOf(Days.time(row.start), dayStart)
                val until = busyUntil
                if (until != null && java.time.Duration.between(until, start).toMinutes() >= 30) add(AgendaItem.Free(until, start))
                busyUntil = maxOf(until ?: start, minOf(Days.time(row.end), dayEnd))
            }
            add(AgendaItem.Event(row, day))
        }
    }
}

/** The person is busy during it: not shown as free, not declined, not cancelled. */
val EventRow.blocks: Boolean get() = !transparent && !cancelled && response != "DECLINED"

val EventRow.hasMeeting: Boolean get() = ownVideo || meeting != null

/** Every day of the loaded weeks that has events, today and the day picked, as a schedule. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AgendaList(model: AppModel, texts: Texts) {
    val now = rememberNow()
    val timeWidth = timeColumnWidth(texts)
    val today = now.toLocalDate()
    val items = remember(model.rowsByDay, model.holidaysByDay, model.events.from, model.events.to, model.day, today) {
        model.agenda(today).flatMap { entry ->
            listOf(AgendaItem.Header(entry.day, model.holiday(entry.day))) +
                if (entry.rows.isEmpty()) listOf(AgendaItem.Empty(entry.day)) else items(entry.rows, entry.day)
        }
    }
    val state = rememberLazyListState()
    // The list goes to the day picked when it is picked, and once the first events have come:
    // the days before it come with them and would push it down.
    val landed = !model.events.items.isEmpty()
    LaunchedEffect(model.scrolls, model.events.from, landed) {
        val index = items.indexOfFirst { it is AgendaItem.Header && it.day == model.day }
        if (index >= 0) state.scrollToItem(index + 1)
    }
    LazyColumn(state = state, modifier = Modifier.fillMaxSize()) {
        item(key = "earlier") {
            TextButton(onClick = { model.earlier() }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.show_earlier)) }
        }
        for (item in items) {
            when (item) {
                is AgendaItem.Header -> stickyHeader(key = item.id) { DayHeader(item.day, item.holiday, texts) }
                is AgendaItem.Empty -> item(key = item.id) {
                    Text(
                        stringResource(R.string.nothing_planned),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    )
                }
                is AgendaItem.Free -> item(key = item.id) { FreeRow(item, texts) { model.create(item.from.atZone(Days.zone), item.to) } }
                is AgendaItem.Event -> item(key = item.id) { EventCell(model, item.row, item.day, now, texts, timeWidth) }
            }
        }
        item(key = "later") {
            TextButton(onClick = { model.later() }, modifier = Modifier.fillMaxWidth().padding(bottom = 88.dp)) { Text(stringResource(R.string.show_later)) }
        }
    }
}

/** A day's name over its events; it stays at the top while its events scroll under it. */
@Composable
private fun DayHeader(day: LocalDate, holiday: String?, texts: Texts) {
    val today = day == Days.today()
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .semantics { heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (today) Text(stringResource(R.string.today), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Text(texts.format.weekdayDayMonth(day), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        if (holiday != null) {
            Text(holiday, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Time without events between two that keep the person busy. */
@Composable
private fun FreeRow(item: AgendaItem.Free, texts: Texts, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClickLabel = stringResource(R.string.new_event), onClick = onClick).padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f))
        Text(
            stringResource(R.string.free_from_to, texts.format.clock(item.from), texts.format.clock(item.to)),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 8.dp),
        )
        HorizontalDivider(Modifier.weight(1f))
    }
}

/** Where an event stands now, for the row of a day: in progress, about to start, or neither. */
private class Moment(row: EventRow, day: LocalDate, now: LocalDateTime) {
    val happening: Boolean
    val soon: Boolean
    val untilEnd: Long
    val untilStart: Long

    init {
        val start = Days.time(row.start)
        val end = Days.time(row.end)
        val today = day == now.toLocalDate()
        val timed = today && !row.allDay && !row.cancelled
        happening = timed && !start.isAfter(now) && now.isBefore(end)
        untilStart = java.time.Duration.between(now, start).seconds
        untilEnd = java.time.Duration.between(now, end).seconds
        soon = timed && now.isBefore(start) && untilStart <= 600
    }
}

/**
 * An event in the agenda: its time on the left, its calendar's colour, what and where, and the
 * meeting to join while it runs.
 */
@Composable
private fun EventCell(model: AppModel, row: EventRow, day: LocalDate, now: LocalDateTime, texts: Texts, timeWidth: Dp) {
    val moment = Moment(row, day, now)
    val selected = model.selected == row.key
    val background = when {
        selected -> MaterialTheme.colorScheme.secondaryContainer
        moment.happening -> MaterialTheme.colorScheme.primary.copy(alpha = 0.08f)
        else -> Color.Transparent
    }
    val status = when {
        moment.happening -> stringResource(R.string.now_ends_in, texts.minutes(moment.untilEnd))
        moment.soon -> stringResource(R.string.starts_in, texts.minutes(moment.untilStart))
        row.cancelled -> stringResource(R.string.cancelled)
        row.response == "DECLINED" -> stringResource(R.string.declined)
        else -> multiDay(row, day)?.let { (index, days) -> stringResource(R.string.day_of, index.toString(), days.toString()) }
    }
    val (first, second) = times(row, day, texts)
    Row(
        Modifier
            .fillMaxWidth()
            .background(background)
            .clickable { model.select(row.key) }
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.weight(1f).height(IntrinsicSize.Min).alpha(if (row.response == "DECLINED" || row.cancelled) 0.55f else 1f),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.width(timeWidth), horizontalAlignment = Alignment.End) {
                Text(first, style = MaterialTheme.typography.labelLarge, maxLines = 1)
                if (second != null) Text(second, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            Box(Modifier.fillMaxHeight(), contentAlignment = Alignment.Center) {
                Box(Modifier.size(8.dp).background(hex(row.color).copy(alpha = if (row.transparent) 0.45f else 1f), CircleShape))
            }
            Column(Modifier.weight(1f).align(Alignment.CenterVertically), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        row.title,
                        style = MaterialTheme.typography.bodyLarge,
                        textDecoration = if (row.cancelled) TextDecoration.LineThrough else null,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (row.response == "NEEDS-ACTION") {
                        Surface(shape = RoundedCornerShape(8.dp), border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline), color = Color.Transparent) {
                            Text(stringResource(R.string.invitation), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                        }
                    }
                }
                if (row.location.isNotEmpty()) {
                    Text(place(row.location), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (status != null) {
                    Text(status, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = if (moment.happening) NowRed else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        if (row.hasMeeting) {
            if (moment.happening || moment.soon) {
                Button(onClick = { model.joinMeeting(row) }, contentPadding = ButtonDefaults.ButtonWithIconContentPadding) {
                    Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(stringResource(R.string.join))
                }
            } else {
                Icon(Icons.Filled.Videocam, contentDescription = stringResource(R.string.video_meeting), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Which day of how many an all-day event of several days is, on this day. */
private fun multiDay(row: EventRow, day: LocalDate): Pair<Long, Long>? {
    if (!row.allDay) return null
    val first = Days.date(row.startDay) ?: return null
    val after = Days.date(row.endDay) ?: return null
    val days = java.time.temporal.ChronoUnit.DAYS.between(first, after)
    if (days <= 1) return null
    return java.time.temporal.ChronoUnit.DAYS.between(first, day) + 1 to days
}

/** A web address shows as its site; any other place as written. */
fun place(location: String): String {
    val uri = runCatching { java.net.URI(location) }.getOrNull()
    val host = uri?.host
    if (uri == null || host == null || uri.scheme?.lowercase() !in listOf("http", "https")) return location
    return host.removePrefix("www.")
}

/** As wide as the widest label of the time column, so every row's bar lines up. */
@Composable
private fun timeColumnWidth(texts: Texts): Dp {
    val labels = listOf(stringResource(R.string.all_day), stringResource(R.string.until)) +
        listOf(0, 10, 12, 22).map { texts.format.clock(LocalDate.now().atTime(it, 58)) }
    return maxOf(48.dp, widestText(labels, MaterialTheme.typography.labelLarge))
}

/**
 * The left column: when it starts and ends this day. A timed event that runs over several days
 * shows the part of this day.
 */
@Composable
private fun times(row: EventRow, day: LocalDate, texts: Texts): Pair<String, String?> {
    val allDay = stringResource(R.string.all_day)
    if (row.allDay) return allDay to null
    val start = Days.time(row.start)
    val end = Days.time(row.end)
    val dayStart = day.atStartOfDay()
    val dayEnd = day.plusDays(1).atStartOfDay()
    return when {
        start.isBefore(dayStart) && end.isAfter(dayEnd) -> allDay to null
        start.isBefore(dayStart) -> stringResource(R.string.until) to texts.format.clock(end)
        end.isAfter(dayEnd) -> texts.format.clock(start) to null
        else -> texts.format.clock(start) to texts.format.clock(end)
    }
}
