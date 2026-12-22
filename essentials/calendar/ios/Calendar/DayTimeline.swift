import SwiftUI

/// The day picked as hours: each event as tall as it is long, side by side where they overlap,
/// all-day events above, and a line at the time it is now. Tapping a free quarter-hour starts an event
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
                                Text(row.timelineTitle).font(.subheadline.weight(.semibold)).lineLimit(1)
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
                            ForEach(0..<Int(ceil(Days.add(1, to: day).timeIntervalSince(day) / 3600)), id: \.self) { h in
                                HourRow(label: Calendar.current.date(byAdding: .hour, value: h, to: day) ?? day, height: hour, gutter: gutter)
                                    .id(h)
                            }
                        }
                        .contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { tap in
                            model.create(at: quarter(on: day, y: tap.location.y, hour: hour))
                        })
                        .overlay(alignment: .topLeading) {
                            GeometryReader { geo in
                                let width = geo.size.width - gutter - 12
                                ForEach(blocks, id: \.row.key) { block in
                                    let column = width / CGFloat(block.columns)
                                    BlockView(row: block.row, tall: block.minutes * hour / 60 >= 40)
                                        .frame(width: max(0, column - 2), height: max(22, block.minutes * hour / 60 - 2))
                                        .modifier(TimelineDrag(row: block.row, hour: hour))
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
                Text(row.timelineTitle)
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
        .accessibilityLabel(row.timelineTitle)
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
    static func layout(_ rows: [EventRow], on day: Date, wallClock: Bool = false) -> [TimelineBlock] {
        let dayEnd = Days.add(1, to: day)
        // The planning grid aligns local times across daylight saving changes.
        // Day view keeps both elapsed hours when the clocks move back.
        func minutes(_ date: Date) -> CGFloat {
            guard wallClock else { return date.timeIntervalSince(day) / 60 }
            if date == dayEnd { return 1440 }
            let time = Calendar.current.dateComponents([.hour, .minute], from: date)
            return CGFloat((time.hour ?? 0) * 60 + (time.minute ?? 0))
        }
        let sorted = rows.sorted { minutes(max(Date(seconds: $0.start), day)) < minutes(max(Date(seconds: $1.start), day)) }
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
            let top = minutes(start)
            let bottom = max(top + 15, minutes(end))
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

private extension EventRow {
    var timelineTitle: String {
        response == "NEEDS-ACTION" ? L("%1$@ · %2$@", L("Invitation"), title) : title
    }
}

private func quarter(on date: Date, y: CGFloat, hour: CGFloat) -> Date {
    min(Days.add(1, to: date).addingTimeInterval(-900), date.addingTimeInterval(floor(max(0, y) * 4 / hour) * 900))
}

/// Hold the body to move or the bottom edge to resize. The editor previews the
/// change and keeps the normal series scope and guest confirmation path.
private struct TimelineDrag: ViewModifier {
    @Environment(AppModel.self) private var model
    let row: EventRow
    let hour: CGFloat
    @GestureState private var offset: CGFloat = 0

    @ViewBuilder func body(content: Content) -> some View {
        if row.editable && !row.cancelled {
            let height = CGFloat(row.end - row.start) * hour / 3600
            content
                .overlay(alignment: .bottom) {
                    if height >= 40 { Capsule().fill(.secondary).frame(width: 20, height: 3).padding(.bottom, 3).allowsHitTesting(false) }
                }
                .offset(y: offset)
                .simultaneousGesture(LongPressGesture(minimumDuration: 0.4).sequenced(before: DragGesture(minimumDistance: 4))
                    .updating($offset) { value, offset, _ in
                        if case let .second(true, drag?) = value { offset = drag.translation.height }
                    }
                    .onEnded { value in
                        guard case let .second(true, drag?) = value else { return }
                        let delta = Int64((drag.translation.height * 4 / hour).rounded()) * 900
                        let resize = height >= 40 && drag.startLocation.y >= height - 15
                        guard delta != 0, !resize || row.end + delta > row.start else { return }
                        model.reschedule(row, start: resize ? row.start : row.start + delta, end: row.end + delta)
                    })
        } else { content }
    }
}

struct PlanningGrid: View {
    @Environment(AppModel.self) private var model
    let count: Int
    @ScaledMetric(relativeTo: .caption) private var hour: CGFloat = 56
    @ScaledMetric(relativeTo: .caption) private var gutter: CGFloat = 58
    @State private var left: CGFloat = 0

    var body: some View {
        let dates = count == 7 ? Days.week(of: model.day, from: model.prefs.weekStart) : (0..<count).map { Days.add($0, to: model.day) }
        GeometryReader { geo in
            let labelDay = dates.first { Days.add(1, to: $0).timeIntervalSince($0) == 86400 } ?? model.day
            let column = max(98, (geo.size.width - gutter) / CGFloat(count))
            ScrollViewReader { page in
                ScrollView(.horizontal) {
                    VStack(spacing: 0) {
                        HStack(alignment: .top, spacing: 0) {
                            Color(uiColor: .systemBackground).frame(width: gutter)
                                .offset(x: left).zIndex(1)
                            ForEach(dates, id: \.self) { date in
                                VStack(spacing: 4) {
                                    Button { model.go(to: date) } label: {
                                        Text(date.formatted(.dateTime.weekday(.abbreviated).day())).font(.subheadline.bold())
                                    }
                                    ForEach(model.rows(on: date).filter(\.allDay), id: \.key) { row in
                                        Button(row.timelineTitle) { model.selected = row.key }
                                            .font(.caption).lineLimit(1)
                                    }
                                }.frame(width: column).id(date)
                            }
                        }.fixedSize(horizontal: false, vertical: true).padding(.vertical, 6)
                        ScrollViewReader { proxy in
                            ScrollView {
                                HStack(alignment: .top, spacing: 0) {
                                    VStack(spacing: 0) {
                                        ForEach(0..<24, id: \.self) { h in
                                            Text(labelDay.addingTimeInterval(Double(h) * 3600), style: .time)
                                                .font(.caption2).frame(width: gutter, height: hour, alignment: .top).id(h)
                                        }
                                    }
                                    .background(Color(uiColor: .systemBackground))
                                    .offset(x: left).zIndex(1)
                                    ForEach(dates, id: \.self) { date in
                                        dayColumn(date, width: column)
                                    }
                                }
                            }.task { proxy.scrollTo(7, anchor: .top) }
                        }
                    }
                    .frame(height: geo.size.height, alignment: .top)
                }
                .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x } action: { _, x in left = x }
                .task(id: model.day) {
                    if count == 7 { page.scrollTo(model.day, anchor: .center) }
                }
            }.id(dates.first)
        }
    }

    private func dayColumn(_ date: Date, width: CGFloat) -> some View {
        let blocks = TimelineBlock.layout(model.rows(on: date).filter { !$0.allDay }, on: date, wallClock: true)
        return ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                ForEach(0..<24, id: \.self) { _ in
                    Rectangle().stroke(.quaternary, lineWidth: 0.5).frame(height: hour)
                }
            }
            .contentShape(Rectangle())
            .gesture(SpatialTapGesture().onEnded { tap in
                let slot = min(95, max(0, Int(tap.location.y * 4 / hour)))
                if let time = Calendar.current.date(bySettingHour: slot / 4, minute: slot % 4 * 15, second: 0, of: date) {
                    model.create(at: time)
                }
            })
            ForEach(blocks, id: \.row.key) { block in
                let unit = width / CGFloat(block.columns)
                BlockView(row: block.row, tall: block.minutes >= 60)
                    .frame(width: max(1, unit - 2), height: max(22, block.minutes * hour / 60 - 2))
                    .modifier(TimelineDrag(row: block.row, hour: hour))
                    .offset(x: CGFloat(block.column) * unit, y: block.top * hour / 60)
            }
        }.frame(width: width)
    }
}
