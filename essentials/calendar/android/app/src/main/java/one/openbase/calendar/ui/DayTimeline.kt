package one.openbase.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import java.time.Instant
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.first
import one.openbase.calendar.AppModel
import one.openbase.calendar.DayAxis
import one.openbase.calendar.Days
import one.openbase.calendar.R
import one.openbase.calendar.Texts
import uniffi.calendar_engine.EventRow

private val HOUR = 56.dp

/**
 * The day picked as hours: each event as tall as it is long, side by side where they overlap,
 * all-day events above, and a line at the time it is now. Tapping a free quarter-hour starts an event
 * there; swiping sideways goes a day on.
 */
@Composable
fun DayTimeline(model: AppModel, texts: Texts) {
    val day = model.day
    val zone = Days.zone
    val axis = remember(day, zone) { DayAxis(day, zone) }
    val rows = model.rows(day)
    val (wholeDay, timed) = remember(rows, axis) { rows.partition { spansDay(it, axis) } }
    val blocks = remember(timed, axis) { TimelineBlock.layout(timed, axis) }
    val now = rememberNow()
    val instant = Instant.now().epochSecond
    val density = LocalDensity.current
    val swipe = with(density) { 30.dp.toPx() }
    val scroll = rememberScrollState()
    val hours = remember(axis, texts) {
        val slots = List(axis.slots) { axis.atHour(it) }
        val labels = slots.map { texts.format.clock(it.toLocalDateTime()) }
        val repeated = labels.groupingBy { it }.eachCount().filterValues { it > 1 }.keys
        labels.mapIndexed { i, label -> if (label in repeated) "$label ${slots[i].offset.id}" else label }
    }
    // The hour's label with 8dp before it, then 4dp to the line and the line's 12dp inset.
    val gutter = maxOf(56.dp, widestText(hours, MaterialTheme.typography.labelSmall) + 24.dp)
    LaunchedEffect(axis, model.scrolls) {
        // Scrolled before the first layout, the grid stays at the top.
        snapshotFlow { scroll.maxValue }.first { it > 0 }
        val first = if (day == now.toLocalDate()) instant else timed.minOfOrNull { it.start }
        val hour = first?.let { maxOf(0f, axis.hourOf(it) - 1) } ?: 8f
        scroll.scrollTo(with(density) { (HOUR * hour).roundToPx() })
    }
    Column(
        Modifier.fillMaxSize().pointerInput(day) {
            var dx = 0f
            var dy = 0f
            detectHorizontalDragGestures(onDragStart = { dx = 0f; dy = 0f }, onDragEnd = {
                if (abs(dx) > swipe && abs(dx) > abs(dy) * 2) model.go(day.plusDays(if (dx < 0) 1 else -1))
            }) { change, delta -> dx += delta; dy += change.position.y - change.previousPosition.y }
        },
    ) {
        if (wholeDay.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (row in wholeDay) {
                    val fill = hex(row.color)
                    val ink = if (fill.luminance() > 0.4f) Color(0xFF1A1B21) else Color.White
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(fill)
                            .clickable { model.select(row.key) }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(timelineTitle(row), style = MaterialTheme.typography.labelLarge, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(stringResource(R.string.all_day), style = MaterialTheme.typography.bodySmall, color = ink)
                    }
                }
            }
            HorizontalDivider()
        }
        BoxWithConstraints(Modifier.fillMaxSize().verticalScroll(scroll).padding(top = 8.dp, bottom = 88.dp)) {
            val width = maxWidth - gutter - 12.dp
            Box(
                Modifier.fillMaxWidth().height(HOUR * axis.lengthHours).pointerInput(axis) {
                    detectTapGestures { tap ->
                        model.create(axis.quarter(tap.y / HOUR.toPx()))
                    }
                },
            ) {
                for (h in hours.indices) HourRow(hours[h], h, gutter)
            }
            for (block in blocks) {
                val column = width / block.columns
                BlockView(
                    model,
                    block.row,
                    tall = HOUR * (block.minutes / 60f) >= 40.dp,
                    texts = texts,
                    modifier = Modifier
                        .offset(x = gutter + column * block.column, y = HOUR * (block.top / 60f) + 1.dp)
                        .size(width = maxOf(0.dp, column - 2.dp), height = maxOf(22.dp, HOUR * (block.minutes / 60f) - 2.dp)),
                )
            }
            if (instant >= axis.start && instant < axis.end) {
                val y = HOUR * axis.hourOf(instant)
                val label = stringResource(R.string.now)
                Row(
                    Modifier.offset(x = gutter - 4.5.dp, y = y - 4.5.dp).width(maxWidth - gutter - 7.5.dp).semantics { contentDescription = label },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(9.dp).background(NowRed, CircleShape))
                    Box(Modifier.weight(1f).height(1.5.dp).background(NowRed))
                }
            }
        }
    }
}

