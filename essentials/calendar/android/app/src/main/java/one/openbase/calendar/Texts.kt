package one.openbase.calendar

import android.content.Context
import android.icu.text.MeasureFormat
import java.time.LocalDate
import java.time.format.TextStyle
import uniffi.calendar_engine.EventRow
import uniffi.calendar_engine.Frequency
import uniffi.calendar_engine.GuestView

/** How the screens word an event, its repetition, its reminders and its guests' answers. */
class Texts(private val context: Context) {
    val format = Format(context)

    private fun s(id: Int, vararg values: Any): String = context.getString(id, *values)

    /** The day an event begins on. */
    fun firstDay(row: EventRow): LocalDate = if (row.allDay) Days.date(row.startDay) ?: Days.of(row.start) else Days.of(row.start)

    fun date(row: EventRow): String = format.full(firstDay(row))

    /** When an event is, as the agenda and the detail show it. */
    fun time(row: EventRow): String {
        if (row.allDay) {
            val first = Days.date(row.startDay) ?: Days.of(row.start)
            val last = (Days.date(row.endDay) ?: first.plusDays(1)).minusDays(1)
            if (!last.isAfter(first)) return s(R.string.all_day)
            return format.medium(first) + " – " + format.medium(last)
        }
        val start = Days.time(row.start)
        val end = Days.time(row.end)
        if (start.toLocalDate() == end.toLocalDate()) return format.clock(start) + " – " + format.clock(end)
        return format.mediumWithTime(start) + " – " + format.mediumWithTime(end)
    }

    /** How long a timed event is. */
    fun length(row: EventRow): String = format.span(maxOf(0, row.end - row.start) / 60, MeasureFormat.FormatWidth.WIDE)

    /** A span of at least a minute, short. */
    fun minutes(seconds: Long): String = format.span(maxOf(1, seconds / 60), MeasureFormat.FormatWidth.SHORT)

    /** How a repetition reads: the browser's words for its choices, otherwise its parts. */
    fun repeat(rule: RepeatRule, start: LocalDate): String {
        if (rule in RepeatRule.presets(start)) {
            val day = format.weekday(RepeatRule.index(start.dayOfWeek))
            return when (rule.frequency) {
                Frequency.DAILY -> s(R.string.daily)
                Frequency.WEEKLY -> if (rule.byDay.size > 1) s(R.string.every_weekday_monday_to_friday) else s(R.string.weekly_on, day)
                Frequency.YEARLY -> s(R.string.annually_on, format.dayMonth(start))
                Frequency.MONTHLY -> when (rule.setpos) {
                    1 -> s(R.string.monthly_on_the_first, day)
                    2 -> s(R.string.monthly_on_the_second, day)
                    3 -> s(R.string.monthly_on_the_third, day)
                    4 -> s(R.string.monthly_on_the_fourth, day)
                    else -> s(R.string.monthly_on_the_last, day)
                }
            }
        }
        val parts = mutableListOf(frequency(rule.frequency, rule.interval))
        if (rule.frequency == Frequency.MONTHLY && rule.setpos == null) parts.add(s(R.string.on_day, start.dayOfMonth.toString()))
        val days = rule.byDay.mapNotNull { code -> RepeatRule.CODES.indexOf(code).takeIf { it >= 0 } }.map { format.weekday(it, TextStyle.SHORT) }
        if (days.isNotEmpty() && (rule.frequency == Frequency.WEEKLY || rule.frequency == Frequency.MONTHLY)) parts.add(days.joinToString(", "))
        val count = rule.count
        val until = rule.until
        if (count != null) parts.add(s(R.string.number_of_times, count.toString())) else if (until != null) parts.add(s(R.string.until_date, format.medium(until)))
        return parts.joinToString(" · ")
    }

    fun frequency(frequency: Frequency, every: Int = 1): String {
        val n = every.toString()
        return when (frequency) {
            Frequency.DAILY -> if (every > 1) s(R.string.every_days, n) else s(R.string.every_day)
            Frequency.WEEKLY -> if (every > 1) s(R.string.every_weeks, n) else s(R.string.every_week)
            Frequency.MONTHLY -> if (every > 1) s(R.string.every_months, n) else s(R.string.every_month)
            Frequency.YEARLY -> if (every > 1) s(R.string.every_years, n) else s(R.string.every_year)
        }
    }

    fun reminder(minutes: Int): String = if (minutes == 0) s(R.string.at_the_start) else s(R.string.before, format.reminder(minutes.toLong()))

    fun answer(response: String, optional: Boolean): String {
        val answer = when (response) {
            "ACCEPTED" -> s(R.string.going)
            "DECLINED" -> s(R.string.not_going)
            "TENTATIVE" -> s(R.string.maybe)
            else -> s(R.string.awaiting)
        }
        return if (optional) s(R.string.optional_answer, answer) else answer
    }

    /** How many guests said yes, maybe and no, and how many have not answered. */
    fun answerSummary(guests: List<GuestView>): String {
        fun count(answer: String) = guests.count { it.response == answer }.toString()
        val awaiting = guests.count { it.response !in listOf("ACCEPTED", "TENTATIVE", "DECLINED") }.toString()
        return listOf(
            s(R.string.going_count, count("ACCEPTED")),
            s(R.string.maybe_count, count("TENTATIVE")),
            s(R.string.not_going_count, count("DECLINED")),
            s(R.string.awaiting_count, awaiting),
        ).joinToString(" · ")
    }
}
