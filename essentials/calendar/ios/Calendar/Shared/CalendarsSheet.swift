import SwiftUI

/// The calendars of every workspace, each to show or hide in the combined view, with its colour.
struct CalendarsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    private var all: [CalendarView] { model.calendars.sections.flatMap(\.calendars) }

    var body: some View {
        NavigationStack {
            List {
                if all.contains(where: \.hidden) {
                    Section {
                        Button(L("Show all")) { model.showOnly(nil) }
                    }
                }
                ForEach(model.calendars.sections, id: \.workspace) { section in
                    Section {
                        switch section.state {
                        case .unavailable:
                            Text(L("Calendar is not available in this workspace."))
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        case .loading where section.calendars.isEmpty:
                            ProgressView()
                        case .failed where section.calendars.isEmpty:
                            Text(L("Could not load the calendars."))
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        default:
                            ForEach(section.calendars, id: \.id) { calendar in
                                CalendarRow(calendar: calendar)
                            }
                        }
                    } header: {
                        Text(section.name)
                    }
                }
                if !model.demo {
                    Section {
                        Button {
                            model.addWorkspace()
                        } label: {
                            Label(L("Add workspace"), systemImage: "plus")
                        }
                    }
                }
                Section {
                    NavigationLink {
                        SettingsView()
                    } label: {
                        Label(L("Settings"), systemImage: "gearshape")
                    }
                }
                Section {
                    Button(L("Sign out"), role: .destructive) {
                        dismiss()
                        model.engine.signOut()
                    }
                } footer: {
                    if !model.account.email.isEmpty {
                        Text(L("Signed in as %@", model.account.email))
                    }
                }
            }
            .navigationTitle(L("Calendars"))
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) { dismiss() }
                }
            }
        }
        // The sheet covers the window's own notice, and a workspace that could not be added says so.
        .notice(model, bottom: 24)
    }
}

/// One calendar to show or hide, with its colour; its menu shows it alone or picks a colour.
struct CalendarRow: View {
    @Environment(AppModel.self) private var model
    let calendar: CalendarView