/** An all-day event, or a timed one that covers the whole day. */
private fun spansDay(row: EventRow, axis: DayAxis): Boolean =
    row.allDay || (row.start <= axis.start && row.end >= axis.end)

/** One hour of the grid: its time, then a line across. */
@Composable
private fun HourRow(label: String, hour: Int, gutter: Dp) {
    Row(Modifier.offset(y = HOUR * hour).fillMaxWidth().height(HOUR).padding(end = 12.dp).clearAndSetSemantics {}) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            modifier = Modifier.width(gutter - 12.dp).offset(y = (-7).dp).padding(end = 4.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.End,
        )
        HorizontalDivider(Modifier.padding(start = 8.dp))
    }
}

/**
 * An event in the grid, filled with its calendar's colour; one the person shows as free only
 * tinted. The text is light or dark, whichever reads on the colour.
 */
@Composable
private fun BlockView(model: AppModel, row: EventRow, tall: Boolean, texts: Texts, modifier: Modifier) {
    val colour = hex(row.color)
    val fill = if (row.transparent) colour.copy(alpha = 0.2f).compositeOver(MaterialTheme.colorScheme.surface) else colour
    val ink = if (fill.luminance() > 0.4f) Color(0xFF1A1B21) else Color.White
    val time = texts.time(row)
    val title = timelineTitle(row)
    var translation by remember(row.key) { mutableFloatStateOf(0f) }
    Column(
        modifier
            .graphicsLayer { translationY = translation }
            .pointerInput(row, tall) {
                if (!row.editable || row.cancelled) return@pointerInput
                var resize = false
                detectDragGesturesAfterLongPress(
                    onDragStart = { resize = tall && it.y >= size.height - 15.dp.toPx() },
                    onDragCancel = { translation = 0f },
                    onDragEnd = {
                        val delta = (translation * 4 / HOUR.toPx()).roundToInt() * 900L
                        translation = 0f
                        if (delta != 0L && (!resize || row.end + delta > row.start)) {
                            model.reschedule(row, if (resize) row.start else row.start + delta, row.end + delta)
                        }
                    },
                ) { change, amount -> change.consume(); translation += amount.y }
            }
            .clip(RoundedCornerShape(4.dp))
            .background(fill)
            .alpha(if (row.response == "DECLINED" || row.cancelled) 0.55f else 1f)
            .clickable { model.select(row.key) }
            .semantics(mergeDescendants = true) { contentDescription = "$title, $time" }
            .padding(horizontal = 8.dp, vertical = if (tall) 6.dp else 2.dp),
    ) {
        Text(
            title,
            style = MaterialTheme.typography.labelLarge,
            color = ink,
            textDecoration = if (row.cancelled) TextDecoration.LineThrough else null,
            maxLines = if (tall) 2 else 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (tall) Text(time, style = MaterialTheme.typography.bodySmall, color = ink, maxLines = 1)
        if (tall && row.editable && !row.cancelled) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                Box(Modifier.size(20.dp, 3.dp).background(ink.copy(alpha = 0.6f), CircleShape))
            }
        }
    }
}

/**
 * Where a timed event sits in the day: minutes from midnight and long, and its column among the
 * events it overlaps.
 */
private class TimelineBlock(val row: EventRow, val top: Float, val minutes: Float) {
    var column = 0
    var columns = 1

