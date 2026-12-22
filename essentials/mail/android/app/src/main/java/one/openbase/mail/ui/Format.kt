package one.openbase.mail.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.platform.LocalConfiguration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Dates as the person's language writes them; the app's language is the one its words are in. */
class Dates(val locale: Locale) {
    private val zone: ZoneId get() = ZoneId.systemDefault()

    private fun at(seconds: Long): ZonedDateTime = Instant.ofEpochSecond(seconds).atZone(zone)

    private fun skeleton(pattern: String): DateTimeFormatter = DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, pattern), locale)

    fun time(seconds: Long): String = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(at(seconds))

    /** Today the time, yesterday the word, this week the weekday, otherwise the date, as Mail shows it. */
    fun short(seconds: Long, yesterday: String): String {
        val date = at(seconds)
        val today = LocalDate.now(zone)
        val day = date.toLocalDate()
        return when {
            day == today -> time(seconds)
            day == today.minusDays(1) -> yesterday
            ChronoUnit.DAYS.between(day, today) in 0..6 -> skeleton("EEEE").format(date)
            else -> DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(locale).format(date)
        }
    }

    fun dateTime(seconds: Long): String = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale).format(at(seconds))

    fun dateTimeSeconds(seconds: Long): String = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.MEDIUM).withLocale(locale).format(at(seconds))

    /** An invitation's time: the day alone for a whole day, else the day with the time it runs. */
    fun event(start: Long, end: Long?, allDay: Boolean): String {
        val from = at(start)
        val full = DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL).withLocale(locale)
        if (allDay) return full.format(from)
        if (end == null) return "${full.format(from)}, ${time(start)}"
        val to = at(maxOf(start, end))
        if (to.toLocalDate() == from.toLocalDate()) return "${full.format(from)}, ${time(start)} – ${time(to.toEpochSecond())}"
        return "${dateTime(start)} – ${dateTime(to.toEpochSecond())}"
    }

    // Bookings: a wall-clock time as written for the place (`YYYY-MM-DDTHH:mm`), shown as
    // written; without it, the instant in the reader's zone.

    private fun wall(local: String?, instant: Long): ZonedDateTime {
        val parts = local?.split('-', 'T', ':')?.mapNotNull { it.toIntOrNull() }.orEmpty()
        if (parts.size >= 3) {
            return runCatching {
                LocalDateTime.of(parts[0], parts[1], parts[2], parts.getOrElse(3) { 12 }, parts.getOrElse(4) { 0 }).atZone(ZoneOffset.UTC)
            }.getOrNull() ?: at(instant)
        }
        return at(instant)
    }

    fun clock(local: String?, instant: Long): String = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(wall(local, instant))

    fun day(local: String?, instant: Long): String {
        val day = wall(local, instant)
        return skeleton(if (day.year == LocalDate.now(zone).year) "EEEdMMM" else "EEEdMMMy").format(day)
    }

    /** Whole nights between two days, by the days written for the place. */
    fun nights(startLocal: String?, start: Long, endLocal: String?, end: Long): Long =
        ChronoUnit.DAYS.between(wall(startLocal?.take(10), start).toLocalDate(), wall(endLocal?.take(10), end).toLocalDate())

    /** A length of time in hours and minutes, the short way the language writes it. */
    fun length(seconds: Long): String {
        val format = MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.NARROW)
        val hours = seconds / 3600
        val minutes = seconds % 3600 / 60
        return if (hours == 0L) format.format(Measure(minutes, MeasureUnit.MINUTE))
        else format.formatMeasures(Measure(hours, MeasureUnit.HOUR), Measure(minutes, MeasureUnit.MINUTE))
    }
}

val dates: Dates
    @Composable @ReadOnlyComposable get() = Dates(LocalConfiguration.current.locales[0])
