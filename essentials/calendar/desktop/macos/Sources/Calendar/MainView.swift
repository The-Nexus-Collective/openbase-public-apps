import AppKit
import SwiftUI

struct MacRoot: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        @Bindable var model = model
        ZStack {
            switch model.account.phase {
            case .starting:
                Platform.background
            case .signedOut, .signingIn:
                SignInView()
            case .ready:
                MainView()
            }
        }
        .notice(model, bottom: 24)
        .sheet(item: $model.editing) { EditorView(state: $0).environment(model) }
        .onChange(of: model.account.phase) { _, phase in
            if phase != .ready {
                board.quick = nil
                board.recovered = nil
                board.query = ""
                model.editing = nil
            }
        }
        .task { Tour.start(model: model, board: board) }
    }
}

/// The calendars beside the days: the month to pick a day and the calendars to show, then the
/// day, the week or the month, and the open event in the inspector.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @FocusState private var gridFocused: Bool

    var body: some View {
        @Bindable var board = board
        NavigationSplitView {
            VStack(spacing: 0) {
                Sidebar()
                if let draft = board.recovered {
                    HStack {
                        Button {
                            board.recovered = nil
                            model.editing = draft
                        } label: {
                            Label(L("Resume draft"), systemImage: "square.and.pencil")
                        }
                        .help(draft.title)
                        Spacer()
                        Button { board.recovered = nil } label: {
                            Image(systemName: "xmark.circle")
                        }
                        .accessibilityLabel(L("Discard"))
                    }
                    .buttonStyle(.borderless)
                    .padding()
                }
                AccountButton()
                    .padding([.horizontal, .bottom], 8)
            }
            .navigationSplitViewColumnWidth(min: 270, ideal: 290, max: 380)
        } detail: {
            Group {
                if board.hasQuery {
                    SearchResults()
                } else {
                    switch board.span {
                    case .day, .week, .threeDays:
                        TimeGrid(days: board.days(model))
                    case .schedule:
                        Schedule()
                    case .month:
                        MonthGrid(weeks: board.weeks(model), month: Calendar.current.component(.month, from: model.day))
                    }
                }
            }
            .background(Look.canvas)
            .overlay {
                if let error = model.events.error, nothingShown {
                    ContentUnavailableView(L("Could not load the events."), systemImage: "exclamationmark.triangle", description: Text(error))
                }
            }
            .focusable()
            .focusEffectDisabled()
            .focused($gridFocused)
            .onKeyPress(keys: [.upArrow, .downArrow, .leftArrow, .rightArrow, .return, .delete, .deleteForward, .escape]) { press in
                key(press.key) ? .handled : .ignored
            }
            .inspector(isPresented: Binding(
                get: { model.selected != nil },
                set: { if !$0 { model.selected = nil } }
            )) {
                Inspector()
                    .inspectorColumnWidth(min: 300, ideal: 340, max: 480)
            }
        }
        .navigationTitle(board.title(model))
        .navigationSubtitle(board.subtitle(model))
        .toolbar {
            ToolbarItem(placement: .principal) {
                ViewThatFits(in: .horizontal) {
                    spanPicker.pickerStyle(.segmented).fixedSize()
                    spanPicker.pickerStyle(.menu).fixedSize()
                }
            }
            ToolbarItemGroup(placement: .primaryAction) {
                if model.events.loading {
                    ProgressView().controlSize(.small)
                }
                StepControl(previous: L("Previous"), today: L("Today"), next: L("Next")) { offset in
                    if offset == 0 { model.go(to: .now) } else { board.step(offset, model) }
                }
                .fixedSize()
                Button {
                    model.create()
                } label: {
                    Label(L("New event"), systemImage: "plus")
                }
            }
        }
        .searchable(text: $board.query, isPresented: $board.searching, placement: .toolbar, prompt: L("Search"))
        .onChange(of: board.hasQuery) { _, active in
            if active {
                model.selected = nil
            } else {
                board.searchEnded(model)
            }
        }
        .onChange(of: model.scrolls) { board.leaveSearch() }
        .onSubmit(of: .search) {
            if let first = board.results(model).first { board.reveal(first, model) }
        }
        .confirmationDialog(L("Change which events?"), isPresented: Binding(
            get: { board.pending != nil },
            set: { if !$0 { board.pending = nil } }
        ), titleVisibility: .visible) {
            if let state = board.pending {
                if !state.repeatChanged {
                    Button(L("This event")) { model.save(state, scope: .one) }
                }
                Button(L("This and following events")) { model.save(state, scope: .following) }
                Button(L("All events")) { model.save(state, scope: .all) }
            }
            Button(L("Cancel"), role: .cancel) {}
        }
        .onChange(of: model.selected) { _, key in
            model.open(key)
            if key != nil && !board.searching { gridFocused = true }
        }
        .onChange(of: model.event?.loading) { board.applyMove(model) }
        .onChange(of: model.event?.row.key) { board.applyMove(model) }
        .onChange(of: model.shownWorkspace) { model.selected = nil }
        .onChange(of: board.span) {
            board.dismissQuick()
        }
        .onAppear { gridFocused = true }
        .task(id: rangeKey) {
            let range = board.range(model)
            model.load(from: range.from, to: range.to)
        }
    }

    /// The lists stand empty when their dates did not load; the grids only when nothing did.
    private var nothingShown: Bool {
        if board.hasQuery { return board.results(model).isEmpty }
        return board.span == .schedule ? board.visibleRows(model).isEmpty : model.events.items.isEmpty
    }

    private var spanPicker: some View {
        @Bindable var board = board
        return Picker(L("View"), selection: $board.span) {
            Text(L("Day")).tag(Span.day)
            Text(L("Three days")).tag(Span.threeDays)
            Text(L("Week")).tag(Span.week)
            Text(L("Month")).tag(Span.month)
            Text(L("Schedule")).tag(Span.schedule)
        }
        .labelsHidden()
    }

    private var rangeKey: String {
        let range = board.range(model)
        return Days.key(range.from) + Days.key(range.to)
    }

    /// The arrows go through the shown events, Return edits the selected one, Delete asks to
    /// remove it and Escape lets it go.
    private func key(_ key: KeyEquivalent) -> Bool {
        guard !board.hasQuery, board.quick == nil else { return false }
        let event = model.event.flatMap { $0.row.key == model.selected ? $0 : nil }
        switch key {
        case .upArrow, .downArrow, .leftArrow, .rightArrow:
            let rows = board.visibleRows(model)
            guard !rows.isEmpty else { return false }
            let forward = key == .downArrow || key == .rightArrow
            if let at = rows.firstIndex(where: { $0.key == model.selected }) {
                model.selected = rows[min(max(at + (forward ? 1 : -1), 0), rows.count - 1)].key
            } else {
                model.selected = (forward ? rows.first : rows.last)?.key
            }
            return true
        case .return:
            guard let event, !event.loading else { return false }
            model.edit(event)
            return true
        case .delete, .deleteForward:
            guard event != nil else { return false }
            board.asksDelete = true
            return true
        case .escape:
            guard model.selected != nil else { return false }
            model.selected = nil
            return true
        default:
            return false
        }
    }
}

