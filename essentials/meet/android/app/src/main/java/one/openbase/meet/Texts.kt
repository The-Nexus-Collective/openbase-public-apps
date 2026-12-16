package one.openbase.meet

import android.content.Context
import android.icu.text.ListFormatter
import android.icu.text.NumberFormat
import android.text.format.DateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import uniffi.openmeet_engine.MeetingPhase
import uniffi.openmeet_engine.MeetingView
import uniffi.openmeet_engine.Recording

/** How the screens word times, counts, lists of names and where a call stands, in the app's language. */
class Texts(private val context: Context) {
    private val locale: Locale get() = context.resources.configuration.locales[0]

    private fun s(id: Int, vararg values: Any): String = context.getString(id, *values)

    fun count(value: Int): String = NumberFormat.getInstance(locale).format(value)

    /** Names as a sentence: "Ada, Bo and Cy". */
    fun names(names: List<String>): String = ListFormatter.getInstance(locale).format(names)

    /** When a meeting is, as the lists and the detail show it: today, tomorrow or its day, and its hours. */
    fun time(start: Long, end: Long, allDay: Boolean = false): String {
        val zone = ZoneId.systemDefault()
        val from = Instant.ofEpochSecond(start).atZone(zone)
        if (allDay) return from.format(pattern("yMMMd"))
        val today = LocalDate.now(zone)
        val day = when (from.toLocalDate()) {
            today -> s(R.string.today)
            today.plusDays(1) -> s(R.string.tomorrow)
            else -> from.format(pattern("EEEMMMd"))
        }
        val clock = DateFormat.getTimeFormat(context)
        val hours = clock.format(java.util.Date(start * 1000)) + " – " + clock.format(java.util.Date(end * 1000))
        return s(R.string.day_and_time, day, hours)
    }

    private fun pattern(skeleton: String): DateTimeFormatter =
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale)

    /** Where the call stands, in a line: under the title of the call bar, in its notice and while waiting. */
    fun callState(view: MeetingView): String = when (view.phase) {
        MeetingPhase.PREJOIN -> s(R.string.ready_to_join)
        MeetingPhase.JOINING, MeetingPhase.CONNECTING -> s(R.string.connecting)
        MeetingPhase.ASKING, MeetingPhase.WAITING -> s(R.string.waiting_for_a_host)
        MeetingPhase.RECONNECTING -> s(R.string.connection_lost)
        MeetingPhase.DECLINED -> view.ended ?: s(R.string.a_host_did_not_let_you_in)
        MeetingPhase.ENDED -> view.ended ?: s(R.string.the_meeting_ended)
        MeetingPhase.LIVE -> s(R.string.in_the_call, count(view.people.size))
    }

    /** What everyone in the call is told is being kept: the video, the transcript or both; null when nothing is. */
    fun capture(view: MeetingView): String? {
        val recording = view.recording == Recording.ON
        return when {
            recording && view.transcript -> s(R.string.recording_and_transcript)
            recording -> s(R.string.recording)
            view.transcript -> s(R.string.transcript)
            else -> null
        }
    }
}
