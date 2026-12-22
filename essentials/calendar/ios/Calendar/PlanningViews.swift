import SwiftUI

struct EventSearch: View {
    @Environment(AppModel.self) private var model
    @Binding var query: String
    @FocusState private var focused: Bool

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let rows = model.events.items.filter { row in
            model.shows(row) && (term.isEmpty || [row.title, row.location, row.origin, row.guestSearch].contains { $0.localizedStandardContains(term) })
        }
        VStack {
            TextField(L("Search"), text: $query)
                .textFieldStyle(.roundedBorder)
                .padding(.horizontal)
                .focused($focused)
                .onAppear { focused = true }
            List {
                Button(L("Show earlier")) {
                    model.engine.setRange(from: Days.add(-28, to: Date(seconds: model.events.from)).seconds, to: model.events.to)
                }
                if rows.isEmpty { Text(L("No events found")).foregroundStyle(.secondary) }
                ForEach(rows, id: \.key) { row in
                    Button { model.selected = row.key } label: {
                        VStack(alignment: .leading) {
                            Text(row.title).font(.headline)
                            Text(firstDay(row).formatted(date: .abbreviated, time: .omitted) + " · " + timeText(row))
                            Text(row.origin).foregroundStyle(.secondary)
                        }.font(.subheadline)
                    }.buttonStyle(.plain)
                }
                Button(L("Show later")) {
                    model.engine.setRange(from: model.events.from, to: Days.add(28, to: Date(seconds: model.events.to)).seconds)
                }
            }.listStyle(.plain)
        }
    }
}

struct MonthAgenda: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let calendar = Calendar.current
        let first = calendar.dateInterval(of: .month, for: model.day)?.start ?? model.day
        let days = Days.week(of: first, from: model.prefs.weekStart)
        let start = days[0]
        VStack(spacing: 6) {
            HStack {
                Button { move(-1) } label: { Image(systemName: "chevron.left") }
                Spacer()
                Text(first.formatted(.dateTime.month(.wide).year())).font(.headline)
                Spacer()
                Button { move(1) } label: { Image(systemName: "chevron.right") }
            }.padding(.horizontal)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 4) {
                ForEach(days, id: \.self) { date in
                    Text(date.formatted(.dateTime.weekday(.narrow))).font(.caption).foregroundStyle(.secondary)
                }
                ForEach(0..<42, id: \.self) { offset in
                    let date = Days.add(offset, to: start)
                    let selected = date == model.day
                    let rows = model.rows(on: date)
                    Button { model.go(to: date) } label: {
                        VStack(spacing: 3) {
                            Text(date.formatted(.dateTime.day())).font(.callout.weight(.medium))
                            HStack(spacing: 2) {
                                ForEach(rows.prefix(3), id: \.key) { row in
                                    Circle().fill(Color(hex: row.color)).frame(width: 6, height: 6)
                                }
                            }.frame(height: 7)
                        }
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background(selected ? Color.accentColor.opacity(0.18) : .clear, in: RoundedRectangle(cornerRadius: 9))
                        .opacity(calendar.isDate(date, equalTo: first, toGranularity: .month) ? 1 : 0.45)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(date.formatted(date: .complete, time: .omitted))
                    .accessibilityValue(rows.map(\.title).joined(separator: ", "))
                }
            }.padding(.horizontal, 8)
            DayHeader(day: model.day, holiday: model.holiday(on: model.day))
            List {
                let rows = model.rows(on: model.day)
                if rows.isEmpty { Text(L("Nothing planned")).foregroundStyle(.secondary) }
                ForEach(rows, id: \.key) { row in
                    Button { model.selected = row.key } label: {
                        EventCell(row: row, day: model.day, moment: Moment(row: row, day: model.day, now: .now))
                    }.buttonStyle(.plain)
                }
            }.listStyle(.plain)
        }
        .task(id: start) { model.load(from: start, to: Days.add(42, to: start)) }
    }

    private func move(_ step: Int) {
        if let day = Calendar.current.date(byAdding: .month, value: step, to: model.day) { model.go(to: day) }
    }
}
