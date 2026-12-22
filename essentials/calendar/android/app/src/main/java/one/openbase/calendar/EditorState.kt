package one.openbase.calendar

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.util.UUID
import uniffi.calendar_engine.CalendarView
import uniffi.calendar_engine.EventDraft
import uniffi.calendar_engine.EventView
import uniffi.calendar_engine.Frequency
import uniffi.calendar_engine.GuestDraft
import uniffi.calendar_engine.PrefsView
import uniffi.calendar_engine.RepeatView
import uniffi.calendar_engine.Scope

/**
 * What the editor holds while the person changes an event. Guests, repetition, reminders, video
 * and free/busy go to the engine only when the person changed them, so the event keeps what it
 * had. As the iPhone app's editor.
 */
class EditorState private constructor(
    val mode: Mode,
    val key: String?,
    workspace: String,
    calendar: String,
    start: LocalDateTime,
    end: LocalDateTime,
    /** The event repeats: a change asks which occurrences it is for. */
    val recurring: Boolean,
    /** The event had guests: it stays in its calendar. */
    val hadGuests: Boolean,
    private val defaults: Defaults,
    private val original: Original,
    private val startOffset: ZoneOffset? = null,
    private val endOffset: ZoneOffset? = null,
) {
    enum class Mode {
        NEW,
        EDIT,
        /** A copy of another event, saved as a new one. */
        DUPLICATE,
        /** An invitation: the person sets only their own reminders. */
        REMINDERS,
    }

    private data class Original(
        val guests: List<GuestDraft> = emptyList(),
        val rrule: String? = null,
        val reminders: List<Int> = emptyList(),
        val video: Boolean = false,
        val transparent: Boolean = false,
        val zone: ZoneId = Days.zone,
    )

    private data class Defaults(val duration: Int = 60, val reminder: Int? = 10, val video: Boolean = true)

    var workspace by mutableStateOf(workspace)
    var calendar by mutableStateOf(calendar)
    var title by mutableStateOf("")
    var location by mutableStateOf("")
    var notes by mutableStateOf("")
    var start by mutableStateOf(start)
    var end by mutableStateOf(end)
    var guests by mutableStateOf(listOf<GuestDraft>())
    var reminders by mutableStateOf(listOf<Int>())
    var video by mutableStateOf(false)
    var transparent by mutableStateOf(false)
    private var allDayValue by mutableStateOf(false)
    private var ruleValue by mutableStateOf<RepeatRule?>(null)
    private var repeatTouched = false
    private var saveAttempt: Pair<EventDraft, String>? = null

    var allDay: Boolean
        get() = allDayValue
        set(value) {
            if (value == allDayValue) return
            allDayValue = value
            allDayChanged()
        }

    var rule: RepeatRule?
        get() = ruleValue
        set(value) {
            ruleValue = value
            repeatTouched = true
        }

    val isNew: Boolean get() = key == null

    val valid: Boolean get() = if (allDay) !end.toLocalDate().isBefore(start.toLocalDate()) else endInstant().isAfter(startInstant())

    /** The repetition changed: a change of only one occurrence then goes to all of them. */
    val repeatChanged: Boolean get() = if (isNew) rule != null else repeatTouched && rule?.rrule != original.rrule

    /** Moves the start and the end with it, so the event keeps its length. */
    fun moveStart(to: LocalDateTime) {
        end = end.plus(java.time.Duration.between(start, to))
        start = to
    }

    /** Adds a guest; a new event's first guest brings the video meeting the person wants then. */
    fun add(guest: GuestDraft) {
        if (guests.any { it.address == guest.address }) return
        if (guests.isEmpty() && isNew && defaults.video) video = true
        guests = guests + guest
    }

    fun invite(guest: GuestDraft, calendars: List<CalendarView>): Int? {
        val address = guest.address.trim().lowercase()
        if (!ADDRESS.matches(address)) return R.string.invalid_guest_address
        val current = calendars.firstOrNull { it.workspace == workspace && it.id == calendar }
        if (current?.canSend != true) {
            val sending = calendars.firstOrNull { it.workspace == workspace && it.canSend }
                ?: return R.string.choose_invitation_calendar
            calendar = sending.id
        }
        add(GuestDraft(address, guest.name, guest.optional))
        return null
    }

    fun toggleOptional(address: String) {
        guests = guests.map { if (it.address == address) it.copy(optional = !it.optional) else it }
    }

    fun removeGuest(address: String) {
        guests = guests.filter { it.address != address }
    }

    private data class Timing(val start: LocalDateTime, val end: LocalDateTime, val reminders: List<Int>, val transparent: Boolean)
    private var otherTiming: Timing? = null

    private fun allDayChanged() {
        val prior = otherTiming
        otherTiming = Timing(start, end, reminders, transparent)
        if (prior != null) {
            val days = start.toLocalDate().toEpochDay() - prior.start.toLocalDate().toEpochDay()
            start = prior.start.plusDays(days)
            end = prior.end.plusDays(days)
            reminders = prior.reminders
            transparent = prior.transparent
        } else if (allDay) {
            start = start.toLocalDate().atStartOfDay()
            end = maxOf(start, end.minusSeconds(1).toLocalDate().atStartOfDay())
            reminders = if (defaults.reminder == null) emptyList() else listOf(1440)
            if (isNew) transparent = true
        } else {
            start = start.toLocalDate().atTime(9, 0)
            end = start.plusMinutes(defaults.duration.toLong())
            reminders = listOfNotNull(defaults.reminder)
            if (isNew) transparent = false
        }
    }

    var zone by mutableStateOf(Days.zone)
        private set

    fun changeZone(next: ZoneId) {
        val from = startInstant()
        val to = endInstant()
        zone = next
        start = LocalDateTime.ofInstant(from, zone)
        end = LocalDateTime.ofInstant(to, zone)
    }

    fun startInstant(): Instant = ZonedDateTime.ofLocal(start, zone, startOffset).toInstant()

    fun endInstant(): Instant = ZonedDateTime.ofLocal(end, zone, endOffset).toInstant()

    fun saveRequest(draft: EventDraft): String {
        saveAttempt?.let { (previous, request) -> if (draft == previous) return request }
        return UUID.randomUUID().toString().also { saveAttempt = draft to it }
    }

    fun draft(scope: Scope): EventDraft {
        val fresh = isNew
        return EventDraft(
            workspace = workspace,
            calendar = calendar,
            key = key,
            title = title.trim(),
            start = if (allDay) start.toLocalDate().toString() else startInstant().toString(),
            end = if (allDay) end.toLocalDate().plusDays(1).toString() else endInstant().toString(),
            allDay = allDay,
            location = location.trim(),
            description = notes,
            guests = if (fresh || guests != original.guests) guests else null,
            repeatChanged = repeatChanged,
            rrule = rule?.rrule,
            reminders = if (fresh || reminders != original.reminders) reminders.map { it.toUInt() } else null,
            video = if (fresh || video != original.video) video else null,
            transparent = if (fresh || transparent != original.transparent) transparent else null,
            scope = if (repeatChanged && scope == Scope.ONE) Scope.ALL else scope,
            timeZone = zone.id,
            zoneChanged = !fresh && !allDay && zone != original.zone,
        )
    }

    companion object {
        const val MAX_REMINDERS = 5
        private val ADDRESS = Regex("""[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+""")

        fun new(calendar: CalendarView, start: ZonedDateTime, prefs: PrefsView): EditorState {
            val duration = prefs.duration.toInt()
            val end = start.plusMinutes(duration.toLong())
            return EditorState(
                Mode.NEW, null, calendar.workspace, calendar.id, start.toLocalDateTime(), end.toLocalDateTime(),
                recurring = false, hadGuests = false,
                defaults = Defaults(duration, prefs.reminder?.toInt(), prefs.video),
                original = Original(),
                startOffset = start.offset,
                endOffset = end.offset,
            ).apply { reminders = listOfNotNull(prefs.reminder?.toInt()) }
        }

        fun of(event: EventView): EditorState = copying(event, if (event.row.editable) Mode.EDIT else Mode.REMINDERS)

        fun duplicate(event: EventView, into: CalendarView): EditorState =
            copying(event, Mode.DUPLICATE).apply {
                workspace = into.workspace
                calendar = into.id
            }

        private fun copying(event: EventView, mode: Mode): EditorState {
            val row = event.row
            val savedZone = event.timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() }
            val first = Days.date(row.startDay)
            val after = Days.date(row.endDay)
            val (start, end) = if (row.allDay && first != null && after != null) {
                first.atStartOfDay() to maxOf(first, after.minusDays(1)).atStartOfDay()
            } else {
                Days.time(row.start) to Days.time(row.end)
            }
            val guests = event.guests.filter { !it.room }.map { GuestDraft(it.address, it.name, it.optional) }
            val reminders = event.reminders.map { it.toInt() }
            return EditorState(
                mode, if (mode == Mode.DUPLICATE) null else row.key, row.workspace, row.calendar, start, end,
                recurring = mode != Mode.DUPLICATE && row.recurring,
                hadGuests = mode != Mode.DUPLICATE && guests.isNotEmpty(),
                defaults = Defaults(),
                original = Original(guests, event.rrule, reminders, event.ownVideo, row.transparent, savedZone ?: Days.zone),
                startOffset = if (row.allDay) null else Instant.ofEpochSecond(row.start).atZone(Days.zone).offset,
                endOffset = if (row.allDay) null else Instant.ofEpochSecond(row.end).atZone(Days.zone).offset,
            ).apply {
                title = row.title
                location = row.location
                notes = event.description
                allDayValue = row.allDay
                if (!row.allDay && savedZone != null) changeZone(savedZone)
                this.guests = guests
                ruleValue = event.repeat?.let { RepeatRule.of(it) }
                this.reminders = reminders
                video = event.ownVideo
                transparent = row.transparent
            }
        }
    }
}

