import SwiftUI

extension View {
    func eventAccessibility(_ row: EventRow) -> some View {
        let response = row.response.map { answerText($0, optional: false) }
        let parts = [row.title, dateText(row), timeText(row), row.origin, response, row.cancelled ? L("Cancelled") : nil]
        return accessibilityElement(children: .ignore)
            .accessibilityLabel(parts.compactMap { $0 }.joined(separator: ", "))
            .accessibilityAddTraits(.isButton)
    }
}

private struct EventListRow: View {
    @Environment(AppModel.self) private var model
    let row: EventRow
    var showDate = false
    let select: () -> Void

    var body: some View {
        Button(action: select) {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color(hex: row.color))
                    .frame(width: 4)
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.title).fontWeight(.medium).strikethrough(row.cancelled)
                    Text([showDate ? dateText(row) : nil, timeText(row), row.origin].compactMap { $0 }.joined(separator: " · "))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if row.response == "NEEDS-ACTION" { Text(L("Reply")).foregroundStyle(.tint) }
                if row.meeting != nil || row.ownVideo { Image(systemName: "video.fill").foregroundStyle(.secondary) }
            }
            .padding(8)
            .background(model.selected == row.key ? Color.accentColor.opacity(0.15) : .clear, in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // One element for the whole row hides the button, and with it what VoiceOver presses.
        .eventAccessibility(row)
        .accessibilityAction(.default, select)
    }
}

struct MoreEvents: View {
    @Environment(AppModel.self) private var model
    let day: Date
    let count: Int
    @State private var open = false

    var body: some View {
        if count > 0 {
            Button(L("+%@ more", count.formatted())) { open = true }
                .buttonStyle(.link)
                .font(.caption2)
                .popover(isPresented: $open) {
                    VStack(alignment: .leading) {
                        Text(day.formatted(date: .complete, time: .omitted)).font(.headline)
                        ScrollView {
                            LazyVStack {
                                ForEach(model.rows(on: day), id: \.key) { row in
                                    EventListRow(row: row) {
                                        open = false
                                        model.selected = row.key
                                    }
                                }
                            }
                        }
                    }
                    .frame(width: 320, height: 300)
                    .padding()
                }
        } else {
            Color.clear.frame(height: 1)
        }
    }
}

struct Schedule: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        ScrollViewReader { proxy in
            List {
                ForEach(board.days(model), id: \.self) { day in
                    let rows = model.rows(on: day)
                    let holiday = model.holiday(on: day)
                    if !rows.isEmpty || holiday != nil {
                        Section {
                            ForEach(rows, id: \.key) { row in
                                EventListRow(row: row) { model.selected = row.key }
                                    .id(Days.key(day) + row.key)
                            }
                        } header: {
                            Text([day.formatted(date: .complete, time: .omitted), holiday].compactMap { $0 }.joined(separator: " · "))
                        }
                    }
                }
            }
            .id(model.day)
            .overlay {
                if !model.events.loading && model.events.error == nil && board.visibleRows(model).isEmpty && !board.days(model).contains(where: { model.holiday(on: $0) != nil }) {
                    ContentUnavailableView(L("No events found"), systemImage: "calendar")
                }
            }
            .onChange(of: model.selected) { _, selected in
                if let row = model.events.items.first(where: { $0.key == selected }) {
                    proxy.scrollTo(Days.key(max(firstDay(row), model.day)) + row.key)
                }
            }
        }
    }
}

struct SearchResults: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        let rows = board.results(model)
        let from = Date(seconds: model.events.from)
        let through = Date(seconds: model.events.to - 1)
        VStack(spacing: 0) {
            HStack {
                Text((from..<through).formatted(.interval.day().month().year()))
                    .foregroundStyle(.secondary)
                Spacer()
                if model.events.to - model.events.from < 270 * 86400 {
                    Button(L("Search more dates")) { board.searchRange(model, offset: 0) }
                }
                Button { board.searchRange(model, offset: -1) } label: { Label(L("Previous"), systemImage: "chevron.left") }
                    .labelStyle(.iconOnly)
                Button { board.searchRange(model, offset: 1) } label: { Label(L("Next"), systemImage: "chevron.right") }
                    .labelStyle(.iconOnly)
            }
            .disabled(model.events.loading)
            .padding(12)
            Divider()
            List(rows, id: \.key) { row in
                EventListRow(row: row, showDate: true) { board.reveal(row, model) }
            }
            .overlay {
                if rows.isEmpty && !model.events.loading && model.events.error == nil {
                    ContentUnavailableView(L("No events found"), systemImage: "magnifyingglass")
                }
            }
        }
    }
}
