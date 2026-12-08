package one.openbase.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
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
import androidx.compose.ui.unit.dp
import java.time.Instant
import kotlin.math.abs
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
 * all-day events above, and a line at the time it is now. Tapping a free hour starts an event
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
                        Text(row.title, style = MaterialTheme.typography.labelLarge, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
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
                        val hour = (tap.y / HOUR.toPx()).toInt()
                        model.create(axis.atHour(hour))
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
    Column(
        modifier
            .clip(RoundedCornerShape(4.dp))
            .background(fill)
            .alpha(if (row.response == "DECLINED" || row.cancelled) 0.55f else 1f)
            .clickable { model.select(row.key) }
            .semantics(mergeDescendants = true) { contentDescription = "${row.title}, $time" }
            .padding(horizontal = 8.dp, vertical = if (tall) 6.dp else 2.dp),
    ) {
        Text(
            row.title,
            style = MaterialTheme.typography.labelLarge,
            color = ink,
            textDecoration = if (row.cancelled) TextDecoration.LineThrough else null,
            maxLines = if (tall) 2 else 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (tall) Text(time, style = MaterialTheme.typography.bodySmall, color = ink, maxLines = 1)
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