    companion object {
        /**
         * Overlapping events share the width: each takes the first column free at its start, and
         * every event of a group of overlapping ones gets the group's number of columns.
         */
        fun layout(rows: List<EventRow>, axis: DayAxis): List<TimelineBlock> {
            val blocks = mutableListOf<TimelineBlock>()
            val group = mutableListOf<TimelineBlock>()
            val columnEnds = mutableListOf<Float>()
            var groupEnd = -1f
            fun close() {
                for (block in group) block.columns = columnEnds.size
                group.clear()
                columnEnds.clear()
            }
            for (row in rows.sortedBy { it.start }) {
                val top = axis.hourOf(maxOf(row.start, axis.start)) * 60
                val bottom = maxOf(top + 15, axis.hourOf(minOf(row.end, axis.end)) * 60)
                if (top >= groupEnd) close()
                val block = TimelineBlock(row, top, bottom - top)
                val free = columnEnds.indexOfFirst { it <= top }
                if (free >= 0) {
                    block.column = free
                    columnEnds[free] = bottom
                } else {
                    block.column = columnEnds.size
                    columnEnds.add(bottom)
                }
                groupEnd = maxOf(groupEnd, bottom)
                group.add(block)
                blocks.add(block)
            }
            close()
            return blocks
        }
    }
}

@Composable
private fun timelineTitle(row: EventRow): String =
    if (row.response == "NEEDS-ACTION") stringResource(R.string.joined_pair, stringResource(R.string.invitation), row.title) else row.title

@Composable
internal fun PlanningGrid(model: AppModel, texts: Texts, count: Int) {
    val dates = if (count == 7) Days.week(model.day, model.prefs.weekStart) else List(count) { model.day.plusDays(it.toLong()) }
    val density = LocalDensity.current
    val scroll = rememberScrollState()
    val horizontal = rememberScrollState()
    val labels = List(24) { texts.format.clock(model.day.atTime(it, 0)) }
    val gutter = widestText(labels, MaterialTheme.typography.labelSmall) + 24.dp
    val fixed = Modifier.width(gutter)
        .offset { IntOffset(horizontal.value, 0) }.zIndex(1f)
        .background(MaterialTheme.colorScheme.surface)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = maxOf(98.dp, (maxWidth - gutter) / count)
        LaunchedEffect(model.day, count) {
            scroll.scrollTo(with(density) { (HOUR * 7).roundToPx() })
            horizontal.scrollTo(with(density) { (width * maxOf(0, dates.indexOf(model.day) - 1)).roundToPx() })
        }
        Column(Modifier.horizontalScroll(horizontal).fillMaxHeight()) {
            Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
                Box(fixed.fillMaxHeight())
                for (day in dates) {
                    Column(Modifier.width(width), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(texts.format.pattern("EEEd", day), Modifier.clickable { model.go(day) }.padding(vertical = 6.dp),
                            color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                        for (row in model.rows(day).filter { it.allDay }) {
                            Text(timelineTitle(row), Modifier.clickable { model.select(row.key) }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            Row(Modifier.verticalScroll(scroll).padding(top = 8.dp)) {
                Box(fixed.height(HOUR * 24)) {
                    for (h in labels.indices) HourRow(labels[h], h, gutter)
                }
                for (day in dates) DayColumn(model, texts, day, width)
            }
        }
    }
}

@Composable
private fun DayColumn(model: AppModel, texts: Texts, day: LocalDate, width: Dp) {
    val axis = remember(day, Days.zone) { DayAxis(day, Days.zone, wallClock = true) }
    val blocks = TimelineBlock.layout(model.rows(day).filter { !it.allDay }, axis)
    Box(Modifier.width(width).height(HOUR * axis.lengthHours)) {
        Box(Modifier.fillMaxSize().pointerInput(axis) {
            detectTapGestures { model.create(axis.quarter(it.y / HOUR.toPx())) }
        }) {
            for (h in 0 until axis.slots) HorizontalDivider(Modifier.offset(y = HOUR * h))
        }
        for (block in blocks) {
            val column = width / block.columns
            BlockView(model, block.row, block.minutes >= 60f, texts,
                Modifier.offset(x = column * block.column, y = HOUR * (block.top / 60f))
                    .size(maxOf(1.dp, column - 2.dp), maxOf(22.dp, HOUR * (block.minutes / 60f) - 2.dp)),
            )
        }
    }
}
