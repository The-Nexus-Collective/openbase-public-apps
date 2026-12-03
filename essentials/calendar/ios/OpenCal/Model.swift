import AuthenticationServices
import Observation
import SwiftUI
import UIKit

/// The engine's views on the main thread. The engine tells which views changed; only those are
/// read again, and only what differs is assigned, so SwiftUI redraws no more than changed.
@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let demo: Bool
    @ObservationIgnored private let bridge = Bridge()
    @ObservationIgnored private var signInSession: ASWebAuthenticationSession?
    @ObservationIgnored private let anchor = Anchor()

    var account: AccountView
    var calendars: CalendarsView
    var events: EventsView
    var event: EventView?
    var suggestions: [SuggestionView] = []
    var availability: [AvailabilityView] = []
    var prefs: PrefsView
    var notice: NoticeView?
    @ObservationIgnored private var noticeSerial = 0

    /// The day the agenda shows first.
    var day: Date = Days.start(of: .now)
    /// Counts up each time the agenda should scroll to `day`.
    var scrolls = 0
    /// The event open in the detail.
    var selected: String?
    var editing: EditorState?
    var showsCalendars = false
    var showsDatePicker = false

    init() {
        demo = Host.demo
        engine = Host.engine(demo: demo)
        account = engine.account()
        calendars = engine.calendars()
        events = engine.events()
        event = engine.event()
        prefs = engine.prefs()
        bridge.model = self
        engine.listen(listener: bridge)
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                let wasReady = account.phase == .ready
                assign(\.account, engine.account())
                if account.phase == .ready && !wasReady && !demo {
                    Host.relaxKeychain()
                    Push.shared.start(self)
                }
            case .calendars:
                assign(\.calendars, engine.calendars())
            case .events:
                assign(\.events, engine.events())
            case .event:
                let now = engine.event()
                assign(\.event, now)
                if selected != now?.row.key { selected = now?.row.key }
            case .notice:
                if let notice = engine.takeNotice() { show(notice) }
            case .suggestions:
                assign(\.suggestions, engine.suggestions())
            case .jump:
                if let seconds = engine.takeJump() { go(to: Date(seconds: seconds)) }
            case .availability:
                assign(\.availability, engine.availability())
            case .meeting:
                if let meeting = engine.takeMeeting() { open(meeting) }
            case .prefs:
                assign(\.prefs, engine.prefs())
            }
        }
    }

    private func assign<T: Equatable>(_ key: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
        if self[keyPath: key] != value { self[keyPath: key] = value }
    }

    func say(_ text: String) {
        show(NoticeView(text: text, undo: false))
    }

    /// A notice that offers to undo stays longer, so the person can reach the button.
    private func show(_ value: NoticeView) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = value }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(value.undo ? 8 : 4))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    func undo() {
        engine.undo()
        withAnimation(.snappy) { notice = nil }
    }

    // MARK: Days

    /// Shows the day, loading the weeks around it when they are not loaded yet.
    func go(to date: Date) {
        let target = Days.start(of: date)
        day = target
        scrolls += 1
        let from = Date(seconds: events.from)
        let to = Date(seconds: events.to)
        if target < Days.add(3, to: from) || Days.add(10, to: target) > to {
            engine.setRange(from: Days.add(-14, to: target).seconds, to: Days.add(42, to: target).seconds)
        }
    }

    /// The days of the loaded range that have events, the day shown first and today.
    var agenda: [(day: Date, rows: [EventRow])] {
        var days: [Date] = []
        // The engine's first range starts at midnight UTC, not at the person's midnight.
        var current = Days.start(of: Date(seconds: events.from))
        let end = Date(seconds: events.to)
        while current < end {
            days.append(current)
            current = Days.add(1, to: current)
        }
        let today = Days.key(.now)
        return days.compactMap { day in
            let rows = self.rows(on: day)
            let kept = Days.key(day) == Days.key(self.day) || Days.key(day) == today
            return rows.isEmpty && !kept ? nil : (day, rows)
        }
    }

    func rows(on day: Date) -> [EventRow] {
        let key = Days.key(day)
        let start = day.seconds
        let end = Days.add(1, to: day).seconds
        return events.items.filter { row in
            row.allDay ? row.startDay <= key && key < row.endDay : row.start < end && row.end > start
        }
        .sorted { a, b in a.allDay != b.allDay ? a.allDay : a.start < b.start }
    }

    func holiday(on day: Date) -> String? {
        let key = Days.key(day)
        return events.holidays.first { $0.day == key }?.name
    }

    // MARK: Events

    func open(_ key: String?) {
        if let key {
            if key != event?.row.key { engine.open(key: key) }
        } else if event != nil {
            engine.close()
        }
    }

    func workspaceName(_ id: String) -> String {
        account.workspaces.first { $0.id == id }?.name ?? id
    }

    var multipleWorkspaces: Bool { account.workspaces.filter { $0.state != .unavailable }.count > 1 }

    /// A new event at the time given, or else in the next hour of today or at 9 on another day.
    func create(at time: Date? = nil) {
        guard let calendar = engine.writable().first else {
            say(L("There is no calendar to add the event to."))
            return
        }
        let hour = Calendar.current.component(.hour, from: .now)
        let start = time ?? Calendar.current.date(byAdding: .hour, value: Days.key(day) == Days.key(.now) ? hour + 1 : 9, to: day) ?? day
        editing = EditorState(new: calendar, start: start, prefs: prefs)
    }

    func edit(_ event: EventView) {
        editing = EditorState(event: event)
    }

    /// A copy of the event as a new one: in its calendar when the person may write there.
    func duplicate(_ event: EventView) {
        let writable = engine.writable()
        let calendar = writable.first { $0.workspace == event.row.workspace && $0.id == event.row.calendar && event.row.editable }
            ?? writable.first { $0.workspace == event.row.workspace }
            ?? writable.first
        guard let calendar else {
            say(L("There is no calendar to add the event to."))
            return
        }
        editing = EditorState(duplicate: event, into: calendar)
    }

    func save(_ state: EditorState, scope: Scope) {
        engine.save(draft: state.draft(scope: scope))
        editing = nil
    }

    // MARK: Video meetings

    /// The event's own video meeting goes to OpenMeet; any other meeting link opens as it is.
    func joinMeeting(_ row: EventRow) {
        if row.ownVideo {
            engine.joinMeeting(key: row.key)
        } else if let link = row.meeting, let url = URL(string: link) {
            UIApplication.shared.open(url)
        }
    }

    /// OpenMeet joins the meeting; without OpenMeet on the phone the browser does.
    private func open(_ meeting: MeetingHandoff) {
        var link = URLComponents()
        link.scheme = "openmeet"
        link.host = "meeting"
        link.queryItems = [
            URLQueryItem(name: "workspace", value: meeting.workspace),
            URLQueryItem(name: "app", value: meeting.app),
            URLQueryItem(name: "collection", value: meeting.collection),
            URLQueryItem(name: "record", value: meeting.record),
            URLQueryItem(name: "title", value: meeting.title),
        ] + (meeting.fallback.map { [URLQueryItem(name: "link", value: $0)] } ?? [])
        let fallback = meeting.fallback.flatMap(URL.init(string:))
        guard let url = link.url else {
            if let fallback { UIApplication.shared.open(fallback) }
            return
        }
        UIApplication.shared.open(url) { opened in
            guard !opened else { return }
            if let fallback {
                UIApplication.shared.open(fallback)
            } else {
                self.say(L("Install OpenMeet to join the video meeting."))
            }
        }
    }

    // MARK: Lifecycle

    func cameToFront() {
        engine.wake()
        if !demo { Host.relaxKeychain() }
    }

    // MARK: Sign-in

    func signIn() {
        guard !demo, let address = engine.signInUrl(redirect: "openbase://opencal/signed-in"), let url = URL(string: address) else { return }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "openbase") { [weak self] callback, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.signInSession = nil
                if let callback, self.engine.finishSignIn(callback: callback.absoluteString) { return }
                self.engine.cancelSignIn()
            }
        }
        session.presentationContextProvider = anchor
        session.prefersEphemeralWebBrowserSession = false
        signInSession = session
        if !session.start() {
            signInSession = nil
            engine.cancelSignIn()
        }
    }
}

