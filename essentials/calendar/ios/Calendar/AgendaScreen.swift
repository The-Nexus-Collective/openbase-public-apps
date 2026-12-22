import SwiftUI

/// The agenda layout remembered on this device.
enum AgendaLayout: String {
    case list, day, threeDays, week, month
}

/// The days ahead with the events of every visible calendar of every workspace.
struct AgendaScreen: View {
    @Environment(AppModel.self) private var model
    @AppStorage("agendaLayout") private var layout: AgendaLayout = .list

    @State private var searching = false
    @State private var query = ""

    var body: some View {
        @Bindable var model = model
        VStack(spacing: 0) {
            if !searching {
                VStack(spacing: 8) {
                    if layout != .month { WeekStrip() }
                    layoutPicker
                }
                .padding(.bottom, 8)
                .background(.bar)
            }
            if searching {
                EventSearch(query: $query)
            } else {
                switch layout {
                case .list: AgendaList()
                case .day: DayTimeline()
                case .threeDays: PlanningGrid(count: 3)
                case .week: PlanningGrid(count: 7)
                case .month: MonthAgenda()
                }
            }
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
                        Text(model.day.formatted(.dateTime.month(.wide).year())).font(.headline).minimumScaleFactor(0.65)
                        Image(systemName: "chevron.down").font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(.primary)
                }
                .accessibilityLabel(L("Go to date"))
            }
            ToolbarItemGroup(placement: .topBarLeading) {
                Button(L("Today")) { model.go(to: .now) }
                Button {
                    searching.toggle()
                    query = ""
                } label: {
                    Label(searching ? L("Cancel") : L("Search"), systemImage: searching ? "xmark" : "magnifyingglass")
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    model.showsCalendars = true
                } label: {
                    Label(L("Calendars"), systemImage: model.calendars.sections.flatMap(\.calendars).contains(where: \.hidden) ? "line.3.horizontal.decrease.circle.fill" : "calendar.badge.checkmark")
                }
                Button {
                    model.create()
                } label: {
                    Label(L("New event"), systemImage: "plus")
                }
            }
        }
        .overlay(alignment: .top) { if model.events.loading { ProgressView() } }
    }

    private var layoutPicker: some View {
        Picker(L("View"), selection: $layout) {
            Text(L("List")).tag(AgendaLayout.list)
            Text(L("Day")).tag(AgendaLayout.day)
            Text(L("3 days")).tag(AgendaLayout.threeDays)
            Text(L("Week")).tag(AgendaLayout.week)
            Text(L("Month")).tag(AgendaLayout.month)
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 12)
    }
}

/// Every day of the loaded weeks that has events, today and the day picked, as a schedule.
struct AgendaList: View {
    @Environment(AppModel.self) private var model
    /// The first events have come and the list went to the day picked.
    @State private var landed = false

    var body: some View {
        @Bindable var model = model
        TimelineView(.everyMinute) { context in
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
                            ForEach(AgendaItem.items(entry.rows, on: entry.day)) { item in
                                switch item {
                                case .event(let row):
                                    let moment = Moment(row: row, day: entry.day, now: context.date)
                                    EventCell(row: row, day: entry.day, moment: moment)
                                        .tag(Optional(row.key))
                                        .listRowBackground(moment.happening ? Color.accentColor.opacity(0.08) : nil)
                                case .free(let from, let to):
                                    Button {
                                        model.create(at: from, before: to)
                                    } label: {
                                        FreeRow(from: from, to: to).contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .selectionDisabled()
                                    .listRowSeparator(.hidden)
                                    .accessibilityHint(L("New event"))
                                }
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
                .environment(\.defaultMinListRowHeight, 0)
                // Scrolling before the list has laid out its rows does nothing.
                .onAppear { DispatchQueue.main.async { proxy.scrollTo(model.day, anchor: .top) } }
                .onChange(of: model.scrolls) { _, _ in
                    withAnimation(.snappy) { proxy.scrollTo(model.day, anchor: .top) }
                }
                .onChange(of: model.events.from) { _, _ in proxy.scrollTo(model.day, anchor: .top) }
                // The days before the picked one come with the first events and push it down.
                .onChange(of: model.events.items.isEmpty) { _, empty in
                    guard !landed, !empty else { return }
                    landed = true
                    DispatchQueue.main.async { proxy.scrollTo(model.day, anchor: .top) }
                }
            }
        }
    }
}

/// A row of a day in the agenda: an event, or the free time between two.
enum AgendaItem: Identifiable {
    case event(EventRow)
    case free(from: Date, to: Date)