/// The workspace shown, a month to pick a day, and the calendars to show.
struct Sidebar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MiniMonth()
                if model.demo {
                    Label(L("Demo · Changes reset when you quit."), systemImage: "info.circle")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                }
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(sections, id: \.workspace) { section in
                        if sections.count > 1 {
                            Text(section.name)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 6)
                                .padding(.top, 10)
                                .padding(.bottom, 2)
                        }
                        switch section.state {
                        case .unavailable:
                            note(L("Calendar is not available in this workspace."))
                        case .loading where section.calendars.isEmpty:
                            ProgressView().controlSize(.small).padding(6)
                        case .failed where section.calendars.isEmpty:
                            note(L("Could not load the calendars."))
                        default:
                            ForEach(section.calendars, id: \.id) { calendar in
                                SidebarCalendar(calendar: calendar)
                            }
                        }
                    }
                    if sections.flatMap(\.calendars).contains(where: \.hidden) {
                        Button(L("Show all")) { model.showOnly(nil) }
                            .buttonStyle(.link)
                            .padding(.horizontal, 6)
                            .padding(.top, 8)
                    }
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 10)
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.callout)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
    }

    /// The calendars of the workspace shown alone, or of all of them.
    private var sections: [CalendarSection] {
        model.calendars.sections.filter { section in model.shownWorkspace.map { $0 == section.workspace } ?? true }
    }
}

/// A calendar with a box in its colour that shows it or hides it; the colour is in the menu.
private struct SidebarCalendar: View {
    @Environment(AppModel.self) private var model
    let calendar: CalendarView