/// Hears the engine on its thread and hands over to the main thread.
final class Bridge: Listener, @unchecked Sendable {
    weak var model: AppModel?

    func changed(topics: [Topic]) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.refresh(topics) }
        }
    }
}

/// The window the sign-in sheet shows over.
final class Anchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first.map { UIWindow(windowScene: $0) } ?? UIWindow()
        }
    }
}

/// Days in the person's time zone. The engine names all-day events by their dates in the
/// Gregorian calendar (`yyyy-mm-dd`), whatever calendar the person reads.
enum Days {
    private static var gregorian: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        return calendar
    }

    static func start(of date: Date) -> Date { gregorian.startOfDay(for: date) }

    static func add(_ days: Int, to date: Date) -> Date {
        gregorian.date(byAdding: .day, value: days, to: date) ?? date.addingTimeInterval(TimeInterval(days * 86_400))
    }

    static func key(_ date: Date) -> String {
        let c = gregorian.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func date(_ key: String) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// The seven days of the week the date is in, from the day the person's weeks start on.
    static func week(of date: Date, from start: WeekStart) -> [Date] {
        let weekday = gregorian.component(.weekday, from: date)
        let back = (weekday - start.weekday + 7) % 7
        let first = add(-back, to: self.start(of: date))
        return (0..<7).map { add($0, to: first) }
    }
}

extension WeekStart {
    /// The weekday as Foundation counts them (Sunday 1).
    var weekday: Int {
        switch self {
        case .sunday: 1
        case .monday: 2
        case .saturday: 7
        }
    }
}

extension Date {
    init(seconds: Int64) { self.init(timeIntervalSince1970: TimeInterval(seconds)) }
    var seconds: Int64 { Int64(timeIntervalSince1970) }
}

extension Color {
    /// `#rrggbb` as the engine gives colors.
    init(hex: String) {
        let value = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x039BE5
        self.init(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}

/// When an event is, as the agenda and the detail show it.
func timeText(_ row: EventRow) -> String {
    if row.allDay {
        let first = Days.date(row.startDay) ?? Date(seconds: row.start)
        let last = Days.add(-1, to: Days.date(row.endDay) ?? first)
        if Days.key(first) == Days.key(last) { return L("All day") }
        return first.formatted(date: .abbreviated, time: .omitted) + " – " + last.formatted(date: .abbreviated, time: .omitted)
    }
    let start = Date(seconds: row.start)
    let end = Date(seconds: row.end)
    if Days.key(start) == Days.key(end) {
        return start.formatted(date: .omitted, time: .shortened) + " – " + end.formatted(date: .omitted, time: .shortened)
    }
    return start.formatted(date: .abbreviated, time: .shortened) + " – " + end.formatted(date: .abbreviated, time: .shortened)
}
