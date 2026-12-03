import SwiftUI

/// The day picked as hours: each event as tall as it is long, side by side where they overlap,
/// all-day events above, and a line at the time it is now. Tapping a free hour starts an event
/// there; swiping sideways goes a day on.
struct DayTimeline: View {
    @Environment(AppModel.self) private var model
    @ScaledMetric(relativeTo: .caption) private var hour: CGFloat = 56
    @ScaledMetric(relativeTo: .caption) private var gutter: CGFloat = 56

    var body: some View {
        let day = model.day
        let rows = model.rows(on: day)
        let wholeDay = rows.filter { spansDay($0, day) }
        let blocks = TimelineBlock.layout(rows.filter { !spansDay($0, day) }, on: day)
        VStack(spacing: 0) {
            if !wholeDay.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(wholeDay, id: \.key) { row in
                        Button {
                            model.selected = row.key
                        } label: {
                            HStack(spacing: 8) {
                                RoundedRectangle(cornerRadius: 2).fill(Color(hex: row.color)).frame(width: 4)
                                Text(row.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Spacer(minLength: 0)
                                Text(L("All day")).font(.caption).foregroundStyle(.secondary)
                            }
                            .padding(.vertical, 6)
                            .padding(.trailing, 10)
                            .background(Color(hex: row.color).opacity(0.14), in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
            TimelineView(.everyMinute) { context in
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(0..<24, id: \.self) { h in
                                HourRow(label: Calendar.current.date(byAdding: .hour, value: h, to: day) ?? day, height: hour, gutter: gutter)
                                    .id(h)
                            }
                        }
                        .contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { tap in
                            let h = max(0, min(23, Int(tap.location.y / hour)))
                            model.create(at: Calendar.current.date(byAdding: .hour, value: h, to: day))
                        })
                        .overlay(alignment: .topLeading) {
                            GeometryReader { geo in
                                let width = geo.size.width - gutter - 12
                                ForEach(blocks, id: \.row.key) { block in
                                    let column = width / CGFloat(block.columns)
                                    BlockView(row: block.row, tall: block.minutes * hour / 60 >= 40)
                                        .frame(width: max(0, column - 2), height: max(22, block.minutes * hour / 60 - 2))
                                        .offset(x: gutter + CGFloat(block.column) * column, y: block.top * hour / 60 + 1)
                                }
                                if Days.key(day) == Days.key(context.date) {
                                    let y = context.date.timeIntervalSince(day) / 3600 * hour
                                    HStack(spacing: 0) {
                                        Circle().fill(.red).frame(width: 9, height: 9)
                                        Rectangle().fill(.red).frame(height: 1.5)
                                    }
                                    .frame(width: geo.size.width - gutter - 7.5)
                                    .offset(x: gutter - 4.5, y: y - 4.5)
                                    .accessibilityElement()
                                    .accessibilityLabel(L("Now"))
                                    .allowsHitTesting(false)
                                }
                            }
                        }
                        .padding(.top, 8)
                        .padding(.bottom, 16)
                    }
                    // After a yield: scrolled in the first layout pass, the grid lands hours off.
                    .task(id: day) {
                        await Task.yield()
                        proxy.scrollTo(firstHour(on: day), anchor: .top)
                    }
                    .onChange(of: model.scrolls) { _, _ in proxy.scrollTo(firstHour(on: model.day), anchor: .top) }
                }
            }
        }
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { drag in
            guard abs(drag.translation.width) > abs(drag.translation.height) * 2 else { return }
            model.go(to: Days.add(drag.translation.width < 0 ? 1 : -1, to: model.day))
        })
    }

    /// An all-day event, or a timed one that covers the whole day.
    private func spansDay(_ row: EventRow, _ day: Date) -> Bool {
        row.allDay || (Date(seconds: row.start) <= day && Date(seconds: row.end) >= Days.add(1, to: day))
    }

    /// The hour to open on: an hour before now today, else an hour before the first event, else 8.
    private func firstHour(on day: Date) -> Int {
        if Days.key(day) == Days.key(.now) {
            return max(0, Calendar.current.component(.hour, from: .now) - 1)
        }
        let starts = model.rows(on: day).filter { !spansDay($0, day) }.map { max(Date(seconds: $0.start), day) }
        if let first = starts.min() { return max(0, Calendar.current.component(.hour, from: first) - 1) }
        return 8
    }
}

/// One hour of the grid: its time, then a line across.
private struct HourRow: View {
    let label: Date
    let height: CGFloat
    let gutter: CGFloat

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Text(label.formatted(date: .omitted, time: .shortened))
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .frame(width: gutter - 12, alignment: .trailing)
                .offset(y: -7)
            Rectangle().fill(.quaternary).frame(height: 1)
        }
        .padding(.trailing, 12)
        .frame(height: height, alignment: .top)
        .accessibilityHidden(true)
    }
}

/// An event in the grid.
private struct BlockView: View {
    @Environment(AppModel.self) private var model
    let row: EventRow
    let tall: Bool

    var body: some View {
        Button {
            model.selected = row.key
        } label: {
            VStack(alignment: .leading, spacing: 1) {
                Text(row.title)
                    .font(.caption.weight(.semibold))
                    .strikethrough(row.cancelled)
                    .lineLimit(tall ? 2 : 1)
                if tall {
                    Text(timeText(row)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .padding(.leading, 8)
            .padding(.trailing, 4)
            .padding(.vertical, tall ? 4 : 2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color(hex: row.color).opacity(row.transparent ? 0.08 : 0.18))
            .overlay(alignment: .leading) {
                Rectangle().fill(Color(hex: row.color)).frame(width: 3)
            }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .opacity(row.response == "DECLINED" || row.cancelled ? 0.55 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(row.title)
        .accessibilityValue(timeText(row))
    }
}

/// Where a timed event sits in the day: minutes from midnight and long, and its column among
/// the events it overlaps.
struct TimelineBlock {
    let row: EventRow
    let top: CGFloat
    let minutes: CGFloat
    var column = 0
    var columns = 1

    /// Overlapping events share the width: each takes the first column free at its start, and
    /// every event of a group of overlapping ones gets the group's number of columns.
    static func layout(_ rows: [EventRow], on day: Date) -> [TimelineBlock] {
        let dayEnd = Days.add(1, to: day)
        let sorted = rows.sorted { $0.start < $1.start }
        var blocks: [TimelineBlock] = []
        var group: [Int] = []
        var columnEnds: [CGFloat] = []
        var groupEnd: CGFloat = -1

        func close() {
            for i in group { blocks[i].columns = columnEnds.count }
            group = []
            columnEnds = []
        }

        for row in sorted {
            let start = max(Date(seconds: row.start), day)
            let end = min(Date(seconds: row.end), dayEnd)
            let top = CGFloat(start.timeIntervalSince(day) / 60)
            let bottom = max(top + 15, CGFloat(end.timeIntervalSince(day) / 60))
            if top >= groupEnd { close() }
            var block = TimelineBlock(row: row, top: top, minutes: bottom - top)
            if let free = columnEnds.firstIndex(where: { $0 <= top }) {
                block.column = free
                columnEnds[free] = bottom
            } else {
                block.column = columnEnds.count
                columnEnds.append(bottom)
            }
            groupEnd = max(groupEnd, bottom)
            group.append(blocks.count)
            blocks.append(block)
        }
        close()
        return blocks
    }
}
