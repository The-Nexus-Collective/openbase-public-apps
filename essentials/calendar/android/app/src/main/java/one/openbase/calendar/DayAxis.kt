package one.openbase.calendar

import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

/** Elapsed time since this day's local midnight, including skipped and repeated clock hours. */
internal class DayAxis(private val day: LocalDate, private val zone: ZoneId, private val wallClock: Boolean = false) {
    private val midnight = day.atStartOfDay(zone)
    val start = midnight.toEpochSecond()
    val end = day.plusDays(1).atStartOfDay(zone).toEpochSecond()
    val lengthHours = if (wallClock) 24f else (end - start) / 3600f
    val slots = kotlin.math.ceil(lengthHours).toInt()

    // Neighbouring days share a clock in the planning grid. Day view keeps
    // both elapsed hours when the clocks move back.
    fun hourOf(epoch: Long): Float = when {
        !wallClock -> (epoch - start) / 3600f
        epoch >= end -> 24f
        else -> java.time.Instant.ofEpochSecond(epoch).atZone(zone).toLocalTime().toSecondOfDay() / 3600f
    }

    fun quarter(hours: Float): ZonedDateTime {
        val minutes = (hours * 4).toLong().coerceIn(0, (lengthHours * 4).toLong() - 1) * 15
        return if (wallClock) day.atStartOfDay().plusMinutes(minutes).atZone(zone) else midnight.plusMinutes(minutes)
    }

    fun atHour(hour: Int): ZonedDateTime = midnight.plusHours(hour.coerceIn(0, (slots - 1).coerceAtLeast(0)).toLong())
}
