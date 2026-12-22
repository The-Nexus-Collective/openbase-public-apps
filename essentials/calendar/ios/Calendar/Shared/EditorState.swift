import Foundation

/// What the editor holds while the person changes an event. Guests, repetition, reminders,
/// video and free/busy go to the engine only when the person changed them, so the event keeps
/// what it had.
struct EditorState: Identifiable {
    enum Mode {
        case new
        case edit
        /// A copy of another event, saved as a new one.
        case duplicate
        /// An invitation: the person sets only their own reminders.
        case reminders
    }

    static let maxReminders = 5

    let id = UUID()
    let mode: Mode
    let key: String?
    var workspace: String
    var calendar: String
    var title = ""
    var location = ""
    var notes = ""
    var allDay = false {
        didSet { if allDay != oldValue { allDayChanged() } }
    }
    var zone = TimeZone.current
    var start: Date
    var end: Date
    var pendingGuest = ""
    var guests: [GuestDraft] = []
    var rule: RepeatRule? {
        didSet { repeatTouched = true }
    }
    var reminders: [UInt32] = []
    var video = false
    var transparent = false
    /// The event repeats: a change asks which occurrences it is for.
    let recurring: Bool
    /// The event had guests: it stays in its calendar.
    let hadGuests: Bool
    /// The person's settings when the editor opened, for the defaults.
    private let defaults: Defaults
    private var repeatTouched = false
    private let original: Original

    private struct Original {
        var guests: [GuestDraft] = []
        var rrule: String?
        var reminders: [UInt32] = []
        var video = false
        var transparent = false
        var zone = TimeZone.current
    }

    private struct Defaults {
        var duration: UInt32 = 60
        var reminder: UInt32? = 10
        var video = true
    }

    init(new calendar: CalendarView, start: Date, prefs: PrefsView) {
        mode = .new
        key = nil
        workspace = calendar.workspace
        self.calendar = calendar.id
        self.start = start
        end = start.addingTimeInterval(TimeInterval(prefs.duration) * 60)
        reminders = prefs.reminder.map { [$0] } ?? []
        recurring = false
        hadGuests = false
        defaults = Defaults(duration: prefs.duration, reminder: prefs.reminder, video: prefs.video)
        original = Original()
    }

    init(event: EventView) {
        self.init(copying: event, mode: event.row.editable ? .edit : .reminders)
    }

    init(duplicate event: EventView, into calendar: CalendarView) {
        self.init(copying: event, mode: .duplicate)
        workspace = calendar.workspace
        self.calendar = calendar.id
    }

    private init(copying event: EventView, mode: Mode) {
        let row = event.row
        self.mode = mode
        key = mode == .duplicate ? nil : row.key
        workspace = row.workspace
        calendar = row.calendar
        zone = event.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        title = row.title
        location = row.location
        notes = event.description
        allDay = row.allDay
        if row.allDay, let first = Days.date(row.startDay), let after = Days.date(row.endDay) {
            start = first
            end = max(first, Days.add(-1, to: after))
        } else {
            start = Date(seconds: row.start)
            end = Date(seconds: row.end)
        }
        guests = event.guests.filter { !$0.room }.map { GuestDraft(address: $0.address, name: $0.name, optional: $0.optional) }
        rule = event.repeat.map(RepeatRule.init(view:))
        reminders = event.reminders
        video = event.ownVideo
        transparent = row.transparent
        recurring = mode != .duplicate && row.recurring
        hadGuests = mode != .duplicate && !guests.isEmpty
        defaults = Defaults()
        original = Original(guests: guests, rrule: event.rrule, reminders: reminders, video: video, transparent: transparent, zone: zone)
        repeatTouched = false
    }

    var isNew: Bool { key == nil }

    var valid: Bool { allDay ? Days.key(end) >= Days.key(start) : end > start }

    /// The repetition changed: a change of only one occurrence then goes to all of them.
    var repeatChanged: Bool { isNew ? rule != nil : repeatTouched && rule?.rrule != original.rrule }

