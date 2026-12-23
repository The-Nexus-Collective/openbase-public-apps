package one.openbase.calendar

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.lang.ref.WeakReference
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZonedDateTime
import uniffi.calendar_engine.CalendarView
import uniffi.calendar_engine.EventRow
import uniffi.calendar_engine.EventView
import uniffi.calendar_engine.Listener
import uniffi.calendar_engine.MeetingHandoff
import uniffi.calendar_engine.NoticeView
import uniffi.calendar_engine.Phase
import uniffi.calendar_engine.Scope
import uniffi.calendar_engine.SpaceState
import uniffi.calendar_engine.Topic
import uniffi.calendar_engine.WorkspaceView

/** The agenda layout remembered on this device. */
enum class AgendaLayout { LIST, DAY, THREE_DAYS, WEEK, MONTH }

/** One day of the agenda with its events. */
data class AgendaDay(val day: LocalDate, val rows: List<EventRow>)

/**
 * The engine's views on the main thread. The engine says which views changed; only those are
 * read again, and Compose redraws only what differs (the views are data classes).
 */
class AppModel(context: Context, val demo: Boolean) {
    private val app = context.applicationContext
    val context: Context get() = app
    private val main = Handler(Looper.getMainLooper())
    private val settings = app.getSharedPreferences("calendar", Context.MODE_PRIVATE)
    val engine = Host.engine(app, demo)

    var account by mutableStateOf(engine.account()); private set
    var calendars by mutableStateOf(engine.calendars()); private set
    var events by mutableStateOf(engine.events()); private set
    var event by mutableStateOf(engine.event()); private set
    var suggestions by mutableStateOf(engine.guestSuggestions()); private set
    var availability by mutableStateOf(engine.guestAvailability()); private set
    var prefs by mutableStateOf(engine.prefs()); private set
    var notice by mutableStateOf<NoticeView?>(null); private set
    private var noticeSerial = 0

    /** The day the agenda shows first. */
    var day by mutableStateOf(Days.today()); private set
    /** Counts up each time the agenda should scroll to `day`. */
    var scrolls by mutableIntStateOf(0); private set
    /** The event open in the detail. */
    var selected by mutableStateOf<String?>(null); private set
    var editing by mutableStateOf<EditorState?>(null)
    private data class Move(val key: String, val start: Long, val end: Long)
    private var pendingMove: Move? = null
    private var pendingSave by mutableStateOf<String?>(null)
    val saving: Boolean get() = pendingSave != null
    var saveError by mutableStateOf<String?>(null); private set
    private var agendaZone by mutableStateOf(Days.zone)
    val rowsByDay by derivedStateOf { indexAgenda(events, agendaZone) }
    val holidaysByDay by derivedStateOf { events.holidays.associate { it.day to it.name } }
    var showsCalendars by mutableStateOf(false)
    var layout by mutableStateOf(
        runCatching {
            val previous = app.getSharedPreferences("opencal", Context.MODE_PRIVATE)
            val chosen = settings.getString("agendaLayout", null) ?: previous.getString("agendaLayout", null)
            chosen?.let(AgendaLayout::valueOf) ?: AgendaLayout.LIST
        }.getOrDefault(AgendaLayout.LIST),
    )
        private set

    /** The activity in front, for what opens over it (the sign-in tab, a link). */
    var host: WeakReference<Activity>? = null
    /** The sign-in tab is open and has not come back yet. */
    private var signingIn = false
    private var signingOut = false

    init {
        engine.listen(object : Listener {
            override fun changed(topics: List<Topic>) {
                main.post { refresh(topics) }
            }
        })
    }

    private fun refresh(topics: List<Topic>) {
        for (topic in topics) {
            when (topic) {
                Topic.ACCOUNT -> {
                    val wasReady = account.phase == Phase.READY
                    account = engine.account()
                    if (account.phase == Phase.READY && !wasReady && !demo) Push.start(this)
                    if (account.phase == Phase.SIGNED_OUT && wasReady) {
                        if (!demo) Push.stop(app)
                        editing = null
                        pendingSave = null
                        saveError = null
                        notice = null
                        showsCalendars = false
                        signingOut = false
                    }
                }
                Topic.CALENDARS -> calendars = engine.calendars()
                Topic.EVENTS -> events = engine.events()
                Topic.EVENT -> {
                    val now = engine.event()
                    event = now
                    if (selected != now?.row?.key) selected = now?.row?.key
                    presentMoveIfReady()
                }
                Topic.NOTICE -> {
                    val message = engine.takeNotice()
                    val result = engine.takeSaveResult()
                    signingOut = false
                    if (result != null && result.request == pendingSave) {
                        pendingSave = null
                        if (result.saved) {
                            editing = null
                            message?.let { show(it) }
                        } else {
                            saveError = message?.text ?: app.getString(R.string.event_save_failed)
                        }
                    } else {
                        message?.let { show(it) }
                    }
                }
                Topic.SUGGESTIONS -> suggestions = engine.guestSuggestions()
                Topic.JUMP -> engine.takeJump()?.let { go(Days.of(it)) }
                Topic.AVAILABILITY -> availability = engine.guestAvailability()
                Topic.MEETING -> engine.takeMeeting()?.let { open(it) }
                Topic.PREFS -> prefs = engine.prefs()
            }
        }
    }