    var body: some View {
        let color = Color(hex: calendar.color)
        Button {
            if !calendar.hidden, model.event?.row.workspace == calendar.workspace, model.event?.row.calendar == calendar.id {
                model.selected = nil
            }
            model.engine.setHidden(workspace: calendar.workspace, calendar: calendar.id, hidden: !calendar.hidden)
        } label: {
            HStack(spacing: 9) {
                RoundedRectangle(cornerRadius: 4)
                    .fill(calendar.hidden ? Color.clear : color)
                    .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(color, lineWidth: 1.5))
                    .overlay {
                        if !calendar.hidden {
                            Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                        }
                    }
                    .frame(width: 14, height: 14)
                Text(calendar.name).lineLimit(1)
                Spacer(minLength: 4)
                if !calendar.own {
                    Text(calendar.accountName)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(height: 28)
            .padding(.horizontal, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu { CalendarMenu(calendar: calendar) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(calendar.hidden ? [] : .isSelected)
    }
}

/// A month to pick a day from, with the days shown marked and today in a circle. Its arrows look
/// at other months without changing the days shown.
private struct MiniMonth: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @State private var month: Date?

    var body: some View {
        let first = month ?? Calendar.current.dateInterval(of: .month, for: model.day)?.start ?? model.day
        var weeks = Board.weeks(of: first, from: model.prefs.weekStart)
        while weeks.count < 6, let last = weeks.last?.last {
            weeks.append((1...7).map { Days.add($0, to: last) })
        }
        let shown = Set(board.span == .month ? [] : board.days(model).map(Days.key))
        let today = Days.key(.now)
        let inMonth = Calendar.current.component(.month, from: first)
        return VStack(spacing: 2) {
            HStack {
                Text(first.formatted(.dateTime.month(.wide).year())).font(.headline)
                Spacer()
                Button {
                    month = Calendar.current.date(byAdding: .month, value: -1, to: first)
                } label: {
                    Image(systemName: "chevron.left")
                }
                .accessibilityLabel(L("Previous"))
                Button {
                    month = Calendar.current.date(byAdding: .month, value: 1, to: first)
                } label: {
                    Image(systemName: "chevron.right")
                }
                .accessibilityLabel(L("Next"))
            }
            .buttonStyle(.borderless)
            .padding(.horizontal, 6)
            .padding(.bottom, 4)
            HStack(spacing: 0) {
                ForEach(weeks[0], id: \.self) { day in
                    Text(day.formatted(.dateTime.weekday(.narrow)))
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                }
            }
            ForEach(weeks, id: \.self) { week in
                let marked = week.map { shown.contains(Days.key($0)) }
                HStack(spacing: 0) {
                    ForEach(Array(week.enumerated()), id: \.element) { index, day in
                        let key = Days.key(day)
                        Button {
                            model.go(to: day)
                        } label: {
                            Text(day.formatted(.dateTime.day()))
                                .font(.system(size: 12, weight: key == today ? .bold : .regular))
                                .monospacedDigit()
                                .foregroundStyle(key == today ? Color.white : Calendar.current.component(.month, from: day) == inMonth ? Color.primary : Color.secondary)
                                .frame(width: 24, height: 24)
                                .background(key == today ? Color.accentColor : .clear, in: Circle())
                                .frame(maxWidth: .infinity)
                                .background {
                                    if marked[index] {
                                        UnevenRoundedRectangle(
                                            topLeadingRadius: index == 0 || !marked[index - 1] ? 7 : 0,
                                            bottomLeadingRadius: index == 0 || !marked[index - 1] ? 7 : 0,
                                            bottomTrailingRadius: index == 6 || !marked[index + 1] ? 7 : 0,
                                            topTrailingRadius: index == 6 || !marked[index + 1] ? 7 : 0
                                        )
                                        .fill(Color.accentColor.opacity(0.12))
                                    }
                                }
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(day.formatted(date: .complete, time: .omitted))
                    }
                }
            }
        }
        .onChange(of: model.day) { month = nil }
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 16) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
            Text(L("Welcome to Calendar"))
                .font(.largeTitle.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The calendars of all your workspaces in one place."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let problem = model.account.problem {
                Text(problem).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text(L("Signing in …")).foregroundStyle(.secondary)
                }
                .frame(height: 40)
            } else {
                Button(L("Sign in with OpenBase.one")) { model.signIn() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .frame(height: 40)
            }
        }
        .padding(32)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Platform.background)
    }
}

/// Back, today and forward as one control, as in the system's Calendar. A SwiftUI ControlGroup
/// in the toolbar drew three separate bezels with a text button between the arrows.
private struct StepControl: NSViewRepresentable {
    let previous: String
    let today: String
    let next: String
    let step: (Int) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(step: step) }

    func makeNSView(context: Context) -> NSSegmentedControl {
        let control = NSSegmentedControl(
            labels: ["", today, ""],
            trackingMode: .momentary,
            target: context.coordinator,
            action: #selector(Coordinator.click(_:))
        )
        update(control)
        return control
    }

    func updateNSView(_ control: NSSegmentedControl, context: Context) {
        context.coordinator.step = step
        update(control)
    }

    private func update(_ control: NSSegmentedControl) {
        control.setImage(NSImage(systemSymbolName: "chevron.left", accessibilityDescription: previous), forSegment: 0)
        control.setLabel(today, forSegment: 1)
        control.setImage(NSImage(systemSymbolName: "chevron.right", accessibilityDescription: next), forSegment: 2)
        control.setToolTip(previous, forSegment: 0)
        control.setToolTip(next, forSegment: 2)
    }

    @MainActor
    final class Coordinator: NSObject {
        var step: (Int) -> Void

        init(step: @escaping (Int) -> Void) { self.step = step }

        @objc func click(_ sender: NSSegmentedControl) {
            step(sender.selectedSegment - 1)
        }
    }
}
