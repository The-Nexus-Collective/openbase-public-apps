import SwiftUI

/// A new event or the change of one. A change of a repeating event asks which occurrences it
/// is for before it goes out.
struct EditorView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var state: EditorState
    @State private var guest = ""
    @State private var asksScope = false
    @FocusState private var typingGuest: Bool

    private static let reminders: [UInt32] = [0, 5, 10, 15, 30, 60, 120, 1440, 10080]

    init(state: EditorState) {
        _state = State(initialValue: state)
    }

    /// New events go into any calendar; a change stays in the workspace of the event.
    private var calendars: [CalendarView] {
        let all = model.engine.writable()
        return state.isNew ? all : all.filter { $0.workspace == state.workspace }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(L("Title"), text: $state.title)
                        .font(.title3)
                    TextField(L("Location"), text: $state.location)
                }
                Section {
                    Toggle(L("All day"), isOn: $state.allDay)
                    DatePicker(L("Starts"), selection: $state.start, displayedComponents: state.allDay ? .date : [.date, .hourAndMinute])
                        .onChange(of: state.start) { old, new in
                            state.end = state.end.addingTimeInterval(new.timeIntervalSince(old))
                        }
                    DatePicker(L("Ends"), selection: $state.end, in: state.start..., displayedComponents: state.allDay ? .date : [.date, .hourAndMinute])
                    Picker(L("Repeat"), selection: $state.repeats) {
                        Text(state.customRepeat ? L("Repeats") : L("Never")).tag(Frequency?.none)
                        ForEach([Frequency.daily, .weekly, .monthly, .yearly], id: \.self) { frequency in
                            Text(frequencyText(frequency)).tag(Optional(frequency))
                        }
                    }
                }
                Section {
                    Picker(L("Calendar"), selection: Binding(
                        get: { CalendarChoice(workspace: state.workspace, id: state.calendar) },
                        set: { state.workspace = $0.workspace; state.calendar = $0.id }
                    )) {
                        ForEach(calendars, id: \.self) { calendar in
                            Text(calendarLabel(calendar)).tag(CalendarChoice(workspace: calendar.workspace, id: calendar.id))
                        }
                    }
                    Picker(L("Reminder"), selection: $state.reminder) {
                        Text(L("None")).tag(UInt32?.none)
                        ForEach(Self.reminders, id: \.self) { minutes in
                            Text(reminderText(minutes)).tag(Optional(minutes))
                        }
                    }
                    Toggle(L("Video meeting"), isOn: $state.video)
                }
                Section(L("Guests")) {
                    ForEach(state.guests, id: \.self) { address in
                        Text(address)
                    }
                    .onDelete { state.guests.remove(atOffsets: $0) }
                    TextField(L("Add guest"), text: $guest)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.emailAddress)
                        .focused($typingGuest)
                        .onSubmit { add(guest) }
                        .onChange(of: guest) { _, query in
                            model.engine.suggest(workspace: workspace, query: query)
                        }
                    if typingGuest && !guest.isEmpty {
                        ForEach(model.suggestions.filter { !state.guests.contains($0.address) }, id: \.address) { person in
                            Button {
                                add(person.address)
                            } label: {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(person.name.isEmpty ? person.address : person.name).foregroundStyle(.primary)
                                    if !person.name.isEmpty {
                                        Text(person.address).font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                }
                Section(L("Notes")) {
                    TextField(L("Notes"), text: $state.notes, axis: .vertical)
                        .lineLimit(3...12)
                }
            }
            .navigationTitle(state.isNew ? L("New event") : L("Edit event"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(state.isNew ? L("Add") : L("Save")) {
                        if !guest.isEmpty { add(guest) }
                        if state.recurring { asksScope = true } else { model.save(state, scope: .one) }
                    }
                    .disabled(!state.valid)
                }
            }
            .confirmationDialog(L("Change which events?"), isPresented: $asksScope, titleVisibility: .visible) {
                Button(L("This event")) { model.save(state, scope: .one) }
                Button(L("This and following events")) { model.save(state, scope: .following) }
                Button(L("All events")) { model.save(state, scope: .all) }
                Button(L("Cancel"), role: .cancel) {}
            }
        }
        .interactiveDismissDisabled(state.isNew && !state.title.isEmpty)
    }

    /// Guests are looked up in the workspace of the chosen calendar.
    private var workspace: String { state.workspace }

    private func calendarLabel(_ calendar: CalendarView) -> String {
        guard model.multipleWorkspaces else { return calendar.name }
        return L("%1$@ · %2$@", calendar.name, model.workspaceName(calendar.workspace))
    }

    private func add(_ text: String) {
        let address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard address.contains("@"), !state.guests.contains(address) else { return }
        state.guests.append(address)
        guest = ""
    }
}

private struct CalendarChoice: Hashable {
    let workspace: String
    let id: String
}