    var body: some View {
        HStack(spacing: 10) {
            Menu {
                CalendarColours(calendar: calendar)
            } label: {
                Circle()
                    .fill(Color(hex: calendar.color))
                    .frame(width: 14, height: 14)
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .accessibilityLabel(L("Colour"))
            Toggle(isOn: Binding(
                get: { !calendar.hidden },
                set: { model.engine.setHidden(workspace: calendar.workspace, calendar: calendar.id, hidden: !$0) }
            )) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(calendar.name)
                    if !calendar.own {
                        Text(calendar.accountName)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .tint(Color(hex: calendar.color))
            Menu {
                CalendarMenu(calendar: calendar)
            } label: {
                Label(L("More"), systemImage: "ellipsis.circle").labelStyle(.iconOnly)
            }
            .buttonStyle(.borderless)
        }
        .contextMenu { CalendarMenu(calendar: calendar) }
    }
}

/// What a calendar's context menu offers: it alone, and its colour.
struct CalendarMenu: View {
    @Environment(AppModel.self) private var model
    let calendar: CalendarView

    var body: some View {
        Button {
            model.showOnly(calendar)
        } label: {
            Label(L("Display this only"), systemImage: "eye")
        }
        Menu {
            CalendarColours(calendar: calendar)
        } label: {
            Label(L("Colour"), systemImage: "paintpalette")
        }
    }
}

/// The palette's colours for a calendar, the one it has ticked.
struct CalendarColours: View {
    @Environment(AppModel.self) private var model
    let calendar: CalendarView

    var body: some View {
        ForEach(Array(model.engine.palette().enumerated()), id: \.offset) { index, colour in
            Button {
                model.engine.setColor(workspace: calendar.workspace, calendar: calendar.id, color: colour)
            } label: {
                Label {
                    Text(L("Colour %@", String(index + 1)))
                } icon: {
                    Platform.swatch(colour, picked: colour.lowercased() == calendar.color.lowercased())
                }
            }
        }
    }
}

extension AppModel {
    /// Shows the one calendar and hides every other, of every workspace; none shows them all.
    func showOnly(_ kept: CalendarView?) {
        for calendar in calendars.sections.flatMap(\.calendars) {
            let hidden = kept.map { !($0.workspace == calendar.workspace && $0.id == calendar.id) } ?? false
            if calendar.hidden != hidden {
                engine.setHidden(workspace: calendar.workspace, calendar: calendar.id, hidden: hidden)
            }
        }
    }
}

/// The person’s calendar settings, the same in every workspace and in the browser, and where video
/// meetings open first on this device.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(MeetingsOpenIn.key, store: Host.defaults) private var openIn = MeetingsOpenIn.meet

    private static let durations: [UInt32] = [15, 30, 45, 60, 90, 120]
    private static let reminders: [Int32] = [-1, 0, 5, 10, 15, 30, 60, 120, 1440]

    var body: some View {
        let prefs = model.prefs
        Form {
            Section {
                Picker(L("Start week on"), selection: Binding(
                    get: { prefs.weekStart },
                    set: { set(PrefsPatch(weekStart: $0, duration: nil, video: nil, declined: nil, reminder: nil)) }
                )) {
                    Text(weekdayName(1)).tag(WeekStart.monday)
                    Text(weekdayName(0)).tag(WeekStart.sunday)
                    Text(weekdayName(6)).tag(WeekStart.saturday)
                }
                Toggle(L("Show declined events"), isOn: Binding(
                    get: { prefs.declined },
                    set: { set(PrefsPatch(weekStart: nil, duration: nil, video: nil, declined: $0, reminder: nil)) }
                ))
            }
            Section {
                Picker(L("Default event duration"), selection: Binding(
                    get: { prefs.duration },
                    set: { set(PrefsPatch(weekStart: nil, duration: $0, video: nil, declined: nil, reminder: nil)) }
                )) {
                    ForEach(Array(Set(Self.durations + [prefs.duration])).sorted(), id: \.self) { minutes in
                        Text(durationText(minutes)).tag(minutes)
                    }
                }
                Picker(L("Default notification"), selection: Binding(
                    get: { prefs.reminder.map(Int32.init) ?? -1 },
                    set: { set(PrefsPatch(weekStart: nil, duration: nil, video: nil, declined: nil, reminder: $0)) }
                )) {
                    ForEach(Array(Set(Self.reminders + [prefs.reminder.map(Int32.init) ?? -1])).sorted(), id: \.self) { minutes in
                        Text(minutes < 0 ? L("None") : reminderText(UInt32(minutes))).tag(minutes)
                    }
                }
                Toggle(L("Events with guests get a video meeting automatically"), isOn: Binding(
                    get: { prefs.video },
                    set: { set(PrefsPatch(weekStart: nil, duration: nil, video: $0, declined: nil, reminder: nil)) }
                ))
            } footer: {
                Text(L("Notifications arrive on your devices."))
            }
            Section {
                Picker(L("Open video meetings in"), selection: $openIn) {
                    Text(L("Meet app")).tag(MeetingsOpenIn.meet)
                    Text(L("Browser")).tag(MeetingsOpenIn.browser)
                }
            } footer: {
                Text(L("If it can’t open there, the other one opens. Only on this device."))
            }
            Section {
                LabeledContent(L("Time zone"), value: TimeZone.current.localizedName(for: .generic, locale: .current) ?? TimeZone.current.identifier)
            }
        }
        .navigationTitle(L("Settings"))
        .inlineTitle()
    }

    private func set(_ patch: PrefsPatch) {
        model.engine.setPrefs(patch: patch)
    }

    private func durationText(_ minutes: UInt32) -> String {
        let format = DateComponentsFormatter()
        format.unitsStyle = .full
        format.allowedUnits = [.hour, .minute]
        return format.string(from: TimeInterval(minutes) * 60) ?? String(minutes)
    }
}