    /// Adds a guest; a new event's first guest brings the video meeting the person wants then.
    mutating func add(_ guest: GuestDraft) {
        guard !guests.contains(where: { $0.address == guest.address }) else { return }
        if guests.isEmpty && isNew && defaults.video { video = true }
        guests.append(guest)
    }

    /// Invites a mail address; a calendar that sends no invitations gives way to one of the same
    /// workspace that does. The event never moves to another workspace by itself: the person picks
    /// that calendar. False when the address is none.
    mutating func invite(_ guest: GuestDraft, calendars: [CalendarView]) -> Bool {
        let address = guest.address.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard address.wholeMatch(of: /[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+/) != nil else { return false }
        add(GuestDraft(address: address, name: guest.name, optional: guest.optional))
        if let current = calendars.first(where: { $0.workspace == workspace && $0.id == calendar }), !current.canSend,
           let sending = calendars.first(where: { $0.canSend && $0.workspace == workspace }) {
            calendar = sending.id
        }
        return true
    }

    /// Return, Add and More options must all consume the same pending address.
    mutating func commitGuest(calendars: [CalendarView]) -> Bool {
        guard !pendingGuest.isEmpty else { return true }
        let guest = GuestDraft(address: pendingGuest, name: "", optional: false)
        guard invite(guest, calendars: calendars) else { return false }
        pendingGuest = ""
        return true
    }

    /// Only edits to the start field shift the end. Mode changes set both endpoints.
    mutating func moveStart(to date: Date) {
        if allDay {
            let days = Calendar.current.dateComponents([.day], from: start, to: end).day ?? 0
            end = Days.add(days, to: date)
        } else {
            end = date.addingTimeInterval(end.timeIntervalSince(start))
        }
        start = date
    }

    /// Date-only fields use the device calendar. Time fields display the chosen zone.
    private func localDay(_ date: Date) -> Date {
        var calendar = Calendar.current
        calendar.timeZone = zone
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        return Calendar.current.date(from: components) ?? Days.start(of: date)
    }

    var repeatDay: Date { allDay ? start : localDay(start) }

    private struct Timing {
        let start: Date
        let end: Date
        let reminders: [UInt32]
        let transparent: Bool
    }
    /// What the event had before All day was last switched, for switching back.
    private var otherTiming: Timing?

    private mutating func allDayChanged() {
        let current = Timing(start: start, end: end, reminders: reminders, transparent: transparent)
        defer { otherTiming = current }
        var zoned = Calendar.current
        zoned.timeZone = zone
        if let prior = otherTiming {
            let from = allDay ? prior.start : localDay(prior.start)
            let to = allDay ? localDay(start) : start
            let days = Calendar.current.dateComponents([.day], from: from, to: to).day ?? 0
            if allDay {
                start = Days.add(days, to: prior.start)
                end = Days.add(days, to: prior.end)
            } else {
                start = zoned.date(byAdding: .day, value: days, to: prior.start) ?? prior.start
                end = start.addingTimeInterval(prior.end.timeIntervalSince(prior.start))
            }
            reminders = prior.reminders
            transparent = prior.transparent
        } else if allDay {
            start = localDay(start)
            end = max(start, localDay(end.addingTimeInterval(-1)))
            reminders = defaults.reminder == nil ? [] : [1440]
            if isNew { transparent = true }
        } else {
            var parts = Calendar.current.dateComponents([.year, .month, .day], from: start)
            parts.hour = 9
            start = zoned.date(from: parts) ?? start
            end = start.addingTimeInterval(TimeInterval(defaults.duration) * 60)
            reminders = defaults.reminder.map { [$0] } ?? []
            if isNew { transparent = false }
        }
    }

    func draft(scope: Scope) -> EventDraft {
        let iso = ISO8601DateFormatter()
        let fresh = isNew
        return EventDraft(
            workspace: workspace,
            calendar: calendar,
            key: key,
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            start: allDay ? Days.key(start) : iso.string(from: start),
            end: allDay ? Days.key(Days.add(1, to: end)) : iso.string(from: end),
            allDay: allDay,
            location: location.trimmingCharacters(in: .whitespacesAndNewlines),
            description: notes,
            guests: fresh || guests != original.guests ? guests : nil,
            repeatChanged: repeatChanged,
            rrule: rule?.rrule,
            reminders: fresh || reminders != original.reminders ? reminders : nil,
            video: fresh || video != original.video ? video : nil,
            transparent: fresh || transparent != original.transparent ? transparent : nil,
            scope: repeatChanged && scope == .one ? .all : scope,
            timeZone: zone.identifier,
            zoneChanged: !isNew && !allDay && zone.identifier != original.zone.identifier
        )
    }
}

/// A repetition as the editor builds it, written as the browser writes it.
struct RepeatRule: Equatable, Hashable {
    var frequency: Frequency
    var interval: UInt32 = 1
    /// Weekdays as iCalendar codes; monthly with `setpos` the one weekday.
    var byDay: [String] = []
    /// Monthly on the n-th weekday (-1: the last); none: on the day of the month.
    var setpos: Int32?
    var until: Date?
    var count: UInt32?