    var id: String {
        switch self {
        case .event(let row): row.key
        case .free(let from, _): "free-\(from.seconds)"
        }
    }

    /// Free time of half an hour or more between timed events that keep the person busy.
    static func items(_ rows: [EventRow], on day: Date) -> [AgendaItem] {
        let dayEnd = Days.add(1, to: day)
        var items: [AgendaItem] = []
        var busyUntil: Date?
        for row in rows {
            if !row.allDay && row.blocks {
                let start = max(Date(seconds: row.start), day)
                if let until = busyUntil, start.timeIntervalSince(until) >= 30 * 60 {
                    items.append(.free(from: until, to: start))
                }
                busyUntil = max(busyUntil ?? start, min(Date(seconds: row.end), dayEnd))
            }
            items.append(.event(row))
        }
        return items
    }
}

extension EventRow {
    /// The person is busy during it: not shown as free, not declined, not cancelled.
    var blocks: Bool { !transparent && !cancelled && response != "DECLINED" }

    var hasMeeting: Bool { ownVideo || meeting != nil }
}

/// Where an event stands now, for the row of a day: in progress, about to start, or neither.
struct Moment {
    let happening: Bool
    let soon: Bool
    let status: String?

    init(row: EventRow, day: Date, now: Date) {
        let start = Date(seconds: row.start)
        let end = Date(seconds: row.end)
        let today = Days.key(day) == Days.key(now)
        happening = today && !row.allDay && !row.cancelled && start <= now && now < end
        soon = today && !row.allDay && !row.cancelled && now < start && start.timeIntervalSince(now) <= 10 * 60
        if happening {
            status = L("Now · ends in %@", minutes(end.timeIntervalSince(now)))
        } else if soon {
            status = L("Starts in %@", minutes(start.timeIntervalSince(now)))
        } else {
            status = nil
        }
    }
}

/// A span as the person's language writes hours and minutes, at least a minute.
private func minutes(_ seconds: TimeInterval) -> String {
    let rounded = max(60, Int64(seconds / 60) * 60)
    return Duration.seconds(rounded).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
}

/// A month to pick the day the agenda shows.
struct DayPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date

    private var pickerCalendar: Calendar {
        var calendar = Calendar.current
        calendar.firstWeekday = model.prefs.weekStart.weekday
        return calendar
    }

    init(day: Date) {
        _day = State(initialValue: day)
    }

    var body: some View {
        NavigationStack {
            DatePicker(L("Go to date"), selection: $day, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .environment(\.calendar, pickerCalendar)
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

/// The week of the day shown, to pick a day; swiping goes a week on. A dot per calendar with
/// events that day, in its color.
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
                        HStack(spacing: 2) {
                            ForEach(colors(on: day), id: \.self) { color in
                                Circle().fill(Color(hex: color)).frame(width: 5, height: 5)
                            }
                        }
                        .frame(height: 5)
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.formatted(date: .complete, time: .omitted))
            }
        }
        .padding(.horizontal, 8)
        .padding(.top, 6)
        .gesture(DragGesture(minimumDistance: 30).onEnded { drag in
            guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
            model.go(to: Days.add(drag.translation.width < 0 ? 7 : -7, to: model.day))
        })
    }

    /// The colors of up to three calendars with events on the day.
    private func colors(on day: Date) -> [String] {
        var seen: [String] = []
        for row in model.rows(on: day) where !seen.contains(row.color) {
            seen.append(row.color)
            if seen.count == 3 { break }
        }
        return seen
    }
}

/// A day's name over its events; it stays at the top while its events scroll under it.
struct DayHeader: View {
    let day: Date
    let holiday: String?

