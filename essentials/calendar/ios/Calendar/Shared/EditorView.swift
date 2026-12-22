import SwiftUI

/// A new event or the change of one. A change of a repeating event asks which occurrences it
/// is for before it goes out. For an invitation only the person's own reminders change.
struct EditorView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var state: EditorState
    @State private var guestError: String?
    @State private var asksDiscard = false
    private let initial: EventDraft
    private let fromQuickEditor: Bool
    @State private var asksScope = false
    @State private var customRepeat = false
    @FocusState private var typingGuest: Bool

    #if os(macOS)
    private static let zones = Set(TimeZone.knownTimeZoneIdentifiers.compactMap(TimeZone.init(identifier:)) + [.current, .gmt])
        .sorted { $0.identifier.localizedStandardCompare($1.identifier) == .orderedAscending }
    #endif

    private static let timedReminders: [UInt32] = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080]
    private static let allDayReminders: [UInt32] = [0, 1440, 2880, 10080]

    init(state: EditorState) {
        _state = State(initialValue: state)
        initial = state.draft(scope: .all)
        fromQuickEditor = state.mode == .new && (!state.title.isEmpty || !state.location.isEmpty || !state.guests.isEmpty)
    }

    private var changed: Bool {
        fromQuickEditor || !state.pendingGuest.isEmpty || state.draft(scope: .all) != initial
    }

    private var readOnly: Bool { state.mode == .reminders }

    /// New events go into any calendar; a change stays in the workspace of the event, and an
    /// event with guests in its calendar. Guests need a calendar that sends invitations.
    private var calendars: [CalendarView] {
        let all = model.engine.writable()
        let fitting = state.isNew ? all : all.filter { $0.workspace == state.workspace }
        return state.guests.isEmpty ? fitting : fitting.filter { $0.canSend || ($0.workspace == state.workspace && $0.id == state.calendar) }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                editorForm
                    .onChange(of: guestError) { _, error in
                        if error != nil { proxy.scrollTo("guest", anchor: .center) }
                    }
            }
            .navigationTitle(title)
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) {
                        if changed { asksDiscard = true } else { dismiss() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(state.isNew ? L("Add") : L("Save")) {
                        if !commitGuest() { return }
                        if state.recurring && !readOnly { asksScope = true } else { model.save(state, scope: .all) }
                    }
                    .disabled(!state.valid)
                }
            }
            .confirmationDialog(L("Change which events?"), isPresented: $asksScope, titleVisibility: .visible) {
                if !state.repeatChanged {
                    Button(L("This event")) { model.save(state, scope: .one) }
                }
                Button(L("This and following events")) { model.save(state, scope: .following) }
                Button(L("All events")) { model.save(state, scope: .all) }
                Button(L("Cancel"), role: .cancel) {}
            }
            .confirmationDialog(L("Discard changes?"), isPresented: $asksDiscard, titleVisibility: .visible) {
                Button(L("Discard"), role: .destructive) { dismiss() }
                Button(L("Cancel"), role: .cancel) {}
            }
            .sheet(isPresented: $customRepeat) {
                CustomRepeatView(rule: state.rule ?? RepeatRule(frequency: .weekly, byDay: [RepeatRule.code(of: state.repeatDay)]), start: state.repeatDay) {
                    state.rule = $0
                }
            }
            .task(id: busyQuestion) { askBusy() }
        }
        .sheetSize(width: 520, height: 640)
        .disabled(model.saving)
        .interactiveDismissDisabled(model.saving || changed)
        .safeAreaInset(edge: .top) {
            if model.saving { ProgressView() }
            if let error = model.saveError {
                Text(error).font(.callout).foregroundStyle(.red).padding().background(.regularMaterial)
            }
        }
    }

    private var editorForm: some View {
        Form {
            if readOnly {
                Section {
                    Text(L("Only the organizer can change this event. You can set your own reminders."))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            Section {
                TextField(L("Title"), text: $state.title)
                    .font(.title3)
                TextField(L("Location"), text: $state.location)
            }
            .disabled(readOnly)
            Section {
                Toggle(L("All day"), isOn: $state.allDay)
                DatePicker(L("Starts"), selection: Binding(get: { state.start }, set: { state.moveStart(to: $0) }),
                           displayedComponents: state.allDay ? .date : [.date, .hourAndMinute])
                DatePicker(L("Ends"), selection: $state.end, in: state.start..., displayedComponents: state.allDay ? .date : [.date, .hourAndMinute])
                if !state.allDay {
                    #if os(macOS)
                    Picker(L("Time zone"), selection: $state.zone) {
                        ForEach(Self.zones, id: \.self) { zone in
                            Text(zone.identifier.replacingOccurrences(of: "_", with: " ")).tag(zone)
                        }
                    }
                    #else
                    NavigationLink {
                        ZoneList(zone: $state.zone)
                    } label: {
                        LabeledContent(L("Time zone"), value: state.zone.identifier.replacingOccurrences(of: "_", with: " "))
                    }
                    #endif
                }
                if !state.valid { Text(L("End must be after start.")).foregroundStyle(.red) }
                repeatPicker
            }
            .environment(\.timeZone, state.allDay ? .current : state.zone)
            .disabled(readOnly)
            Section {
                Picker(L("Calendar"), selection: Binding(
                    get: { CalendarChoice(workspace: state.workspace, id: state.calendar) },
                    set: { state.workspace = $0.workspace; state.calendar = $0.id }
                )) {
                    ForEach(calendars, id: \.self) { calendar in
                        Text(calendarLabel(calendar)).tag(CalendarChoice(workspace: calendar.workspace, id: calendar.id))
                    }
                }
                .disabled(state.mode == .edit && state.hadGuests)
                Picker(L("Show as"), selection: $state.transparent) {
                    Text(L("Busy")).tag(false)
                    Text(L("Free")).tag(true)
                }
                Toggle(L("Video meeting"), isOn: $state.video)
            }
            .disabled(readOnly)
            remindersSection
            guestsSection
            Section(L("Notes")) {
                TextField(L("Notes"), text: $state.notes, axis: .vertical)
                    .lineLimit(3...12)
            }
            .disabled(readOnly)
        }
    }

    private var title: String {
        switch state.mode {
        case .new, .duplicate: L("New event")
        case .edit: L("Edit event")
        case .reminders: L("Reminders")
        }
    }

    // MARK: Repeat

    private var repeatPicker: some View {
        let presets = RepeatRule.presets(for: state.repeatDay)
        let current = state.rule
        return Picker(L("Repeat"), selection: Binding<RepeatChoice>(
            get: { current.map(RepeatChoice.rule) ?? .never },
            set: { choice in
                switch choice {
                case .never: state.rule = nil
                case .rule(let rule): state.rule = rule
                case .custom: customRepeat = true
                }
            }
        )) {
            Text(L("Never")).tag(RepeatChoice.never)
            ForEach(presets, id: \.self) { rule in
                Text(repeatText(rule, start: state.repeatDay)).tag(RepeatChoice.rule(rule))
            }
            if let current, !presets.contains(current) {
                Text(repeatText(current, start: state.repeatDay)).tag(RepeatChoice.rule(current))
            }
            Text(L("Custom …")).tag(RepeatChoice.custom)
        }
    }

    // MARK: Reminders

    private var remindersSection: some View {
        Section(L("Reminders")) {
            ForEach(Array(state.reminders.enumerated()), id: \.offset) { index, minutes in
                Picker(L("Reminder"), selection: Binding(
                    get: { minutes },
                    set: { state.reminders[index] = $0 }
                )) {
                    ForEach(Array(Set((state.allDay ? Self.allDayReminders : Self.timedReminders) + [minutes])).sorted(), id: \.self) { choice in
                        Text(reminderText(choice)).tag(choice)
                    }
                }
            }
            .onDelete { state.reminders.remove(atOffsets: $0) }
            if state.reminders.count < EditorState.maxReminders {
                Button {
                    state.reminders.append(state.allDay ? 1440 : state.reminders.isEmpty ? 10 : 60)
                } label: {
                    Label(L("Add reminder"), systemImage: "bell.badge")
                }
            }
        }
    }

    // MARK: Guests

    private var guestsSection: some View {
        Section {
            if conflicts > 0, let slot = suggestedSlot {
                Button(L("Guests available at %@", slot.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, timeZone: state.zone)))) {
                    state.moveStart(to: slot)
                }
            }
            ForEach(state.guests, id: \.address) { guest in
                GuestRow(guest: guest, availability: availability(of: guest.address), zone: state.zone)
                    .swipeActions {
                        if !readOnly {
                            Button(role: .destructive) {
                                state.guests.removeAll { $0.address == guest.address }
                            } label: {
                                Label(L("Remove"), systemImage: "trash")
                            }
                            Button {
                                toggleOptional(guest.address)
                            } label: {
                                Label(guest.optional ? L("Mark required") : L("Mark optional"), systemImage: "person.badge.clock")
                            }
                            .tint(.indigo)
                        }
                    }
                    .contextMenu {
                        if !readOnly {
                            Button(guest.optional ? L("Mark required") : L("Mark optional")) { toggleOptional(guest.address) }
                            Button(L("Remove"), role: .destructive) { state.guests.removeAll { $0.address == guest.address } }
                        }
                    }
            }
            if !readOnly {
                TextField(L("Add guest"), text: $state.pendingGuest)
                    .addressField()
                    .id("guest")
                    .focused($typingGuest)
                    .onSubmit { _ = commitGuest() }
                    .onChange(of: state.pendingGuest) { _, query in
                        guestError = nil
                        model.engine.suggest(workspace: state.workspace, query: query)
                    }
                if let guestError { Text(guestError).font(.callout).foregroundStyle(.red) }
                if typingGuest && !state.pendingGuest.isEmpty {
                    ForEach(model.suggestions.filter { s in !state.guests.contains { $0.address == s.address } }, id: \.address) { person in
                        Button {
                            add(GuestDraft(address: person.address, name: person.name, optional: false))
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
        } header: {
            HStack {
                Text(L("Guests"))
                Spacer()
                if conflicts > 0 {
                    Text(L("Busy guests: %@", String(conflicts)))
                        .foregroundStyle(.orange)
                }
            }
        } footer: {
            if state.guests.contains(where: { availability(of: $0.address)?.known == false }) {
                Text(L("External guests get the invitation by email."))
            }
        }
    }

    private func toggleOptional(_ address: String) {
        guard let at = state.guests.firstIndex(where: { $0.address == address }) else { return }
        state.guests[at].optional.toggle()
    }

    /// What decides whose busy times to ask for, and when.
    private var busyQuestion: String {
        guard !state.allDay, !readOnly else { return "" }
        return [state.workspace, state.guests.map(\.address).joined(separator: ","), String(state.start.seconds), String(state.end.seconds)].joined(separator: "|")
    }

    private func askBusy() {
        let addresses = busyQuestion.isEmpty ? [] : state.guests.map(\.address)
        let margin: TimeInterval = 12 * 3600
        model.engine.freeBusyFor(request: busyQuestion, workspace: state.workspace, addresses: addresses, from: state.start.addingTimeInterval(-margin).seconds, to: state.end.addingTimeInterval(margin).seconds)
    }

    private func availability(of address: String) -> Availability? {
        guard model.availabilityRequest == busyQuestion, !state.allDay, let found = model.availability.first(where: { $0.address == address.lowercased() }) else { return nil }
        guard found.known else { return Availability(known: false, clash: nil) }
        let (from, to) = (state.start.seconds, state.end.seconds)
        return Availability(known: true, clash: found.busy.first { $0.start < to && $0.end > from })
    }

    private var suggestedSlot: Date? {
        guard state.guests.allSatisfy({ availability(of: $0.address)?.known == true }) else { return nil }
        let commitments = model.events.items.filter {
            $0.key != state.key && !$0.transparent && !$0.cancelled && $0.response != "DECLINED"
        }.map { BusySpan(start: $0.start, end: $0.end) }
        let busy = commitments + model.availability.flatMap(\.busy)
        return nextGuestSlot(start: state.start.seconds, end: state.end.seconds, busy: busy).map(Date.init(seconds:))
    }

    private var conflicts: Int {
        state.guests.filter { availability(of: $0.address)?.clash != nil }.count
    }

    private func calendarLabel(_ calendar: CalendarView) -> String {
        guard model.multipleWorkspaces else { return calendar.name }
        return L("%1$@ · %2$@", calendar.name, model.workspaceName(calendar.workspace))
    }

    private func commitGuest() -> Bool {
        guard !state.pendingGuest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return true }
        return add(GuestDraft(address: state.pendingGuest, name: "", optional: false))
    }

    @discardableResult
    private func add(_ draft: GuestDraft) -> Bool {
        guard calendars.contains(where: { $0.workspace == state.workspace && $0.canSend }) else {
            guestError = L("Choose a calendar that can send invitations.")
            typingGuest = true
            return false
        }
        guard state.invite(draft, calendars: calendars) else {
            guestError = L("Enter a valid email address.")
            typingGuest = true
            return false
        }
        guestError = nil
        state.pendingGuest = ""
        return true
    }
}

struct Availability {
    let known: Bool
    let clash: BusySpan?
}

private struct GuestRow: View {
    let guest: GuestDraft
    let availability: Availability?
    let zone: TimeZone

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(guest.name.isEmpty ? guest.address : guest.name)
                let detail = [guest.name.isEmpty ? nil : guest.address, guest.optional ? L("Optional") : nil].compactMap { $0 }
                if !detail.isEmpty {
                    Text(detail.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let availability {
                if !availability.known {
                    Text(L("Availability unknown")).font(.caption).foregroundStyle(.secondary)
                } else if let clash = availability.clash {
                    Label(L("Busy at %@", spanText(clash)), systemImage: "clock.badge.exclamationmark")
                        .font(.caption)
                        .foregroundStyle(.orange)
                } else {
                    Label(L("Available"), systemImage: "checkmark.circle")
                        .font(.caption)
                        .foregroundStyle(.green)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func spanText(_ span: BusySpan) -> String {
        let style = Date.FormatStyle(date: .omitted, time: .shortened, timeZone: zone)
        return Date(seconds: span.start).formatted(style) + "–" + Date(seconds: span.end).formatted(style)
    }
}

private enum RepeatChoice: Hashable {
    case never
    case rule(RepeatRule)
    case custom
}

private struct CalendarChoice: Hashable {
    let workspace: String
    let id: String
}

/// Every N days, weeks, months or years, on chosen weekdays, ending never, on a day or after a
/// number of times.
struct CustomRepeatView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var rule: RepeatRule
    @State private var ending: Ending
    let start: Date
    let done: (RepeatRule) -> Void

    private enum Ending: Hashable { case never, on, after }

    init(rule: RepeatRule, start: Date, done: @escaping (RepeatRule) -> Void) {
        _rule = State(initialValue: rule)
        _ending = State(initialValue: rule.count != nil ? .after : rule.until != nil ? .on : .never)
        self.start = start
        self.done = done
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Stepper(value: $rule.interval, in: 1...99) {
                        Text(frequencyText(rule.frequency, every: rule.interval))
                    }
                    Picker(L("Repeat"), selection: Binding(
                        get: { rule.frequency },
                        set: { frequency in
                            rule.frequency = frequency
                            rule.byDay = frequency == .weekly ? [RepeatRule.code(of: start)] : []
                            rule.setpos = nil
                        }
                    )) {
                        Text(L("Daily")).tag(Frequency.daily)
                        Text(L("Weekly")).tag(Frequency.weekly)
                        Text(L("Monthly")).tag(Frequency.monthly)
                        Text(L("Yearly")).tag(Frequency.yearly)
                    }
                }
                if rule.frequency == .weekly {
                    Section(L("Repeat on")) {
                        ForEach(weekdayOrder, id: \.self) { index in
                            let code = RepeatRule.codes[index]
                            Toggle(weekdayName(index), isOn: Binding(
                                get: { rule.byDay.contains(code) },
                                set: { on in
                                    rule.byDay = on ? rule.byDay + [code] : rule.byDay.filter { $0 != code }
                                }
                            ))
                        }
                    }
                }
                if rule.frequency == .monthly {
                    Section {
                        let (n, last) = RepeatRule.place(of: start)
                        let code = RepeatRule.code(of: start)
                        Picker(L("Repeat"), selection: Binding<Int32>(
                            get: { rule.setpos ?? 0 },
                            set: { pos in
                                rule.setpos = pos == 0 ? nil : pos
                                rule.byDay = pos == 0 ? [] : [code]
                            }
                        )) {
                            Text(L("Monthly on day %@", String(Calendar(identifier: .gregorian).component(.day, from: start)))).tag(Int32(0))
                            if n <= 4 { Text(repeatText(RepeatRule(frequency: .monthly, byDay: [code], setpos: n), start: start)).tag(n) }
                            if last { Text(repeatText(RepeatRule(frequency: .monthly, byDay: [code], setpos: -1), start: start)).tag(Int32(-1)) }
                        }
                    }
                }
                Section(L("Ends")) {
                    Picker(L("Ends"), selection: $ending) {
                        Text(L("Never")).tag(Ending.never)
                        Text(L("On date")).tag(Ending.on)
                        Text(L("After")).tag(Ending.after)
                    }
                    .pickerStyle(.segmented)
                    if ending == .on {
                        DatePicker(L("Last day"), selection: Binding(
                            get: { rule.until ?? Days.add(90, to: start) },
                            set: { rule.until = $0 }
                        ), in: Days.start(of: start)..., displayedComponents: .date)
                    }
                    if ending == .after {
                        Stepper(value: Binding(get: { rule.count ?? 10 }, set: { rule.count = $0 }), in: 1...999) {
                            Text(L("Number of times: %@", String(rule.count ?? 10)))
                        }
                    }
                }
            }
            .sheetSize(width: 420, height: 460)
            .navigationTitle(L("Custom repetition"))
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) {
                        done(finished)
                        dismiss()
                    }
                }
            }
        }
    }

    private var finished: RepeatRule {
        var value = rule
        value.count = ending == .after ? max(1, rule.count ?? 10) : nil
        value.until = ending == .on ? rule.until ?? Days.add(90, to: start) : nil
        if value.frequency == .weekly && value.byDay.isEmpty { value.byDay = [RepeatRule.code(of: start)] }
        value.byDay.sort { weekdayOrder.firstIndex(of: RepeatRule.codes.firstIndex(of: $0) ?? 0) ?? 0 < weekdayOrder.firstIndex(of: RepeatRule.codes.firstIndex(of: $1) ?? 0) ?? 0 }
        if value.frequency != .weekly && value.frequency != .monthly { value.byDay = [] }
        if value.frequency != .monthly { value.setpos = nil }
        if value.frequency == .monthly && value.setpos == nil { value.byDay = [] }
        return value
    }

    /// Monday first, as the weekday toggles of the browser.
    private var weekdayOrder: [Int] { [1, 2, 3, 4, 5, 6, 0] }
}

#if os(iOS)
private struct ZoneList: View {
    @Binding var zone: TimeZone
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        List(TimeZone.knownTimeZoneIdentifiers.filter { query.isEmpty || $0.replacingOccurrences(of: "_", with: " ").localizedStandardContains(query) }, id: \.self) { name in
            Button {
                if let selected = TimeZone(identifier: name) { zone = selected }
                dismiss()
            } label: {
                HStack {
                    Text(name.replacingOccurrences(of: "_", with: " "))
                    if name == zone.identifier { Image(systemName: "checkmark") }
                }
            }
        }
        .navigationTitle(L("Time zone"))
        .searchable(text: $query)
    }
}
#endif