    static let codes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

    init(frequency: Frequency, interval: UInt32 = 1, byDay: [String] = [], setpos: Int32? = nil, until: Date? = nil, count: UInt32? = nil) {
        self.frequency = frequency
        self.interval = interval
        self.byDay = byDay
        self.setpos = setpos
        self.until = until
        self.count = count
    }

    init(view: RepeatView) {
        frequency = view.frequency
        interval = max(1, view.interval)
        byDay = view.byDay
        setpos = view.setpos
        until = view.until.flatMap(Days.date)
        count = view.count
    }

    var rrule: String {
        var parts = ["FREQ=\(frequency.code)"]
        if interval > 1 { parts.append("INTERVAL=\(interval)") }
        switch frequency {
        case .weekly, .daily:
            if !byDay.isEmpty { parts.append("BYDAY=\(byDay.joined(separator: ","))") }
        case .monthly:
            if let setpos, let day = byDay.first { parts.append("BYDAY=\(setpos)\(day)") }
        case .yearly:
            break
        }
        if let count {
            parts.append("COUNT=\(count)")
        } else if let until {
            parts.append("UNTIL=\(Days.key(until).replacingOccurrences(of: "-", with: ""))T235959Z")
        }
        return parts.joined(separator: ";")
    }

    /// The weekday code of a day.
    static func code(of day: Date) -> String {
        codes[Calendar(identifier: .gregorian).component(.weekday, from: day) - 1]
    }

    /// Which weekday of its month a day is (1 to 5), and whether it is the last.
    static func place(of day: Date) -> (n: Int32, last: Bool) {
        let calendar = Calendar(identifier: .gregorian)
        let date = calendar.component(.day, from: day)
        let days = calendar.range(of: .day, in: .month, for: day)?.count ?? 31
        return (Int32((date - 1) / 7 + 1), date + 7 > days)
    }

    /// The choices offered for an event starting on a day, as the browser offers them.
    static func presets(for day: Date) -> [RepeatRule] {
        let code = code(of: day)
        let (n, last) = place(of: day)
        var list = [RepeatRule(frequency: .daily), RepeatRule(frequency: .weekly, byDay: [code])]
        if n <= 4 { list.append(RepeatRule(frequency: .monthly, byDay: [code], setpos: n)) }
        if last { list.append(RepeatRule(frequency: .monthly, byDay: [code], setpos: -1)) }
        list.append(RepeatRule(frequency: .yearly))
        list.append(RepeatRule(frequency: .weekly, byDay: ["MO", "TU", "WE", "TH", "FR"]))
        return list
    }
}

extension Frequency {
    var code: String {
        switch self {
        case .daily: "DAILY"
        case .weekly: "WEEKLY"
        case .monthly: "MONTHLY"
        case .yearly: "YEARLY"
        }
    }
}
