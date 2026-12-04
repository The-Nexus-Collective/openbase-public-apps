import SwiftUI

/// A new event in a popover at the time picked: the title first, then when, how it repeats and
/// reminds, guests, place and video. More options opens the full editor with what was typed.
struct QuickEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        if let state = board.quick {
            QuickForm(start: state)
        }
    }
}

/// Keeps its own copy of the new event and hands every change to the board, so the grid draws it
/// as it changes; the popover may outlive the board's copy while it closes.
private struct QuickForm: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board
    @State private var draft: EditorState
    @State private var guest = ""
    @FocusState private var titleFocused: Bool

    private static let timedReminders: [UInt32] = [0, 5, 10, 15, 30, 60, 120, 1440]
    private static let allDayReminders: [UInt32] = [0, 1440, 2880, 10080]

    init(start: EditorState) {
        _draft = State(initialValue: start)
    }

    private var state: EditorState { draft }

    private var edit: Binding<EditorState> {
        Binding(
            get: { draft },
            set: {
                draft = $0
                if board.quick != nil { board.quick = $0 }
            }
        )
    }

    /// Guests need a calendar that sends invitations.
    private var calendars: [CalendarView] {
        let all = model.engine.writable()
        return state.guests.isEmpty ? all : all.filter(\.canSend)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    TextField(L("New event"), text: edit.title)
                        .textFieldStyle(.plain)
                        .font(.system(size: 20, weight: .semibold))
                        .focused($titleFocused)
                    calendarMenu
                }
                Divider()
                whenRow
                HStack(spacing: 8) {
                    Image(systemName: "repeat").foregroundStyle(.secondary).frame(width: 16)
                    repeatPicker.frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "bell").foregroundStyle(.secondary).frame(width: 16).padding(.leading, 4)
                    reminderPicker.frame(maxWidth: .infinity, alignment: .leading)
                }
                Divider()
                HStack(spacing: 10) {
                    Image(systemName: "person.badge.plus").foregroundStyle(.secondary).frame(width: 16)
                    VStack(alignment: .leading, spacing: 4) {
                        TextField(L("Add guests by email"), text: $guest)
                            .textFieldStyle(.plain)
                            .onSubmit(invite)
                        if !state.guests.isEmpty {
                            Text(state.guests.map { $0.name.isEmpty ? $0.address : $0.name }.joined(separator: ", "))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                    }
                }
                HStack(spacing: 10) {
                    Image(systemName: "mappin.and.ellipse").foregroundStyle(.secondary).frame(width: 16)
                    TextField(L("Location"), text: edit.location)
                        .textFieldStyle(.plain)
                }
                Toggle(isOn: edit.video) {
                    Label(state.video ? L("Video meeting") : L("Add video meeting"), systemImage: state.video ? "video.fill" : "video.badge.plus")
                }
                .toggleStyle(.button)
                .tint(.accentColor)
            }
            .padding(.horizontal, 20)
            .padding(.top, 18)
            .padding(.bottom, 14)
            Divider()
            HStack(spacing: 8) {
                Button(L("More options …")) {
                    board.quick = draft
                    board.moreOptions(model)
                }
                    .buttonStyle(.link)
                    .font(.callout)
                Spacer()
                Button(L("Cancel")) {
                    board.quick = nil
                    board.anchor = nil
                }
                .keyboardShortcut(.cancelAction)
                Button(L("Add"), action: add)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!state.valid)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .background(.quaternary.opacity(0.4))
        }
        .frame(width: 420)
        .task {
            try? await Task.sleep(for: .milliseconds(50))
            titleFocused = true
        }
    }

    private var calendarMenu: some View {
        let current = calendars.first { $0.workspace == state.workspace && $0.id == state.calendar }
        return Menu {
            ForEach(calendars, id: \.self) { calendar in
                Button {
                    edit.wrappedValue.workspace = calendar.workspace
                    edit.wrappedValue.calendar = calendar.id
                } label: {
                    Label {
                        Text(model.multipleWorkspaces ? L("%1$@ · %2$@", calendar.name, model.workspaceName(calendar.workspace)) : calendar.name)
                    } icon: {
                        Platform.swatch(calendar.color, picked: calendar == current)
                    }
                }
            }
        } label: {
            Label {
                Text(current?.name ?? L("Calendar"))
            } icon: {
                Platform.swatch(current?.color ?? "#039BE5", picked: false)
            }
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
        .accessibilityLabel(L("Calendar"))
    }

    private var whenRow: some View {
        HStack(spacing: 8) {
            Image(systemName: "calendar").foregroundStyle(.secondary).frame(width: 16)
            DatePicker(L("Starts"), selection: edit.start, displayedComponents: state.allDay ? .date : [.date, .hourAndMinute])
                .labelsHidden()
                .datePickerStyle(.field)
                .onChange(of: state.start) { old, new in
                    edit.wrappedValue.end = state.end.addingTimeInterval(new.timeIntervalSince(old))
                }
            Text("→").foregroundStyle(.secondary)
            DatePicker(L("Ends"), selection: edit.end, in: state.start..., displayedComponents: state.allDay ? .date : .hourAndMinute)
                .labelsHidden()
                .datePickerStyle(.field)
            if !state.allDay {
                Text(Duration.seconds(max(0, state.end.timeIntervalSince(state.start))).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated)))
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            Toggle(L("All day"), isOn: edit.allDay)
                .toggleStyle(.checkbox)
                .fixedSize()
        }
    }

    private var repeatPicker: some View {
        Picker(L("Repeat"), selection: edit.rule) {
            Text(L("Never")).tag(RepeatRule?.none)
            ForEach(RepeatRule.presets(for: state.start), id: \.self) { rule in
                Text(repeatText(rule, start: state.start)).tag(RepeatRule?.some(rule))
            }
        }
        .labelsHidden()
        .accessibilityLabel(L("Repeat"))
    }

    private var reminderPicker: some View {
        let offered = state.allDay ? Self.allDayReminders : Self.timedReminders
        let choices = state.reminders.first.map { offered.contains($0) ? offered : [$0] + offered } ?? offered
        return Picker(L("Reminder"), selection: Binding<UInt32?>(
            get: { state.reminders.first },
            set: { edit.wrappedValue.reminders = $0.map { [$0] } ?? [] }
        )) {
            Text(L("None")).tag(UInt32?.none)
            ForEach(choices, id: \.self) { minutes in
                Text(reminderText(minutes)).tag(UInt32?.some(minutes))
            }
        }
        .labelsHidden()
        .accessibilityLabel(L("Reminder"))
    }

    private func invite() {
        if edit.wrappedValue.invite(GuestDraft(address: guest, name: "", optional: false), calendars: model.engine.writable()) { guest = "" }
    }

    private func add() {
        if !guest.isEmpty { invite() }
        guard state.valid else { return }
        board.quick = draft
        board.addQuick(model)
    }
}