/** A repetition as the editor builds it, written as the browser writes it. */
data class RepeatRule(
    val frequency: Frequency,
    val interval: Int = 1,
    /** Weekdays as iCalendar codes; monthly with `setpos` the one weekday. */
    val byDay: List<String> = emptyList(),
    /** Monthly on the n-th weekday (-1: the last); none: on the day of the month. */
    val setpos: Int? = null,
    val until: LocalDate? = null,
    val count: Int? = null,
) {
    val rrule: String
        get() {
            val parts = mutableListOf("FREQ=${frequency.name}")
            if (interval > 1) parts.add("INTERVAL=$interval")
            when (frequency) {
                Frequency.WEEKLY, Frequency.DAILY -> if (byDay.isNotEmpty()) parts.add("BYDAY=${byDay.joinToString(",")}")
                Frequency.MONTHLY -> if (setpos != null && byDay.isNotEmpty()) parts.add("BYDAY=$setpos${byDay.first()}")
                Frequency.YEARLY -> Unit
            }
            if (count != null) {
                parts.add("COUNT=$count")
            } else if (until != null) {
                parts.add("UNTIL=${until.toString().replace("-", "")}T235959Z")
            }
            return parts.joinToString(";")
        }

    companion object {
        /** The weekdays as iCalendar codes, Sunday first. */
        val CODES = listOf("SU", "MO", "TU", "WE", "TH", "FR", "SA")

        /** Monday first, as the weekday toggles of the browser. */
        val WEEKDAY_ORDER = listOf(1, 2, 3, 4, 5, 6, 0)

        fun of(view: RepeatView) = RepeatRule(
            frequency = view.frequency,
            interval = maxOf(1, view.interval.toInt()),
            byDay = view.byDay,
            setpos = view.setpos,
            until = view.until?.let { Days.date(it) },
            count = view.count?.toInt(),
        )

        /** The weekday code of a day. */
        fun code(of: LocalDate): String = CODES[of.dayOfWeek.value % 7]

        fun index(of: DayOfWeek): Int = of.value % 7

        /** Which weekday of its month a day is (1 to 5), and whether it is the last. */
        fun place(of: LocalDate): Pair<Int, Boolean> = ((of.dayOfMonth - 1) / 7 + 1) to (of.dayOfMonth + 7 > of.lengthOfMonth())

        /** The choices offered for an event starting on a day, as the browser offers them. */
        fun presets(day: LocalDate): List<RepeatRule> {
            val code = code(day)
            val (n, last) = place(day)
            return buildList {
                add(RepeatRule(Frequency.DAILY))
                add(RepeatRule(Frequency.WEEKLY, byDay = listOf(code)))
                if (n <= 4) add(RepeatRule(Frequency.MONTHLY, byDay = listOf(code), setpos = n))
                if (last) add(RepeatRule(Frequency.MONTHLY, byDay = listOf(code), setpos = -1))
                add(RepeatRule(Frequency.YEARLY))
                add(RepeatRule(Frequency.WEEKLY, byDay = listOf("MO", "TU", "WE", "TH", "FR")))
            }
        }
    }
}