    fun say(text: String) = show(NoticeView(text, false))

    /** A notice that offers to undo stays longer, so the person can reach the button. */
    private fun show(value: NoticeView) {
        val serial = ++noticeSerial
        notice = value
        main.postDelayed({ if (noticeSerial == serial) notice = null }, if (value.undo) 8_000 else 4_000)
    }

    fun undo() {
        engine.undo()
        notice = null
    }

    fun choose(next: AgendaLayout) {
        layout = next
        settings.edit().putString("agendaLayout", next.name).apply()
    }

    // Days

    /** Shows the day, loading the weeks around it when they are not loaded yet. */
    fun go(to: LocalDate) {
        day = to
        scrolls++
        val from = Days.of(events.from)
        val until = Days.of(events.to)
        if (layout == AgendaLayout.MONTH) {
            loadMonth(to)
        } else if (to < from.plusDays(3) || to.plusDays(10) > until) {
            engine.setRange(Days.seconds(to.minusDays(14)), Days.seconds(to.plusDays(42)))
        }
    }

    fun loadMonth(date: LocalDate) {
        val first = date.withDayOfMonth(1).minusDays(7)
        val after = first.plusDays(49)
        if (Days.seconds(first) < events.from || Days.seconds(after) > events.to) {
            engine.setRange(Days.seconds(first), Days.seconds(after))
        }
    }

    fun earlier() = engine.setRange(Days.seconds(Days.of(events.from).minusDays(28)), events.to)

    fun later() = engine.setRange(events.from, Days.seconds(Days.of(events.to).plusDays(28)))

    /** The days with events plus the selected day and today, in the loaded range. */
    fun agenda(today: LocalDate): List<AgendaDay> {
        if (events.to <= events.from) return emptyList()
        val from = Days.of(events.from)
        val until = Days.of(events.to - 1).plusDays(1)
        return (rowsByDay.keys + listOf(day, today).filter { it >= from && it < until })
            .sorted().map { AgendaDay(it, rows(it)) }
    }

    fun rows(on: LocalDate): List<EventRow> = rowsByDay[on].orEmpty()

    fun holiday(on: LocalDate): String? = holidaysByDay[Days.key(on)]

    // Events

    fun reschedule(row: EventRow, start: Long, end: Long) {
        pendingMove = Move(row.key, start, end)
        select(row.key)
        presentMoveIfReady()
    }

    private fun presentMoveIfReady() {
        val move = pendingMove ?: return
        val current = event?.takeIf { it.row.key == move.key && !it.loading } ?: return
        pendingMove = null
        if (!current.row.editable || current.error != null) return
        edit(current)
        editing?.apply {
            start = LocalDateTime.ofInstant(Instant.ofEpochSecond(move.start), zone)
            end = LocalDateTime.ofInstant(Instant.ofEpochSecond(move.end), zone)
        }
    }

    fun select(key: String?) {
        if (key != pendingMove?.key) pendingMove = null
        selected = key
        if (key != null) {
            if (key != event?.row?.key) engine.open(key)
        } else if (event != null) {
            engine.closeEvent()
        }
    }

    fun workspaceName(id: String): String = account.workspaces.firstOrNull { it.id == id }?.name ?: id

    /** The workspaces Calendar can show. */
    val workspaces: List<WorkspaceView> get() = account.workspaces.filter { it.state != SpaceState.UNAVAILABLE }

    val multipleWorkspaces: Boolean get() = workspaces.size > 1

    /** A new event at the time given, or else in the next hour of today or at 9 on another day. */
    fun create(at: ZonedDateTime? = null, before: LocalDateTime? = null) {
        val writable = engine.writable()
        val calendar = writable.firstOrNull() ?: return say(app.getString(R.string.there_is_no_calendar_to_add_the_event_to))
        val start = at ?: (if (day == Days.today()) day.atTime(LocalTime.now().hour, 0).plusHours(1) else day.atTime(9, 0)).atZone(Days.zone)
        saveError = null
        editing = EditorState.new(calendar, start, prefs).apply {
            if (before != null && end > before) end = before
        }
    }

    fun edit(event: EventView) {
        saveError = null
        editing = EditorState.of(event)
    }

