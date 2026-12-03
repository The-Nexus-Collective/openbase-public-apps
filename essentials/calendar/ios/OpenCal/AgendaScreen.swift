import SwiftUI

/// The days ahead with the events of every visible calendar of every workspace, as a schedule.
struct AgendaScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        ScrollViewReader { proxy in
            List(selection: $model.selected) {
                Button(L("Show earlier")) {
                    model.engine.setRange(from: Days.add(-28, to: Date(seconds: model.events.from)).seconds, to: model.events.to)
                }
                .font(.callout)
                .frame(maxWidth: .infinity)
                .listRowSeparator(.hidden)
                ForEach(model.agenda, id: \.day) { entry in
                    Section {
                        if entry.rows.isEmpty {
                            Text(L("Nothing planned"))
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        }
                        ForEach(entry.rows, id: \.key) { row in
                            EventCell(row: row, day: entry.day).tag(Optional(row.key))
                        }
                    } header: {
                        DayHeader(day: entry.day, holiday: model.holiday(on: entry.day))
                    }
                    .id(entry.day)
                }
                Button(L("Show later")) {
                    model.engine.setRange(from: model.events.from, to: Days.add(28, to: Date(seconds: model.events.to)).seconds)
                }
                .font(.callout)
                .frame(maxWidth: .infinity)
                .listRowSeparator(.hidden)
            }
            .listStyle(.plain)
            .safeAreaInset(edge: .top, spacing: 0) { WeekStrip() }
            .onAppear { proxy.scrollTo(model.day, anchor: .top) }
            .onChange(of: model.scrolls) { _, _ in
                withAnimation(.snappy) { proxy.scrollTo(model.day, anchor: .top) }
            }
            .onChange(of: model.events.from) { _, _ in proxy.scrollTo(model.day, anchor: .top) }
        }
        .refreshable { model.engine.refresh() }
        .overlay {
            if let error = model.events.error, model.events.items.isEmpty {
                ContentUnavailableView(L("Could not load the events."), systemImage: "exclamationmark.triangle", description: Text(error))
            }
        }
        .navigationTitle(model.day.formatted(.dateTime.month(.wide).year()))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $model.showsDatePicker) { DayPicker(day: model.day).environment(model) }
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button {
                    model.showsDatePicker = true
                } label: {
                    HStack(spacing: 4) {
                        Text(model.day.formatted(.dateTime.month(.wide).year())).font(.headline)
                        Image(systemName: "chevron.down").font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(.primary)
                }
                .accessibilityLabel(L("Go to date"))
            }
            ToolbarItem(placement: .topBarLeading) {
                Button(L("Today")) { model.go(to: .now) }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                if model.events.loading { ProgressView() }
                Button {
                    model.showsCalendars = true
                } label: {
                    Label(L("Calendars"), systemImage: "calendar.badge.checkmark")
                }
                Button {
                    model.create()
                } label: {
                    Label(L("New event"), systemImage: "plus")
                }
            }
        }
    }
}

/// A month to pick the day the agenda shows.
struct DayPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date

    init(day: Date) {
        _day = State(initialValue: day)
    }

    var body: some View {
        NavigationStack {
            DatePicker(L("Go to date"), selection: $day, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .padding(.horizontal)
                .onChange(of: day) { _, picked in
                    model.go(to: picked)
                    dismiss()
                }
                .navigationTitle(L("Go to date"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(L("Cancel")) { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L("Today")) {
                            model.go(to: .now)
                            dismiss()
                        }
                    }
                }
        }
        .presentationDetents([.medium, .large])
    }
}

/// The week of the day shown, to pick a day; swiping goes a week on.
struct WeekStrip: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Days.week(of: model.day, from: model.prefs.weekStart), id: \.self) { day in
                let picked = Days.key(day) == Days.key(model.day)
                let today = Days.key(day) == Days.key(.now)
                Button {
                    model.go(to: day)
                } label: {
                    VStack(spacing: 4) {
                        Text(day.formatted(.dateTime.weekday(.narrow)))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        Text(day.formatted(.dateTime.day()))
                            .font(.callout.weight(picked || today ? .semibold : .regular))
                            .foregroundStyle(picked ? Color.white : today ? Color.accentColor : Color.primary)
                            .frame(width: 34, height: 34)
                            .background(picked ? Color.accentColor : .clear, in: Circle())
                        Circle()
                            .fill(model.rows(on: day).isEmpty ? Color.clear : Color.secondary)
                            .frame(width: 5, height: 5)
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.formatted(date: .complete, time: .omitted))
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(.bar)
        .gesture(DragGesture(minimumDistance: 30).onEnded { drag in
            guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
            model.go(to: Days.add(drag.translation.width < 0 ? 7 : -7, to: model.day))
        })
    }
}

struct DayHeader: View {
    let day: Date
    let holiday: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Days.key(day) == Days.key(.now) ? Color.accentColor : Color.primary)
            if let holiday {
                Text(holiday)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
        }
    }
}

struct EventCell: View {
    @Environment(AppModel.self) private var model
    let row: EventRow
    let day: Date

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 2)
                .fill(Color(hex: row.color).opacity(row.transparent ? 0.45 : 1))
                .frame(width: 4)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(row.title)
                        .font(.body.weight(.medium))
                        .strikethrough(row.cancelled)
                        .lineLimit(2)
                    if row.response == "NEEDS-ACTION" {
                        Text(L("Invitation"))
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.accentColor.opacity(0.15), in: Capsule())
                    }
                }
                Text(time)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if !row.location.isEmpty {
                    Label(row.location, systemImage: "mappin.and.ellipse")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Text(row.origin)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if row.meeting != nil {
                Image(systemName: "video.fill").foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .opacity(row.response == "DECLINED" || row.cancelled ? 0.55 : 1)
        .accessibilityElement(children: .combine)
    }

    /// A timed event that runs over several days shows the part of this day.
    private var time: String {
        guard !row.allDay else { return timeText(row) }
        let start = Date(seconds: row.start)
        let end = Date(seconds: row.end)
        let dayEnd = Days.add(1, to: day)
        if start >= day && end <= dayEnd { return timeText(row) }
        if start < day && end > dayEnd { return L("All day") }
        if start < day { return L("Until %@", end.formatted(date: .omitted, time: .shortened)) }
        return L("From %@", start.formatted(date: .omitted, time: .shortened))
    }
}
