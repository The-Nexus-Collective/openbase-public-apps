package one.openbase.calendar

import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

/** Elapsed time since this day's local midnight, including skipped and repeated clock hours. */
internal class DayAxis(day: LocalDate, zone: ZoneId) {
    private val midnight = day.atStartOfDay(zone)
    val start = midnight.toEpochSecond()
    val end = day.plusDays(1).atStartOfDay(zone).toEpochSecond()
    val lengthHours = (end - start) / 3600f
    val slots = ((end - start + 3599) / 3600).toInt()

    fun hourOf(epoch: Long): Float = (epoch - start) / 3600f

    fun atHour(hour: Int): ZonedDateTime = midnight.plusHours(hour.coerceIn(0, (slots - 1).coerceAtLeast(0)).toLong())
}