    /** A copy of the event as a new one: in its calendar when the person may write there. */
    fun duplicate(event: EventView) {
        val writable = engine.writable()
        val row = event.row
        val calendar = writable.firstOrNull { it.workspace == row.workspace && it.id == row.calendar && row.editable }
            ?: writable.firstOrNull { it.workspace == row.workspace }
            ?: writable.firstOrNull()
            ?: return say(app.getString(R.string.there_is_no_calendar_to_add_the_event_to))
        saveError = null
        editing = EditorState.duplicate(event, calendar)
    }

    fun save(state: EditorState, scope: Scope) {
        if (editing !== state || saving) return
        val draft = state.draft(scope)
        val request = state.saveRequest(draft)
        saveError = null
        pendingSave = request
        engine.saveWithResult(request, draft)
    }

    /** Shows the one calendar and hides every other, of every workspace; none shows them all. */
    fun showOnly(kept: CalendarView?) {
        for (calendar in calendars.sections.flatMap { it.calendars }) {
            val hidden = kept?.let { !(it.workspace == calendar.workspace && it.id == calendar.id) } ?: false
            if (calendar.hidden != hidden) engine.setHidden(calendar.workspace, calendar.id, hidden)
        }
    }

    // Video meetings

    var preferBrowser by mutableStateOf(settings.getBoolean("preferBrowser", false))
        private set

    fun chooseBrowser(value: Boolean) {
        preferBrowser = value
        settings.edit().putBoolean("preferBrowser", value).apply()
    }

    /** The event's own video meeting and any meeting of Meet go to Meet; any other meeting link opens as it is. */
    fun joinMeeting(row: EventRow) {
        if (row.ownVideo) engine.joinMeeting(row.key) else row.meeting?.let { browse(it) }
    }

    /** Meet joins the meeting; without Meet on the phone the browser does. */
    private fun open(meeting: MeetingHandoff) {
        if (preferBrowser) meeting.fallback?.let { return browse(it) }
        val code = meeting.code
        val link = (if (code != null) {
            Uri.Builder().scheme("openmeet").authority("join")
                .appendQueryParameter("workspace", meeting.workspace)
                .appendQueryParameter("code", code)
        } else {
            Uri.Builder().scheme("openmeet").authority("meeting")
                .appendQueryParameter("workspace", meeting.workspace)
                .appendQueryParameter("app", meeting.app)
                .appendQueryParameter("collection", meeting.collection)
                .appendQueryParameter("record", meeting.record)
                .appendQueryParameter("title", meeting.title)
        }).apply { meeting.fallback?.let { appendQueryParameter("link", it) } }.build()
        try {
            (host?.get() ?: app).startActivity(Intent(Intent.ACTION_VIEW, link).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            val fallback = meeting.fallback
            if (fallback != null) browse(fallback) else say(app.getString(R.string.install_meet_to_join_the_video_meeting))
        }
    }

    // Outside the app

    /** A web page in a tab over the app; any other address in the app that handles it. */
    fun browse(url: String) {
        val uri = Uri.parse(url)
        val activity = host?.get()
        try {
            if (activity != null && (uri.scheme == "https" || uri.scheme == "http")) {
                CustomTabsIntent.Builder().build().launchUrl(activity, uri)
            } else {
                (activity ?: app).startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_link))
        }
    }

    // Lifecycle

    fun cameToFront() {
        agendaZone = Days.zone
        engine.wake()
    }

    // Sign-in

    fun signIn() {
        val address = if (demo) null else engine.signInUrl(REDIRECT)
        val activity = host?.get()
        if (address == null || activity == null) return
        signingIn = openSignInTab(activity, address)
        if (!signingIn) engine.cancelSignIn()
    }

    /**
     * Signs in to one more workspace, as anyone; its calendars join the ones there are. A tab
     * closed without signing in changes nothing, so it needs no cancelling.
     */
    fun addWorkspace() {
        val address = if (demo) null else engine.addWorkspaceUrl(REDIRECT)
        val activity = host?.get()
        if (address != null && activity != null) openSignInTab(activity, address)
    }

    private fun openSignInTab(activity: Activity, address: String): Boolean =
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, Uri.parse(address))
            true
        } catch (_: ActivityNotFoundException) {
            say(app.getString(R.string.no_app_for_link))
            false
        }

    /** The sign-in tab came back to the app's address. */
    fun signedIn(callback: Uri) {
        if (callback.scheme != "openbase" || callback.host != "calendar") return
        signingIn = false
        if (!engine.finishSignIn(callback.toString())) engine.cancelSignIn()
    }

    /** The app came back while the sign-in tab was open: the person closed it. */
    fun resumed() {
        if (!demo && account.phase == Phase.READY && !signingOut) Push.start(this)
        if (signingIn && account.phase == Phase.SIGNING_IN) {
            signingIn = false
            engine.cancelSignIn()
        }
    }

    fun signOut() {
        if (signingOut) return
        signingOut = true
        if (demo) engine.signOut() else engine.signOutAndroid(Push.stop(app))
    }

    companion object {
        const val REDIRECT = "openbase://calendar/signed-in"
    }
}
