import Foundation

/// A shared 24-hour ruler across columns. A spring gap has no instants. In autumn each
/// pass through the repeated hour takes half of its usual height, in chronological order.
struct DayAxis {
    let start: Date
    let end: Date
    private let transition: Double
    private let change: Double

    init(_ date: Date, calendar: Calendar = .current) {
        let start = calendar.startOfDay(for: date)
        self.start = start
        end = calendar.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86400)
        change = 1440 - end.timeIntervalSince(start) / 60
        if change != 0, let instant = calendar.timeZone.nextDaylightSavingTimeTransition(after: start), instant < end {
            transition = instant.timeIntervalSince(start) / 60
        } else {
            transition = 0
        }
    }

    var gap: Range<Double>? {
        change > 0 ? transition..<(transition + change) : nil
    }

    func position(_ date: Date) -> Double {
        let elapsed = date.timeIntervalSince(start) / 60
        if change < 0, abs(elapsed - transition) < -change {
            return (elapsed + transition + change) / 2
        }
        return elapsed < transition ? elapsed : elapsed + change
    }

    func date(at minute: Double) -> Date {
        let elapsed: Double
        if change < 0, minute >= transition + change, minute < transition {
            elapsed = minute * 2 - transition - change
        } else if minute >= transition {
            elapsed = max(transition, minute - change)
        } else {
            elapsed = minute
        }
        return start.addingTimeInterval(elapsed * 60)
    }

    func snapped(_ minute: Double, ending: Bool = false) -> Date {
        let limit = ending ? 1440.0 : 1425.0
        let tick = min(limit, max(0, (minute / 15).rounded() * 15))
        return date(at: tick)
    }

    static func shifted(_ date: Date, days: Int, minutes: Int) -> Date {
        let target = Days.add(days, to: date)
        guard minutes != 0 else { return target }
        let axis = DayAxis(target)
        return axis.date(at: axis.position(target) + Double(minutes))
    }
}
