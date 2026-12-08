package one.openbase.calendar

import android.content.Context
import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import uniffi.calendar_engine.WeekStart

/**
 * Days in the person's time zone. The engine names all-day events by their dates in the
 * Gregorian calendar (`yyyy-mm-dd`), which is how `LocalDate` writes itself.
 */
object Days {
    val zone: ZoneId get() = ZoneId.systemDefault()

    fun today(): LocalDate = LocalDate.now(zone)

    fun of(seconds: Long): LocalDate = Instant.ofEpochSecond(seconds).atZone(zone).toLocalDate()

    fun time(seconds: Long): LocalDateTime = LocalDateTime.ofInstant(Instant.ofEpochSecond(seconds), zone)

    /** The start of the day, seconds since 1970. */
    fun seconds(day: LocalDate): Long = day.atStartOfDay(zone).toEpochSecond()

    fun seconds(time: LocalDateTime): Long = time.atZone(zone).toEpochSecond()

    fun key(day: LocalDate): String = day.toString()

    fun date(key: String): LocalDate? = runCatching { LocalDate.parse(key) }.getOrNull()

    /** The seven days of the week the day is in, from the day the person's weeks start on. */
    fun week(of: LocalDate, from: WeekStart): List<LocalDate> {
        val first = when (from) {
            WeekStart.MONDAY -> DayOfWeek.MONDAY
            WeekStart.SUNDAY -> DayOfWeek.SUNDAY
            WeekStart.SATURDAY -> DayOfWeek.SATURDAY
        }
        val back = (of.dayOfWeek.value - first.value + 7) % 7
        val start = of.minusDays(back.toLong())
        return (0L until 7L).map { start.plusDays(it) }
    }
}

/** Dates, times and spans as the person's language writes them. */
class Format(private val context: Context) {
    val locale: Locale get() = context.resources.configuration.locales[0]

    /** Hours and minutes, in 24 hours when the phone is set to them. */
    fun clock(time: LocalDateTime): String =
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm"), locale).format(time)

    fun clock(seconds: Long): String = clock(Days.time(seconds))

    fun pattern(skeleton: String, day: LocalDate): String =
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(day)

    fun medium(day: LocalDate): String = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).format(day)

    fun mediumWithTime(time: LocalDateTime): String = medium(time.toLocalDate()) + " " + clock(time)

    /** Monday 7 December 2026. */
    fun full(day: LocalDate): String = pattern("EEEEdMMMMy", day)

    /** Monday 7 December. */
    fun weekdayDayMonth(day: LocalDate): String = pattern("EEEEdMMMM", day)

    fun monthYear(day: LocalDate): String = pattern("MMMMy", day)

    fun dayMonth(day: LocalDate): String = pattern("dMMMM", day)

    /** The weekday by its index as iCalendar counts them here (Sunday 0). */
    fun weekday(index: Int, style: TextStyle = TextStyle.FULL_STANDALONE): String =
        DayOfWeek.of(if (index == 0) 7 else index).getDisplayName(style, locale)

    /** A span in hours and minutes. */
    fun span(minutes: Long, width: MeasureFormat.FormatWidth): String {
        val parts = buildList {
            if (minutes / 60 > 0) add(Measure(minutes / 60, MeasureUnit.HOUR))
            if (minutes % 60 > 0 || minutes == 0L) add(Measure(minutes % 60, MeasureUnit.MINUTE))
        }
        return MeasureFormat.getInstance(locale, width).formatMeasures(*parts.toTypedArray())
    }

    /** At most two of days, hours and minutes. */
    fun reminder(minutes: Long): String {
        val parts = listOf(minutes / 1440 to MeasureUnit.DAY, minutes % 1440 / 60 to MeasureUnit.HOUR, minutes % 60 to MeasureUnit.MINUTE)
            .filter { it.first > 0 }
            .take(2)
            .map { Measure(it.first, it.second) }
        return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.WIDE).formatMeasures(*parts.toTypedArray())
    }

    fun daysBetween(from: LocalDate, to: LocalDate): Long = ChronoUnit.DAYS.between(from, to)
}
