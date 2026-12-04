import SwiftUI

/// An all-day event across the days of one row, in the lane it keeps on all of them.
struct Stretch {
    let row: EventRow
    let first: Int
    let last: Int
    let lane: Int
    /// It began before the first day of the row.
    let before: Bool
    /// It goes on after the last day of the row.
    let after: Bool

    var length: Int { last - first + 1 }
    func covers(_ index: Int) -> Bool { first <= index && index <= last }
}

extension AppModel {
    /// The all-day events of the days, each once, in the lowest lane free on all of its days.
    func stretches(over days: [Date]) -> [Stretch] {
        guard let start = days.first, let end = days.last else { return [] }
        let keys = days.map(Days.key)
        let firstKey = Days.key(start)
        let lastKey = Days.key(end)
        let nextKey = Days.key(Days.add(1, to: end))
        let rows = events.items
            .filter { $0.allDay && shows($0) && $0.startDay <= lastKey && $0.endDay > firstKey }
            .sorted { a, b in
                if a.startDay != b.startDay { return a.startDay < b.startDay }
                if a.endDay != b.endDay { return a.endDay > b.endDay }
                return a.key < b.key
            }
        var ends: [Int] = []
        return rows.map { row in
            let first = keys.firstIndex { $0 >= row.startDay } ?? 0
            let last = keys.lastIndex { $0 < row.endDay } ?? keys.count - 1
            let lane = ends.firstIndex { $0 < first } ?? ends.count
            if lane == ends.count { ends.append(last) } else { ends[lane] = last }
            return Stretch(row: row, first: first, last: last, lane: lane, before: row.startDay < firstKey, after: row.endDay > nextKey)
        }
    }
}

/// The all-day events of a row of days as bars in lanes, each across the days it covers.
/// Bars that go on past the row run to its edge with square ends.
struct StretchBars: View {
    let stretches: [Stretch]
    let columns: Int
    let lanes: Int
    let pitch: CGFloat
    let height: CGFloat
    let inset: CGFloat

    var body: some View {
        GeometryReader { geo in
            let column = geo.size.width / CGFloat(columns)
            ZStack(alignment: .topLeading) {
                ForEach(stretches.filter { $0.lane < lanes }, id: \.row.key) { stretch in
                    let leading = stretch.before ? 0 : inset
                    let trailing = stretch.after ? 0 : inset
                    AllDayChip(row: stretch.row, before: stretch.before, after: stretch.after)
                        .frame(width: max(column * CGFloat(stretch.length) - leading - trailing, 8), height: height)
                        .offset(x: column * CGFloat(stretch.first) + leading, y: CGFloat(stretch.lane) * pitch)
                }
            }
        }
        .frame(height: lanes > 0 ? CGFloat(lanes - 1) * pitch + height : 0)
    }
}
