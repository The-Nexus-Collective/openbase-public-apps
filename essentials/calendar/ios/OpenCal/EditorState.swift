import Foundation

/// What the editor holds while the person changes an event. Guests, repetition, reminder and
/// video go to the engine only when the person changed them, so what the app cannot show (a
/// custom repetition, several reminders) stays as it is.
struct EditorState: Identifiable {
    let id = UUID()
    let key: String?
    var workspace: String
    var calendar: String
    var title = ""
    var location = ""
    var notes = ""
    var allDay = false
    var start: Date
    var end: Date
    var guests: [String] = []
    var repeats: Frequency?
    var reminder: UInt32?
    var video = false
    /// The event repeats: a change asks which occurrences it is for.
    let recurring: Bool
    /// The repetition is one the app cannot show as a single frequency.
    let customRepeat: Bool
    private let original: Original

    private struct Original {
        var guests: [String] = []
        var repeats: Frequency?
        var reminder: UInt32?
        var video = false
    }

    init(new calendar: CalendarView, start: Date) {
        key = nil
        workspace = calendar.workspace
        self.calendar = calendar.id
        self.start = start
        end = start.addingTimeInterval(3600)
        reminder = 10
        recurring = false
        customRepeat = false
        original = Original(reminder: nil)
    }

    init(event: EventView) {
        let row = event.row
        key = row.key
        workspace = row.workspace
        calendar = row.calendar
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
        guests = event.guests.map(\.address)
        repeats = event.repeat?.frequency
        reminder = event.reminders.first
        video = row.meeting != nil
        recurring = row.recurring
        customRepeat = event.repeat.map { !$0.simple } ?? false
        original = Original(guests: guests, repeats: repeats, reminder: reminder, video: video)
    }

    var isNew: Bool { key == nil }

    var valid: Bool { allDay ? Days.key(end) >= Days.key(start) : end > start }

    func draft(scope: Scope) -> EventDraft {
        let iso = ISO8601DateFormatter()
        let repeatChanged = repeats != original.repeats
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
            guests: isNew || guests != original.guests ? guests : nil,
            repeatChanged: isNew ? repeats != nil : repeatChanged,
            repeat: repeats,
            reminders: isNew || reminder != original.reminder ? reminder.map { [$0] } ?? [] : nil,
            video: isNew || video != original.video ? video : nil,
            scope: scope,
            timeZone: TimeZone.current.identifier
        )
    }
}
