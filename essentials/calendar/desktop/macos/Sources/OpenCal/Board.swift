import Foundation
import Observation

/// How much of the calendar the window shows around the day the model keeps.
enum Span: String, CaseIterable {
    case day
    case week
    case month
}

/// Where the new-event popover points: the day, and in the day or week the times first picked.
struct QuickAnchor: Equatable {
    let day: String
    var top: CGFloat = 0
    var height: CGFloat = 0
}

/// Times being picked by dragging down a free column, as heights in it.
struct Sketch: Equatable {
    let day: String
    let from: CGFloat
    let to: CGFloat
}

/// An event being dragged: moved by days and minutes, or with only its end pulled.
struct Drag: Equatable {
    let key: String
    let day: String
    var minutes = 0
    var days = 0
    var resize = false
}

/// What the Mac window shows: the span, the days that follow from it and the model's day, the
/// account, the search, and what the person is doing with the mouse and the keys right now.
@Observable
@MainActor
final class Board {
    var span: Span = Span(rawValue: UserDefaults.standard.string(forKey: "span") ?? "") ?? .week {
        didSet { UserDefaults.standard.set(span.rawValue, forKey: "span") }
    }
    var accountShown = false
    var query = ""
    var searching = false
    /// The new event in the popover.
    var quick: EditorState?
    var anchor: QuickAnchor?
    var sketch: Sketch?
    var drag: Drag?
    /// A dropped event that waits for its details to be loaded before it is saved.
    private var move: Drag?
    /// A moved repeating event that waits for the person to say which occurrences.
    var pending: EditorState?
    var asksDelete = false

    /// The days of the day or week view.
    func days(_ model: AppModel) -> [Date] {
        span == .day ? [model.day] : Days.week(of: model.day, from: model.prefs.weekStart)
    }

    /// The weeks that touch the month of the day.
    func weeks(_ model: AppModel) -> [[Date]] {
        Self.weeks(of: model.day, from: model.prefs.weekStart)
    }

    static func weeks(of day: Date, from weekStart: WeekStart) -> [[Date]] {
        let first = Calendar.current.dateInterval(of: .month, for: day)?.start ?? day
        let next = Calendar.current.date(byAdding: .month, value: 1, to: first) ?? first
        var start = Days.week(of: first, from: weekStart)[0]
        var weeks: [[Date]] = []
        while start < next {
            let begin = start
            weeks.append((0..<7).map { Days.add($0, to: begin) })
            start = Days.add(7, to: start)
        }
        return weeks
    }

    /// The first day shown and the day after the last, for the events to load.
    func range(_ model: AppModel) -> (from: Date, to: Date) {
        switch span {
        case .day, .week:
            let days = days(model)
            return (days[0], Days.add(1, to: days[days.count - 1]))
        case .month:
            let weeks = weeks(model)
            return (weeks[0][0], Days.add(7 * weeks.count, to: weeks[0][0]))
        }
    }

    /// One day, week or month on or back.
    func step(_ by: Int, _ model: AppModel) {
        switch span {
        case .day: model.go(to: Days.add(by, to: model.day))
        case .week: model.go(to: Days.add(7 * by, to: model.day))
        case .month: model.go(to: Calendar.current.date(byAdding: .month, value: by, to: model.day) ?? model.day)
        }
    }

    func title(_ model: AppModel) -> String {
        switch span {
        case .day:
            return model.day.formatted(.dateTime.weekday(.wide).day().month(.wide).year())
        case .week:
            let days = days(model)
            let first = days[0]
            let last = days[days.count - 1]
            let calendar = Calendar.current
            if calendar.isDate(first, equalTo: last, toGranularity: .month) {
                return first.formatted(.dateTime.month(.wide).year())
            }
            if calendar.isDate(first, equalTo: last, toGranularity: .year) {
                return first.formatted(.dateTime.month(.abbreviated)) + " – " + last.formatted(.dateTime.month(.abbreviated).year())
            }
            return first.formatted(.dateTime.month(.abbreviated).year()) + " – " + last.formatted(.dateTime.month(.abbreviated).year())
        case .month:
            return model.day.formatted(.dateTime.month(.wide).year())
        }
    }

    /// The number of the week shown, counted from the day the person's weeks start on.
    func subtitle(_ model: AppModel) -> String {
        guard span != .month else { return "" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.firstWeekday = model.prefs.weekStart.weekday
        calendar.minimumDaysInFirstWeek = model.prefs.weekStart == .monday ? 4 : 1
        return L("Week %@", String(calendar.component(.weekOfYear, from: days(model)[0])))
    }

    /// The shown events in the order the arrow keys go through them.
    func visibleRows(_ model: AppModel) -> [EventRow] {
        let range = range(model)
        let from = range.from.seconds
        let to = range.to.seconds
        return model.events.items
            .filter { model.shows($0) && $0.start < to && $0.end > from }
            .sorted { $0.start != $1.start ? $0.start < $1.start : $0.key < $1.key }
    }

    /// The loaded events whose title or place has the words searched for.
    func results(_ model: AppModel) -> [EventRow] {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return [] }
        return Array(model.events.items
            .filter { model.shows($0) && ($0.title.localizedStandardContains(words) || $0.location.localizedStandardContains(words)) }
            .sorted { $0.start < $1.start }
            .prefix(12))
    }

    func reveal(_ row: EventRow, _ model: AppModel) {
        query = ""
        searching = false
        model.go(to: firstDay(row))
        model.selected = row.key
    }

    // MARK: New events

    /// Opens the popover for a new event; all day, or from the start to the end given, else for
    /// the person's usual length.
    func newEvent(_ model: AppModel, start: Date, end: Date? = nil, allDay: Bool = false, anchor: QuickAnchor) {
        guard var state = model.newEvent(at: start) else { return }
        if allDay {
            state.allDay = true
        } else if let end {
            state.end = end
        }
        model.selected = nil
        quick = state
        self.anchor = anchor
    }

    func addQuick(_ model: AppModel) {
        guard let state = quick else { return }
        quick = nil
        model.save(state, scope: .all)
    }

    /// The popover gives way to the full editor with what was typed.
    func moreOptions(_ model: AppModel) {
        guard let state = quick else { return }
        quick = nil
        Task { @MainActor in model.editing = state }
    }

    // MARK: Moving events

    /// The dragged event lands; it is saved once its details are there.
    func drop(_ model: AppModel) {
        guard let drag else { return }
        self.drag = nil
        guard drag.minutes != 0 || drag.days != 0 else { return }
        move = drag
        applyMove(model)
    }

    func applyMove(_ model: AppModel) {
        guard let move, let event = model.event, event.row.key == move.key, !event.loading else { return }
        self.move = nil
        var state = EditorState(event: event)
        guard state.mode == .edit else { return }
        let shift = TimeInterval(move.minutes * 60)
        if move.resize {
            state.end = state.end.addingTimeInterval(shift)
        } else {
            let length = state.end.timeIntervalSince(state.start)
            state.start = Days.add(move.days, to: state.start).addingTimeInterval(shift)
            state.end = state.start.addingTimeInterval(length)
        }
        guard state.valid else { return }
        if state.recurring {
            pending = state
        } else {
            model.save(state, scope: .all)
        }
    }
}
