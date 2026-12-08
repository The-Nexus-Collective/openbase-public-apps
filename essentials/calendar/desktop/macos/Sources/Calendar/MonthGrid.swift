import SwiftUI

/// The weeks of the month: each day with as many events as fit, all-day events as bars across the
/// days they cover. A day's number opens it in the day view, its + adds an event at the usual hour
/// and a double click on a free spot adds one for the whole day.
struct MonthGrid: View {
    @Environment(AppModel.self) private var model
    let weeks: [[Date]]
    let month: Int

    /// A line of a cell: an event or an all-day lane.
    static let line: CGFloat = 17
    /// The day number and the space above it.
    static let head: CGFloat = 25

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(weeks[0], id: \.self) { day in
                    Text(day.formatted(.dateTime.weekday(.abbreviated)))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.vertical, 6)
            Rectangle().fill(Look.line).frame(height: 1)
            GeometryReader { geo in
                let height = geo.size.height / CGFloat(weeks.count)
                let fit = max(0, Int((height - Self.head - 1) / Self.line))
                VStack(spacing: 0) {
                    ForEach(weeks, id: \.self) { week in
                        let stretches = model.stretches(over: week)
                        let total = stretches.map(\.lane).max().map { $0 + 1 } ?? 0
                        let lanes = total <= fit ? total : max(fit - 1, 0)
                        HStack(spacing: 0) {
                            ForEach(Array(week.enumerated()), id: \.element) { index, day in
                                MonthCell(
                                    day: day,
                                    inMonth: Calendar.current.component(.month, from: day) == month,
                                    fit: fit,
                                    lanes: lanes,
                                    hidden: stretches.filter { $0.lane >= lanes && $0.covers(index) }.count
                                )
                            }
                        }
                        .overlay(alignment: .top) {
                            StretchBars(stretches: stretches, columns: week.count, lanes: lanes, pitch: Self.line, height: Self.line - 1, inset: 4)
                                .padding(.top, Self.head)
                        }
                        .frame(height: height)
                    }
                }
            }
        }
    }
}

private struct MonthCell: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    let day: Date
    let inMonth: Bool
    let fit: Int
    /// All-day lanes the row draws over the cell.
    let lanes: Int
    /// All-day events of the day that have no lane.
    let hidden: Int
    @State private var hover = false

    var body: some View {
        let rows = model.rows(on: day).filter { !$0.allDay }
        let room = max(0, fit - lanes)
        let shown = rows.count + hidden > room ? max(0, room - 1) : rows.count
        let more = rows.count - shown + hidden
        let key = Days.key(day)
        let today = key == Days.key(.now)
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                Button {
                    board.span = .day
                    model.go(to: day)
                } label: {
                    Text(day.formatted(.dateTime.day()))
                        .font(.callout.weight(today ? .semibold : .regular))
                        .monospacedDigit()
                        .foregroundStyle(today ? Color.white : inMonth ? Color.primary : Color.secondary)
                        .frame(minWidth: 22, minHeight: 20)
                        .padding(.horizontal, today ? 2 : 0)
                        .background(today ? Color.accentColor : .clear, in: Capsule())
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(day.formatted(date: .complete, time: .omitted))
                if let holiday = model.holiday(on: day) {
                    Text(holiday)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                if hover {
                    Button {
                        let start = Calendar.current.date(byAdding: .hour, value: 9, to: day) ?? day
                        board.newEvent(model, start: start, anchor: QuickAnchor(day: key))
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 11, weight: .semibold))
                            .frame(width: 20, height: 20)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                    .help(L("New event"))
                    .accessibilityLabel(L("New event"))
                }
            }
            .frame(height: MonthGrid.head - 5)
            if lanes > 0 {
                Color.clear.frame(height: CGFloat(lanes) * MonthGrid.line - 1)
            }
            ForEach(rows.prefix(shown), id: \.key) { row in
                MonthLine(row: row)
            }
            if more > 0 {
                Text(L("+%@ more", String(more)))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .padding(.leading, 4)
            }
            Spacer(minLength: 0)
        }
        .padding(4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(shade)
        // Explicit hairlines: a Divider takes the axis of the stack around it, and in this row it
        // would stand upright in the middle of the cell.
        .overlay(alignment: .trailing) { Rectangle().fill(Look.line).frame(width: 1) }
        .overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .onTapGesture(count: 2) {
            board.newEvent(model, start: day, allDay: true, anchor: QuickAnchor(day: key))
        }
        .onTapGesture { model.selected = nil }
        .popover(isPresented: Binding(
            get: { board.quick != nil && board.anchor?.day == key && board.span == .month },
            set: { if !$0 { board.quick = nil; board.anchor = nil } }
        ), arrowEdge: .trailing) {
            QuickEditor()
        }
    }

    private var shade: Color {
        if Days.key(day) == Days.key(.now) { return Look.today }
        if !inMonth { return Color.secondary.opacity(0.06) }
        return Calendar.current.isDateInWeekend(day) ? Look.weekend : .clear
    }
}

private struct MonthLine: View {
    @Environment(AppModel.self) private var model
    let row: EventRow

    var body: some View {
        let selected = model.selected == row.key
        let color = Color(hex: row.color)
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(Date(seconds: row.start).formatted(date: .omitted, time: .shortened))
                .monospacedDigit()
                .foregroundStyle(selected ? Color.white : Color.secondary)
            Text(row.title).lineLimit(1)
            Spacer(minLength: 0)
        }
        .font(.caption)
        .strikethrough(row.cancelled)
        .foregroundStyle(selected ? Color.white : Color.primary)
        .padding(.horizontal, 4)
        .frame(height: 16)
        .background(selected ? color : .clear, in: RoundedRectangle(cornerRadius: 3))
        .opacity(row.response == "DECLINED" || row.cancelled ? 0.5 : 1)
        .contentShape(Rectangle())
        .onTapGesture { model.selected = row.key }
        .help(row.title + "\n" + timeText(row))
    }
}