    var body: some View {
        let today = Days.key(day) == Days.key(.now)
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if today {
                Text(L("Today"))
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.accentColor)
            }
            // Not `.primary`: a list's section header turns that gray.
            Text(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color(uiColor: .label))
            if let holiday {
                Text(holiday)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(uiColor: .secondarySystemBackground))
        .listRowInsets(EdgeInsets())
        .accessibilityAddTraits(.isHeader)
    }
}

/// Time without events between two that keep the person busy.
private struct FreeRow: View {
    let from: Date
    let to: Date

    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(.quaternary).frame(height: 1)
            Text(L("Free %1$@ – %2$@", from.formatted(date: .omitted, time: .shortened), to.formatted(date: .omitted, time: .shortened)))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize()
            Rectangle().fill(.quaternary).frame(height: 1)
        }
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 2, trailing: 16))
        .accessibilityElement(children: .combine)
    }
}

/// An event in the agenda: its time on the left, its calendar's color, what and where, and the
/// meeting to join while it runs.
struct EventCell: View {
    @Environment(AppModel.self) private var model
    @ScaledMetric(relativeTo: .subheadline) private var timeWidth: CGFloat = 52
    let row: EventRow
    let day: Date
    let moment: Moment

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .trailing, spacing: 1) {
                    Text(times.first)
                        .font(.subheadline.weight(.semibold))
                    if let second = times.second {
                        Text(second)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(width: timeWidth, alignment: .trailing)
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color(hex: row.color).opacity(row.transparent ? 0.45 : 1))
                    .frame(width: 4)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(row.title)
                            .font(.body.weight(.semibold))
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
                    if !row.location.isEmpty {
                        HStack(spacing: 4) {
                            Image(systemName: "mappin.and.ellipse").font(.caption2)
                            Text(place).lineLimit(1)
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                    if let status = status {
                        Text(status)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(moment.happening ? Color.red : Color.secondary)
                    }
                }
                Spacer(minLength: 0)
            }
            .opacity(row.response == "DECLINED" || row.cancelled ? 0.55 : 1)
            .accessibilityElement(children: .combine)
            .accessibilityValue(row.origin)
            if row.hasMeeting {
                if moment.happening || moment.soon {
                    Button {
                        model.joinMeeting(row)
                    } label: {
                        // A Label's icon takes the row's tint here and vanishes into the button.
                        HStack(spacing: 4) {
                            Image(systemName: "video.fill")
                            Text(L("Join"))
                        }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .controlSize(.small)
                } else {
                    Image(systemName: "video.fill")
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(L("Video meeting"))
                }
            }
        }
        .padding(.vertical, 2)
    }

    /// What the row says under the title: now, soon, declined, cancelled, or the day of several.
    private var status: String? {
        if let status = moment.status { return status }
        if row.cancelled { return L("Cancelled") }
        if row.response == "DECLINED" { return L("Declined") }
        if row.allDay, let first = Days.date(row.startDay), let after = Days.date(row.endDay) {
            let days = Calendar(identifier: .gregorian).dateComponents([.day], from: first, to: after).day ?? 1
            if days > 1 {
                let index = (Calendar(identifier: .gregorian).dateComponents([.day], from: first, to: day).day ?? 0) + 1
                return L("Day %1$@ of %2$@", String(index), String(days))
            }
        }
        return nil
    }

    /// A web address shows as its site; any other place as written.
    private var place: String {
        guard let url = URL(string: row.location), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host() else {
            return row.location
        }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// The left column: when it starts and ends this day. A timed event that runs over several
    /// days shows the part of this day.
    private var times: (first: String, second: String?) {
        if row.allDay { return (L("All day"), nil) }
        let start = Date(seconds: row.start)
        let end = Date(seconds: row.end)
        let dayEnd = Days.add(1, to: day)
        let clock = { (date: Date) in date.formatted(date: .omitted, time: .shortened) }
        if start < day && end > dayEnd { return (L("All day"), nil) }
        if start < day { return (L("Until"), clock(end)) }
        if end > dayEnd { return (clock(start), nil) }
        return (clock(start), clock(end))
    }
}
