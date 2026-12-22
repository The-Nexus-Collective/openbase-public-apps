import AppKit
import SwiftUI

/// The day or the week as columns of hours: all-day events above, timed events where they fall,
/// side by side where they overlap. Dragging down a free column or a double click there starts an
/// event; dragging an event moves it, and its lower edge changes its end.
struct TimeGrid: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let days: [Date]
    @State private var placed = false

    static let hour: CGFloat = 48
    static let gutter: CGFloat = 60
    /// Moves and new events snap to quarter hours.
    static let step = 15

    var body: some View {
        VStack(spacing: 0) {
            head
            allDayStrip
            Rectangle().fill(Look.line).frame(height: 1)
            ScrollViewReader { proxy in
                ScrollView(.vertical) {
                    HStack(alignment: .top, spacing: 0) {
                        hourLabels
                        ForEach(Array(days.enumerated()), id: \.element) { index, day in
                            DayColumn(day: day, index: index, count: days.count)
                                .zIndex(board.drag?.day == Days.key(day) ? 1 : 0)
                        }
                    }
                    .frame(height: Self.hour * 24)
                    .overlay { NowLine(days: days) }
                    .coordinateSpace(name: "grid")
                }
                // Room above the hour scrolled to, so its label is not cut off.
                .contentMargins(.top, 14, for: .scrollContent)
                // On first launch the grid appears before the window has its size, and a scroll
                // then is lost while the view grows. Scroll once it is tall enough to show hours.
                .background(GeometryReader { geo in
                    Color.clear.onChange(of: geo.size.height > Self.hour * 2, initial: true) { _, tall in
                        guard tall, !placed else { return }
                        placed = true
                        proxy.scrollTo(7, anchor: .top)
                    }
                })
            }
        }
    }

    /// Weekday and date over each column; the day view has its date in the title and keeps only a
    /// holiday.
    @ViewBuilder
    private var head: some View {
        if board.span == .day {
            if let holiday = model.holiday(on: days[0]) {
                Text(holiday)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, Self.gutter + 8)
                    .padding(.vertical, 6)
            }
        } else {
            HStack(spacing: 0) {
                Spacer().frame(width: Self.gutter, height: 0)
                ForEach(days, id: \.self) { day in
                    Button {
                        model.go(to: day)
                        board.span = .day
                    } label: {
                        DayHead(day: day, holiday: model.holiday(on: day))
                            .frame(maxWidth: .infinity)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(day.formatted(date: .complete, time: .omitted))
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.vertical, 6)
        }
    }

    /// Three lanes of all-day events at most; each day counts the ones that do not fit.
    @ViewBuilder
    private var allDayStrip: some View {
        let stretches = model.stretches(over: days)
        if !stretches.isEmpty {
            let lanes = min(stretches.map(\.lane).max().map { $0 + 1 } ?? 0, 3)
            let hidden = days.indices.map { index in stretches.filter { $0.lane >= lanes && $0.covers(index) }.count }
            HStack(alignment: .top, spacing: 0) {
                Text(L("All day"))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .frame(width: Self.gutter - 8, height: 20, alignment: .trailing)
                    .padding(.trailing, 8)
                VStack(spacing: 2) {
                    StretchBars(stretches: stretches, columns: days.count, lanes: lanes, pitch: 22, height: 20, inset: 2)
                    if hidden.contains(where: { $0 > 0 }) {
                        HStack(spacing: 0) {
                            ForEach(hidden.indices, id: \.self) { index in
                                MoreEvents(day: days[index], count: hidden[index])
                                    .padding(.leading, 4)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }
            }
            .padding(.bottom, 4)
        }
    }

    private var hourLabels: some View {
        VStack(spacing: 0) {
            ForEach(0..<24, id: \.self) { hour in
                Text(hour == 0 ? "" : Self.hourText(hour))
                    .font(.system(size: 10))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .frame(width: Self.gutter - 8, height: Self.hour, alignment: .topTrailing)
                    .offset(y: -7)
                    .padding(.trailing, 8)
                    .id(hour)
            }
        }
    }

    /// The hour as the person's language writes a time: 08:00, or 8:00 AM.
    static func hourText(_ hour: Int) -> String {
        let time = Calendar.current.date(bySettingHour: hour, minute: 0, second: 0, of: Date(timeIntervalSinceReferenceDate: 0)) ?? .now
        return time.formatted(date: .omitted, time: .shortened)
    }
}

struct DayHead: View {
    let day: Date
    let holiday: String?

    var body: some View {
        let today = Days.key(day) == Days.key(.now)
        let weekend = Calendar.current.isDateInWeekend(day)
        VStack(spacing: 2) {
            HStack(spacing: 5) {
                Text(day.formatted(.dateTime.weekday(.abbreviated)))
                    .foregroundStyle(.secondary)
                Text(day.formatted(.dateTime.day()))
                    .fontWeight(.semibold)
                    .monospacedDigit()
                    .foregroundStyle(today ? Color.white : weekend ? Color.secondary : Color.primary)
                    .frame(minWidth: 22, minHeight: 22)
                    .padding(.horizontal, today ? 2 : 0)
                    .background(today ? Color.accentColor : .clear, in: Capsule())
            }
            .font(.callout)
            Text(holiday ?? " ")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One day's hours with its timed events.
struct DayColumn: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let day: Date
    let index: Int
    let count: Int

    private var key: String { Days.key(day) }
    private var axis: DayAxis { DayAxis(day) }

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            ZStack(alignment: .topLeading) {
                HourLines()
                    .background(shade)
                    .contentShape(Rectangle())
                    .help(L("Double-click or drag to create an event."))
                    .gesture(sketching)
                    .onTapGesture(count: 2) { at in
                        let start = time(at: at.y)
                        let length = CGFloat(model.prefs.duration) / 60 * TimeGrid.hour
                        board.newEvent(model, start: start, anchor: QuickAnchor(day: key, top: y(of: start), height: length))
                    }
                    .onTapGesture { model.selected = nil }
                if let gap = axis.gap {
                    Rectangle().fill(.secondary.opacity(0.13))
                        .frame(height: (gap.upperBound - gap.lowerBound) * TimeGrid.hour / 60)
                        .offset(y: gap.lowerBound * TimeGrid.hour / 60)
                        .help(L("Clocks move forward. This time is skipped."))
                }
                ForEach(placed(), id: \.row.key) { item in
                    block(item, width: width)
                }
                if let sketch = board.sketch, sketch.day == key {
                    let start = time(at: min(sketch.from, sketch.to))
                    let end = max(time(at: max(sketch.from, sketch.to), ending: true), start.addingTimeInterval(TimeInterval(TimeGrid.step * 60)))
                    NewBlock(title: "", start: start, end: end, dashed: true)
                        .frame(width: width - 6, height: y(of: end) - y(of: start))
                        .offset(x: 1, y: y(of: start))
                }
                if let quick = board.quick, !quick.allDay, Days.key(quick.start) == key, board.span != .month {
                    NewBlock(title: quick.title, start: quick.start, end: quick.end, dashed: false)
                        .frame(width: width - 6, height: max(y(of: quick.end) - y(of: quick.start), 18))
                        .offset(x: 1, y: y(of: quick.start))
                        .allowsHitTesting(false)
                }
            }
            .popover(
                isPresented: quickShown,
                attachmentAnchor: .rect(.rect(CGRect(x: 1, y: board.anchor?.top ?? 0, width: width - 6, height: max(board.anchor?.height ?? 0, 18)))),
                arrowEdge: index < count - 1 || count == 1 ? .trailing : .leading
            ) {
                QuickEditor()
            }
        }
        .frame(maxWidth: .infinity)
        .overlay(alignment: .leading) { Rectangle().fill(Look.line).frame(width: 1) }
    }

    private var shade: Color {
        if key == Days.key(.now) { return Look.today }
        return Calendar.current.isDateInWeekend(day) ? Look.weekend : .clear
    }

    private var quickShown: Binding<Bool> {
        Binding(
            get: { board.quick != nil && board.anchor?.day == key && board.span != .month },
            set: { if !$0 { board.dismissQuick() } }
        )
    }

    private func block(_ item: Placed, width: CGFloat) -> some View {
        let row = item.row
        let drag = board.drag?.key == row.key ? board.drag : nil
        let shift = CGFloat(drag?.minutes ?? 0) / 60 * TimeGrid.hour
        let resizing = drag?.resize == true
        let gap: CGFloat = 2
        let slot = (width - 6) / CGFloat(item.columns)
        let height = resizing ? max(item.height + shift, 12) : item.height
        return EventBlock(row: row, height: height, selected: model.selected == row.key || drag != nil)
            .frame(width: max((drag != nil && !resizing ? width - 6 : slot) - gap, 8), height: height)
            .overlay(alignment: .bottom) {
                if row.editable && !row.allDay {
                    Color.clear
                        .frame(height: 6)
                        .contentShape(Rectangle())
                        .onHover { inside in
                            if inside { NSCursor.resizeUpDown.push() } else { NSCursor.pop() }
                        }
                        .gesture(dragging(row, width: width, resize: true))
                }
            }
            .offset(
                x: (drag != nil && !resizing ? 1 + CGFloat(drag?.days ?? 0) * width : 1 + slot * CGFloat(item.column)),
                y: item.top + (resizing ? 0 : shift)
            )
            .onTapGesture { model.selected = row.key }
            .accessibilityAction { model.selected = row.key }
            .gesture(dragging(row, width: width, resize: false), including: row.editable ? .all : .subviews)
    }

    /// Moves the event by quarter hours and whole days, or pulls its end.
    private func dragging(_ row: EventRow, width: CGFloat, resize: Bool) -> some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .named("grid"))
            .onChanged { value in
                if board.drag == nil { model.selected = row.key }
                let minutes = Int((value.translation.height / TimeGrid.hour * 60 / CGFloat(TimeGrid.step)).rounded()) * TimeGrid.step
                let days = resize ? 0 : min(max(Int((value.translation.width / max(width, 1)).rounded()), -index), count - 1 - index)
                board.drag = Drag(key: row.key, day: key, minutes: minutes, days: days, resize: resize)
            }
            .onEnded { _ in board.drop(model) }
    }

    /// Dragging down a free column picks the times of a new event.
    private var sketching: some Gesture {
        DragGesture(minimumDistance: 4)
            .onChanged { value in
                board.sketch = Sketch(day: key, from: value.startLocation.y, to: value.location.y)
            }
            .onEnded { value in
                board.sketch = nil
                let start = time(at: min(value.startLocation.y, value.location.y))
                let end = max(time(at: max(value.startLocation.y, value.location.y), ending: true), start.addingTimeInterval(TimeInterval(TimeGrid.step * 60)))
                board.newEvent(model, start: start, end: end, anchor: QuickAnchor(day: key, top: y(of: start), height: y(of: end) - y(of: start)))
            }
    }

    /// The time at a height in the column, to the step.
    private func time(at y: CGFloat, ending: Bool = false) -> Date {
        axis.snapped(y / TimeGrid.hour * 60, ending: ending)
    }

    private func y(of time: Date) -> CGFloat {
        axis.position(time) / 60 * TimeGrid.hour
    }

    private struct Placed {
        let row: EventRow
        let top: CGFloat
        let height: CGFloat
        var column = 0
        var columns = 1
        let end: Int64
    }

    /// The timed events of the day, each in a column of the group it overlaps with.
    private func placed() -> [Placed] {
        let start = day.seconds
        let end = Days.add(1, to: day).seconds
        let rows = model.rows(on: day).filter { !$0.allDay }
        var items = rows.map { row -> Placed in
            let from = max(row.start, start)
            let to = max(min(row.end, end), from + 15 * 60)
            let top = y(of: Date(seconds: from))
            return Placed(row: row, top: top, height: max(y(of: Date(seconds: to)) - top, 18), end: to)
        }
        items.sort { $0.top != $1.top ? $0.top < $1.top : $0.height > $1.height }
        var group: [Int] = []
        var columnsEnd: [CGFloat] = []
        var groupEnd: CGFloat = -1
        func close() {
            for i in group { items[i].columns = columnsEnd.count }
            group = []
            columnsEnd = []
        }
        for i in items.indices {
            let top = items[i].top
            if top >= groupEnd { close() }
            if let free = columnsEnd.firstIndex(where: { $0 <= top }) {
                items[i].column = free
                columnsEnd[free] = top + items[i].height
            } else {
                items[i].column = columnsEnd.count
                columnsEnd.append(top + items[i].height)
            }
            group.append(i)
            groupEnd = max(groupEnd, top + items[i].height)
        }
        close()
        return items
    }
}

private struct HourLines: View {
    var body: some View {
        Canvas { context, size in
            for hour in 1..<24 {
                let y = CGFloat(hour) * TimeGrid.hour
                context.fill(Path(CGRect(x: 0, y: y, width: size.width, height: 1)), with: .color(Look.line))
            }
        }
    }
}

/// The time now: a red label in the hours, a red line across today and a faint one across the
/// other days.
private struct NowLine: View {
    private func labelPosition(_ y: CGFloat) -> CGFloat {
        let hour = (y / TimeGrid.hour).rounded() * TimeGrid.hour
        let distance = y - hour
        guard abs(distance) < 15 else { return y }
        return hour + (distance < 0 ? -15 : 15)
    }

    let days: [Date]

    var body: some View {
        TimelineView(.everyMinute) { context in
            let now = context.date
            if let index = days.firstIndex(where: { Days.key($0) == Days.key(now) }) {
                GeometryReader { geo in
                    let span = geo.size.width - TimeGrid.gutter
                    let column = span / CGFloat(days.count)
                    let y = DayAxis(now).position(now) / 60 * TimeGrid.hour
                    Rectangle()
                        .fill(Color.red.opacity(0.35))
                        .frame(width: span, height: 1)
                        .position(x: TimeGrid.gutter + span / 2, y: y)
                    Rectangle()
                        .fill(Color.red)
                        .frame(width: column, height: 2)
                        .position(x: TimeGrid.gutter + column * (CGFloat(index) + 0.5), y: y)
                    Text(now.formatted(date: .omitted, time: .shortened))
                        .font(.system(size: 10, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 4)
                        .frame(height: 16)
                        .background(Color.red, in: RoundedRectangle(cornerRadius: 4))
                        .fixedSize()
                        .position(x: TimeGrid.gutter / 2, y: labelPosition(y))
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// A timed event: its time first, then the title on as many lines as fit. An invitation waits
/// with a dashed edge; a selected event is solid.
struct EventBlock: View {
    let row: EventRow
    let height: CGFloat
    let selected: Bool

    var body: some View {
        let tint = Tint(hex: row.color)
        let invited = row.response == "NEEDS-ACTION"
        let start = Date(seconds: row.start).formatted(date: .omitted, time: .shortened)
        let video = row.ownVideo || row.meeting != nil
        let shape = RoundedRectangle(cornerRadius: 5)
        VStack(alignment: .leading, spacing: 1) {
            if height < 32 {
                HStack(spacing: 4) {
                    Text(start).monospacedDigit().opacity(0.8)
                    Text(row.title).fontWeight(.semibold).strikethrough(row.cancelled)
                    if video {
                        Spacer(minLength: 0)
                        Image(systemName: "video.fill").imageScale(.small).opacity(0.85)
                    }
                }
                .font(.system(size: 11))
                .lineLimit(1)
            } else {
                HStack(spacing: 3) {
                    ViewThatFits(in: .horizontal) {
                        Text(timeText(row))
                        Text(start)
                    }
                    .monospacedDigit()
                    .opacity(0.85)
                    Spacer(minLength: 0)
                    if video {
                        Image(systemName: "video.fill").imageScale(.small).opacity(0.85)
                    }
                }
                .font(.system(size: 10))
                .lineLimit(1)
                Text(row.title)
                    .font(.system(size: 12, weight: .semibold))
                    .strikethrough(row.cancelled)
                    .lineLimit(max(1, Int((height - (invited ? 40 : 22)) / 15)))
                if invited && height >= 60 {
                    Text(L("Reply"))
                        .font(.system(size: 10, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(selected ? Color.white.opacity(0.25) : tint.fill, in: Capsule())
                        .padding(.top, 3)
                }
            }
        }
        .foregroundStyle(selected ? Color.white : tint.ink)
        .padding(.leading, invited ? 6 : 8)
        .padding(.trailing, 4)
        .padding(.vertical, height < 32 ? 2 : 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(selected ? tint.base : invited ? Look.canvas : tint.fill, in: shape)
        .overlay(alignment: .leading) {
            if !selected && !invited {
                Rectangle().fill(tint.base).frame(width: 3)
            }
        }
        .overlay {
            if invited && !selected {
                shape.strokeBorder(tint.base, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            }
        }
        .clipShape(shape)
        .shadow(color: selected ? tint.base.opacity(0.35) : .clear, radius: 6, y: 3)
        .opacity(row.response == "DECLINED" || row.cancelled ? 0.5 : 1)
        .contentShape(Rectangle())
        .help(row.title + "\n" + timeText(row) + (row.editable ? "\n" + L("Drag to move. Drag the bottom edge to resize.") : ""))
        .eventAccessibility(row)
    }
}

/// The event being made, while the times are dragged out (dashed) and while the popover is open.
private struct NewBlock: View {
    let title: String
    let start: Date
    let end: Date
    let dashed: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 5)
        VStack(alignment: .leading, spacing: 1) {
            Text(start.formatted(date: .omitted, time: .shortened) + " – " + end.formatted(date: .omitted, time: .shortened))
                .font(.system(size: 10))
                .monospacedDigit()
            Text(title.isEmpty ? L("New event") : title)
                .font(.system(size: 12, weight: .semibold))
        }
        .lineLimit(1)
        .foregroundStyle(Color.accentColor)
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.accentColor.opacity(dashed ? 0.08 : 0.16), in: shape)
        .overlay(shape.strokeBorder(Color.accentColor, style: StrokeStyle(lineWidth: 1.5, dash: dashed ? [4, 3] : [])))
        .clipShape(shape)
    }
}

/// An all-day event in its colour; `before` and `after` square the ends, with an arrow, where it
/// goes on past the row.
struct AllDayChip: View {
    @Environment(AppModel.self) private var model
    let row: EventRow
    var before = false
    var after = false

    var body: some View {
        let selected = model.selected == row.key
        let color = Color(hex: row.color)
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: before ? 0 : 4,
            bottomLeadingRadius: before ? 0 : 4,
            bottomTrailingRadius: after ? 0 : 4,
            topTrailingRadius: after ? 0 : 4
        )
        HStack(spacing: 3) {
            if before {
                Image(systemName: "chevron.left").imageScale(.small)
            }
            Text(row.title)
                .strikethrough(row.cancelled)
                .lineLimit(1)
            Spacer(minLength: 0)
            if after {
                Image(systemName: "chevron.right").imageScale(.small)
            }
        }
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(.white)
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(color, in: shape)
        .overlay {
            if selected {
                shape.strokeBorder(Color.primary.opacity(0.6), lineWidth: 1.5)
            }
        }
        .shadow(color: selected ? color.opacity(0.4) : .clear, radius: 4, y: 2)
        .opacity(row.response == "DECLINED" || row.cancelled ? 0.5 : 1)
        .contentShape(Rectangle())
        .onTapGesture { model.selected = row.key }
        .help(row.title + "\n" + timeText(row))
        .eventAccessibility(row)
        .accessibilityAction { model.selected = row.key }
    }
}
