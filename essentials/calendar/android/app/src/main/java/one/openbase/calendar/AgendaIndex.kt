package one.openbase.calendar

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import uniffi.calendar_engine.EventRow
import uniffi.calendar_engine.EventsView

/** Sort once, then put each event in the visible local dates it overlaps. */
internal fun indexAgenda(events: EventsView, zone: ZoneId): Map<LocalDate, List<EventRow>> {
    if (events.to <= events.from) return emptyMap()
    fun date(seconds: Long) = Instant.ofEpochSecond(seconds).atZone(zone).toLocalDate()
    val first = date(events.from)
    val until = date(events.to - 1).plusDays(1)
    val byDay = mutableMapOf<LocalDate, MutableList<EventRow>>()
    for (row in events.items.sortedWith(compareBy<EventRow> { !it.allDay }.thenBy { it.start })) {
        val start = if (row.allDay) Days.date(row.startDay) ?: continue else date(row.start)
        val end = if (row.allDay) {
            Days.date(row.endDay) ?: continue
        } else {
            if (row.end < row.start) continue
            date(maxOf(row.start, row.end - 1)).plusDays(1)
        }
        var day = maxOf(first, start)
        val stop = minOf(until, end)
        while (day < stop) {
            byDay.getOrPut(day) { mutableListOf() }.add(row)
            day = day.plusDays(1)
        }
    }
    return byDay
}
